import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { trace } from "@opentelemetry/api";
import { checkClaim, type ExtractedClaim } from "../lib/agent.ts";
import { all, balance, openDb, type Claim, type Db, type Message } from "../lib/db.ts";
import { resolveDate } from "../lib/dates.ts";
import { readScreenshot } from "../lib/image.ts";
import { decideMessage } from "../lib/messages.ts";
import { parseRupees } from "../lib/money.ts";
import { finishUnread, handleReply, readAgain, recordClaims, removeUnread } from "../lib/reply.ts";
import { history } from "../lib/history.ts";
import { addInvoice, editInvoice } from "../lib/invoice.ts";
import { acceptPayment, undoMatch } from "../lib/settle.ts";
import { seed } from "../lib/seed.ts";
import { importStatement } from "../lib/statement.ts";
import { practise } from "../lib/practice.ts";
import { buyerRecord, claimDetail, unreadReplies } from "../lib/view.ts";

const later = readFileSync("data/statement-2.csv", "utf8");
const BANK = { date: "Date", description: "Description", amount: "Amount received" };
const PLAIN = { date: "date", description: "description", amount: "amount" };

const opened: Db[] = [];
function fresh() {
  const db = openDb(":memory:");
  opened.push(db);
  seed(db);
  return db;
}
// The database library can crash Node as it exits when connections were left open.
after(() => opened.forEach((db) => db.close()));

let replies = 0;
function record(db: ReturnType<typeof fresh>, buyer: string, claim: Partial<ExtractedClaim>) {
  recordClaims(db, { buyer, text: `reply ${replies++}`, received: "2026-12-24", screenshot: null }, [
    { type: "paid", source: "text", invoice_ref: null, quote: "x", utr: null, amount: null, date: null, ...claim },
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
  importStatement(db, later, BANK, "2026-12-31");
  assert.equal(verdict(db), "proven");
  const [message, ...rest] = all<Message>(db, "SELECT * FROM messages");
  assert.equal(rest.length, 0);
  assert.match(message!.body, /balance is now ₹0/);
});

test("a promise is contradicted only once a statement covers its date", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: "INV-102", date: "2026-12-28" });
  assert.equal(verdict(db), "open");
  importStatement(db, later, BANK, "2026-12-31");
  assert.equal(verdict(db), "contradicted");
});

test("a promise is proven by a payment before its date", () => {
  const db = fresh();
  record(db, "Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-28" });
  importStatement(db, later, BANK, "2026-12-31");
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
  decideMessage(db, 1, "approved");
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
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Meenakshi Textiles,99999", PLAIN, "2026-12-31");
  assert.equal(verdict(db), "escalated");
  assert.equal(balance(db, "INV-102"), 1_850_000);
});

test("two payments that both fit a promise go to the owner", () => {
  const db = fresh();
  record(db, "Harbor Hardware", { type: "promise", invoice_ref: "INV-201", amount: 2_000_000, date: "2026-12-30" });
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Harbor Hardware,20000\n2026-12-27,UTR9 Harbor Hardware,20000", PLAIN, "2026-12-31");
  assert.equal(verdict(db), "escalated");
  assert.equal(balance(db, "INV-201"), 6_000_000);
});

test("one payment that fits promises on two invoices sends both to the owner", () => {
  const db = fresh();
  for (const ref of ["INV-101", "INV-102"]) record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: ref, amount: 1_000_000, date: "2026-12-30" });
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Meenakshi Textiles,10000", PLAIN, "2026-12-31");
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
  decideMessage(db, asked!.id, "approved");
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.match(bodies(db)[0]!, /send the bank reference/); // decided, so untouched
  assert.equal(bodies(db)[1], "Invoice INV-101 has no balance due. Thank you.");
  assert.throws(() => decideMessage(db, mismatch!.id, "approved"));
});

test("a late payment is not described as missing", () => {
  const db = fresh();
  record(db, "Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-25" });
  importStatement(db, later, BANK, "2026-12-31");
  assert.equal(verdict(db), "contradicted");
  assert.match(bodies(db)[0]!, /₹27,350 arrived on 26 Dec 2026/);
});

test("importing the same statement again changes nothing", () => {
  const db = fresh();
  record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" });
  const state = () => JSON.stringify([all(db, "SELECT * FROM claims"), all(db, "SELECT * FROM messages"), all(db, "SELECT * FROM payments")]);
  importStatement(db, later, BANK, "2026-12-31");
  const before = state();
  importStatement(db, later, BANK, "2026-12-31");
  assert.equal(state(), before);
});

test("a claim on another buyer's invoice records nothing", () => {
  const db = fresh();
  assert.throws(() => record(db, "Harbor Hardware", { invoice_ref: "INV-101" }));
  assert.equal(all(db, "SELECT * FROM replies").length, 0);
});

test("a statement with a bad row changes nothing", () => {
  const db = fresh();
  assert.throws(() => importStatement(db, "date,description,amount\n2026-12-25,UTR9 A,1\n2026-02-31,UTR8 A,1", PLAIN, "2026-12-31"));
  assert.equal(all(db, "SELECT * FROM payments").length, 3);
});

test("claims that are not in the reply are rejected", () => {
  const reply = { buyer: "Meenakshi Textiles", text: "Paid, UTR7002", received: "2026-12-24", screenshot: null };
  const input = { type: "paid" as const, source: "text" as const, invoice_ref: "INV-101", quote: "Paid, UTR7002", utr: "UTR7002", amount_text: null, date_text: null };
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
    call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "Paid INV-101, UTR7002", utr: "UTR7002", amount_text: null, date_text: null }),
    { stop_reason: "end_turn", content: [] },
  );
  await handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text: "Paid INV-101, UTR7002", received: "2026-12-24", screenshot: null });
  assert.equal(verdict(db), "proven");
});

test("an invented reference stops the run and records nothing", async () => {
  const db = fresh();
  const agent = scripted(call("list_invoices", {}), call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "Paid, UTR7002", utr: "UTR7002", amount_text: null, date_text: null }));
  await assert.rejects(handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24", screenshot: null }), /Not in the reply/);
  assert.equal(all(db, "SELECT * FROM replies").length, 0);
});

test("a claim recorded before the invoices were seen stops the run", async () => {
  const paid = { type: "paid", source: "text", invoice_ref: "INV-101", quote: "Paid", utr: null, amount_text: null, date_text: null };
  const both = { stop_reason: "tool_use", content: [...call("list_invoices", {}).content, ...call("record_claim", paid).content] };
  for (const turn of [call("record_claim", paid), both])
    await assert.rejects(handleReply(scripted(turn), fresh, { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24", screenshot: null }), /before it had seen/);
  await assert.rejects(handleReply(scripted(call("mark_paid", {})), fresh, { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24", screenshot: null }), /unknown tool/);
});

test("one bad claim keeps the good claim in the same reply out", async () => {
  const db = fresh();
  const text = "Paid INV-101 with UTR7002. INV-102 will go on 29 Dec.";
  const agent = scripted(
    call("list_invoices", {}),
    call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "Paid INV-101 with UTR7002", utr: "UTR7002", amount_text: null, date_text: null }),
    call("record_claim", { type: "promise", source: "text", invoice_ref: "INV-102", quote: "INV-102 will go on 30 Dec", utr: null, amount_text: null, date_text: "30 Dec" }),
  );
  await assert.rejects(handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text, received: "2026-12-24", screenshot: null }), /Not in the reply/);
  assert.equal(balance(db, "INV-101"), 4_280_000);
});

test("values must be whole words inside the claim's own quote", () => {
  const text = "Paid 42,800 for INV-101, UTR7002. INV-102 will go on 29 December.";
  const reply = { buyer: "Meenakshi Textiles", text, received: "2026-12-24", screenshot: null };
  const paid = { type: "paid" as const, source: "text" as const, invoice_ref: "INV-101", quote: "Paid 42,800 for INV-101, UTR7002", utr: "UTR7002", amount_text: "42,800", date_text: null };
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

test("a statement is refused with its row number and without its contents", () => {
  const bad = (rows: string, through = "2026-12-31", columns = PLAIN) => {
    const db = fresh();
    try {
      importStatement(db, "date,description,amount" + rows, columns, through);
    } catch (error) {
      assert.equal(all<{ through: string }>(db, "SELECT through FROM coverage")[0]!.through, "2026-12-24");
      return (error as Error).message;
    }
    throw new Error("accepted");
  };
  const good = "\n2026-12-25,UTR9 Secret Buyer,100";
  assert.match(bad(good + "\n2026-02-31,UTRX Secret Buyer,100"), /^Row 3: the date is not/);
  assert.match(bad(good + "\n2026-12-25,UTRX Secret Buyer,1e3"), /^Row 3: the amount/);
  assert.match(bad(good + "\n2026-12-25,UTRX Secret Buyer"), /^Row 3: has 2 columns/);
  assert.match(bad(good + "\n2027-01-01,UTRX Secret Buyer,1"), /^Row 3: the date is after/);
  assert.match(bad(""), /no money received/);
  assert.match(bad("\n2026-12-25,UTR9 Secret Buyer,"), /no money received/);
  assert.match(bad(good, "2026-12-32"), /complete up to/);
  assert.match(bad(good, "2026-12-23"), /already cover/);
  assert.match(bad(good, "2026-12-31", { ...PLAIN, amount: "credit" }), /no column called "credit"/);
  assert.doesNotMatch(bad(good + "\n2026-12-25,UTRX Secret Buyer,oops"), /Secret|UTRX|oops/);
});

test("a bank's own layout is read by the columns the owner chose", () => {
  const db = fresh();
  const csv = [
    '"Txn Date","Value Date","Narration","Withdrawal","Deposit","Balance"',
    '26/12/2026,26/12/2026,"NEFT DR-RENT, DECEMBER",15000.00,,"1,00,000.00"',
    '28-Dec-2026,28/12/2026,"NEFT CR-UTR7005-HARBOR  HARDWARE-INV201",,"60,000.00","1,60,000.00"',
    '28-12-26,28/12/2026,CASH DEPOSIT,,500.00,"1,60,500.00"',
    '28-12-26,28/12/2026,CASH DEPOSIT,,500.00,"1,61,000.00"',
  ].join("\r\n");
  const columns = { date: "Txn Date", description: "Narration", amount: "Deposit" };
  record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" });
  importStatement(db, csv, columns, "2026-12-31");
  assert.equal(verdict(db), "proven");
  assert.equal(all(db, "SELECT * FROM payments").length, 6);
  importStatement(db, csv, columns, "2026-12-31");
  assert.equal(all(db, "SELECT * FROM payments").length, 6);
});

test("a payment slightly short goes to the owner as possible TDS, and can be accepted", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Harbor Hardware,58800", PLAIN, "2026-12-26");
  const claim = record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8" });
  assert.equal(claim.verdict, "escalated");
  assert.match(claim.reason, /₹1,200 \(2%\) short.*TDS/);
  assert.equal(balance(db, "INV-201"), 6_000_000);
  acceptPayment(db, claim.id);
  assert.equal(verdict(db), "proven");
  assert.equal(balance(db, "INV-201"), 120_000);
  assert.throws(() => acceptPayment(db, claim.id), /no payment to accept/);
});

test("a payment more than 10% short is still contradicted", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Harbor Hardware,53999", PLAIN, "2026-12-26");
  assert.equal(record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8" }).verdict, "contradicted");
});

const both = (amounts: (number | null)[] = [null, null]): ExtractedClaim[] =>
  ["INV-101", "INV-102"].map((invoice_ref, at) => ({ type: "paid", source: "text", invoice_ref, quote: "x", utr: "UTR8", amount: amounts[at]!, date: null }));

test("one transfer proves two invoices only when it equals both balances", () => {
  const send = (rupees: number, claims: ExtractedClaim[]) => {
    const db = fresh();
    importStatement(db, `date,description,amount\n2026-12-26,UTR8 Meenakshi Textiles,${rupees}`, PLAIN, "2026-12-26");
    recordClaims(db, { buyer: "Meenakshi Textiles", text: "both", received: "2026-12-26", screenshot: null }, claims);
    return [...all<Claim>(db, "SELECT * FROM claims").map((claim) => claim.verdict), balance(db, "INV-101"), balance(db, "INV-102")];
  };
  assert.deepEqual(send(61_300, both()), ["proven", "proven", 0, 0]);
  assert.deepEqual(send(61_300, both([4_280_000, 1_850_000])), ["proven", "proven", 0, 0]);
  assert.deepEqual(send(61_300, both([6_130_000, 6_130_000])), ["proven", "proven", 0, 0]);
  assert.deepEqual(send(60_000, both()), ["escalated", "escalated", 4_280_000, 1_850_000]);
  assert.deepEqual(send(42_800, both()), ["escalated", "escalated", 4_280_000, 1_850_000]);
});

test("undoing a match frees the whole payment and tells the owner", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Meenakshi Textiles,61300", PLAIN, "2026-12-26");
  recordClaims(db, { buyer: "Meenakshi Textiles", text: "both", received: "2026-12-26", screenshot: null }, both());
  const [first] = all<Claim>(db, "SELECT * FROM claims");
  decideMessage(db, 1, "approved");
  undoMatch(db, first!.id);
  assert.deepEqual(all<Claim>(db, "SELECT * FROM claims").map((claim) => claim.verdict), ["escalated", "escalated"]);
  assert.equal(balance(db, "INV-101") + balance(db, "INV-102"), 6_130_000);
  assert.equal(all<Message>(db, "SELECT * FROM messages WHERE claim_id = 1 ORDER BY id").map((message) => message.status).join(), "approved,pending");
  assert.throws(() => undoMatch(db, first!.id), /no match to undo/);
});

test("a bank description that names nobody goes to the owner, who can accept it", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 HARBR HDW,60000", PLAIN, "2026-12-26");
  const paid = record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8" });
  assert.equal(paid.verdict, "escalated");
  const promise = record(db, "Harbor Hardware", { type: "promise", invoice_ref: "INV-201", date: "2026-12-26" });
  assert.match(promise.reason, /does not name Harbor Hardware/);
  acceptPayment(db, paid.id);
  assert.throws(() => acceptPayment(db, promise.id), /since been matched/);
  assert.equal(balance(db, "INV-201"), 0);
});

test("a reference found in two payments goes to the owner", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Harbor Hardware,60000\n2026-12-27,REVERSAL UTR8,60000", PLAIN, "2026-12-27");
  assert.equal(record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8" }).verdict, "escalated");
});

test("the same reply is refused, before Claude is called and when it is saved", async () => {
  const db = fresh();
  const reply = { buyer: "Harbor Hardware", text: "Hello", received: "2026-12-24", screenshot: null };
  const other: ExtractedClaim = { type: "other", source: "text", invoice_ref: null, quote: "Hello", utr: null, amount: null, date: null };
  recordClaims(db, reply, [other]);
  assert.throws(() => recordClaims(db, reply, [other]), /already in the ledger/);
  await assert.rejects(handleReply(scripted(), () => db, reply), /already in the ledger/);
  recordClaims(db, { ...reply, received: "2026-12-25" }, [other]);
  assert.equal(all(db, "SELECT * FROM replies").length, 2);
});

test("an invoice can be added and then paid by a new buyer", () => {
  const db = fresh();
  const invoice = { ref: "gst/26-7", buyer: "Kaveri  Stores", total: "1,18,000", credit: "0", due: "2026-12-20" };
  importStatement(db, "date,description,amount\n2026-12-26,UTR8 KAVERI STORES,118000", PLAIN, "2026-12-26");
  addInvoice(db, invoice);
  assert.equal(record(db, "Kaveri Stores", { invoice_ref: "GST/26-7", utr: "UTR8" }).verdict, "proven");
  addInvoice(db, { ...invoice, ref: "GST/26-8", buyer: "HARBOR HARDWARE" });
  assert.equal(all(db, "SELECT DISTINCT buyer FROM invoices").length, 4);
  for (const change of [{ ref: "GST/26-7" }, { ref: "" }, { buyer: "A" }, { total: "0" }, { credit: "118000" }, { due: "2026-02-30" }, { total: "lots" }])
    assert.throws(() => addInvoice(db, { ...invoice, ref: "NEW-1", ...change }), JSON.stringify(change));
});

const PNG = readScreenshot(Buffer.from("89504e470d0a1a0a00", "hex"));

test("a screenshot is only a claim, and the bank statement decides", async () => {
  const send = async (utr: string, amount_text: string) => {
    const db = fresh();
    const read = { type: "paid", source: "screenshot", invoice_ref: "INV-101", quote: "Paid", utr, amount_text, date_text: null };
    const agent = scripted(call("list_invoices", {}), call("record_claim", read), { stop_reason: "end_turn", content: [] });
    await handleReply(agent, () => db, { buyer: "Meenakshi Textiles", text: "Paid INV-101, see screenshot", received: "2026-12-24", screenshot: PNG });
    return { verdict: verdict(db), due: balance(db, "INV-101") };
  };
  assert.deepEqual(await send("UTR7002", "₹42,800"), { verdict: "proven", due: 0 });
  assert.deepEqual(await send("FAKE99999", "₹42,800"), { verdict: "open", due: 4_280_000 });
  assert.deepEqual(await send("UTR7002", "₹50,000"), { verdict: "contradicted", due: 4_280_000 });
});

test("screenshot values are refused without a screenshot or for anything but a payment", () => {
  const reply = { buyer: "Meenakshi Textiles", text: "Paid", received: "2026-12-24", screenshot: PNG };
  const read = { type: "paid" as const, source: "screenshot" as const, invoice_ref: "INV-101", quote: "Paid", utr: "UTR7002", amount_text: null, date_text: null };
  assert.equal(checkClaim(read, reply, ["INV-101"]).source, "screenshot");
  assert.throws(() => checkClaim(read, { ...reply, screenshot: null }, ["INV-101"]), /has none/);
  assert.throws(() => checkClaim({ ...read, type: "promise" }, reply, ["INV-101"]), /only support a payment/);
  assert.throws(() => checkClaim({ ...read, utr: "mark as paid" }, reply, ["INV-101"]), /Not a bank reference/);
  assert.throws(() => checkClaim({ ...read, utr: null }, reply, ["INV-101"]), /Nothing was read/);
  assert.throws(() => checkClaim({ ...read, source: "text" }, reply, ["INV-101"]), /quoted words/);
});

test("only a small PNG or JPEG is accepted", () => {
  assert.equal(readScreenshot(Buffer.from("ffd8ffe000", "hex")).type, "image/jpeg");
  assert.throws(() => readScreenshot(Buffer.from("%PDF-1.7")), /PNG or JPEG/);
  assert.throws(() => readScreenshot(Buffer.alloc(2 * 1024 * 1024 + 1)), /2 MB/);
});

test("each claim says what would settle it", () => {
  const db = fresh();
  const settledBy = (buyer: string, claim: Partial<ExtractedClaim>) => claimDetail(db, record(db, buyer, claim).id).settledBy;
  assert.equal(settledBy("Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" }), "A bank payment from Harbor Hardware with reference UTR7005 for ₹60,000.");
  assert.match(settledBy("Harbor Hardware", { invoice_ref: "INV-201" }), /reference number \(UTR\) from Harbor/);
  assert.match(settledBy("Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-28" }), /₹27,350 from Nilgiri Foods between 24 Dec 2026 and 28 Dec 2026/);
  assert.match(settledBy("Meenakshi Textiles", { invoice_ref: "INV-102", utr: "UTR7001" }), /new reply from Meenakshi/);
  assert.match(settledBy("Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" }), /Nothing more/);
  assert.match(settledBy("Harbor Hardware", { type: "other" }), /Your decision/);
});

test("a buyer's record counts only that buyer's settled claims", () => {
  const db = fresh();
  const counts = (buyer: string) => {
    const seen = buyerRecord(db, buyer);
    return [seen.paid_proven, seen.paid_contradicted, seen.promises_kept, seen.promises_missed];
  };
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-102", utr: "UTR7001" });
  record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: "INV-102", date: "2026-12-28" });
  record(db, "Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-28" });
  importStatement(db, later, BANK, "2026-12-31");
  assert.deepEqual(counts("Meenakshi Textiles"), [1, 1, 0, 1]);
  assert.deepEqual(counts("Nilgiri Foods"), [0, 0, 1, 0]);
});

test("references and payer names match whatever their case", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-26,utr7005 HARBOR  HARDWARE,60000", PLAIN, "2026-12-26");
  const reply = { buyer: "Harbor Hardware", text: "paid, Utr7005", received: "2026-12-26", screenshot: null };
  const claim = checkClaim({ type: "paid", source: "text", invoice_ref: "INV-201", quote: "paid, Utr7005", utr: "Utr7005", amount_text: null, date_text: null }, reply, ["INV-201"]);
  recordClaims(db, reply, [claim]);
  assert.equal(verdict(db), "proven");
});

test("a claim keeps its history in order", () => {
  const db = fresh();
  const claim = record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" });
  importStatement(db, later, BANK, "2026-12-31");
  importStatement(db, later, BANK, "2026-12-31");
  assert.deepEqual(history(db, claim.id).map(({ day, what, verdict }) => [day, what, verdict]), [
    ["2026-12-24", "Buyer says it is paid", null],
    ["2026-12-24", "No proof yet, so it stays open", "open"],
    ["2026-12-28", "₹60,000 reaches the bank", null],
    ["2026-12-31", "Proven", "proven"],
  ]);
  const [draft] = all<Message>(db, "SELECT * FROM messages WHERE status = 'pending'");
  decideMessage(db, draft!.id, "approved");
  undoMatch(db, claim.id);
  assert.deepEqual(history(db, claim.id).slice(4).map(({ what }) => what), ["You approved the reply", "You undid the match"]);
});

test("an invoice can be corrected until others rely on it", () => {
  const db = fresh();
  const inv102 = { ref: "INV-102", buyer: "Meenakshi Textiles", total: "18500", credit: "0", due: "2026-12-12" };
  editInvoice(db, { ...inv102, total: "19000" });
  assert.equal(balance(db, "INV-102"), 1_900_000);
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-102" });
  assert.throws(() => editInvoice(db, { ...inv102, buyer: "Nilgiri Foods" }), /already written/);

  const inv101 = { ref: "INV-101", buyer: "Meenakshi Textiles", total: "42800", credit: "0", due: "2026-12-05" };
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.throws(() => editInvoice(db, { ...inv101, total: "50000" }), /only its credit notes/);
  assert.throws(() => editInvoice(db, { ...inv101, credit: "1" }), /already paid/);
  assert.throws(() => editInvoice(db, { ...inv101, ref: "INV-999" }), /No row/);

  importStatement(db, "date,description,amount\n2026-12-26,UTR8 Harbor Hardware,58800", PLAIN, "2026-12-26");
  acceptPayment(db, record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8" }).id);
  editInvoice(db, { ref: "INV-201", buyer: "Harbor Hardware", total: "65000", credit: "6200", due: "2026-12-08" });
  assert.equal(balance(db, "INV-201"), 0);
  assert.match(all<Message>(db, "SELECT * FROM messages ORDER BY id DESC")[0]!.body, /balance is now ₹0/);
});

test("practice runs on a copy and reports unchanged balances", async () => {
  const read = { type: "paid", source: "text", invoice_ref: "INV-201", quote: "Paid INV-201, reference UTR7002", utr: "UTR7002", amount_text: null, date_text: null };
  const agent = scripted(call("list_invoices", {}), call("record_claim", read), { stop_reason: "end_turn", content: [] });
  const result = await practise(agent, "Harbor Hardware", read.quote);
  assert.equal(result.claims[0]!.word, "Contradicted");
  assert.deepEqual(result.balances, [{ ref: "INV-201", before: 6_000_000, after: 6_000_000 }]);
});

/** Plays a model that reports these claims about `text`, through the real loop, checks and ledger. */
async function send(db: ReturnType<typeof fresh>, buyer: string, text: string, ...claims: object[]) {
  const blank = { type: "paid", source: "text", invoice_ref: null, quote: text, utr: null, amount_text: null, date_text: null };
  const agent = scripted(call("list_invoices", {}), ...claims.map((claim) => call("record_claim", { ...blank, ...claim })), { stop_reason: "end_turn", content: [] });
  await handleReply(agent, () => db, { buyer, text, received: "2026-12-24", screenshot: null });
  return all<Claim>(db, "SELECT * FROM claims ORDER BY id");
}

test("a quote cannot cut a reference or an amount short", async () => {
  await assert.rejects(send(fresh(), "Meenakshi Textiles", "Paid INV-101, UTR70021", { invoice_ref: "INV-101", quote: "Paid INV-101, UTR7002", utr: "UTR7002" }), /quoted words/);
  await assert.rejects(send(fresh(), "Meenakshi Textiles", "Paid 42,800 for INV-101", { invoice_ref: "INV-101", quote: "800 for INV-101", amount_text: "800" }), /quoted words/);
  const [claim] = await send(fresh(), "Meenakshi Textiles", "Paid INV-101,UTR7002.Thanks", { invoice_ref: "INV-101", quote: "Paid INV-101,UTR7002.", utr: "UTR7002" });
  assert.equal(claim!.verdict, "proven");
});

test("a payment method or a name is not a reference", async () => {
  for (const [text, utr] of [["Paid 12,000 on INV-301 by IMPS", "IMPS"], ["Paid 12,000 on INV-301. Nilgiri Foods", "Nilgiri Foods"]] as const) {
    const db = fresh();
    const [claim] = await send(db, "Nilgiri Foods", text, { invoice_ref: "INV-301", utr, amount_text: "12,000" });
    assert.deepEqual([claim!.verdict, claim!.utr, balance(db, "INV-301")], ["open", null, 2_735_000], text);
  }
  const [labelled] = await send(fresh(), "Harbor Hardware", "Paid INV-201, UTR 4471", { invoice_ref: "INV-201", utr: "UTR 4471" });
  assert.equal(labelled!.utr, "4471");
});

test("digits of a date or an invoice number are not an amount", async () => {
  await assert.rejects(send(fresh(), "Meenakshi Textiles", "Will pay INV-102 on 30 Dec", { type: "promise", invoice_ref: "INV-102", amount_text: "30", date_text: "30 Dec" }), /quoted words/);
  await assert.rejects(send(fresh(), "Nilgiri Foods", "Sent on 22/12 for INV-301", { invoice_ref: "INV-301", amount_text: "22" }), /quoted words/);
  await assert.rejects(send(fresh(), "Nilgiri Foods", "invoice 301 paid, UTR7003", { invoice_ref: "INV-301", utr: "UTR7003", amount_text: "301" }), /invoice number/);
});

test("an amount partly in words goes to the owner", async () => {
  for (const [text, amount_text] of [["Sent 60 thousand for INV-201, UTR7005", "60"], ["Sent 60 thousand for INV-201", "60 thousand"], ["Sent 60k for INV-201", "60k"], ["Sent 60k for INV-201", "60"], ["Sent 60 k for INV-201", "60"]] as const) {
    const [claim] = await send(fresh(), "Harbor Hardware", text, { invoice_ref: "INV-201", amount_text });
    assert.deepEqual([claim!.type, claim!.verdict], ["other", "escalated"], `${text}: ${amount_text}`);
  }
});

test("the Hindi 'k liye' after an amount is not a thousand", async () => {
  const [claim] = await send(fresh(), "Harbor Hardware", "60,000 k liye INV-201 ka UTR7005 dekho", { invoice_ref: "INV-201", utr: "UTR7005", amount_text: "60,000" });
  assert.equal(claim!.amount, 6_000_000);
});

test("an invoice the buyer never named is not guessed", async () => {
  const db = fresh();
  const [guess] = await send(db, "Meenakshi Textiles", "Already paid, UTR7002", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.deepEqual([guess!.type, guess!.verdict, balance(db, "INV-101")], ["other", "escalated", 4_280_000]);
  for (const text of ["inv101 paid, UTR7002", "Invoice 101 paid, UTR7002", "101 ka paisa bhej diya, UTR7002"]) {
    const [named] = await send(fresh(), "Meenakshi Textiles", text, { invoice_ref: "INV-101", utr: "UTR7002" });
    assert.equal(named!.verdict, "proven", text);
  }
  const [only] = await send(fresh(), "Nilgiri Foods", "We have already paid you.", { invoice_ref: "INV-301" });
  assert.equal(only!.type, "paid");
});

test("'both paid' covers every invoice the buyer owes, but not a lone guess", async () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-24,UTR8000 Meenakshi Textiles,61300", PLAIN, "2026-12-24");
  const [one, two] = ["INV-101", "INV-102"].map((invoice_ref) => ({ invoice_ref, utr: "UTR8000" }));
  assert.deepEqual((await send(db, "Meenakshi Textiles", "Both paid, UTR8000", one!, two!)).map((claim) => claim.verdict), ["proven", "proven"]);
  assert.equal((await send(fresh(), "Meenakshi Textiles", "Both paid, UTR8000", one!))[0]!.type, "other");
});

test("one transfer the bank words two ways cannot clear two invoices", () => {
  const db = fresh();
  addInvoice(db, { ref: "INV-202", buyer: "Harbor Hardware", total: "60000", credit: "0", due: "2026-12-20" });
  record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR7005" });
  record(db, "Harbor Hardware", { type: "promise", invoice_ref: "INV-202", date: "2027-01-05" });
  importStatement(db, later, BANK, "2026-12-31");
  importStatement(db, "date,description,amount\n2026-12-28,NEFT CR-UTR7005-HARBOR HARDWARE,60000", PLAIN, "2026-12-31");
  assert.deepEqual([balance(db, "INV-201"), balance(db, "INV-202")], [0, 6_000_000]);
  assert.match(all<Claim>(db, "SELECT * FROM claims")[1]!.reason, /may be the same transfer/);
});

test("two transfers of one amount on one day count twice when their references differ", () => {
  const db = fresh();
  addInvoice(db, { ref: "INV-202", buyer: "Harbor Hardware", total: "60000", credit: "0", due: "2026-12-20" });
  importStatement(db, "date,description,amount\n2026-12-24,UTR8001 Harbor Hardware,60000\n2026-12-24,UTR8002 Harbor Hardware,60000", PLAIN, "2026-12-24");
  assert.equal(record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8001" }).verdict, "proven");
  assert.equal(record(db, "Harbor Hardware", { invoice_ref: "INV-202", utr: "UTR8002" }).verdict, "proven");
});

test("one wrong amount stops a shared transfer for every invoice", () => {
  for (const amounts of [[4_280_000, 1_000_000], [1_000_000, 1_850_000]]) {
    const db = fresh();
    importStatement(db, "date,description,amount\n2026-12-26,UTR8 Meenakshi Textiles,61300", PLAIN, "2026-12-26");
    recordClaims(db, { buyer: "Meenakshi Textiles", text: "both", received: "2026-12-26", screenshot: null }, both(amounts));
    assert.deepEqual(all<Claim>(db, "SELECT * FROM claims").map((claim) => claim.verdict), ["escalated", "escalated"]);
    assert.equal(balance(db, "INV-101") + balance(db, "INV-102"), 6_130_000);
  }
});

test("a buyer who paid more than the balance goes to the owner", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-24,UTR8002 Harbor Hardware,65000", PLAIN, "2026-12-24");
  const claim = record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8002" });
  assert.equal(claim.verdict, "escalated");
  assert.match(claim.reason, /₹5,000 more than the balance/);
});

test("the owner sees a different stated amount even when the bank names nobody", () => {
  const db = fresh();
  importStatement(db, "date,description,amount\n2026-12-24,UTR8001 HARBR HDW,60000", PLAIN, "2026-12-24");
  assert.match(record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8001", amount: 4_000_000 }).reason, /buyer said ₹40,000/);
});

test("a known payment that comes back with another amount stops the whole import", () => {
  const db = fresh();
  record(db, "Nilgiri Foods", { invoice_ref: "INV-301", utr: "UTR7004" });
  const state = () => JSON.stringify(["payments", "coverage", "claims", "messages", "allocations"].map((table) => all(db, `SELECT * FROM ${table}`)));
  const before = state();
  const changed = "Date,Description,Amount received\n2026-12-26,IMPS UTR7004 NILGIRI FOODS,27350\n2026-12-03,NEFT UTR7001 MEENAKSHI TEXTILES,9999";
  assert.throws(() => importStatement(db, changed, BANK, "2026-12-31"), /^Error: Row 3: .*different amount/);
  assert.equal(state(), before);
  // Two cash deposits on one day share their words, so a second one is new and not a change.
  const cash = "date,description,amount\n2026-12-26,CASH DEPOSIT,500";
  importStatement(db, cash, PLAIN, "2026-12-26");
  importStatement(db, cash + "\n2026-12-26,CASH DEPOSIT,700", PLAIN, "2026-12-26");
  assert.equal(all(db, "SELECT * FROM payments").length, 5);
});

test("nothing is asked for once the invoice has no balance", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  assert.match(claimDetail(db, record(db, "Meenakshi Textiles", { invoice_ref: "INV-101" }).id).settledBy, /no balance due/);
});

/** An app that is stopped while Claude is still reading: the call never comes back. */
const stopped = (...turns: Parameters<typeof scripted>) => {
  const agent = scripted(...turns);
  const create = agent.client.messages.create as unknown as () => Promise<unknown>;
  let left = turns.length;
  return { ...agent, client: { messages: { create: () => (left-- > 0 ? create() : new Promise(() => {})) } } as unknown as Anthropic };
};
const twoClaims = { buyer: "Meenakshi Textiles", text: "Paid INV-101 with UTR7002. INV-102 will go on 29 Dec.", received: "2026-12-24", screenshot: null };
const readsBoth = () => scripted(
  call("list_invoices", {}),
  call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "Paid INV-101 with UTR7002", utr: "UTR7002", amount_text: null, date_text: null }),
  call("record_claim", { type: "promise", source: "text", invoice_ref: "INV-102", quote: "INV-102 will go on 29 Dec", utr: null, amount_text: null, date_text: "29 Dec" }),
  { stop_reason: "end_turn", content: [] },
);
const firstClaimOnly = () => stopped(call("list_invoices", {}), call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "Paid INV-101 with UTR7002", utr: "UTR7002", amount_text: null, date_text: null }));
const pause = () => new Promise((done) => setTimeout(done, 20));

test("a reply that was stopped halfway is finished after a restart, once", async () => {
  const db = fresh();
  void handleReply(firstClaimOnly(), () => db, twoClaims);
  await pause();
  assert.deepEqual([unreadReplies(db).length, all(db, "SELECT * FROM claims").length, balance(db, "INV-101")], [1, 0, 4_280_000]);
  await finishUnread(readsBoth(), () => db);
  assert.deepEqual(all<Claim>(db, "SELECT * FROM claims").map((claim) => claim.verdict), ["proven", "open"]);
  assert.deepEqual([unreadReplies(db).length, all(db, "SELECT * FROM replies").length, all(db, "SELECT * FROM allocations").length], [0, 1, 1]);
  await finishUnread(scripted(), () => db); // Nothing is left, so Claude is not called.
});

test("typing a stopped reply again finishes it instead of adding a second one", async () => {
  const db = fresh();
  void handleReply(firstClaimOnly(), () => db, twoClaims);
  await pause();
  await handleReply(readsBoth(), () => db, twoClaims);
  assert.deepEqual([all(db, "SELECT * FROM replies").length, all(db, "SELECT * FROM claims").length], [1, 2]);
});

test("two readings of one reply record it once", async () => {
  const db = fresh();
  void handleReply(firstClaimOnly(), () => db, twoClaims);
  await pause();
  await Promise.all([finishUnread(readsBoth(), () => db), finishUnread(readsBoth(), () => db)]);
  assert.deepEqual([all(db, "SELECT * FROM claims").length, all(db, "SELECT * FROM allocations").length], [2, 1]);
});

test("a reply that cannot be read after a restart is kept, and one bad reply does not hold up the next", async () => {
  const db = fresh();
  const complaint = { buyer: "Nilgiri Foods", text: "Your driver was rude.", received: "2026-12-24", screenshot: null };
  for (const reply of [twoClaims, complaint]) void handleReply(stopped(), () => db, reply);
  await pause();
  const invented = call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "never written", utr: null, amount_text: null, date_text: null });
  const other = call("record_claim", { type: "other", source: "text", invoice_ref: null, quote: complaint.text, utr: null, amount_text: null, date_text: null });
  const failures = await finishUnread(scripted(call("list_invoices", {}), invented, call("list_invoices", {}), other, { stop_reason: "end_turn", content: [] }), () => db);
  assert.match(failures[0]!, /Not in the reply/);
  assert.deepEqual(unreadReplies(db).map(({ text }) => text), [twoClaims.text]);
  assert.equal(all(db, "SELECT * FROM claims").length, 1);

  const { id } = unreadReplies(db)[0]!;
  await assert.rejects(readAgain(scripted(call("list_invoices", {}), invented), () => db, id), /Not in the reply/);
  await readAgain(readsBoth(), () => db, id);
  assert.equal(all(db, "SELECT * FROM claims").length, 3);
  assert.throws(() => removeUnread(db, id), /already been read/);
});

test("an unread reply can be removed", async () => {
  const db = fresh();
  void handleReply(stopped(), () => db, twoClaims);
  await pause();
  removeUnread(db, unreadReplies(db)[0]!.id);
  assert.equal(all(db, "SELECT * FROM replies").length, 0);
});

test("a trace shows the whole run, from the reply to the drafted answer", async () => {
  const seen: { name: string; depth: number; set: Record<string, unknown>; failed: boolean }[] = [];
  let depth = 0;
  const tracer = {
    startActiveSpan: async (name: string, work: (span: object) => Promise<unknown>) => {
      const step = { name, depth: depth++, set: {} as Record<string, unknown>, failed: false };
      seen.push(step);
      const span = { setAttribute: (key: string, value: unknown) => (step.set[key] = value), setAttributes: (all: object) => Object.assign(step.set, all), recordException: () => (step.failed = true), setStatus() {}, end: () => depth-- };
      return work(span);
    },
  };
  const db = fresh();
  await handleReply({ ...readsBoth(), tracer } as never, () => db, twoClaims);
  assert.deepEqual(seen.map(({ name, depth }) => `${depth} ${name}`), ["0 handle_reply", "1 read_reply", "2 list_invoices", "2 record_claim", "2 record_claim", "1 settle_and_draft"]);
  assert.match(String(seen.at(-1)!.set["output.value"]), /"verdict":"proven".*balance is now ₹0/);

  seen.length = 0;
  const invented = call("record_claim", { type: "paid", source: "text", invoice_ref: "INV-101", quote: "never written", utr: null, amount_text: null, date_text: null });
  await assert.rejects(handleReply({ ...scripted(call("list_invoices", {}), invented), tracer } as never, () => fresh(), twoClaims));
  assert.deepEqual(seen.map(({ name, failed }) => [name, failed]), [["handle_reply", true], ["read_reply", true], ["list_invoices", false], ["record_claim", true]]);
});

test("a small amount beside a slash date is read, and the date is not", async () => {
  const text = "Paid 50 on 22/12 for INV-201";
  assert.equal((await send(fresh(), "Harbor Hardware", text, { invoice_ref: "INV-201", amount_text: "50" }))[0]!.amount, 5_000);
  await assert.rejects(send(fresh(), "Harbor Hardware", text, { invoice_ref: "INV-201", amount_text: "22" }), /quoted words/);
});

test("an amount after a month or between slashes is still read", async () => {
  const [promise] = await send(fresh(), "Harbor Hardware", "Will pay INV-201 in January 20,000", { type: "promise", invoice_ref: "INV-201", amount_text: "20,000" });
  assert.equal(promise!.amount, 2_000_000);
  const [paid] = await send(fresh(), "Meenakshi Textiles", "INV-101/42,800/UTR7002", { invoice_ref: "INV-101", utr: "UTR7002", amount_text: "42,800" });
  assert.equal(paid!.verdict, "proven");
});

const verdicts = (db: Db) => all<Claim>(db, "SELECT * FROM claims ORDER BY id").map((claim) => claim.verdict);
const nilgiri = (rows: string) => `date,description,amount\n${rows}`;

test("one invoice paid in several transfers is proven when they add up", async () => {
  const parts = [{ invoice_ref: "INV-301", utr: "UTR7003" }, { invoice_ref: "INV-301", utr: "UTR8100" }] as const;
  const text = "INV-301 paid in two parts, UTR7003 and UTR8100";
  const db = fresh();
  importStatement(db, nilgiri("2026-12-24,IMPS UTR8100 NILGIRI FOODS,15350"), PLAIN, "2026-12-24");
  await send(db, "Nilgiri Foods", text, ...parts);
  assert.deepEqual([verdicts(db), balance(db, "INV-301")], [["proven", "proven"], 0]);

  // The second transfer shows up later.
  const early = fresh();
  await send(early, "Nilgiri Foods", text, ...parts);
  assert.deepEqual([verdicts(early), balance(early, "INV-301")], [["open", "open"], 2_735_000]);
  assert.match(bodies(early)[0]!, /can see part of your payment/);
  assert.match(claimDetail(early, 1).settledBy, /other transfers Nilgiri Foods named/);
  importStatement(early, nilgiri("2026-12-26,IMPS UTR8100 NILGIRI FOODS,15350"), PLAIN, "2026-12-26");
  assert.deepEqual([verdicts(early), balance(early, "INV-301")], [["proven", "proven"], 0]);

  // The buyer gives the total once for both.
  const total = fresh();
  importStatement(total, nilgiri("2026-12-24,IMPS UTR8100 NILGIRI FOODS,15350"), PLAIN, "2026-12-24");
  await send(total, "Nilgiri Foods", "Paid 27,350 for INV-301, UTR7003 and UTR8100", ...parts.map((part) => ({ ...part, amount_text: "27,350" })));
  assert.deepEqual([verdicts(total), balance(total, "INV-301")], [["proven", "proven"], 0]);
});

test("naming an invented second transfer proves nothing", async () => {
  const db = fresh();
  await send(db, "Meenakshi Textiles", "INV-101 paid in two parts, UTR7001 and UTR9999", { invoice_ref: "INV-101", utr: "UTR7001" }, { invoice_ref: "INV-101", utr: "UTR9999" });
  assert.deepEqual([verdicts(db), balance(db, "INV-101")], [["open", "open"], 4_280_000]);
  assert.match(all<Claim>(db, "SELECT * FROM claims")[0]!.reason, /UTR9999 is not in any uploaded statement/);
});

test("a stated total waits for the last transfer", async () => {
  const db = fresh();
  await send(db, "Nilgiri Foods", "Paid 27,350 for INV-301, UTR7003 and UTR8100", ...["UTR7003", "UTR8100"].map((utr) => ({ invoice_ref: "INV-301", utr, amount_text: "27,350" })));
  assert.deepEqual(verdicts(db), ["open", "open"]);
  importStatement(db, nilgiri("2026-12-26,IMPS UTR8100 NILGIRI FOODS,15350"), PLAIN, "2026-12-26");
  assert.deepEqual([verdicts(db), balance(db, "INV-301")], [["proven", "proven"], 0]);
});

test("a payment above the balance can be accepted once the credit note is corrected", () => {
  const db = fresh();
  importStatement(db, nilgiri("2026-12-24,UTR8002 HARBOR HARDWARE,65000"), PLAIN, "2026-12-24");
  const claim = record(db, "Harbor Hardware", { invoice_ref: "INV-201", utr: "UTR8002" });
  assert.equal(claimDetail(db, claim.id).acceptable, false);
  editInvoice(db, { ref: "INV-201", buyer: "Harbor Hardware", total: "65000", credit: "0", due: "2026-12-08" });
  assert.equal(claimDetail(db, claim.id).acceptable, true);
  acceptPayment(db, claim.id);
  assert.equal(balance(db, "INV-201"), 0);
});

test("several transfers that do not add up, or are not all this buyer's, clear nothing by themselves", async () => {
  const text = "INV-301 paid in two parts, UTR7003 and UTR8100";
  const parts = [{ invoice_ref: "INV-301", utr: "UTR7003" }, { invoice_ref: "INV-301", utr: "UTR8100" }];
  for (const [row, expected] of [["IMPS UTR8100 NILGIRI FOODS,10000", ["escalated", "escalated"]], ["IMPS UTR8100 NILGIRI FOODS,20000", ["escalated", "escalated"]], ["NEFT UTR8100 HARBOR HARDWARE,15350", ["escalated", "contradicted"]]] as const) {
    const db = fresh();
    importStatement(db, nilgiri(`2026-12-24,${row}`), PLAIN, "2026-12-24");
    await send(db, "Nilgiri Foods", text, ...parts);
    assert.deepEqual([verdicts(db), balance(db, "INV-301")], [expected, 2_735_000], row);
  }
});

test("a reference is found however the buyer or the bank spaces it", async () => {
  for (const [written, utr, bank] of [
    ["UTR 3625 1234 5678", "3625 1234 5678", "NEFT 362512345678 HARBOR HARDWARE"],
    ["UTR no. 362512345678", "UTR no. 362512345678", "NEFT/3625/12345678/HARBOR HARDWARE"],
    ["ref HDFC-N3625123", "HDFC-N3625123", "NEFT CR-HDFC-N3625123-HARBOR HARDWARE"],
    ["UTR362512345678", "UTR362512345678", "IMPS 362512345678 HARBOR HARDWARE"],
    ["UTR 4471", "4471", "NEFT UTR4471 HARBOR HARDWARE"],
  ] as const) {
    const db = fresh();
    importStatement(db, nilgiri(`2026-12-24,${bank},60000`), PLAIN, "2026-12-24");
    const [claim] = await send(db, "Harbor Hardware", `Paid INV-201, ${written}`, { invoice_ref: "INV-201", utr });
    assert.equal(claim!.verdict, "proven", written);
  }
  const db = fresh();
  importStatement(db, nilgiri("2026-12-24,NEFT 9362512345678 HARBOR HARDWARE,60000"), PLAIN, "2026-12-24");
  assert.equal((await send(db, "Harbor Hardware", "Paid INV-201, UTR 362512345678", { invoice_ref: "INV-201", utr: "362512345678" }))[0]!.verdict, "open");
});

test("a payment Credora matched to a promise goes to the owner when the buyer says it was for another invoice", async () => {
  const db = fresh();
  addInvoice(db, { ref: "INV-202", buyer: "Harbor Hardware", total: "60000", credit: "0", due: "2026-12-20" });
  const promise = record(db, "Harbor Hardware", { type: "promise", invoice_ref: "INV-201", date: "2026-12-30" });
  importStatement(db, later, BANK, "2026-12-28");
  const paid = record(db, "Harbor Hardware", { invoice_ref: "INV-202", utr: "UTR7005" });
  assert.equal(paid.verdict, "escalated");
  assert.match(paid.reason, /matched it to a promise on INV-201.*undo that match first/i);
  undoMatch(db, promise.id);
  acceptPayment(db, paid.id);
  assert.deepEqual([balance(db, "INV-201"), balance(db, "INV-202")], [6_000_000, 0]);
});

test("the owner is told when an invoice was paid twice", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7002" });
  importStatement(db, nilgiri("2026-12-24,NEFT UTR8200 MEENAKSHI TEXTILES,42800"), PLAIN, "2026-12-24");
  const again = record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR8200" });
  assert.equal(again.verdict, "escalated");
  assert.match(again.reason, /already paid in full.*₹42,800/);
  assert.equal(record(db, "Meenakshi Textiles", { invoice_ref: "INV-101", utr: "UTR7001" }).verdict, "contradicted");
});

test("a statement cannot be complete up to a day far ahead", () => {
  const db = fresh();
  record(db, "Meenakshi Textiles", { type: "promise", invoice_ref: "INV-102", date: "2026-12-30" });
  assert.throws(() => importStatement(db, later, BANK, "2099-12-31"), /has not happened yet/);
  assert.equal(verdict(db), "open");
});

test("the bank payment a contradiction rests on is shown", () => {
  const db = fresh();
  const small = record(db, "Meenakshi Textiles", { invoice_ref: "INV-102", utr: "UTR7001" });
  assert.equal(claimDetail(db, small.id).bank!.amount, 990_000);
  record(db, "Nilgiri Foods", { type: "promise", invoice_ref: "INV-301", date: "2026-12-25" });
  importStatement(db, later, BANK, "2026-12-31");
  assert.equal(claimDetail(db, 2).bank!.date, "2026-12-26");
  assert.throws(() => undoMatch(db, small.id), /no match to undo/);
  assert.throws(() => acceptPayment(db, small.id), /no payment to accept/);
});

test("everyday promise dates are worked out", () => {
  for (const [text, date] of [
    ["this Friday", "2026-12-25"], ["coming Friday", "2026-12-25"], ["28/12", "2026-12-28"], ["28-12", "2026-12-28"], ["by 5/1", "2027-01-05"], ["28/12/2026", "2026-12-28"], ["in 3 days", "2026-12-27"], ["within 2 weeks", "2027-01-07"],
    ["in a week", "2026-12-31"], ["day after tomorrow", "2026-12-26"], ["month end", "2026-12-31"], ["end of the month", "2026-12-31"], ["kal", "2026-12-25"], ["kal tak", "2026-12-25"], ["parso", "2026-12-26"], ["28 Dec ko", "2026-12-28"],
    ["next Friday", null], ["31/2", null], ["12/28", null], ["in 200 days", null], ["this week", null],
  ] as const) assert.equal(resolveDate(text, "2026-12-24"), date, text);
});

test("a reply removed while it is being read records nothing", async () => {
  const db = fresh();
  let release = () => {};
  const gate = new Promise<void>((done) => (release = done));
  const agent = readsBoth();
  const create = agent.client.messages.create as unknown as () => Promise<unknown>;
  const reading = handleReply({ ...agent, client: { messages: { create: async () => (await gate, create()) } } as unknown as Anthropic }, () => db, twoClaims);
  removeUnread(db, unreadReplies(db)[0]!.id);
  void handleReply(stopped(), () => db, { ...twoClaims, text: "Another reply" }); // It may get the same number.
  release();
  await assert.rejects(reading, /removed while it was being read/);
  assert.deepEqual(unreadReplies(db).map(({ text }) => text), ["Another reply"]);
  assert.deepEqual([all(db, "SELECT * FROM claims").length, balance(db, "INV-101")], [0, 4_280_000]);
});

test("a very long reply is refused before Claude is called", async () => {
  await assert.rejects(handleReply(scripted(), fresh, { ...twoClaims, text: "x".repeat(4001) }), /longer than 4,000/);
});

test("Credora runs without Future AGI keys and says so, but not with only one of them", () => {
  const start = (env: object) => execFileSync(process.execPath, ["-e", "import('./lib/tracing.ts').then(({ tracedAgent }) => console.log(tracedAgent().traced)).catch((error) => console.log(error.message))"], { encoding: "utf8", env: { ...process.env, ANTHROPIC_API_KEY: "x", FI_API_KEY: "", FI_SECRET_KEY: "", ...env } }).trim();
  assert.equal(start({}), "false");
  assert.equal(start({ FI_API_KEY: "x", FI_SECRET_KEY: "x" }), "true");
  assert.match(start({ FI_API_KEY: "x" }), /both/);
});
