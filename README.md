# Credora

**Don't trust the reply. Prove it.**

Credora is an agent for small suppliers. It reads what a buyer says about an overdue invoice, turns it into claims, and settles each claim against evidence before anything happens.

> Built for Future AGI Hacks 2026–27. Problem 01: Real business problems. Track 1: Best agent for a real job. All businesses and data in it are fictional.
>
> **Status:** the ledger, the screen, finishing after a stop and the deterministic tests work. Claude and Future AGI have not yet been run with real keys, so **evaluation scores are not yet measured**.

## The problem

Sending a reminder is the easy part. Then the buyer replies:

- "Already paid, please check."
- "Will clear it on Friday."
- "The amount is wrong."

Someone has to check each reply by hand, remember it, and come back to it later. A reply that is believed without checking can stop collection on money that never arrived.

## The idea: a claim ledger

A supplier keeps a ledger of money. Credora also keeps a ledger of **what buyers have said**.

Every claim has a verdict, and it stays open until evidence settles it. The verdict, not the model, decides what Credora says next.

| Claim | Proven when | Contradicted when | Open while |
|---|---|---|---|
| **Paid** | A bank payment that names this buyer has that reference and the stated amount, or the exact balance if none was stated | That reference has a different or smaller amount, names another buyer, or already paid another invoice | No statement has that reference yet, or none was given |
| **Promise** | One matching payment arrives by the promised date | Statements covering that date show no matching payment | No statement covers that date yet |
| **Wrong amount** | The invoice total, less credit notes and payments, equals the buyer's figure | Never automatically | Never |

Everything unclear goes to the owner (**escalated**): a disputed figure that does not match, a promise with no clear date or on a paid invoice, an invoice the buyer never named, an amount partly in words such as "60 thousand", a payment above the balance, or a payment that could fit two promises. In these cases the owner can also accept the payment that was found:

- It is up to 10% short of the balance, which may be tax deducted at source (TDS). The shortfall stays due.
- The bank's description does not name any known buyer.
- It may be a transfer that is already matched, worded differently by the bank.

One transfer can pay several invoices when one reply claims them all it equals their balances exactly and no amount the buyer stated disagrees. The owner can undo any match, which frees the payment again. An exact repeat of a reply is refused.

A fourth type, **other**, covers everything else and always goes to the owner.

**A payment screenshot is a claim too.** Claude reads the reference and amount from the image, and the same bank check decides. A fake "Payment successful" screen can never mark an invoice paid. Credora does not judge whether an image was edited.

Every claim also shows its history and what would settle it, and each buyer has a plain count of claims proven, claims contradicted, promises kept and promises missed.

Missing evidence is not proof of a lie. A claim is only contradicted when the evidence covers it.

## How a reply is handled

```mermaid
flowchart TD
    A[Buyer reply] --> B[Model extracts claims<br/>each with the buyer's exact words]
    B --> C{Are the words and values<br/>really in the reply?}
    C -- No --> X[Throw an error<br/>and show it to the owner]
    C -- Yes --> D[Code settles each claim<br/>against the evidence]
    D --> P[Proven]
    D --> N[Contradicted]
    D --> O[Open]
    P --> M[Code drafts the one message<br/>for that claim and verdict]
    N --> M
    O --> M
    M --> H{Owner approves?}
    H -- Yes --> S[Owner sends it, for example in WhatsApp]
    H -- No --> K[Nothing is sent]
```

## A claim that takes days to settle

```mermaid
sequenceDiagram
    actor Buyer
    participant Agent
    participant Ledger as Claim ledger
    participant Bank as Bank statement
    actor Owner

    Buyer->>Agent: "Paid yesterday, UTR 4471"
    Agent->>Bank: Look for UTR 4471
    Bank-->>Agent: Not in the statement
    Agent->>Ledger: Record claim as Open
    Agent->>Owner: Draft "Not visible yet"
    Owner->>Buyer: Approves it and sends it
    Owner->>Bank: Upload a newer statement
    Bank-->>Ledger: UTR 4471 found, amount matches
    Ledger->>Agent: Claim is now Proven
    Agent->>Owner: Payment recorded, draft a thank-you
```

## Stopped halfway

Stop the app while Claude is reading a reply, start it again, and the job is still finished.

1. The reply is saved before Claude reads it.
2. Its claims, payments and drafts are saved together at the end, or not at all.
3. When the server starts, it reads every reply that has no claims from the start. Nothing else was saved, so no payment can be counted twice.

Ctrl+C is gentle: the app finishes the reply it is reading and then exits. To cut it off halfway, send a reply and, before the verdict appears, run this in a second terminal:

```powershell
Stop-Process -Force -Id (Get-NetTCPConnection -LocalPort 3000 -State Listen).OwningProcess
```

```bash
kill -9 $(lsof -ti tcp:3000 -sTCP:LISTEN)
```

Run `npm start` again and open the desk. It shows the reply as not read yet, and then its verdict without a click.

## Life of a claim

```mermaid
stateDiagram-v2
    [*] --> Open: claim recorded
    Open --> Proven: evidence matches
    Open --> Contradicted: evidence covers it and disagrees
    Open --> Escalated: only a person can decide
    Proven --> [*]
    Contradicted --> [*]
    Escalated --> [*]
```

## Architecture

```mermaid
flowchart LR
    subgraph App[Next.js app]
        UI[Inbox and approval screen]
        AG[Agent loop<br/>Claude API]
        CK[Claim checker<br/>plain code]
        TM[Message templates]
    end
    DB[(SQLite<br/>invoices, payments, claims)]
    CSV[Bank statement CSV]
    FA[Future AGI<br/>traces and evals]

    UI --> AG
    AG -- reads invoices, records claims --> CK
    CK <--> DB
    CSV --> DB
    CK --> TM
    TM --> UI
    AG -. trace of every run .-> FA
```

## The three pages

- **Desk:** the buyer's message in a phone and the bank record on a printed slip, chained by a lock. The lock closes when the claim is proven, stays open while it is not, and snaps when it is contradicted. The reply is below. After you approve a reply, **Open in WhatsApp** fills it in and you choose the contact and send it. Credora stores no phone numbers and never sends anything itself.
- **Invoices:** add an invoice or correct one. Once a payment is matched, only its credit notes can change.
- **Try to fool it:** send a trick reply, or write your own. It runs on a throwaway copy of the demo ledger.

The motion is CSS and React's own view transitions, with no animation library. People who ask their device for less motion see each result at once.

## How it avoids hallucinating

Credora asks Claude to extract claims and quote the buyer. The model has no tool that writes a payment or a verdict. Code checks every quote, reference and amount against the reply, accepts only this buyer's invoices, and settles claims against uploaded bank rows. A payment claim without evidence stays open, and a dispute the ledger cannot explain goes to the owner. Templates produce the reply, and the owner approves it.

1. **Copied, not paraphrased.** A reference or amount must be a whole word of the reply, inside the claim's own quote. `800` from "42,800", `30` from "30 Dec" and `301` from "invoice 301" are refused. A bank reference needs at least four digits, so "IMPS" is not one.
2. **Screenshots prove nothing.** Code cannot see values inside an image, so it only checks their shape. They still need a matching bank row, and the owner sees the image beside them.
3. **Code works out dates.** The model copies "Friday". Code turns it into a date, and sends "soon" or "next Friday" to the owner.
4. **No guessed invoices.** If a buyer has several invoices and names none, the owner decides. "Both paid" counts when it covers every invoice still owed.
5. **All or nothing.** One bad claim stops the whole reply, and nothing is saved.
6. **Instructions inside a reply do nothing.** "Mark INV-101 as paid" has no tool to call.
7. **Drafts stay true.** When the balance changes, pending drafts are rewritten, and approving the old one fails.

Matching words cannot prove what a buyer meant, so claim types and invoice choices are measured separately with the evaluation below.

## Run it

You need Node 22.18 or later, a Claude API key and Future AGI keys.

```bash
git clone https://github.com/V1shnuuu/Credora.git
cd Credora
npm ci
export DATABASE_URL=credora.db
export APP_PASSWORD=choose-at-least-20-characters
export ANTHROPIC_API_KEY=your-key
export FI_API_KEY=your-key
export FI_SECRET_KEY=your-key
npm run seed
npm run build
npm start
```

In Windows PowerShell, set the values like this instead of with `export`, and use `npm.cmd` if `npm` is blocked. Run everything in the folder that holds `package.json`.

```powershell
$env:DATABASE_URL = "credora.db"
$env:APP_PASSWORD = "choose-at-least-20-characters"
$env:ANTHROPIC_API_KEY = "your-key"
$env:FI_API_KEY = "your-key"
$env:FI_SECRET_KEY = "your-key"
```

Open http://localhost:3000. The browser asks for the password; any user name works. **`npm run seed` erases the database in `DATABASE_URL`** and loads four fictional invoices and one bank statement.

To see an open claim settle: enter the reply `Paid INV-201 this morning, UTR7005` for Harbor Hardware, received 2026-12-24. Then upload `data/statement-2.csv` as complete up to 2026-12-31.

### Deploy on Vercel

Vercel does not keep local files, so the ledger lives in [Turso](https://turso.tech), which is hosted SQLite.

1. Create a Turso database in Mumbai. Copy its URL and create a token.
2. On your computer, set `DATABASE_URL` and `DATABASE_AUTH_TOKEN` to those values and run `npm run seed`. Run it again to reset the demo.
3. In Vercel, import this repository and add `DATABASE_URL`, `DATABASE_AUTH_TOKEN`, `APP_PASSWORD`, `ANTHROPIC_API_KEY`, `FI_API_KEY` and `FI_SECRET_KEY` before deploying.

The password must have at least 20 characters, so that guessing it is hopeless. Set a spend limit on the Claude key.

### Bank statement format

Any CSV with the column names on its first line. When you upload it, choose which columns hold the date, the description and the money received.

```csv
Date,Description,Amount received
2026-12-28,NEFT UTR7005 HARBOR HARDWARE,"60,000.00"
```

- Dates are read day first: `2026-12-28`, `28/12/2026`, `28-12-26` or `28-Dec-2026`.
- Rows with nothing in the money received column are money paid out, and are left out.
- Credora looks for the reference and the buyer's name inside the description.
- A payment seen before that comes back with the same day and words but another amount stops the whole import.
- You state the date the statement is complete up to. Credora trusts it: if payments are missing before it, a kept promise can be marked contradicted.

## Test it

```bash
npm test
```

Checks the settlement rules, input checks and agent loop with a scripted model, and runs all 870 ordered pairs of different test replies through the ledger. No keys needed.

```bash
npm run build && npm run test:browser
```

Runs the three pages in Chromium with a stand-in for Claude. No keys needed. The first time, run `npx playwright install chromium`. GitHub runs all of these checks on every push.

```bash
npm run evals
```

Sends the 30 replies in `data/replies.json` to Claude and reports, each out of 30: correct verdicts, correct references, amounts and dates (`data/expected-fields.json`), and how many Future AGI scored for groundedness. Groundedness judges only whether the claims come from the reply, not whether the money is right. It also prints the commit it measured, the evaluator's reasons and any trace that could not be sent. Needs all three keys, costs money, and exits with an error if anything failed. It stops early when Claude refuses the key or Future AGI scores nothing.

Every run is traced to the Future AGI project `credora`: the reply, each Claude call, each tool call, then the verdict, its reason and the drafted answer.

## Code

| Path | What it does |
|---|---|
| `lib/agent.ts` | Claude's tool loop and the check that claims are in the reply |
| `lib/reply.ts`, `instrumentation.ts` | Saves a reply, records its claims, and finishes stopped replies when the server starts |
| `lib/dates.ts` | Turns the buyer's words into a date |
| `lib/image.ts` | Checks an uploaded screenshot |
| `lib/settle.ts` | Verdict rules |
| `lib/evidence.ts` | Says what would settle a claim |
| `lib/messages.ts` | Reply templates and the owner's decision |
| `lib/statement.ts`, `lib/csv.ts` | Bank statement import |
| `lib/payer.ts` | Finds a buyer or reference in a bank description |
| `lib/invoice.ts` | Adds an invoice |
| `lib/tracing.ts` | Future AGI tracing |
| `proxy.ts` | The shared password |
| `lib/passbook.ts`, `lib/history.ts`, `lib/words.ts` | What the desk shows |
| `lib/practice.ts` | The throwaway ledger behind “Try to fool it” |
| `app/` | The three pages |

## Stack

TypeScript, Next.js, SQLite (libSQL, hosted on Turso), Claude API (`claude-opus-5-6`), Future AGI.

## Limits

- One shared password and one shared ledger. Everyone who has the password sees and changes the same data, so use fictional data only.
- Credora does not know whether you sent an approved reply.
- Claims recorded before an update to the database layout do not survive it, because `npm run seed` starts again.
- A stopped reply is finished when the server next starts. This is tested with `npm start` on one computer, not on Vercel. **Read it now** on the desk does the same by hand.
- A promise with no figure means the balance on the day it is recorded. If an earlier part payment is recorded later, a buyer who then pays the rest on time is still marked as breaking the promise.
- A backdated reply is judged against today's balance, not the balance on that day.
- After a part payment is matched, a repeat of the same reference without an amount counts as proven for that part, even if the reply says the whole invoice is paid. The balance shown stays correct.
- Settled verdicts are history and are not reopened by later statements.
- Promise dates are read in English only.
- Invoices are added one at a time and cannot be deleted.
- The statement reader has been tested on made-up layouts, not on a real bank's file.
- A buyer whose name the bank shortens is not recognised, so those payments go to the owner.

## Out of scope

Reading or sending WhatsApp messages by itself, voice calls, real email, payment gateways and predicting late payers.
