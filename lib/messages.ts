import { formatDay, today } from "./dates.ts";
import { all, one, transaction, type Claim, type Db, type Message, type Verdict } from "./db.ts";
import { addStep } from "./history.ts";
import { formatRupees } from "./money.ts";
import { latePayment } from "./settle.ts";

/** A claim with its buyer, the invoice's current balance and the newest message, read in one query. */
type DraftClaim = Claim & {
  buyer: string;
  balance: number | null;
  message_verdict: Verdict | null;
  message_status: Message["status"] | null;
  message_body: string | null;
};

const DRAFT_CLAIMS = `SELECT claims.*, replies.buyer,
  latest.verdict AS message_verdict, latest.status AS message_status, latest.body AS message_body,
  total - credit - (SELECT COALESCE(SUM(amount), 0) FROM allocations WHERE allocations.invoice_ref = invoices.ref) AS balance
  FROM claims JOIN replies ON replies.id = claims.reply_id
  LEFT JOIN invoices ON invoices.ref = claims.invoice_ref
  LEFT JOIN messages AS latest ON latest.id = (SELECT MAX(id) FROM messages WHERE claim_id = claims.id)
  ORDER BY claims.id`;

/** The one message that fits a claim's verdict and the invoice's current balance. Every figure comes from the database. */
function body(db: Db, claim: DraftClaim): string {
  if (claim.verdict === "escalated") return "Thank you for your message. We are reviewing it and will reply.";
  const ref = claim.invoice_ref!;
  const due = formatRupees(claim.balance!);
  if (claim.type !== "wrong_amount" && claim.verdict === "proven")
    return `We have received your payment on invoice ${ref}. The balance is now ${due}. Thank you.`;
  if (claim.balance === 0) return `Invoice ${ref} has no balance due. Thank you.`;
  switch (`${claim.type}:${claim.verdict}`) {
    case "paid:open":
      if (claim.payment_id !== null) return `We can see part of your payment on invoice ${ref}. We will check the next bank statement for the rest.`;
      return claim.utr
        ? `We cannot see reference ${claim.utr} for invoice ${ref} yet. We will check the next bank statement.`
        : `Please send the bank reference number (UTR) for your payment on invoice ${ref}.`;
    case "paid:contradicted":
      return `We could not match reference ${claim.utr} to invoice ${ref}. The balance is ${due}. Please check and send the correct reference.`;
    case "promise:open":
      return `Noted: ${formatRupees(claim.amount!)} on invoice ${ref} by ${formatDay(claim.date!)}. Thank you.`;
    case "promise:contradicted": {
      const amount = formatRupees(claim.amount!);
      const late = latePayment(db, claim);
      return late
        ? `A payment of ${amount} arrived on ${formatDay(late.date)}, after the promised date of ${formatDay(claim.date!)}. Please confirm that it is for invoice ${ref}.`
        : `We have no payment of ${amount} for invoice ${ref} by ${formatDay(claim.date!)}. The balance is ${due}. Please let us know when it will be paid.`;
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
export function draftMessages(db: Db): void {
  for (const claim of all<DraftClaim>(db, DRAFT_CLAIMS)) {
    const sameVerdict = claim.message_verdict === claim.verdict;
    if (sameVerdict && claim.message_status !== "pending") continue;
    const text = body(db, claim);
    if (sameVerdict && claim.message_body === text) continue;
    db.prepare("DELETE FROM messages WHERE claim_id = ? AND status = 'pending'").run(claim.id);
    db.prepare("INSERT INTO messages (claim_id, verdict, body, status) VALUES (?, ?, ?, 'pending')").run(claim.id, claim.verdict, text);
  }
}

export function decideMessage(db: Db, id: number, status: "approved" | "rejected"): void {
  transaction(db, () => {
    const { changes } = db.prepare("UPDATE messages SET status = ? WHERE id = ? AND status = 'pending'").run(status, id);
    if (!changes) throw new Error("That draft was already decided or has been replaced. Nothing was approved. Check the current one.");
    const { claim_id } = one<Message>(db, "SELECT * FROM messages WHERE id = ?", id);
    addStep(db, claim_id, today(), `You ${status} the reply`);
  });
}
