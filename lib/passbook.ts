import { all, buyers, type Db, type Invoice, type Payment } from "./db.ts";
import { namedBuyer } from "./payer.ts";

/** One line of an invoice's account. */
export type Entry = { date: string | null; text: string; amount: number };

/** What makes up an invoice's balance: its total, its credit notes and the payments matched to it. */
export function account(db: Db, invoice: Invoice): Entry[] {
  const entries: Entry[] = [{ date: invoice.due, text: `Invoice ${invoice.ref}`, amount: invoice.total }];
  if (invoice.credit > 0) entries.push({ date: null, text: "Credit notes", amount: -invoice.credit });
  const paid = all<{ date: string; description: string; part: number }>(
    db,
    "SELECT date, description, allocations.amount AS part FROM allocations JOIN payments ON payments.id = payment_id WHERE invoice_ref = ? ORDER BY date",
    invoice.ref,
  );
  return [...entries, ...paid.map(({ date, description, part }) => ({ date, text: description, amount: -part }))];
}

/** This buyer's bank payments that no invoice has used. */
export function unmatchedPayments(db: Db, buyer: string): Payment[] {
  const known = buyers(db);
  return all<Payment>(db, "SELECT * FROM payments WHERE NOT EXISTS (SELECT 1 FROM allocations WHERE payment_id = payments.id) ORDER BY date").filter(
    ({ description }) => namedBuyer(description, known) === buyer,
  );
}
