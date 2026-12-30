import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { Evaluator } from "@future-agi/ai-evaluation";
import { extractClaims, inSpan, type Agent, type ExtractedClaim } from "../lib/agent.ts";
import { all, openDb, type Claim, type Db } from "../lib/db.ts";
import { settleClaims } from "../lib/reply.ts";
import { seed } from "../lib/seed.ts";
import { tracedAgent } from "../lib/tracing.ts";

type Fields = { type: string; invoice: string; utr: string | null; rupees: number | null; date: string | null };
type Case = { name: string; buyer: string; text: string; expect: { type: string; invoice: string | null; verdict: string }[] };
/** `why` is the evaluator's own explanation. Notes are failures. */
type Result = { verdicts: boolean; fields: boolean; groundedness: string | null; why: string; notes: string[] };

const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
/** `npm run evals` runs the first 30 replies. `npm run evals:new` runs later ones, kept apart so that the 30 stay comparable. */
const isNew = process.argv[2] === "new";
const cases: Case[] = read(isNew ? "data/replies-new.json" : "data/replies.json");
/** "other" claims have no reliable expected fields, so cases with only those have none here. The new replies hold their own. */
const expectedFields: Record<string, Fields[]> = isNew
  ? Object.fromEntries(cases.map(({ name, expect }) => [name, (expect as (Fields & { verdict: string })[]).filter(({ type }) => type !== "other")]))
  : read("data/expected-fields.json");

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

async function judge(evaluator: Evaluator, claims: ExtractedClaim[], text: string): Promise<{ output: string; why: string }> {
  const scored = await evaluator.evaluate("groundedness", { response: JSON.stringify(claims), context: text }, { modelName: "turing_flash" });
  const { output, reason } = scored.eval_results[0] ?? {};
  if (output === undefined || output === null) throw new Error(`the evaluator returned no output${reason ? `. ${reason}` : ""}`);
  return { output: String(output), why: String(reason ?? "") };
}

/** Errors that every other case would meet too: a bad key, no access, no credit or a wrong request. An overload or a lost connection is not one. */
const stopsTheRun = (error: unknown) => error instanceof Anthropic.APIError && [400, 401, 402, 403, 404].includes(error.status ?? 0);

/** A failure in one stage is noted and never changes the result of another stage. */
async function run(agent: Agent, evaluator: Evaluator, test: Case): Promise<Result> {
  const result: Result = { verdicts: false, fields: false, groundedness: null, why: "", notes: [] };
  const db = openDb(":memory:");
  seed(db);
  try {
    await inSpan(agent.tracer, `eval: ${test.name}`, "CHAIN", test.text, () => runStages(agent, evaluator, test, db, result));
  } finally {
    db.close();
  }
  return result;
}

async function runStages(agent: Agent, evaluator: Evaluator, test: Case, db: Db, result: Result): Promise<void> {
  const reply = { buyer: test.buyer, text: test.text, received: "2026-12-24", screenshot: null };

  let claims: ExtractedClaim[];
  try {
    claims = await extractClaims(agent, db, reply);
  } catch (error) {
    if (stopsTheRun(error)) throw error;
    result.notes.push(`extraction failed: ${message(error)}`);
    return;
  }
  result.fields = compareFields(test, claims, result.notes);

  try {
    await settleClaims(agent, db, reply, claims);
    const stored = all<Claim>(db, "SELECT * FROM claims");
    result.verdicts = compare("verdicts", list(test.expect.map((c) => [c.type, c.invoice, c.verdict])), list(stored.map((c) => [c.type, c.invoice_ref, c.verdict])), result.notes);
  } catch (error) {
    result.notes.push(`settlement failed: ${message(error)}`);
  }

  try {
    const { output, why } = await judge(evaluator, claims, test.text);
    result.groundedness = output;
    result.why = why;
  } catch (error) {
    result.notes.push(`groundedness unavailable: ${message(error)}`);
  }
}

/** Which code was measured, so two runs can be compared. A downloaded copy has no commit. */
function version(): string {
  const git = (...words: string[]) => execFileSync("git", words, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return `Commit ${git("rev-parse", "--short", "HEAD")}${git("status", "--porcelain", "--untracked-files=no") ? " with uncommitted changes" : ""}`;
  } catch {
    return "Commit unknown";
  }
}

// The Future AGI package warns with whole request objects, which contain both keys. Print only the text.
console.warn = (...parts: unknown[]) => console.log("warning:", ...parts.filter((part) => typeof part === "string"));

const agent = tracedAgent();
if (!agent.traced) throw new Error("Set FI_API_KEY and FI_SECRET_KEY. The evaluation needs Future AGI.");
const evaluator = new Evaluator();
const results: Result[] = [];
let stopped: string | null = null;
console.log(`${version()}, ${new Date().toISOString()}\n`);
try {
  for (const test of cases) {
    let result: Result;
    try {
      result = await run(agent, evaluator, test);
    } catch (error) {
      stopped = `Stopped at "${test.name}", because Claude refused the request: ${message(error)}`;
      break;
    }
    results.push(result);
    console.log(`${result.verdicts && result.fields ? "PASS" : "FAIL"}  ${test.name}  groundedness=${result.groundedness ?? "unavailable"}`);
    for (const note of result.notes) console.log(`      ${note}`);
    if (result.why) console.log(`      groundedness says: ${result.why}`);
    // Claude's answers cost money, so they are not bought when nothing scores them.
    if (results.some((r) => r.notes.some((note) => note.startsWith("groundedness unavailable"))) && results.every((r) => r.groundedness === null)) {
      stopped = "Stopped, because Future AGI has not scored a single reply. Check FI_API_KEY and FI_SECRET_KEY.";
      break;
    }
  }
} finally {
  await agent.close();
  const count = (test: (result: Result) => boolean) => `${results.filter(test).length} of ${cases.length}`;
  console.log(`\nAttempted:            ${count(() => true)}`);
  console.log(`Verdicts correct:     ${count((r) => r.verdicts)}`);
  console.log(`Fields correct:       ${count((r) => r.fields)}`);
  console.log(`Groundedness scored:  ${count((r) => r.groundedness !== null)}`);
  console.log(`Failed trace uploads: ${agent.unsentTraces()}`);
  if (stopped) console.log(`\n${stopped}`);
}
if (stopped || agent.unsentTraces() || results.some((result) => result.notes.length)) process.exitCode = 1;
