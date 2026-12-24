import type { DatabaseSync } from "node:sqlite";
import { all, balance, one, type Claim, type Invoice, type Message, type Payment, type Verdict } from "./db.ts";

export type ClaimRow = Claim & { buyer: string; received: string; text: string; pending: number };

const VERDICTS: Verdict[] = ["open", "contradicted", "escalated", "proven"];

const CLAIMS = `SELECT claims.*, replies.buyer, replies.received, replies.text,
  (SELECT COUNT(*) FROM messages WHERE claim_id = claims.id AND status = 'pending') AS pending
  FROM claims JOIN replies ON replies.id = claims.reply_id`;

export function countVerdicts(db: DatabaseSync): { verdict: Verdict; count: number }[] {
  return VERDICTS.map((verdict) => ({ verdict, ...one<{ count: number }>(db, "SELECT COUNT(*) AS count FROM claims WHERE verdict = ?", verdict) }));
}

export function listClaims(db: DatabaseSync, verdict: string | undefined): ClaimRow[] {
  return verdict ? all(db, `${CLAIMS} WHERE verdict = ? ORDER BY claims.id DESC`, verdict) : all(db, `${CLAIMS} ORDER BY claims.id DESC`);
}

export function claimDetail(db: DatabaseSync, id: number) {
  const claim = one<ClaimRow>(db, `${CLAIMS} WHERE claims.id = ?`, id);
  return {
    claim,
    messages: all<Message>(db, "SELECT * FROM messages WHERE claim_id = ? ORDER BY id", id),
    payments: all<Payment>(db, "SELECT * FROM payments WHERE utr = ? OR invoice_ref = ? ORDER BY date", claim.utr, claim.invoice_ref),
    invoice: claim.invoice_ref === null ? null : invoiceSum(db, claim.invoice_ref),
  };
}

function invoiceSum(db: DatabaseSync, ref: string) {
  const invoice = one<Invoice>(db, "SELECT * FROM invoices WHERE ref = ?", ref);
  const due = balance(db, ref);
  return { ...invoice, paid: invoice.total - invoice.credit - due, balance: due };
}

export function listInvoices(db: DatabaseSync) {
  return all<Invoice>(db, "SELECT * FROM invoices ORDER BY ref").map(({ ref }) => invoiceSum(db, ref));
}
