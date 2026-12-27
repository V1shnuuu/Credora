import { isDate } from "./dates.ts";
import { all, transaction, type Db, type Payment } from "./db.ts";
import { draftMessages } from "./messages.ts";
import { parseRupees } from "./money.ts";
import { settle } from "./settle.ts";

const HEADER = "date,utr,amount,payer";

type Row = Omit<Payment, "invoice_ref"> & { line: number };

/** Errors name the line, never its contents, because a statement is private. */
function parseRow(text: string, line: number, through: string): Row {
  const cells = text.split(",").map((cell) => cell.trim());
  if (cells.length !== 4 || cells.some((cell) => !cell)) throw new Error(`Line ${line}: needs a date, utr, amount without commas, and payer.`);
  const [date, utr, amountText, payer] = cells as [string, string, string, string];
  if (!isDate(date)) throw new Error(`Line ${line}: the date is not a real date written as YYYY-MM-DD.`);
  if (date > through) throw new Error(`Line ${line}: the date is after ${through}.`);
  if (!/^\d+(\.\d{1,2})?$/.test(amountText)) throw new Error(`Line ${line}: the amount must be plain rupees, such as 42800 or 42800.50.`);
  const amount = parseRupees(amountText);
  if (amount === 0) throw new Error(`Line ${line}: the amount is zero.`);
  return { line, date, utr: utr.toUpperCase(), amount, payer };
}

/** Banks often print names in capitals, so a payer that differs from a buyer only in case or spacing is that buyer. */
function sameNameAsBuyer(payer: string, buyers: string[]): string {
  const plain = (name: string) => name.toLowerCase().replace(/\s+/g, " ");
  return buyers.find((buyer) => plain(buyer) === plain(payer)) ?? payer;
}

/** Imports a bank statement that is complete up to `through`, then re-judges open claims. */
export function importStatement(db: Db, csv: string, through: string): void {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  if (header !== HEADER) throw new Error(`The first line must be: ${HEADER}`);
  if (!lines.length) throw new Error("The statement has no payments, so it cannot show what arrived.");
  if (!isDate(through)) throw new Error("Give the date the statement is complete up to.");
  const [covered] = all<{ through: string }>(db, "SELECT through FROM coverage");
  if (covered && through < covered.through) throw new Error(`Statements already cover up to ${covered.through}.`);
  const buyers = all<{ buyer: string }>(db, "SELECT DISTINCT buyer FROM invoices").map(({ buyer }) => buyer);
  const rows = lines.map((text, index) => parseRow(text, index + 2, through)).map((row) => ({ ...row, payer: sameNameAsBuyer(row.payer, buyers) }));

  transaction(db, () => {
    for (const row of rows) {
      const [known] = all<Payment>(db, "SELECT * FROM payments WHERE utr = ?", row.utr);
      if (!known) db.prepare("INSERT INTO payments (utr, date, amount, payer) VALUES (?, ?, ?, ?)").run(row.utr, row.date, row.amount, row.payer);
      else if (known.date !== row.date || known.amount !== row.amount || known.payer !== row.payer)
        throw new Error(`Line ${row.line}: this reference was already imported with different details.`);
    }
    db.prepare("INSERT INTO coverage (id, through) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET through = excluded.through").run(through);
    settle(db);
    draftMessages(db);
  });
}
