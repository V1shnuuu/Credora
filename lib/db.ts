import { DatabaseSync } from "node:sqlite";

export type ClaimType = "paid" | "promise" | "wrong_amount" | "other";
export type Verdict = "open" | "proven" | "contradicted" | "escalated";

export type Invoice = { ref: string; buyer: string; total: number; credit: number; due: string };
export type Payment = { utr: string; date: string; amount: number; payer: string; invoice_ref: string | null };
export type Claim = {
  id: number;
  reply_id: number;
  invoice_ref: string | null;
  type: ClaimType;
  quote: string;
  utr: string | null;
  amount: number | null;
  date: string | null;
  verdict: Verdict;
  reason: string;
};
export type Message = { id: number; claim_id: number; verdict: Verdict; body: string; status: "pending" | "sent" | "rejected" };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS invoices (ref TEXT PRIMARY KEY, buyer TEXT NOT NULL, total INTEGER NOT NULL, credit INTEGER NOT NULL, due TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS payments (utr TEXT PRIMARY KEY, date TEXT NOT NULL, amount INTEGER NOT NULL, payer TEXT NOT NULL, invoice_ref TEXT REFERENCES invoices(ref));
CREATE TABLE IF NOT EXISTS coverage (id INTEGER PRIMARY KEY CHECK (id = 1), through TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS replies (id INTEGER PRIMARY KEY, buyer TEXT NOT NULL, text TEXT NOT NULL, received TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS claims (id INTEGER PRIMARY KEY, reply_id INTEGER NOT NULL REFERENCES replies(id), invoice_ref TEXT REFERENCES invoices(ref), type TEXT NOT NULL, quote TEXT NOT NULL, utr TEXT, amount INTEGER, date TEXT, verdict TEXT NOT NULL, reason TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, claim_id INTEGER NOT NULL REFERENCES claims(id), verdict TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL);
`;

export function openDb(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}

export function all<T>(db: DatabaseSync, sql: string, ...params: (string | number | null)[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function one<T>(db: DatabaseSync, sql: string, ...params: (string | number | null)[]): T {
  const row = db.prepare(sql).get(...params);
  if (!row) throw new Error(`No row for: ${sql} [${params.join(", ")}]`);
  return row as T;
}

export function transaction(db: DatabaseSync, work: () => void): void {
  db.exec("BEGIN");
  try {
    work();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function balance(db: DatabaseSync, ref: string): number {
  return one<{ balance: number }>(
    db,
    "SELECT total - credit - (SELECT COALESCE(SUM(amount), 0) FROM payments WHERE invoice_ref = ref) AS balance FROM invoices WHERE ref = ?",
    ref,
  ).balance;
}
