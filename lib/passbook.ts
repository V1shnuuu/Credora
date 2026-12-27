import { all, buyers, one, type Claim, type Db, type Invoice, type Payment } from "./db.ts";
import { namedBuyer } from "./payer.ts";

/** One line of the passbook page beside a claim. `marked` is the line the verdict rests on. */
export type Entry = { date: string | null; text: string; amount: number; marked: boolean };

/** The invoice, its credit notes and its payments, and the line that answers this claim, even when that line is missing. */
export function passbook(db: Db, claim: Claim, invoice: Invoice): Entry[] {
  const entries: Entry[] = [{ date: invoice.due, text: `Invoice ${invoice.ref}`, amount: invoice.total, marked: false }];
  if (invoice.credit > 0) entries.push({ date: null, text: "Credit notes", amount: -invoice.credit, marked: false });
  const paid = all<Payment & { part: number }>(
    db,
    "SELECT payments.*, allocations.amount AS part FROM allocations JOIN payments ON payments.id = payment_id WHERE invoice_ref = ? ORDER BY date",
    invoice.ref,
  );
  for (const { id, date, description, part } of paid) entries.push({ date, text: description, amount: -part, marked: id === claim.payment_id });
  if (claim.verdict === "proven" || paid.some(({ id }) => id === claim.payment_id)) return entries;

  if (claim.payment_id !== null) {
    const found = one<Payment>(db, "SELECT * FROM payments WHERE id = ?", claim.payment_id);
    entries.push({ date: found.date, text: `${found.description}, waiting for you`, amount: 0, marked: true });
  } else if (claim.type === "paid") entries.push({ date: null, text: claim.utr ? `No match for ${claim.utr}` : "No reference to look for", amount: 0, marked: true });
  else if (claim.type === "promise" && claim.date)
    entries.push({ date: claim.date, text: claim.verdict === "open" ? "Payment promised by this day" : "No payment by this day", amount: 0, marked: true });
  return entries;
}

/** This buyer's bank payments that no invoice has used. */
export function unmatchedPayments(db: Db, buyer: string): Payment[] {
  const known = buyers(db);
  return all<Payment>(db, "SELECT * FROM payments WHERE NOT EXISTS (SELECT 1 FROM allocations WHERE payment_id = payments.id) ORDER BY date").filter(
    ({ description }) => namedBuyer(description, known) === buyer,
  );
}
