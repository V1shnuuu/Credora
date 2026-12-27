import { isDate, today } from "./dates.ts";
import { all, balance, buyers, one, transaction, type Db, type Invoice } from "./db.ts";
import { draftMessages } from "./messages.ts";
import { formatRupees, parseRupees } from "./money.ts";
import { settle } from "./settle.ts";

/** What the owner typed. Amounts are text so they are checked in one place. */
export type NewInvoice = { ref: string; buyer: string; total: string; credit: string; due: string };

function check(db: Db, input: NewInvoice): Invoice {
  const ref = input.ref.trim().toUpperCase();
  const typed = input.buyer.trim().replace(/\s+/g, " ");
  if (!/^[A-Z0-9][A-Z0-9/-]{0,29}$/.test(ref)) throw new Error("The invoice number can hold letters, digits, - and /.");
  if (typed.length < 3) throw new Error("Give the buyer's name as the bank writes it.");
  if (!isDate(input.due)) throw new Error("Give the due date.");
  const total = parseRupees(input.total);
  const credit = parseRupees(input.credit);
  if (total === 0 || credit >= total) throw new Error("The total must be more than the credit.");
  // The same buyer typed in another case is still the same buyer.
  const buyer = buyers(db).find((known) => known.toLowerCase() === typed.toLowerCase()) ?? typed;
  return { ref, buyer, total, credit, due: input.due };
}

export function addInvoice(db: Db, input: NewInvoice): void {
  const { ref, buyer, total, credit, due } = check(db, input);
  if (all(db, "SELECT 1 FROM invoices WHERE ref = ?", ref).length) throw new Error(`Invoice ${ref} already exists.`);
  db.prepare("INSERT INTO invoices (ref, buyer, total, credit, due) VALUES (?, ?, ?, ?, ?)").run(ref, buyer, total, credit, due);
}

/** Corrects an invoice. What others already rely on is locked: the buyer once there is a claim, all but the credit once there is a payment. */
export function editInvoice(db: Db, input: NewInvoice): void {
  transaction(db, () => {
    const next = check(db, input);
    const old = one<Invoice>(db, "SELECT * FROM invoices WHERE ref = ?", next.ref);
    const paid = old.total - old.credit - balance(db, old.ref);
    if (paid > 0 && (next.buyer !== old.buyer || next.total !== old.total || next.due !== old.due))
      throw new Error("A payment is matched to this invoice, so only its credit notes can change.");
    if (next.buyer !== old.buyer && all(db, "SELECT 1 FROM claims WHERE invoice_ref = ?", old.ref).length)
      throw new Error("This buyer has already written about this invoice, so the buyer cannot change.");
    if (next.total - next.credit < paid) throw new Error(`${formatRupees(paid)} is already paid, so the credit cannot be that large.`);
    db.prepare("UPDATE invoices SET buyer = ?, total = ?, credit = ?, due = ? WHERE ref = ?").run(next.buyer, next.total, next.credit, next.due, next.ref);
    settle(db, today());
    draftMessages(db);
  });
}
