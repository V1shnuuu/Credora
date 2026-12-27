import Database from "libsql";

/** A local file, `:memory:` or a hosted Turso database. All three behave the same. */
export type Db = Database.Database;

/** Where a claim's reference and amount were read. Neither is proof. */
export type Source = "text" | "screenshot";
export type ClaimType = "paid" | "promise" | "wrong_amount" | "other";
export type Verdict = "open" | "proven" | "contradicted" | "escalated";

export type Invoice = { ref: string; buyer: string; total: number; credit: number; due: string };
/** Money received. `description` is the bank's own text; `copy` tells identical rows of one statement apart. */
export type Payment = { id: number; date: string; amount: number; description: string; copy: number };
/** The part of a payment that settles one invoice. */
export type Allocation = { payment_id: number; invoice_ref: string; amount: number };
export type Claim = {
  id: number;
  reply_id: number;
  invoice_ref: string | null;
  type: ClaimType;
  source: Source;
  quote: string;
  utr: string | null;
  amount: number | null;
  date: string | null;
  verdict: Verdict;
  reason: string;
  payment_id: number | null;
};
export type Message = { id: number; claim_id: number; verdict: Verdict; body: string; status: "pending" | "approved" | "rejected" };
/** One step in a claim's life. `verdict` is set when the step gave one. */
export type Step = { id: number; claim_id: number; day: string; what: string; verdict: Verdict | null };

const SCHEMA = `
DROP TABLE IF EXISTS steps;
DROP TABLE IF EXISTS messages;
DROP TABLE IF EXISTS claims;
DROP TABLE IF EXISTS replies;
DROP TABLE IF EXISTS coverage;
DROP TABLE IF EXISTS allocations;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS invoices;
CREATE TABLE invoices (ref TEXT PRIMARY KEY, buyer TEXT NOT NULL, total INTEGER NOT NULL, credit INTEGER NOT NULL, due TEXT NOT NULL);
CREATE TABLE payments (id INTEGER PRIMARY KEY, date TEXT NOT NULL, amount INTEGER NOT NULL, description TEXT NOT NULL, copy INTEGER NOT NULL, UNIQUE (date, amount, description, copy));
CREATE TABLE allocations (payment_id INTEGER NOT NULL REFERENCES payments(id), invoice_ref TEXT NOT NULL REFERENCES invoices(ref), amount INTEGER NOT NULL CHECK (amount > 0), PRIMARY KEY (payment_id, invoice_ref));
CREATE TABLE coverage (id INTEGER PRIMARY KEY CHECK (id = 1), through TEXT NOT NULL);
CREATE TABLE replies (id INTEGER PRIMARY KEY, buyer TEXT NOT NULL, text TEXT NOT NULL, received TEXT NOT NULL, screenshot_type TEXT, screenshot_data TEXT);
CREATE TABLE claims (id INTEGER PRIMARY KEY, reply_id INTEGER NOT NULL REFERENCES replies(id), invoice_ref TEXT REFERENCES invoices(ref), type TEXT NOT NULL, source TEXT NOT NULL, quote TEXT NOT NULL, utr TEXT, amount INTEGER, date TEXT, verdict TEXT NOT NULL, reason TEXT NOT NULL, payment_id INTEGER REFERENCES payments(id));
CREATE TABLE steps (id INTEGER PRIMARY KEY, claim_id INTEGER NOT NULL REFERENCES claims(id), day TEXT NOT NULL, what TEXT NOT NULL, verdict TEXT);
CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, claim_id INTEGER NOT NULL REFERENCES claims(id), verdict TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL);
`;

export function openDb(url: string, authToken?: string): Db {
  const db = new Database(url, { authToken } as Database.Options);
  db.exec("PRAGMA foreign_keys = ON");
  return db;
}

/** Opens the database named by the environment. */
export function openConfiguredDb(): Db {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL.");
  return openDb(process.env.DATABASE_URL, process.env.DATABASE_AUTH_TOKEN);
}

/** Deletes every table and creates them empty. */
export function resetTables(db: Db): void {
  db.exec(SCHEMA);
}

export function all<T>(db: Db, sql: string, ...params: (string | number | null)[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function one<T>(db: Db, sql: string, ...params: (string | number | null)[]): T {
  const row = db.prepare(sql).get(...params);
  if (!row) throw new Error(`No row for: ${sql} [${params.join(", ")}]`);
  return row as T;
}

export function transaction(db: Db, work: () => void): void {
  // Takes the write lock before reading, so two running copies of the app can never use the same payment.
  db.exec("BEGIN IMMEDIATE");
  try {
    work();
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function balance(db: Db, ref: string): number {
  return one<{ balance: number }>(
    db,
    "SELECT total - credit - (SELECT COALESCE(SUM(amount), 0) FROM allocations WHERE invoice_ref = ref) AS balance FROM invoices WHERE ref = ?",
    ref,
  ).balance;
}

export function buyers(db: Db): string[] {
  return all<{ buyer: string }>(db, "SELECT DISTINCT buyer FROM invoices ORDER BY buyer").map(({ buyer }) => buyer);
}
