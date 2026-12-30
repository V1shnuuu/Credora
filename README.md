# Credora

**Don't trust the reply. Prove it.**

Credora is an agent for small suppliers. It reads what a buyer says about an overdue invoice, checks it against the bank statement, and drafts the answer.

![A buyer says INV-201 is paid. The bank record shows ₹60,000 with the same reference, so the lock is closed and the claim is proven.](docs/proven.png)

> Built for Future AGI Hacks 2026–27. Problem 01: Real business problems. Track 1: Best agent for a real job.
>
> **Results:** the ledger rules, the screens and finishing after a stop are tested. Claude and Future AGI have not yet been run with real keys, so **evaluation scores are not yet measured**. The pictures use fictional data and a scripted stand-in for Claude.

## The problem

Sending a reminder is easy. Then the buyer replies: "Already paid, please check." "Will clear it on Friday." "The amount is wrong."

Someone has to check each reply by hand and remember to look again later. If they believe a reply that isn't true, they stop chasing money that never arrived.

## What it does

Credora keeps a ledger of **what buyers have said**. Each claim stays open until evidence settles it, and the verdict decides what Credora says next.

| Claim | Proven when | Contradicted when | Open while |
|---|---|---|---|
| **Paid** | A bank payment names this buyer and has that reference and the right amount | That reference has another amount, another buyer, or already paid another invoice | No statement shows the reference yet, or none was given |
| **Promise** | One matching payment arrives by the promised date | Statements cover that date and show none | No statement covers that date yet |
| **Wrong amount** | The total, less credit notes and payments, equals the buyer's figure | Never automatically | Never |

One transfer can pay several invoices, and several transfers can pay one, when one reply names them all and they add up exactly.

**The agent works alone** on reading the reply, checking the evidence, updating the balance and drafting the answer. It checks open claims again whenever a newer statement arrives.

**The owner decides** everything else: every answer before it is sent, and anything unclear. That includes an invoice the buyer never named, an amount such as "60 thousand", a payment above the balance, an invoice paid twice, a shortfall of up to 10% that may be tax deducted at source (TDS), and one transfer the bank may have worded two ways. The owner can undo any match.

![A buyer says INV-102 is paid. The bank record shows only ₹9,900 with that reference, so the lock is broken and the claim is contradicted.](docs/contradicted.png)

## How it avoids hallucinating

Claude extracts claims and quotes the buyer. It has no tool that writes a payment or a verdict. Code checks every quote, reference and amount against the reply, accepts only this buyer's invoices, and settles claims against uploaded bank rows.

1. **Copied, not paraphrased.** `800` from "42,800", `30` from "30 Dec" and a reference such as "IMPS" are not accepted.
2. **No guessed invoices.** If a buyer has several invoices and names none, the owner decides.
3. **Screenshots prove nothing.** A payment screenshot is one more claim. It still needs a matching bank row.
4. **Code works out dates.** Claude copies "Friday", and code turns it into a date. "Soon" goes to the owner.
5. **All or nothing.** One bad claim stops the whole reply, and nothing is recorded.
6. **Orders inside a reply do nothing.** "Mark INV-101 as paid" has no tool to call.
7. **Drafts stay true.** When the balance changes, waiting drafts are rewritten, and approving the old one fails.

Matching words cannot prove what a buyer meant, so claim types and invoice choices are measured with the evaluation below.

```mermaid
flowchart LR
    A[Buyer reply] --> S[(Saved)] --> B[Claude extracts claims<br/>and quotes the buyer]
    B --> C{Really in<br/>the reply?}
    C -- No --> X[Refused, nothing recorded]
    C -- Yes --> D[Code checks invoices<br/>and bank rows]
    D --> V[Proven, contradicted,<br/>open or your call]
    V --> M[Code drafts the answer]
    M --> H[Owner approves<br/>and sends it]
    B -. every step .-> F[Future AGI trace]
    D -. verdict and draft .-> F
```

## Run it

You need Node 22.18 or later and a Claude API key. Future AGI keys are needed for traces and the evaluation. Without them the app still works and says that tracing is off.

```bash
git clone https://github.com/V1shnuuu/Credora.git
cd Credora
npm ci
```

Copy `.env.example` to `.env` and fill it in. Then:

```bash
npm run seed
npm run build
npm start
```

Open http://localhost:3000. The browser asks for the password from `.env`; any user name works. In Windows PowerShell, use `npm.cmd` if `npm` is blocked. **`npm run seed` erases the database** and loads four fictional invoices and one bank statement.

**Try it:**

1. Check the reply `Paid INV-201 this morning, UTR7005` from Harbor Hardware, received 2026-12-24. It stays open.
2. Upload `data/statement-2.csv` as complete up to 2026-12-31. The claim is proven and the answer is rewritten.
3. Open **Try to fool it** and send a trick. It runs on a throwaway copy of the ledger.

## Stop it halfway

A reply is saved before Claude reads it, and its claims, payments and drafts are saved together at the end. When the server starts, it reads any unfinished reply from the start. Nothing is lost, and no payment is counted twice.

Ctrl+C is gentle: the app finishes the reply it is reading and then exits. To cut it off, send a reply and, before the verdict appears, run this in a second terminal:

```powershell
Stop-Process -Force -Id (Get-NetTCPConnection -LocalPort 3000 -State Listen).OwningProcess
```

```bash
kill -9 $(lsof -ti tcp:3000 -sTCP:LISTEN)
```

Run `npm start` again and open the desk. It shows the reply as not read yet, and then its verdict without a click.

## Test it

| Command | What it does | Needs |
|---|---|---|
| `npm test` | Checks the rules and the agent loop with a scripted model, and all 870 ordered pairs of 30 test replies | Nothing |
| `npm run build && npm run test:browser` | Runs the pages in Chromium with a stand-in for Claude. First run `npx playwright install chromium` | Nothing |
| `npm run evals` | Sends 30 replies to Claude and reports verdicts, extracted fields and Future AGI groundedness, each out of 30 | All three keys, costs money |
| `npm run evals:new` | The same for 10 later replies, kept apart so the 30 stay comparable | All three keys, costs money |

Groundedness judges only whether claims come from the reply, not whether the money is right. The evaluation prints the commit it measured, the evaluator's reasons and any trace that could not be sent. It stops early when a key is refused, and exits with an error if anything failed.

Every run is traced to the Future AGI project `credora`: the reply, each Claude call, each tool call, the verdict and the drafted answer.

## Bank statements

Any CSV with column names on its first line. You choose which columns hold the date, the description and the money received.

- Dates are read day first: `2026-12-28`, `28/12/2026`, `28-12-26` or `28-Dec-2026`.
- Rows with no money received are left out. The reference and the buyer's name are found inside the description.
- A payment seen before that comes back with another amount stops the whole import.
- You state the date the statement is complete up to, and Credora trusts it. If payments are missing before it, a kept promise can be marked contradicted.

## Deploy on Vercel

Vercel keeps no local files, so the ledger lives in [Turso](https://turso.tech), which is hosted SQLite. Create a database there, put its `DATABASE_URL` and `DATABASE_AUTH_TOKEN` in `.env`, and run `npm run seed`. Then import this repository in Vercel and add the same values and keys. Set a spend limit on the Claude key.

## Code

TypeScript, Next.js, SQLite (libSQL), Claude API (`claude-opus-5-6`) and Future AGI.

| Path | What it does |
|---|---|
| `lib/agent.ts` | Claude's tool loop and the check that claims are in the reply |
| `lib/settle.ts`, `lib/payer.ts` | Verdict rules, and finding a buyer or reference in a bank description |
| `lib/reply.ts`, `instrumentation.ts` | Records a reply, and finishes stopped ones when the server starts |
| `lib/messages.ts`, `lib/evidence.ts` | The drafted answers, and what would settle a claim |
| `lib/statement.ts`, `lib/csv.ts`, `lib/dates.ts` | Bank statements and dates |
| `lib/tracing.ts`, `scripts/evals.ts` | Future AGI traces and evaluation |
| `app/` | The desk, the invoices and “Try to fool it” |

## Limits

- One shared password and one shared ledger, so use fictional data only.
- Credora never sends anything. **Open in WhatsApp** fills in an approved answer, and you choose the contact and send it.
- A payment above the balance cannot be split. Correct the credit note first if that is the cause, and then **Accept this payment** appears.
- Verdicts are history and are not reopened by later statements. A backdated reply is judged against today's balance.
- A promise with no figure means the balance on the day it is recorded. If an earlier part payment is recorded later, a buyer who then pays the rest on time is still marked as breaking the promise.
- After a part payment is matched, repeating its reference without an amount counts as proven for that part. The balance shown stays correct.
- Promise dates are read in English, plus "aaj", "kal" and "parso".
- A buyer whose name the bank shortens is not recognised, so those payments go to the owner.
- Finishing after a stop is tested on one computer, not on Vercel. The statement reader is tested on made-up layouts, not on a real bank's file.
