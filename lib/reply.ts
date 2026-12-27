import { extractClaims, type Agent, type ExtractedClaim, type Reply } from "./agent.ts";
import { all, balance, one, transaction, type Db, type Verdict } from "./db.ts";
import { addStep } from "./history.ts";
import { draftMessages } from "./messages.ts";
import { settle } from "./settle.ts";
import { FIRST_STEP, VERDICT_STEP } from "./words.ts";

/** Refuses a reply that is already recorded, so one message never becomes two sets of claims. */
function refuseRepeat(db: Db, { buyer, text, received, screenshot }: Reply): void {
  const known = all(db, "SELECT 1 FROM replies WHERE buyer = ? AND text = ? AND received = ? AND screenshot_data IS ?", buyer, text, received, screenshot?.data ?? null);
  if (known.length) throw new Error("This reply is already in the ledger: same buyer, words and date.");
}

export function recordClaims(db: Db, reply: Reply, claims: ExtractedClaim[]): void {
  transaction(db, () => {
    refuseRepeat(db, reply);
    const { id } = one<{ id: number }>(db, "INSERT INTO replies (buyer, text, received, screenshot_type, screenshot_data) VALUES (?, ?, ?, ?, ?) RETURNING id", reply.buyer, reply.text, reply.received, reply.screenshot?.type ?? null, reply.screenshot?.data ?? null);
    for (const claim of claims) {
      if (claim.invoice_ref !== null) one(db, "SELECT ref FROM invoices WHERE ref = ? AND buyer = ?", claim.invoice_ref, reply.buyer);
      const due = claim.type === "promise" ? balance(db, claim.invoice_ref!) : null;
      // A promise with no figure is a promise to pay the balance owed when it is recorded.
      const amount = claim.amount ?? due;
      const [verdict, reason]: [Verdict, string] = due === 0 ? ["escalated", "The invoice had no balance due when this was promised."] : ["open", ""];
      const { id: claimId } = one<{ id: number }>(
        db,
        "INSERT INTO claims (reply_id, invoice_ref, type, source, quote, utr, amount, date, verdict, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
        id, claim.invoice_ref, claim.type, claim.source, claim.quote, claim.utr, amount, claim.date, verdict, reason,
      );
      addStep(db, claimId, reply.received, FIRST_STEP[claim.type]);
      if (verdict === "escalated") addStep(db, claimId, reply.received, VERDICT_STEP.escalated, "escalated");
    }
    settle(db, reply.received);
    draftMessages(db);
  });
}

/** Saves through a new connection, because a hosted database drops one that is idle while Claude works. */
export async function handleReply(agent: Agent, open: () => Db, reply: Reply): Promise<void> {
  const store = open();
  // Checked here too, before paying for Claude.
  refuseRepeat(store, reply);
  const claims = await extractClaims(agent, store, reply);
  recordClaims(open(), reply, claims);
}
