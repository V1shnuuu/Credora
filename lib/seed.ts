import { readFileSync } from "node:fs";
import { join } from "node:path";
import { resetTables, type Db } from "./db.ts";
import { importStatement } from "./statement.ts";
import { parseRupees } from "./money.ts";

/** Erases the database, then loads the fictional invoices and the first bank statement. */
export function seed(db: Db): void {
  resetTables(db);
  const read = (name: string) => readFileSync(join(process.cwd(), "data", name), "utf8");
  const insert = db.prepare("INSERT INTO invoices (ref, buyer, total, credit, due) VALUES (?, ?, ?, ?, ?)");
  for (const row of JSON.parse(read("invoices.json")) as { ref: string; buyer: string; total: number; credit: number; due: string }[])
    insert.run(row.ref, row.buyer, parseRupees(String(row.total)), parseRupees(String(row.credit)), row.due);
  importStatement(db, read("statement-1.csv"), { date: "Date", description: "Description", amount: "Amount received" }, "2026-12-24");
}
