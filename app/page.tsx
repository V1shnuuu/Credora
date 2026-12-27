import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDay } from "../lib/dates.ts";
import type { Db, Message } from "../lib/db.ts";
import type { Entry } from "../lib/passbook.ts";
import { formatRupees } from "../lib/money.ts";
import { db } from "../lib/server.ts";
import { claimDetail, countVerdicts, listClaims, overview } from "../lib/view.ts";
import { claimTitle, verdictWord } from "../lib/words.ts";
import { DecideForm, MatchForm } from "./forms.tsx";
import { Header } from "./header.tsx";

export const dynamic = "force-dynamic";
/** Seconds. Checking one reply takes several Claude calls. */
export const maxDuration = 60;

const FILTERS = { open: "Open", contradicted: "Contradicted", escalated: "Your call", proven: "Proven" };

function Marked({ text, quote }: { text: string; quote: string }) {
  const at = text.indexOf(quote);
  return <blockquote>{text.slice(0, at)}<mark>{quote}</mark>{text.slice(at + quote.length)}</blockquote>;
}

function Passbook({ entries, due }: { entries: Entry[]; due: number }) {
  return (
    <>
      <div className="scroll">
        <table className="book">
          <thead><tr><th scope="col">Date</th><th scope="col">Entry</th><th scope="col">Amount</th></tr></thead>
          <tbody>
            {entries.map((entry, at) => (
              <tr key={at} className={entry.marked ? "marked" : undefined}>
                <td>{entry.date ? formatDay(entry.date) : "–"}</td>
                <td>{entry.text}</td>
                <td>{entry.amount < 0 ? `−${formatRupees(-entry.amount)}` : formatRupees(entry.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="due"><span>Still due</span><span>{formatRupees(due)}</span></p>
    </>
  );
}

function Reply({ messages, claimId }: { messages: Message[]; claimId: number }) {
  const latest = messages.at(-1)!;
  const earlier = messages.slice(0, -1);
  return (
    <section className="reply" aria-labelledby="reply-title">
      <div>
        <h2 id="reply-title">Your reply</h2>
        <p className="words">{latest.body}</p>
        {earlier.length > 0 && (
          <details>
            <summary>Earlier replies ({earlier.length})</summary>
            {earlier.map((message) => <p key={message.id}>{message.status === "approved" ? "Approved" : "Rejected"}: {message.body}</p>)}
          </details>
        )}
      </div>
      {latest.status === "pending" && <DecideForm key={claimId} id={latest.id} />}
      {latest.status === "rejected" && <p className="decided">Rejected</p>}
      {latest.status === "approved" && (
        <div className="decided">
          <p>Approved. You send it yourself.</p>
          <a className="whatsapp" href={`https://wa.me/?text=${encodeURIComponent(latest.body)}`} target="_blank" rel="noreferrer">Open in WhatsApp</a>
        </div>
      )}
    </section>
  );
}

function Detail({ store, id }: { store: Db; id: number }) {
  const { claim, messages, entries, unmatched, steps, invoice, settledBy, record, screenshot } = claimDetail(store, id);
  return (
    <main id="claim">
      <div className="heading">
        <div>
          <h1>{claimTitle(claim)}</h1>
          <p className="reason">{claim.reason}</p>
        </div>
        <p className={`stamp ${claim.verdict}`}>{verdictWord(claim)}</p>
      </div>

      <div className="pair">
        <section className="said">
          <h2>{claim.buyer} wrote, {formatDay(claim.received)}</h2>
          <Marked text={claim.text} quote={claim.quote} />
          {screenshot.data && (
            <figure>
              <img src={`data:${screenshot.type};base64,${screenshot.data}`} alt="Payment screenshot sent by the buyer" />
              <figcaption>
                A screenshot is a claim, not proof.
                {claim.source === "screenshot" && ` Credora read ${[claim.utr, claim.amount !== null && formatRupees(claim.amount)].filter(Boolean).join(" and ")} from it. Check that against the image.`}
              </figcaption>
            </figure>
          )}
          <p>{record.paid_proven} of their payment claims proven, {record.paid_contradicted} contradicted. {record.promises_kept} promises kept, {record.promises_missed} broken.</p>
        </section>
        <section className="shown">
          <h2>The passbook says</h2>
          {invoice ? <Passbook entries={entries} due={invoice.balance} /> : <p>This is not about a payment or an amount, so there is nothing to look up.</p>}
          {unmatched.length > 0 && (
            <p className="help">
              Also from this buyer and not matched: {unmatched.map((payment) => `${formatRupees(payment.amount)} on ${formatDay(payment.date)}`).join(", ")}.
            </p>
          )}
          <p className="settle"><strong>What would settle this:</strong> {settledBy}</p>
          {claim.payment_id !== null && claim.verdict === "escalated" && <MatchForm key={`accept-${claim.id}`} claim={claim.id} kind="accept" />}
          {claim.payment_id !== null && claim.verdict === "proven" && <MatchForm key={`undo-${claim.id}`} claim={claim.id} kind="undo" />}
        </section>
      </div>

      <ol className="steps" aria-label="What happened">
        {steps.map((step) => <li key={step.id} className={step.verdict ?? undefined}><strong>{formatDay(step.day)}</strong>{step.what}</li>)}
      </ol>

      <Reply messages={messages} claimId={claim.id} />
      <p className="help">All businesses, invoices and payments here are fictional.</p>
    </main>
  );
}

function Start() {
  return (
    <main>
      <h1>A buyer says they paid. Did they?</h1>
      <ol className="start">
        <li><strong>Check a reply.</strong> Try “Paid INV-201 this morning, UTR7005” from Harbor Hardware, received 24 December 2026.</li>
        <li><strong>See the verdict.</strong> It stays open, because no bank statement shows that reference yet.</li>
        <li><strong>Upload a newer statement.</strong> The claim settles itself and the reply is written again.</li>
      </ol>
      <p className="help">All businesses, invoices and payments here are fictional.</p>
    </main>
  );
}

export default async function Desk({ searchParams }: { searchParams: Promise<{ claim?: string; verdict?: string }> }) {
  const { claim, verdict } = await searchParams;
  const store = db();
  const counts = countVerdicts(store).filter(({ count }) => count > 0);
  const claims = listClaims(store, verdict);
  const { unproven, pending, through } = overview(store);
  const filter = verdict ? `verdict=${verdict}&` : "";
  // The selection always lives in the URL, so a new claim never replaces the one being read.
  if (!claim && claims[0]) redirect(`/?${filter}claim=${claims[0].id}`);

  return (
    <>
      <Header store={store} here="/" />
      <div className="desk">
        <nav className="queue" aria-label="Claims">
          <h2>{pending === 0 ? "Nothing needs you" : pending === 1 ? "1 reply to settle" : `${pending} replies to settle`}</h2>
          {counts.length > 1 && (
            <p className="filters">
              <Link href="/" aria-current={verdict ? undefined : "true"}>All</Link>
              {counts.map((item) => <Link key={item.verdict} href={`/?verdict=${item.verdict}`} aria-current={verdict === item.verdict ? "true" : undefined}>{FILTERS[item.verdict]} {item.count}</Link>)}
            </p>
          )}
          <ul>
            {claims.map((item) => (
              <li key={item.id}>
                <Link href={`/?${filter}claim=${item.id}`} aria-current={String(item.id) === claim ? "true" : undefined}>
                  <strong>{item.buyer}</strong> <span className={`word ${item.verdict}`}>{verdictWord(item)}</span>
                  <span className="quote">{item.quote}</span>
                  <span className="state">{item.pending ? "Needs your reply" : "Replied"}{item.source === "screenshot" && ", from a screenshot"}</span>
                </Link>
              </li>
            ))}
          </ul>
          <dl>
            <div><dt>Statements complete to</dt><dd>{through ? formatDay(through) : "None yet"}</dd></div>
            <div><dt>Said to be paid, not proven</dt><dd>{formatRupees(unproven)}</dd></div>
          </dl>
        </nav>
        {claim ? <Detail store={store} id={Number(claim)} /> : <Start />}
      </div>
    </>
  );
}
