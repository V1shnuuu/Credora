import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { ExtractedClaim } from "../lib/agent.ts";
import { all, balance, openDb, type Claim, type ClaimType, type Invoice, type Message } from "../lib/db.ts";
import { recordClaims } from "../lib/reply.ts";
import { seed } from "../lib/seed.ts";
import { importStatement } from "../lib/statement.ts";

type Case = { name: string; buyer: string; text: string; expect: { type: ClaimType; invoice: string | null; verdict: string }[] };
type Fields = { utr: string | null; rupees: number | null; date: string | null };

const cases: Case[] = JSON.parse(readFileSync("data/replies.json", "utf8"));
const fields: Record<string, Fields[]> = JSON.parse(readFileSync("data/expected-fields.json", "utf8"));
const BANK = { date: "Date", description: "Description", amount: "Amount received" };
const later = readFileSync("data/statement-2.csv", "utf8");

/** The claims a correct extraction would give, so these tests need no model. */
const scripted = (item: Case): ExtractedClaim[] =>
  item.expect.map((claim, index) => {
    const field = fields[item.name]?.[index] ?? { utr: null, rupees: null, date: null };
    return { type: claim.type, source: "text", invoice_ref: claim.invoice, quote: item.text, utr: field.utr, amount: field.rupees === null ? null : field.rupees * 100, date: field.date };
  });

/** What the open claims become once statement two covers 31 December. */
const AFTER: Record<string, string> = {
  "early claim": "proven",
  "early claim, other buyer": "proven",
  "promise with date": "contradicted",
  "promise relative day": "contradicted",
  "part promise": "contradicted",
  "promise tomorrow": "contradicted",
  "two claims": "contradicted",
  "hinglish promise": "proven",
};

function checkLedger(db: ReturnType<typeof openDb>, claimCount: number, label: string) {
  for (const { ref } of all<Invoice>(db, "SELECT * FROM invoices")) assert.ok(balance(db, ref) >= 0, `${label}: negative balance on ${ref}`);
  const pending = all<Message>(db, "SELECT * FROM messages");
  assert.equal(pending.length, claimCount, `${label}: one draft per claim`);
  assert.equal(new Set(pending.map((message) => message.claim_id)).size, claimCount, label);
  const claims = all<Claim>(db, "SELECT * FROM claims");
  for (const message of pending) {
    const ref = claims.find((claim) => claim.id === message.claim_id)!.invoice_ref;
    if (ref && balance(db, ref) === 0) assert.doesNotMatch(message.body, /Please|balance is ₹/, `${label}: asks for money that is not owed`);
  }
}

test("every ordered pair of replies keeps the ledger correct", () => {
  for (const first of cases) {
    for (const second of cases) {
      if (second === first) continue; // The same reply twice is refused, which has its own test.
      const label = `${first.name} -> ${second.name}`;
      const db = openDb(":memory:");
      seed(db);
      for (const item of [first, second]) recordClaims(db, { buyer: item.buyer, text: item.text, received: "2026-12-24", screenshot: null }, scripted(item));

      const expected = [...first.expect, ...second.expect].map((claim) => claim.verdict);
      const verdicts = () => all<Claim>(db, "SELECT * FROM claims ORDER BY id").map((claim) => claim.verdict as string);
      assert.deepEqual(verdicts(), expected, label);
      checkLedger(db, expected.length, label);
      const paid = [first, second].some((item) => item.expect.some((claim) => claim.type === "paid" && claim.verdict === "proven"));
      const allocated = () => all<{ found: string }>(db, "SELECT description || ':' || invoice_ref AS found FROM allocations JOIN payments ON payments.id = payment_id").map(({ found }) => found);
      assert.deepEqual(allocated(), paid ? ["NEFT UTR7002 MEENAKSHI TEXTILES:INV-101"] : [], label);

      importStatement(db, later, BANK, "2026-12-31");
      const after = [first, second].flatMap((item) => item.expect.map((claim) => (claim.verdict === "open" ? (AFTER[item.name] ?? "open") : claim.verdict)));
      assert.deepEqual(verdicts(), after, `${label}, after statement two`);
      checkLedger(db, expected.length, `${label}, after statement two`);
      db.close(); // The database library can crash Node as it exits when connections were left open.
    }
  }
});
