import { parseCsv } from "./csv.ts";
import { formatDay, isDate, readBankDate, today } from "./dates.ts";
import { all, transaction, type Db } from "./db.ts";
import { draftMessages } from "./messages.ts";
import { parseRupees } from "./money.ts";
import { settle } from "./settle.ts";

/** The names of the bank's columns that hold the date, the description and the money received. */
export type Columns = { date: string; description: string; amount: string };

type Row = { line: number; date: string; amount: number; description: string; copy: number };

/** Errors name the row, never its contents, because a statement is private. */
function readRows(csv: string, columns: Columns, through: string): Row[] {
  const [header, ...lines] = parseCsv(csv);
  if (!header) throw new Error("The file is empty.");
  const place = (name: string) => {
    const at = header.indexOf(name);
    if (!name || at < 0) throw new Error(`The first line has no column called "${name}".`);
    return at;
  };
  const at = { date: place(columns.date), description: place(columns.description), amount: place(columns.amount) };
  const seen = new Map<string, number>();
  const rows: Row[] = [];
  lines.forEach((cells, index) => {
    const line = index + 2;
    if (cells.every((cell) => !cell)) return;
    if (cells.length !== header.length) throw new Error(`Row ${line}: has ${cells.length} columns, but the first line has ${header.length}.`);
    // Money paid out has no amount in the received column.
    if (!cells[at.amount]) return;
    const date = readBankDate(cells[at.date]!);
    if (!date) throw new Error(`Row ${line}: the date is not one of 2026-12-28, 28/12/2026, 28-12-26 or 28-Dec-2026.`);
    if (date > through) throw new Error(`Row ${line}: the date is after ${through}.`);
    const description = cells[at.description]!;
    if (!description) throw new Error(`Row ${line}: the description is empty.`);
    let amount: number;
    try {
      amount = parseRupees(cells[at.amount]!);
    } catch {
      throw new Error(`Row ${line}: the amount received is not a rupee amount.`);
    }
    if (amount === 0) return;
    // Two payments can look the same, such as two cash deposits on one day. Numbering them keeps both.
    const key = JSON.stringify([date, amount, description]);
    const copy = (seen.get(key) ?? 0) + 1;
    seen.set(key, copy);
    rows.push({ line, date, amount, description, copy });
  });
  if (!rows.length) throw new Error("The statement has no money received, so it cannot show what arrived. Check the columns you chose.");
  return rows;
}

/** Refuses a file in which a payment seen before comes back with the same day and words but another amount. */
function refuseChanged(db: Db, rows: Row[]): void {
  for (const { line, date, amount, description } of rows) {
    const known = all<{ amount: number }>(db, "SELECT amount FROM payments WHERE date = ? AND description = ?", date, description);
    if (known.some((before) => before.amount === amount)) continue;
    // Cash deposits can share their words. A new one comes beside the old ones, while a changed payment replaces one.
    const missing = known.some((before) => !rows.some((row) => row.date === date && row.description === description && row.amount === before.amount));
    if (missing) throw new Error(`Row ${line}: this payment was imported before with a different amount. Nothing was imported.`);
  }
}

/** Imports a bank statement that is complete up to `through`, then re-judges open claims. Rows seen before are left as they are. */
export function importStatement(db: Db, csv: string, columns: Columns, through: string): void {
  if (!isDate(through)) throw new Error("Give the date the statement is complete up to.");
  // One day of slack for time zones. A mistyped year would break every open promise and could not be taken back.
  if (Date.parse(through) > Date.parse(today()) + 86_400_000) throw new Error(`${formatDay(through)} has not happened yet, so the statement cannot be complete up to it.`);
  const [covered] = all<{ through: string }>(db, "SELECT through FROM coverage");
  if (covered && through < covered.through) throw new Error(`Statements already cover up to ${covered.through}.`);
  const rows = readRows(csv, columns, through);

  transaction(db, () => {
    refuseChanged(db, rows);
    const insert = db.prepare("INSERT INTO payments (date, amount, description, copy) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING");
    for (const { date, amount, description, copy } of rows) insert.run(date, amount, description, copy);
    db.prepare("INSERT INTO coverage (id, through) VALUES (1, ?) ON CONFLICT (id) DO UPDATE SET through = excluded.through").run(through);
    settle(db, through);
    draftMessages(db);
  });
}
