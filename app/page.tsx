import Link from "next/link";
import { redirect } from "next/navigation";
import { ViewTransition } from "react";
import { formatDay, today } from "../lib/dates.ts";
import { buyers, type Db, type Message, type Step } from "../lib/db.ts";
import type { Entry } from "../lib/passbook.ts";
import { formatRupees } from "../lib/money.ts";
import { db, isTraced } from "../lib/server.ts";
import { claimDetail, countVerdicts, listClaims, overview, unreadReplies } from "../lib/view.ts";
import { claimTitle, nothingFound, verdictWord } from "../lib/words.ts";
import { Amount } from "./amount.tsx";
import { DecideForm, MatchForm, Panel, ReplyForm, UnreadForm } from "./forms.tsx";
import { Header } from "./header.tsx";
import { Avatar, Icon, type Picture } from "./icons.tsx";
import { Pair } from "./pair.tsx";
import { Slide } from "./slide.tsx";

export const dynamic = "force-dynamic";
/** Seconds. Checking one reply takes several Claude calls. */
export const maxDuration = 60;

const FILTERS = { open: "Open", contradicted: "Contradicted", escalated: "Your call", proven: "Proven" };

function Marked({ text, quote }: { text: string; quote: string }) {
  const at = text.indexOf(quote);
  return <blockquote>{text.slice(0, at)}<mark>{quote}</mark>{text.slice(at + quote.length)}</blockquote>;
}

function Account({ entries, due }: { entries: Entry[]; due: number }) {
  return (
    <dl className="account">
      {entries.map((entry, at) => (
        <div key={at}>
          <dt>{entry.text}{entry.date && <small>{formatDay(entry.date)}</small>}</dt>
          <dd>{entry.amount < 0 ? `−${formatRupees(-entry.amount)}` : formatRupees(entry.amount)}</dd>
        </div>
      ))}
      <div className="due"><dt>Still due</dt><dd>{formatRupees(due)}</dd></div>
    </dl>
  );
}

function Reply({ messages, claimId }: { messages: Message[]; claimId: number }) {
  const latest = messages.at(-1)!;
  const earlier = messages.slice(0, -1);
  return (
    <section className={`reply ${latest.status}`} aria-labelledby="reply-title">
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
          <p><Icon name="proven" />Approved. You send it yourself.</p>
          <a className="solid" href={`https://wa.me/?text=${encodeURIComponent(latest.body)}`} target="_blank" rel="noreferrer"><Icon name="send" />Open in WhatsApp</a>
        </div>
      )}
    </section>
  );
}

/** Who moved this claim along: the verdict itself, the buyer, the bank or the owner. */
function stepIcon({ what, verdict }: Step): Picture {
  if (verdict) return verdict;
  if (what.startsWith("Buyer")) return "desk";
  return what.startsWith("You") ? "person" : "bank";
}

function Detail({ store, id }: { store: Db; id: number }) {
  const { claim, messages, entries, bank, unmatched, steps, invoice, settledBy, record, screenshot, acceptable } = claimDetail(store, id);
  return (
    <main id="claim">
      <div className={`heading ${claim.verdict}`}>
        <p className="stamp"><Icon name={claim.verdict} />{verdictWord(claim)}</p>
        <h1>{claimTitle(claim)}</h1>
        <p className="reason">{claim.reason}</p>
      </div>

      <Pair
        key={claim.verdict}
        verdict={claim.verdict}
        name={claim.buyer}
        note={formatDay(claim.received)}
        said={
          <>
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
          </>
        }
        shown={
          bank ? (
            <>
              <h2>Bank record</h2>
              <p className="figure"><Amount paise={bank.amount} delay={900} /></p>
              <p>{formatDay(bank.date)}</p>
              <p>{bank.description}</p>
              <div className="bars" aria-hidden="true" />
              {(claim.verdict === "contradicted" || claim.verdict === "open") && <p>What would settle this: {settledBy}</p>}
              {acceptable && <MatchForm key={`accept-${claim.id}`} claim={claim.id} kind="accept" />}
              {claim.verdict === "proven" && <MatchForm key={`undo-${claim.id}`} claim={claim.id} kind="undo" />}
            </>
          ) : (
            <>
              <h2>Bank record</h2>
              {claim.type === "wrong_amount" ? <p className="figure"><Amount paise={invoice!.balance} delay={900} /></p> : <p className="figure none">{nothingFound(claim)}</p>}
              <div className="blanks" aria-hidden="true"><i /><i /></div>
              <p>What would settle this: {settledBy}</p>
            </>
          )
        }
      />

      <Reply messages={messages} claimId={claim.id} />

      <div className="facts">
        {invoice && (
          <section>
            <h2>How {invoice.ref} adds up</h2>
            <Account entries={entries} due={invoice.balance} />
            {unmatched.length > 0 && (
              <p className="help">
                Also from this buyer, not matched to anything: {unmatched.map((payment) => `${formatRupees(payment.amount)} on ${formatDay(payment.date)}`).join(", ")}.
              </p>
            )}
          </section>
        )}
        <section>
          <h2>What happened</h2>
          <ol className="steps">
            {steps.map((step) => <li key={step.id} className={step.verdict ?? undefined}><Icon name={stepIcon(step)} /><span>{step.what}</span><small>{formatDay(step.day)}</small></li>)}
          </ol>
          <p className="help">
            {claim.buyer} so far: {record.paid_proven} payment claims proven, {record.paid_contradicted} contradicted. {record.promises_kept} promises kept, {record.promises_missed} broken.
          </p>
        </section>
      </div>
      <p className="help">All businesses, invoices and payments here are fictional.</p>
    </main>
  );
}

function Start({ people }: { people: string[] }) {
  return (
    <main className="begin">
      <div className="heading">
        <h1>A buyer says they paid. Did they?</h1>
        <p className="reason">Don’t trust the reply. Prove it. Credora checks every reply against your bank statement, then drafts the answer.</p>
        <Panel label="Check your first reply" title="Check a reply" icon="search"><ReplyForm buyers={people} today={today()} /></Panel>
        <p className="help">Try the one shown here, received 24 December 2026.{!isTraced() && " Future AGI tracing is off, because no keys are set."}</p>
      </div>
      <Pair
        verdict="open"
        name="Harbor Hardware"
        note="24 Dec 2026"
        said={<blockquote>Paid INV-201 this morning, <mark>UTR7005</mark></blockquote>}
        shown={
          <>
            <h2>Bank record</h2>
            <p className="figure none">Nothing yet</p>
            <div className="blanks" aria-hidden="true"><i /><i /></div>
            <p>The lock stays open until a statement shows UTR7005.</p>
          </>
        }
      />
    </main>
  );
}

export default async function Desk({ searchParams }: { searchParams: Promise<{ claim?: string; verdict?: string }> }) {
  const { claim, verdict } = await searchParams;
  const store = db();
  // A link can outlive its claim, because resetting the demo starts the ledger again.
  if (claim && !listClaims(store, undefined).some(({ id }) => String(id) === claim)) redirect("/");
  const counts = countVerdicts(store).filter(({ count }) => count > 0);
  const claims = listClaims(store, verdict);
  const unread = unreadReplies(store);
  const { unproven, pending, through } = overview(store);
  const filter = verdict ? `verdict=${verdict}&` : "";
  // The selection always lives in the URL, so a new claim never replaces the one being read.
  if (!claim && claims[0]) redirect(`/?${filter}claim=${claims[0].id}`);

  return (
    <>
      <Header store={store} here="/" />
      <Slide><div className="desk">
        {claims.length + counts.length + unread.length > 0 && <nav className="queue" aria-label="Claims">
          <h2>{unread.length > 0 ? `${unread.length === 1 ? "1 reply" : `${unread.length} replies`} not read yet` : pending === 0 ? "Nothing needs you" : pending === 1 ? "1 reply to settle" : `${pending} replies to settle`}</h2>
          {unread.map((reply) => <UnreadForm key={reply.id} {...reply} />)}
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
                  <Avatar name={item.buyer} />
                  <span className="who">{item.buyer}</span> <span className={`word ${item.verdict}`}><Icon name={item.verdict} />{verdictWord(item)}</span>
                  <span className="quote">{item.quote}</span>
                  {item.pending > 0 && <span className="state">Needs your reply</span>}
                </Link>
              </li>
            ))}
          </ul>
          <dl>
            <div><dt>Statements complete to</dt><dd>{through ? formatDay(through) : "None yet"}</dd></div>
            <div><dt>Said to be paid, not proven</dt><dd>{formatRupees(unproven)}</dd></div>
            {!isTraced() && <div><dt>Future AGI tracing</dt><dd>Off, no keys set</dd></div>}
          </dl>
        </nav>}
        {claim ? (
          <ViewTransition key={claim} name="claim" share="swap" enter="swap" default="none"><Detail store={store} id={Number(claim)} /></ViewTransition>
        ) : (
          <Start people={buyers(store)} />
        )}
      </div></Slide>
    </>
  );
}
