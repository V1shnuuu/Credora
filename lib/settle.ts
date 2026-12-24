import type { DatabaseSync } from "node:sqlite";
import { all, balance, type Claim, type Payment, type Verdict } from "./db.ts";
import { formatRupees } from "./money.ts";

type Outcome = { verdict: Verdict; reason: string };
type OpenClaim = Claim & { buyer: string; received: string };

function allocate(db: DatabaseSync, utr: string, ref: string): void {
  db.prepare("UPDATE payments SET invoice_ref = ? WHERE utr = ?").run(ref, utr);
}

function judgePaid(db: DatabaseSync, claim: OpenClaim): Outcome {
  if (!claim.utr) return { verdict: "open", reason: "No reference number was given." };
  const ref = claim.invoice_ref!;
  const [payment] = all<Payment>(db, "SELECT * FROM payments WHERE utr = ?", claim.utr);
  if (!payment) return { verdict: "open", reason: `Reference ${claim.utr} is not in any uploaded statement.` };
  if (payment.payer !== claim.buyer)
    return { verdict: "contradicted", reason: `Reference ${claim.utr} is a payment from ${payment.payer}.` };
  if (payment.invoice_ref && payment.invoice_ref !== ref)
    return { verdict: "contradicted", reason: `Reference ${claim.utr} already paid invoice ${payment.invoice_ref}.` };
  const found = `Statement shows ${formatRupees(payment.amount)} on ${payment.date} with reference ${payment.utr}.`;
  if (payment.invoice_ref === ref) return { verdict: "proven", reason: found };
  const due = balance(db, ref);
  if (payment.amount !== (claim.amount ?? due))
    return { verdict: "contradicted", reason: `${found} Expected ${formatRupees(claim.amount ?? due)}.` };
  if (payment.amount > due) return { verdict: "escalated", reason: `${found} That is more than the balance.` };
  allocate(db, payment.utr, ref);
  return { verdict: "proven", reason: found };
}

function judgePromise(db: DatabaseSync, claim: OpenClaim): Outcome {
  if (!claim.date) return { verdict: "escalated", reason: "The promise has no date." };
  const ref = claim.invoice_ref!;
  const [payment] = all<Payment>(
    db,
    "SELECT * FROM payments WHERE payer = ? AND amount = ? AND date BETWEEN ? AND ? AND (invoice_ref IS NULL OR invoice_ref = ?) ORDER BY date",
    claim.buyer, claim.amount, claim.received, claim.date, ref,
  );
  if (payment) {
    allocate(db, payment.utr, ref);
    return { verdict: "proven", reason: `${formatRupees(payment.amount)} arrived on ${payment.date}.` };
  }
  const [coverage] = all<{ through: string }>(db, "SELECT through FROM coverage");
  if (coverage && coverage.through >= claim.date)
    return { verdict: "contradicted", reason: `Statements up to ${coverage.through} show no payment of ${formatRupees(claim.amount!)}.` };
  return { verdict: "open", reason: `Waiting for a statement that covers ${claim.date}.` };
}

function judgeWrongAmount(db: DatabaseSync, claim: OpenClaim): Outcome {
  const due = balance(db, claim.invoice_ref!);
  const recalculated = `The balance recalculates to ${formatRupees(due)}.`;
  return claim.amount === due ? { verdict: "proven", reason: recalculated } : { verdict: "escalated", reason: recalculated };
}

const JUDGES = {
  paid: judgePaid,
  promise: judgePromise,
  wrong_amount: judgeWrongAmount,
  other: (): Outcome => ({ verdict: "escalated", reason: "Only the owner can answer this." }),
};

/** Re-judges every open claim. Reference numbers are judged before promises because they are stronger evidence. */
export function settle(db: DatabaseSync): void {
  const open = all<OpenClaim>(
    db,
    "SELECT claims.*, replies.buyer, replies.received FROM claims JOIN replies ON replies.id = claims.reply_id WHERE verdict = 'open' ORDER BY type != 'paid', claims.id",
  );
  for (const claim of open) {
    const { verdict, reason } = JUDGES[claim.type](db, claim);
    db.prepare("UPDATE claims SET verdict = ?, reason = ? WHERE id = ?").run(verdict, reason, claim.id);
  }
}
