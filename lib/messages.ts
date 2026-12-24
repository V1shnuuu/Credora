import type { DatabaseSync } from "node:sqlite";
import { all, balance, one, type Claim } from "./db.ts";
import { formatRupees } from "./money.ts";

/** Each claim type and verdict has exactly one message. Every figure comes from the database. */
function body(db: DatabaseSync, claim: Claim): string {
  if (claim.verdict === "escalated") return "Thank you for your message. We are reviewing it and will reply.";
  const ref = claim.invoice_ref!;
  const due = formatRupees(balance(db, ref));
  switch (`${claim.type}:${claim.verdict}`) {
    case "paid:open":
      return claim.utr
        ? `We cannot see reference ${claim.utr} for invoice ${ref} yet. We will check the next bank statement.`
        : `Please send the bank reference number (UTR) for your payment on invoice ${ref}.`;
    case "paid:proven":
    case "promise:proven":
      return `We have received your payment on invoice ${ref}. The balance is now ${due}. Thank you.`;
    case "paid:contradicted":
      return `We could not match reference ${claim.utr} to invoice ${ref}. The balance is ${due}. Please check and send the correct reference.`;
    case "promise:open":
      return `Noted: ${formatRupees(claim.amount!)} on invoice ${ref} by ${claim.date}. Thank you.`;
    case "promise:contradicted":
      return `We have not received ${formatRupees(claim.amount!)} on invoice ${ref}, due by ${claim.date}. Please let us know when it will be paid.`;
    case "wrong_amount:proven":
      return `You are right. The balance on invoice ${ref} is ${due}.`;
    default:
      throw new Error(`No message for ${claim.type}:${claim.verdict}`);
  }
}

/** Drafts a message for every claim whose verdict has no message yet, replacing any unsent older draft. */
export function draftMessages(db: DatabaseSync): void {
  const claims = all<Claim>(
    db,
    "SELECT * FROM claims WHERE verdict IS NOT (SELECT verdict FROM messages WHERE claim_id = claims.id ORDER BY id DESC LIMIT 1)",
  );
  for (const claim of claims) {
    db.prepare("DELETE FROM messages WHERE claim_id = ? AND status = 'pending'").run(claim.id);
    db.prepare("INSERT INTO messages (claim_id, verdict, body, status) VALUES (?, ?, ?, 'pending')").run(claim.id, claim.verdict, body(db, claim));
  }
}

export function decideMessage(db: DatabaseSync, id: number, status: "sent" | "rejected"): void {
  one(db, "UPDATE messages SET status = ? WHERE id = ? AND status = 'pending' RETURNING id", status, id);
}
