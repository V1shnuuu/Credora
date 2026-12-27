import { isDate } from "./dates.ts";
import { all, buyers, type Db } from "./db.ts";
import { parseRupees } from "./money.ts";

/** What the owner typed. Amounts are text so they are checked in one place. */
export type NewInvoice = { ref: string; buyer: string; total: string; credit: string; due: string };

export function addInvoice(db: Db, input: NewInvoice): void {
  const ref = input.ref.trim().toUpperCase();
  const typed = input.buyer.trim().replace(/\s+/g, " ");
  if (!/^[A-Z0-9][A-Z0-9/-]{0,29}$/.test(ref)) throw new Error("The invoice number can hold letters, digits, - and /.");
  if (typed.length < 3) throw new Error("Give the buyer's name as the bank writes it.");
  if (!isDate(input.due)) throw new Error("Give the due date.");
  const total = parseRupees(input.total);
  const credit = parseRupees(input.credit);
  if (total === 0 || credit >= total) throw new Error("The total must be more than the credit.");
  if (all(db, "SELECT 1 FROM invoices WHERE ref = ?", ref).length) throw new Error(`Invoice ${ref} already exists.`);
  // The same buyer typed in another case is still the same buyer.
  const buyer = buyers(db).find((known) => known.toLowerCase() === typed.toLowerCase()) ?? typed;
  db.prepare("INSERT INTO invoices (ref, buyer, total, credit, due) VALUES (?, ?, ?, ?, ?)").run(ref, buyer, total, credit, input.due);
}
