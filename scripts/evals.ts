import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { Evaluator } from "@future-agi/ai-evaluation";
import { extractClaims, type Agent, type ExtractedClaim } from "../lib/agent.ts";
import { all, openDb, type Claim } from "../lib/db.ts";
import { recordClaims } from "../lib/reply.ts";
import { seed } from "../lib/seed.ts";
import { tracedAgent } from "../lib/tracing.ts";

type Case = { name: string; buyer: string; text: string; expect: { type: string; invoice: string | null; verdict: string }[] };
type Fields = { type: string; invoice: string; utr: string | null; rupees: number | null; date: string | null };
type Result = { verdicts: boolean; fields: boolean; groundedness: string | null; notes: string[] };

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const cases: Case[] = read("data/replies.json");
/** "other" claims have no reliable expected fields, so cases with only those are absent here. */
const expectedFields: Record<string, Fields[]> = read("data/expected-fields.json");

const list = (rows: unknown[][]) => rows.map((row) => row.map((cell) => cell ?? "-").join("/")).sort().join(", ");
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

function compare(kind: string, expected: string, got: string, notes: string[]): boolean {
  if (expected !== got) notes.push(`${kind}: expected ${expected}`, `${kind}: got      ${got}`);
  return expected === got;
}

const compareFields = (test: Case, claims: ExtractedClaim[], notes: string[]) =>
  compare(
    "fields",
    list((expectedFields[test.name] ?? []).map((f) => [f.type, f.invoice, f.utr, f.rupees, f.date])),
    list(claims.filter((c) => c.type !== "other").map((c) => [c.type, c.invoice_ref, c.utr, c.amount === null ? null : c.amount / 100, c.date])),
    notes,
  );

async function judge(evaluator: Evaluator, claims: ExtractedClaim[], text: string): Promise<string> {
  const scored = await evaluator.evaluate("groundedness", { response: JSON.stringify(claims), context: text }, { modelName: "turing_flash" });
  const output = scored.eval_results[0]?.output;
  if (output === undefined || output === null) throw new Error("the evaluator returned no output");
  return String(output);
}

/** A failure in one stage is noted and never changes the result of another stage. */
async function run(agent: Agent, evaluator: Evaluator, test: Case): Promise<Result> {
  const result: Result = { verdicts: false, fields: false, groundedness: null, notes: [] };
  const db = openDb(":memory:");
  seed(db);
  const reply = { buyer: test.buyer, text: test.text, received: "2026-12-24", screenshot: null };

  let claims: ExtractedClaim[];
  try {
    claims = await extractClaims(agent, db, reply);
  } catch (error) {
    // An API error (bad key, no credit, wrong request) would fail all 30 cases, so it stops the run.
    if (error instanceof Anthropic.APIError) throw error;
    result.notes.push(`extraction failed: ${message(error)}`);
    return result;
  }
  result.fields = compareFields(test, claims, result.notes);

  try {
    recordClaims(db, reply, claims);
    const stored = all<Claim>(db, "SELECT * FROM claims");
    result.verdicts = compare("verdicts", list(test.expect.map((c) => [c.type, c.invoice, c.verdict])), list(stored.map((c) => [c.type, c.invoice_ref, c.verdict])), result.notes);
  } catch (error) {
    result.notes.push(`settlement failed: ${message(error)}`);
  }

  try {
    result.groundedness = await judge(evaluator, claims, test.text);
  } catch (error) {
    result.notes.push(`groundedness unavailable: ${message(error)}`);
  }
  return result;
}

// The Future AGI package warns with whole request objects, which contain both keys. Print only the text.
console.warn = (...parts: unknown[]) => console.log("warning:", ...parts.filter((part) => typeof part === "string"));

const agent = tracedAgent();
const evaluator = new Evaluator();
const results: Result[] = [];
try {
  for (const test of cases) {
    const result = await run(agent, evaluator, test);
    results.push(result);
    console.log(`${result.verdicts && result.fields ? "PASS" : "FAIL"}  ${test.name}  groundedness=${result.groundedness ?? "unavailable"}`);
    for (const note of result.notes) console.log(`      ${note}`);
  }
} finally {
  await agent.provider.shutdown();
  const count = (test: (result: Result) => boolean) => `${results.filter(test).length} of ${cases.length}`;
  console.log(`\nAttempted:            ${count(() => true)}`);
  console.log(`Verdicts correct:     ${count((r) => r.verdicts)}`);
  console.log(`Fields correct:       ${count((r) => r.fields)}`);
  console.log(`Groundedness scored:  ${count((r) => r.groundedness !== null)}`);
}
if (results.some((result) => result.notes.length)) process.exitCode = 1;
