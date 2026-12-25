import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { trace } from "@opentelemetry/api";
import { checkClaim, type ExtractedClaim } from "../lib/agent.ts";
import { all, balance, openDb, type Claim, type Message } from "../lib/db.ts";
import { resolveDate } from "../lib/dates.ts";
import { decideMessage } from "../lib/messages.ts";
import { parseRupees } from "../lib/money.ts";
import { handleReply, recordClaims } from "../lib/reply.ts";
import { seed } from "../lib/seed.ts";
import { importStatement } from "../lib/statement.ts";

const later = readFileSync("data/statement-2.csv", "utf8");

function fresh() {
  const db = openDb(":memory:");
  seed(db);
  return db;
}

function record(db: ReturnType<typeof fresh>, buyer: string, claim: Partial<ExtractedClaim>) {
  recordClaims(db, { buyer, text: "x", received: "2026-12-24" }, [
    { type: "paid", invoice_ref: null, quote: "x", utr: null, amount: null, date: null, ...claim },
  ]);
  return all<Claim>(db, "SELECT * FROM claims ORDER BY id DESC")[0]!;
}

const verdict = (db: ReturnType<typeof fresh>) => all<Claim>(db, "SELECT * FROM claims")[0]!.verdict;

test("a matching reference proves payment and clears the balance", () => {
  const db = fresh();
  assert.equal(record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" }).verdict, "proven");
  assert.equal(balance(db, "INV-101"), 0);
});

test("a reference cannot pay two invoices", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.equal(record(db, "Meenakshi Textiles", { invoice_ref: "INV-102", utr: "UTR7002" }).verdict, "contradicted");
});

test("another buyer's reference or a different amount is contradicted", () => {
  const db = fresh();
  assert.equal(record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7002" }).verdict, "contradicted");
  assert.equal(record(db, "Meenakshi Textiles", { invoice_ref: "INV-102", utr: "UTR7001" }).verdict, "contradicted");
});

test("an unseen reference stays open until a newer statement shows it", () => {
  const db = fresh();
  record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" });
  assert.equal(verdict(db), "open");
  importStatement(db, later, "2026-12-31");
  assert.equal(verdict(db), "proven");
  const [message, ...rest] = all<Message>(db, "SELECT * FROM messages");
  assert.equal(rest.length, 0);
  assert.match(message!.body, /balance is now ₹0/);
});

test("a promise is contradicted only once a statement covers its date", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: "INV-102", date: "2026-12-28" });
  assert.equal(verdict(db), "open");
  importStatement(db, later, "2026-12-31");
  assert.equal(verdict(db), "contradicted");
});

test("a promise is proven by a payment before its date", () => {
  const db = fresh();
  record(db, "Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-28" });
  importStatement(db, later, "2026-12-31");
  assert.equal(verdict(db), "proven");
  assert.equal(balance(db, "INV-301"), 0);
});

test("wrong amount is proven by recalculation, otherwise escalated", () => {
  const db = fresh();
  assert.equal(record(db, "Harbor Hardware", { type: "wrong_amount", invoice_ref: "INV-201", amount: 6_000_000 }).verdict, "proven");
  assert.equal(record(db, "Harbor Hardware", { type: "wrong_amount", invoice_ref: "INV-201", amount: 5_000_000 }).verdict, "escalated");
});

test("a message can be decided only once", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101" });
  decideMessage(db, 1, "sent");
  assert.throws(() => decideMessage(db, 1, "rejected"));
});

test("a stated amount is checked even when the reference is already matched", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.equal(record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002", amount: 4_000_000 }).verdict, "contradicted");
  assert.equal(record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002", amount: 4_280_000 }).verdict, "proven");
  assert.equal(balance(db, "INV-101"), 0);
});

test("a part payment proves only its own amount", () => {
  const db = fresh();
  assert.equal(record(db, "Nilgiri Foods", { invoice_ref: "INV-301", utr: "UTR7003", amount: 1_200_000 }).verdict, "proven");
  assert.equal(balance(db, "INV-301"), 1_535_000);
});

test("a promised payment above the balance goes to the owner", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: "INV-102", amount: 9_999_900, date: "2026-12-30" });
  importStatement(db, "date,utr,amount,payer\n2026-12-26,UTR8,99999,Meenakshi Textiles", "2026-12-31");
  assert.equal(verdict(db), "escalated");
  assert.equal(balance(db, "INV-102"), 1_850_000);
});

test("two payments that both fit a promise go to the owner", () => {
  const db = fresh();
  record(db, "Harbor Hardware", { type: "promise", invoice_ref: "INV-201", amount: 2_000_000, date: "2026-12-30" });
  importStatement(db, "date,utr,amount,payer\n2026-12-26,UTR8,20000,Harbor Hardware\n2026-12-27,UTR9,20000,Harbor Hardware", "2026-12-31");
  assert.equal(verdict(db), "escalated");
  assert.equal(balance(db, "INV-201"), 6_000_000);
});

test("one payment that fits promises on two invoices sends both to the owner", () => {
  const db = fresh();
  for (const ref of ["INV-101", "INV-102"]) record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: ref, amount: 1_000_000, date: "2026-12-30" });
  importStatement(db, "date,utr,amount,payer\n2026-12-26,UTR8,10000,Meenakshi Textiles", "2026-12-31");
  assert.deepEqual(all<Claim>(db, "SELECT * FROM claims").map((claim) => claim.verdict), ["escalated", "escalated"]);
});

test("a promise on a paid invoice goes to the owner", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.equal(record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: "INV-101", date: "2026-12-30" }).verdict, "escalated");
});

const bodies = (db: ReturnType<typeof fresh>) => all<Message>(db, "SELECT * FROM messages ORDER BY claim_id, id").map((message) => message.body);

test("pending drafts follow the balance and a replaced draft cannot be approved", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101" });
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002", amount: 4_000_000 });
  const [asked, mismatch] = all<Message>(db, "SELECT * FROM messages ORDER BY claim_id");
  decideMessage(db, asked!.id, "sent");
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.match(bodies(db)[0]!, /send the bank reference/); // decided, so untouched
  assert.equal(bodies(db)[1], "Invoice INV-101 has no balance due. Thank you.");
  assert.throws(() => decideMessage(db, mismatch!.id, "sent"));
});

test("a late payment is not described as missing", () => {
  const db = fresh();
  record(db, "Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-25" });
  importStatement(db, later, "2026-12-31");
  assert.equal(verdict(db), "contradicted");
  assert.match(bodies(db)[0]!, /₹27,350 arrived on 2026-12-26/);
});

test("importing the same statement again changes nothing", () => {
  const db = fresh();
  record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" });
  const state = () => JSON.stringify([all(db, "SELECT * FROM claims"), all(db, "SELECT * FROM messages"), all(db, "SELECT * FROM payments")]);
  importStatement(db, later, "2026-12-31");
  const before = state();
  importStatement(db, later, "2026-12-31");
  assert.equal(state(), before);
});

test("a claim on another buyer's invoice records nothing", () => {
  const db = fresh();
  assert.throws(() => record(db, "Harbor Hardware", { invoice_ref: "INV-101" }));
  assert.equal(all(db, "SELECT * FROM replies").length, 0);
});

test("a statement with a bad row changes nothing", () => {
  const db = fresh();
  assert.throws(() => importStatement(db, "date,utr,amount,payer\n2026-12-25,UTR9,1,A\n2026-12-25,UTR7002,1,A", "2026-12-31"));
  assert.equal(all(db, "SELECT * FROM payments").length, 3);
});

test("claims that are not in the reply are rejected", () => {
  const reply = { buyer: "Meenakshi Textiles", text: "Paid, UTR7002", received: "2026-12-24" };
  const input = { type: "paid" as const, invoice_ref: "INV-101", quote: "Paid, UTR7002", utr: "UTR7002", amount_text: null, date_text: null };
  assert.equal(checkClaim(input, reply, ["INV-101"]).utr, "UTR7002");
  assert.throws(() => checkClaim({ ...input, utr: "UTR9999" }, reply, ["INV-101"]));
  assert.throws(() => checkClaim({ ...input, amount_text: "42,800" }, reply, ["INV-101"]));
  assert.throws(() => checkClaim({ ...input, invoice_ref: "INV-201" }, reply, ["INV-101"]));
});

/** Stands in for Claude so the loop can be tested without a key. */
function scripted(...turns: { stop_reason: string; content: unknown[] }[]) {
  const client = { messages: { create: async () => turns.shift() } } as unknown as Anthropic;
  return { client, tracer: trace.getTracer("test") };
}
const call = (name: string, input: object) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: name, name, input }] });

test("the agent loop records a checked claim", async () => {
  const db = fresh();
  const agent = scripted(
    call("list_invoices", {}),
    call("record_claim", { type: "paid", invoice_ref: "INV-101", quote: "Paid, UTR7002", utr: "UTR7002", amount_text: null, date_text: null }),
    { stop_reason: "end_turn", content: [] },
  );
  await handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text: "Paid, UTR7002", received: "2026-12-24" });
  assert.equal(verdict(db), "proven");
});

test("an invented reference stops the run and records nothing", async () => {
  const db = fresh();
  const agent = scripted(call("list_invoices", {}), call("record_claim", { type: "paid", invoice_ref: "INV-101", quote: "Paid, UTR7002", utr: "UTR7002", amount_text: null, date_text: null }));
  await assert.rejects(handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24" }), /Not in the reply/);
  assert.equal(all(db, "SELECT * FROM replies").length, 0);
});

test("a claim recorded before the invoices were seen stops the run", async () => {
  const paid = { type: "paid", invoice_ref: "INV-101", quote: "Paid", utr: null, amount_text: null, date_text: null };
  const both = { stop_reason: "tool_use", content: [...call("list_invoices", {}).content, ...call("record_claim", paid).content] };
  for (const turn of [call("record_claim", paid), both])
    await assert.rejects(handleReply(scripted(turn), fresh, { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24" }), /before it had seen/);
  await assert.rejects(handleReply(scripted(call("mark_paid", {})), fresh, { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24" }), /unknown tool/);
});

test("one bad claim keeps the good claim in the same reply out", async () => {
  const db = fresh();
  const text = "Paid INV-101 with UTR7002. INV-102 will go on 29 Dec.";
  const agent = scripted(
    call("list_invoices", {}),
    call("record_claim", { type: "paid", invoice_ref: "INV-101", quote: "Paid INV-101 with UTR7002", utr: "UTR7002", amount_text: null, date_text: null }),
    call("record_claim", { type: "promise", invoice_ref: "INV-102", quote: "INV-102 will go on 30 Dec", utr: null, amount_text: null, date_text: "30 Dec" }),
  );
  await assert.rejects(handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text, received: "2026-12-24" }), /Not in the reply/);
  assert.equal(balance(db, "INV-101"), 4_280_000);
});

test("values must be whole words inside the claim's own quote", () => {
  const text = "Paid 42,800 for INV-101, UTR7002. INV-102 will go on 29 December.";
  const reply = { buyer: "Meenakshi Textiles", text, received: "2026-12-24" };
  const paid = { type: "paid" as const, invoice_ref: "INV-101", quote: "Paid 42,800 for INV-101, UTR7002", utr: "UTR7002", amount_text: "42,800", date_text: null };
  const check = (change: object) => checkClaim({ ...paid, ...change }, reply, ["INV-101", "INV-102"]);
  assert.equal(check({}).amount, 4_280_000);
  for (const amount_text of ["800", "42", "101", "2,800", " "]) assert.throws(() => check({ amount_text }), amount_text);
  for (const utr of ["UTR700", "7002", ""]) assert.throws(() => check({ utr }), utr);
  assert.throws(() => check({ date_text: "29 December" }), /quoted words/);
  assert.throws(() => check({ quote: text, date_text: "29 Dec" }), /quoted words/);
});

test("money accepts real grouping only", () => {
  for (const [text, paise] of [["₹42,800.01", 4_280_001], ["Rs 1,50,000", 15_000_000], ["150,000", 15_000_000], ["40000/-", 4_000_000]] as const)
    assert.equal(parseRupees(text), paise);
  for (const text of ["4,2,8", "42,80", "42.801", "1e5", "-5", "", "42 800", "99999999999999999"]) assert.throws(() => parseRupees(text), text);
});

test("promise dates are worked out from the buyer's words", () => {
  const cases = [
    ["tomorrow", "2026-12-25"], ["Friday", "2026-12-25"], ["on Wed", "2026-12-30"], ["30 Dec", "2026-12-30"], ["by 31st December", "2026-12-31"],
    ["Jan 5", "2027-01-05"], ["5 January 2027", "2027-01-05"], ["2026-12-30", "2026-12-30"], ["today", "2026-12-24"],
    ["soon", null], ["Thursday", null], ["next Friday", null], ["soon, maybe Friday", null], ["30 Feb", null], ["1 June", null], ["20 Dec 2026", null], ["two weeks", null],
  ] as const;
  for (const [text, date] of cases) assert.equal(resolveDate(text, "2026-12-24"), date, text);
});

test("a statement is refused with its line number and without its contents", () => {
  const bad = (rows: string, through = "2026-12-31") => {
    const db = fresh();
    try {
      importStatement(db, "date,utr,amount,payer" + rows, through);
    } catch (error) {
      assert.equal(all<{ through: string }>(db, "SELECT through FROM coverage")[0]!.through, "2026-12-24");
      return (error as Error).message;
    }
    throw new Error("accepted");
  };
  const good = "\n2026-12-25,UTR9,100,Secret Buyer";
  assert.match(bad(good + "\n2026-02-31,UTRX,100,Secret Buyer"), /^Line 3: the date/);
  assert.match(bad(good + "\n2026-12-25,UTRX,0,Secret Buyer"), /^Line 3: the amount is zero/);
  assert.match(bad(good + '\n2026-12-25,UTRX,1e3,Secret Buyer'), /^Line 3: the amount must/);
  assert.match(bad(good + "\n2026-12-20,UTR7002,1,Meenakshi Textiles"), /^Line 3: this reference/);
  assert.match(bad(""), /no payments/);
  assert.match(bad(good, "2026-12-32"), /complete up to/);
  assert.match(bad("\n2026-12-20,UTR9,100,A", "2026-12-23"), /already cover/);
  assert.doesNotMatch(bad("\n2026-12-25,UTR9,Secret Buyer"), /Secret|UTR9/);
});
