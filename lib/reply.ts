import type Anthropic from "@anthropic-ai/sdk";
import type { DatabaseSync } from "node:sqlite";
import { extractClaims, type ExtractedClaim, type Reply } from "./agent.ts";
import { balance, one, transaction } from "./db.ts";
import { draftMessages } from "./messages.ts";
import { settle } from "./settle.ts";

export function recordClaims(db: DatabaseSync, reply: Reply, claims: ExtractedClaim[]): void {
  transaction(db, () => {
    const { id } = one<{ id: number }>(db, "INSERT INTO replies (buyer, text, received) VALUES (?, ?, ?) RETURNING id", reply.buyer, reply.text, reply.received);
    for (const claim of claims) {
      if (claim.invoice_ref !== null) one(db, "SELECT ref FROM invoices WHERE ref = ? AND buyer = ?", claim.invoice_ref, reply.buyer);
      const due = claim.type === "promise" ? balance(db, claim.invoice_ref!) : null;
      // A promise with no figure is a promise to pay the balance owed when it is recorded.
      const amount = claim.amount ?? due;
      const [verdict, reason] = due === 0 ? ["escalated", "The invoice had no balance due when this was promised."] : ["open", ""];
      db.prepare(
        "INSERT INTO claims (reply_id, invoice_ref, type, quote, utr, amount, date, verdict, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(id, claim.invoice_ref, claim.type, claim.quote, claim.utr, amount, claim.date, verdict, reason);
    }
    settle(db);
    draftMessages(db);
  });
}

export async function handleReply(client: Anthropic, db: DatabaseSync, reply: Reply): Promise<void> {
  recordClaims(db, reply, await extractClaims(client, db, reply));
}
