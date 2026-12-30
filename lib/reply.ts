import { extractClaims, inSpan, type Agent, type ExtractedClaim, type Reply } from "./agent.ts";
import { all, balance, one, transaction, type Claim, type Db, type Message, type Verdict } from "./db.ts";
import { addStep } from "./history.ts";
import type { Screenshot } from "./image.ts";
import { draftMessages } from "./messages.ts";
import { settle } from "./settle.ts";
import { unreadReplies } from "./view.ts";
import { FIRST_STEP, VERDICT_STEP } from "./words.ts";

/** A reply is saved before Claude reads it. Until its claims are saved, all at once, it counts as unread. */
const UNREAD = "NOT EXISTS (SELECT 1 FROM claims WHERE reply_id = replies.id)";

/** Saves a reply and returns its id. One that was stopped halfway is used again, and one already read is refused, so one message never becomes two sets of claims. */
function keepReply(db: Db, { buyer, text, received, screenshot }: Reply): number {
  const data = screenshot?.data ?? null;
  const [known] = all<{ id: number; unread: number }>(db, `SELECT id, ${UNREAD} AS unread FROM replies WHERE buyer = ? AND text = ? AND received = ? AND screenshot_data IS ?`, buyer, text, received, data);
  if (known && !known.unread) throw new Error("This reply is already in the ledger: same buyer, words and date.");
  return known?.id ?? one<{ id: number }>(db, "INSERT INTO replies (buyer, text, received, screenshot_type, screenshot_data) VALUES (?, ?, ?, ?, ?) RETURNING id", buyer, text, received, screenshot?.type ?? null, data).id;
}

export function recordClaims(db: Db, reply: Reply, claims: ExtractedClaim[]): void {
  transaction(db, () => {
    const id = keepReply(db, reply);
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

/** Records the claims and shows in the trace what became of each: its verdict, the reason and the drafted reply. */
export function settleClaims({ tracer }: Pick<Agent, "tracer">, db: Db, reply: Reply, claims: ExtractedClaim[]): Promise<void> {
  return inSpan(tracer, "settle_and_draft", "CHAIN", JSON.stringify(claims), (span) => {
    recordClaims(db, reply, claims);
    const settled = all<Pick<Claim, "type" | "invoice_ref" | "verdict" | "reason"> & { draft: Message["body"] }>(
      db,
      `SELECT type, invoice_ref, claims.verdict, reason, (SELECT body FROM messages WHERE claim_id = claims.id ORDER BY id DESC LIMIT 1) AS draft
        FROM claims WHERE reply_id = (SELECT MAX(id) FROM replies WHERE buyer = ? AND text = ? AND received = ?) ORDER BY id`,
      reply.buyer, reply.text, reply.received,
    );
    span.setAttribute("output.value", JSON.stringify(settled));
  });
}

/** False once the owner removed a reply. Its words are compared too, because a newer reply can get the same number. */
function stillThere(db: Db, id: number, { buyer, text, received }: Reply): boolean {
  return all(db, "SELECT 1 FROM replies WHERE id = ? AND buyer = ? AND text = ? AND received = ?", id, buyer, text, received).length > 0;
}

/** Reads a new reply. If the app stops before the end, the saved reply is finished later. If the reading itself fails, nothing is kept. */
export async function handleReply(agent: Agent, open: () => Db, reply: Reply): Promise<void> {
  const store = open();
  let id = 0;
  transaction(store, () => {
    id = keepReply(store, reply);
  });
  try {
    await inSpan(agent.tracer, "handle_reply", "CHAIN", reply.text, async () => {
      const claims = await extractClaims(agent, store, reply);
      // A new connection, because a hosted database drops one that is idle while Claude works.
      const later = open();
      if (!stillThere(later, id, reply)) throw new Error("This reply was removed while it was being read. Nothing was recorded.");
      await settleClaims(agent, later, reply, claims);
    });
  } catch (error) {
    const later = open();
    if (stillThere(later, id, reply)) later.prepare(`DELETE FROM replies WHERE id = ? AND ${UNREAD}`).run(id);
    throw error;
  }
}

type SavedReply = { buyer: string; text: string; received: string; screenshot_type: Screenshot["type"] | null; screenshot_data: string | null };

/** Reads a saved reply from the start. Nothing else was saved before it stopped, so nothing can happen twice. A failure keeps the reply. */
export async function readAgain(agent: Agent, open: () => Db, id: number): Promise<void> {
  const find = (db: Db) => all<SavedReply>(db, `SELECT * FROM replies WHERE id = ? AND ${UNREAD}`, id)[0];
  const store = open();
  const saved = find(store);
  if (!saved) return;
  const { buyer, text, received, screenshot_type: type, screenshot_data: data } = saved;
  const reply: Reply = { buyer, text, received, screenshot: type && data ? { type, data } : null };
  await inSpan(agent.tracer, "finish_stopped_reply", "CHAIN", text, async () => {
    const claims = await extractClaims(agent, store, reply);
    // Someone else may have finished or removed it in the meantime.
    const later = open();
    if (find(later) && stillThere(later, id, reply)) await settleClaims(agent, later, reply, claims);
  });
}

/** Finishes every reply that was stopped halfway. Returns what went wrong, because one bad reply must not hold up the next. */
export async function finishUnread(agent: Agent, open: () => Db): Promise<string[]> {
  const failures: string[] = [];
  for (const { id } of unreadReplies(open())) {
    try {
      await readAgain(agent, open, id);
    } catch (error) {
      failures.push(`Reply ${id}: ${error instanceof Error ? error.message : error}`);
    }
  }
  return failures;
}

export function removeUnread(db: Db, id: number): void {
  const { changes } = db.prepare(`DELETE FROM replies WHERE id = ? AND ${UNREAD}`).run(id);
  if (!changes) throw new Error("That reply has already been read or removed.");
}
