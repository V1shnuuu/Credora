import { formatDay } from "./dates.ts";
import type { Claim } from "./db.ts";
import { formatRupees } from "./money.ts";

/** Says what evidence would settle a claim. `due` is the invoice's current balance. */
export function whatWouldSettle(claim: Claim & { buyer: string; received: string }, due: number | null): string {
  if (claim.verdict === "escalated")
    return claim.payment_id === null ? "Your decision. No bank row or invoice can settle this one." : "Your decision: accept the payment found, or leave it.";
  if (claim.verdict === "proven") return "Nothing more. The records already prove it.";
  if (claim.verdict === "contradicted")
    return claim.type === "paid"
      ? `A new reply from ${claim.buyer} with a reference that matches a bank payment.`
      : `Nothing. ${formatDay(claim.date!)} has passed. A new promise needs a new reply.`;
  if (due === 0) return "Nothing more. The invoice has no balance due.";
  if (claim.type === "promise")
    return `A bank payment of ${formatRupees(claim.amount!)} from ${claim.buyer} between ${formatDay(claim.received)} and ${formatDay(claim.date!)}.`;
  if (claim.payment_id !== null) return `The other transfers ${claim.buyer} named for ${claim.invoice_ref}.`;
  if (!claim.utr) return `The bank reference number (UTR) from ${claim.buyer}.`;
  return `A bank payment from ${claim.buyer} with reference ${claim.utr} for ${formatRupees(claim.amount ?? due!)}.`;
}
