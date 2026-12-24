import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { importStatement } from "./statement.ts";
import { parseRupees } from "./money.ts";

/** Loads the fictional invoices and the first bank statement into an empty database. */
export function seed(db: DatabaseSync): void {
  const read = (name: string) => readFileSync(join(process.cwd(), "data", name), "utf8");
  const insert = db.prepare("INSERT INTO invoices (ref, buyer, total, credit, due) VALUES (?, ?, ?, ?, ?)");
  for (const row of JSON.parse(read("invoices.json")) as { ref: string; buyer: string; total: number; credit: number; due: string }[])
    insert.run(row.ref, row.buyer, parseRupees(String(row.total)), parseRupees(String(row.credit)), row.due);
  importStatement(db, read("statement-1.csv"), "2026-12-24");
}
