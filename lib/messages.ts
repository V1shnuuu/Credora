import type { DatabaseSync } from "node:sqlite";
import { all, balance, type Claim, type Message } from "./db.ts";
import { formatRupees } from "./money.ts";
import { latePayment } from "./settle.ts";

type BuyerClaim = Claim & { buyer: string };

/** The one message that fits a claim's verdict and the invoice's current balance. Every figure comes from the database. */
function body(db: DatabaseSync, claim: BuyerClaim): string {
  if (claim.verdict === "escalated") return "Thank you for your message. We are reviewing it and will reply.";
  const ref = claim.invoice_ref!;
  const due = formatRupees(balance(db, ref));
  if (claim.type !== "wrong_amount" && claim.verdict === "proven")
    return `We have received your payment on invoice ${ref}. The balance is now ${due}. Thank you.`;
  if (balance(db, ref) === 0) return `Invoice ${ref} has no balance due. Thank you.`;
  switch (`${claim.type}:${claim.verdict}`) {
    case "paid:open":
      return claim.utr
        ? `We cannot see reference ${claim.utr} for invoice ${ref} yet. We will check the next bank statement.`
        : `Please send the bank reference number (UTR) for your payment on invoice ${ref}.`;
    case "paid:contradicted":
      return `We could not match reference ${claim.utr} to invoice ${ref}. The balance is ${due}. Please check and send the correct reference.`;
    case "promise:open":
      return `Noted: ${formatRupees(claim.amount!)} on invoice ${ref} by ${claim.date}. Thank you.`;
    case "promise:contradicted": {
      const amount = formatRupees(claim.amount!);
      const late = latePayment(db, claim);
      return late
        ? `A payment of ${amount} arrived on ${late.date}, after the promised date of ${claim.date}. Please confirm that reference ${late.utr} is for invoice ${ref}.`
        : `We have no payment of ${amount} for invoice ${ref} by ${claim.date}. The balance is ${due}. Please let us know when it will be paid.`;
    }
    case "wrong_amount:proven":
      return `You are right. The balance on invoice ${ref} is ${due}.`;
    default:
      throw new Error(`No message for ${claim.type}:${claim.verdict}`);
  }
}

/**
 * Keeps one current draft per claim. A pending draft is replaced when its text is out of date, so approving the old
 * one fails. A decided message stays as it was, and gets a successor only if the verdict changes.
 */
export function draftMessages(db: DatabaseSync): void {
  for (const claim of all<BuyerClaim>(db, "SELECT claims.*, replies.buyer FROM claims JOIN replies ON replies.id = claims.reply_id ORDER BY claims.id")) {
    const [latest] = all<Message>(db, "SELECT * FROM messages WHERE claim_id = ? ORDER BY id DESC LIMIT 1", claim.id);
    const text = body(db, claim);
    if (latest?.verdict === claim.verdict && (latest.status !== "pending" || latest.body === text)) continue;
    db.prepare("DELETE FROM messages WHERE claim_id = ? AND status = 'pending'").run(claim.id);
    db.prepare("INSERT INTO messages (claim_id, verdict, body, status) VALUES (?, ?, ?, 'pending')").run(claim.id, claim.verdict, text);
  }
}

export function decideMessage(db: DatabaseSync, id: number, status: "sent" | "rejected"): void {
  const { changes } = db.prepare("UPDATE messages SET status = ? WHERE id = ? AND status = 'pending'").run(status, id);
  if (!changes) throw new Error("That draft was already decided or has been replaced. Nothing was approved. Check the current one.");
}
