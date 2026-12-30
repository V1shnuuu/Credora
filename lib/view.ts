import { whatWouldSettle } from "./evidence.ts";
import type { Screenshot } from "./image.ts";
import { all, balance, one, type Claim, type Db, type Invoice, type Message, type Payment, type Verdict } from "./db.ts";
import { history } from "./history.ts";
import { account, unmatchedPayments } from "./passbook.ts";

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
  const bank = claim.payment_id === null ? null : one<Payment>(db, "SELECT * FROM payments WHERE id = ?", claim.payment_id);
  return {
    claim,
    invoice,
    settledBy: whatWouldSettle(claim, invoice && invoice.balance),
    record: buyerRecord(db, claim.buyer),
    screenshot: one<{ type: Screenshot["type"] | null; data: string | null }>(db, "SELECT screenshot_type AS type, screenshot_data AS data FROM replies WHERE id = ?", claim.reply_id),
    messages: all<Message>(db, "SELECT * FROM messages WHERE claim_id = ? ORDER BY id", id),
    entries: invoice === null ? [] : account(db, invoice),
    /** The bank payment this verdict rests on. */
    bank,
    /** True when the owner can accept that payment: it is still unused and not more than the balance. */
    acceptable: claim.verdict === "escalated" && bank !== null && invoice !== null && bank.amount <= invoice.balance && !all(db, "SELECT 1 FROM allocations WHERE payment_id = ?", bank.id).length,
    unmatched: unmatchedPayments(db, claim.buyer).filter(({ id }) => id !== claim.payment_id),
    steps: history(db, id),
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

/** Replies that were saved but have no claims yet: Claude is reading them, or was stopped while it did. */
export function unreadReplies(db: Db): { id: number; buyer: string; text: string }[] {
  return all(db, "SELECT id, buyer, text FROM replies WHERE NOT EXISTS (SELECT 1 FROM claims WHERE reply_id = replies.id) ORDER BY id");
}

/** The figures beside the list of claims. */
export function overview(db: Db) {
  const saidPaid = all<{ ref: string }>(db, "SELECT DISTINCT invoice_ref AS ref FROM claims WHERE type = 'paid' AND verdict = 'open'");
  return {
    unproven: saidPaid.reduce((sum, { ref }) => sum + balance(db, ref), 0),
    pending: one<{ count: number }>(db, "SELECT COUNT(*) AS count FROM messages WHERE status = 'pending'").count,
    through: all<{ through: string }>(db, "SELECT through FROM coverage")[0]?.through ?? null,
  };
}

function invoiceSum(db: Db, ref: string) {
  const invoice = one<Invoice>(db, "SELECT * FROM invoices WHERE ref = ?", ref);
  const due = balance(db, ref);
  return { ...invoice, paid: invoice.total - invoice.credit - due, balance: due };
}

export function listInvoices(db: Db) {
  return all<Invoice>(db, "SELECT * FROM invoices ORDER BY ref").map(({ ref }) => invoiceSum(db, ref));
}
