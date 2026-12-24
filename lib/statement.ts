import type { DatabaseSync } from "node:sqlite";
import { all, transaction, type Payment } from "./db.ts";
import { draftMessages } from "./messages.ts";
import { parseRupees } from "./money.ts";
import { settle } from "./settle.ts";

const HEADER = "date,utr,amount,payer";
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseRow(line: string, through: string): Omit<Payment, "invoice_ref"> {
  const cells = line.split(",").map((cell) => cell.trim());
  if (cells.length !== 4 || cells.some((cell) => !cell)) throw new Error(`Bad statement row: "${line}"`);
  const [date, utr, amount, payer] = cells as [string, string, string, string];
  if (!DATE.test(date) || date > through) throw new Error(`Bad date, or later than ${through}: "${line}"`);
  return { date, utr, amount: parseRupees(amount), payer };
}

/** Imports a bank statement that is complete up to `through`, then re-judges open claims. */
export function importStatement(db: DatabaseSync, csv: string, through: string): void {
  const [header, ...lines] = csv.trim().split(/\r?\n/);
  if (header !== HEADER) throw new Error(`The first line must be: ${HEADER}`);
  if (!DATE.test(through)) throw new Error("Give the date the statement is complete up to.");
  const [covered] = all<{ through: string }>(db, "SELECT through FROM coverage");
  if (covered && through < covered.through) throw new Error(`Statements already cover up to ${covered.through}.`);
  const rows = lines.map((line) => parseRow(line, through));

  transaction(db, () => {
    for (const row of rows) {
      const [known] = all<Payment>(db, "SELECT * FROM payments WHERE utr = ?", row.utr);
      if (!known) db.prepare("INSERT INTO payments (utr, date, amount, payer) VALUES (?, ?, ?, ?)").run(row.utr, row.date, row.amount, row.payer);
      else if (known.date !== row.date || known.amount !== row.amount || known.payer !== row.payer)
        throw new Error(`Reference ${row.utr} appears twice with different details.`);
    }
    db.prepare("INSERT INTO coverage (id, through) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET through = excluded.through").run(through);
    settle(db);
    draftMessages(db);
  });
}
