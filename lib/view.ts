import { whatWouldSettle } from "./evidence.ts";
import type { Screenshot } from "./image.ts";
import { namedBuyer } from "./payer.ts";
import { all, balance, buyers, one, type Claim, type Db, type Invoice, type Message, type Payment, type Verdict } from "./db.ts";

export type ClaimRow = Claim & { buyer: string; received: string; text: string; pending: number };

const VERDICTS: Verdict[] = ["open", "contradicted", "escalated", "proven"];

const CLAIMS = `SELECT claims.*, replies.buyer, replies.received, replies.text,
  (SELECT COUNT(*) FROM messages WHERE claim_id = claims.id AND status = 'pending') AS pending
  FROM claims JOIN replies ON replies.id = claims.reply_id`;

export function countVerdicts(db: Db): { verdict: Verdict; count: number }[] {
  return VERDICTS.map((verdict) => ({ verdict, ...one<{ count: number }>(db, "SELECT COUNT(*) AS count FROM claims WHERE verdict = ?", verdict) }));
}

export function listClaims(db: Db, verdict: string | undefined): ClaimRow[] {
  return verdict ? all(db, `${CLAIMS} WHERE verdict = ? ORDER BY claims.id DESC`, verdict) : all(db, `${CLAIMS} ORDER BY claims.id DESC`);
}

export function claimDetail(db: Db, id: number) {
  const claim = one<ClaimRow>(db, `${CLAIMS} WHERE claims.id = ?`, id);
  const invoice = claim.invoice_ref === null ? null : invoiceSum(db, claim.invoice_ref);
  return {
    claim,
    invoice,
    settledBy: whatWouldSettle(claim, invoice && invoice.balance),
    record: buyerRecord(db, claim.buyer),
    screenshot: one<{ type: Screenshot["type"] | null; data: string | null }>(db, "SELECT screenshot_type AS type, screenshot_data AS data FROM replies WHERE id = ?", claim.reply_id),
    messages: all<Message>(db, "SELECT * FROM messages WHERE claim_id = ? ORDER BY id", id),
    payments: relatedPayments(db, claim),
  };
}

/** What the evidence has shown about this buyer so far. Counts only, never a score or a prediction. */
export function buyerRecord(db: Db, buyer: string) {
  return one<{ paid_proven: number; paid_contradicted: number; promises_kept: number; promises_missed: number }>(
    db,
    `SELECT COUNT(*) FILTER (WHERE type = 'paid' AND verdict = 'proven') AS paid_proven,
      COUNT(*) FILTER (WHERE type = 'paid' AND verdict = 'contradicted') AS paid_contradicted,
      COUNT(*) FILTER (WHERE type = 'promise' AND verdict = 'proven') AS promises_kept,
      COUNT(*) FILTER (WHERE type = 'promise' AND verdict = 'contradicted') AS promises_missed
      FROM claims JOIN replies ON replies.id = claims.reply_id WHERE buyer = ?`,
    buyer,
  );
}

/** The figures at the top of the screen. */
export function overview(db: Db) {
  const invoices = listInvoices(db);
  const saidPaid = new Set(all<{ ref: string }>(db, "SELECT DISTINCT invoice_ref AS ref FROM claims WHERE type = 'paid' AND verdict = 'open'").map(({ ref }) => ref));
  const sum = (rows: typeof invoices) => rows.reduce((total, invoice) => total + invoice.balance, 0);
  return {
    invoices,
    due: sum(invoices),
    unproven: sum(invoices.filter(({ ref }) => saidPaid.has(ref))),
    pending: one<{ count: number }>(db, "SELECT COUNT(*) AS count FROM messages WHERE status = 'pending'").count,
  };
}

/** The payment this verdict rests on, those that settle the invoice, and this buyer's payments that match nothing yet. */
function relatedPayments(db: Db, claim: ClaimRow) {
  const known = buyers(db);
  return all<Payment & { matched_to: string | null }>(
    db,
    `SELECT payments.*, (SELECT group_concat(invoice_ref, ', ') FROM allocations WHERE payment_id = payments.id) AS matched_to FROM payments
      WHERE payments.id = ? OR payments.id IN (SELECT payment_id FROM allocations WHERE invoice_ref = ?) OR NOT EXISTS (SELECT 1 FROM allocations WHERE payment_id = payments.id)
      ORDER BY date`,
    claim.payment_id, claim.invoice_ref,
  ).filter(({ id, matched_to, description }) => id === claim.payment_id || matched_to !== null || namedBuyer(description, known) === claim.buyer);
}

function invoiceSum(db: Db, ref: string) {
  const invoice = one<Invoice>(db, "SELECT * FROM invoices WHERE ref = ?", ref);
  const due = balance(db, ref);
  return { ...invoice, paid: invoice.total - invoice.credit - due, balance: due };
}

export function listInvoices(db: Db) {
  return all<Invoice>(db, "SELECT * FROM invoices ORDER BY ref").map(({ ref }) => invoiceSum(db, ref));
}
