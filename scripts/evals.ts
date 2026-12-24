import { readFileSync } from "node:fs";
import { Evaluator } from "@future-agi/ai-evaluation";
import { extractClaims } from "../lib/agent.ts";
import { all, openDb, type Claim } from "../lib/db.ts";
import { recordClaims } from "../lib/reply.ts";
import { seed } from "../lib/seed.ts";
import { tracedClient } from "../lib/tracing.ts";

type Case = { name: string; buyer: string; text: string; expect: { type: string; invoice: string | null; verdict: string }[] };

const cases = JSON.parse(readFileSync("data/replies.json", "utf8")) as Case[];
const { client, provider } = tracedClient();
const evaluator = new Evaluator();
const summary = (claims: Case["expect"]) => claims.map((c) => `${c.type}/${c.invoice}/${c.verdict}`).sort().join(", ");
let passed = 0;

for (const test of cases) {
  const db = openDb(":memory:");
  seed(db);
  const reply = { buyer: test.buyer, text: test.text, received: "2026-12-24" };
  let got: string;
  let grounded = "not scored";
  try {
    const claims = await extractClaims(client, db, reply);
    recordClaims(db, reply, claims);
    got = summary(all<Claim>(db, "SELECT * FROM claims").map((c) => ({ type: c.type, invoice: c.invoice_ref, verdict: c.verdict })));
    const scored = await evaluator.evaluate("groundedness", { response: JSON.stringify(claims), context: test.text }, { modelName: "turing_flash" });
    grounded = String(scored.eval_results[0]?.output);
  } catch (error) {
    // A failed case is a result of the evaluation, so it is reported and the run continues.
    got = `error: ${error instanceof Error ? error.message : error}`;
  }
  const ok = got === summary(test.expect);
  if (ok) passed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${test.name}  groundedness=${grounded}${ok ? "" : `\n      expected ${summary(test.expect)}\n      got      ${got}`}`);
}

await provider.shutdown();
console.log(`\n${passed} of ${cases.length} replies judged correctly.`);
