import Link from "next/link";
import { redirect } from "next/navigation";
import { all, type ClaimType, type Db, type Message, type Verdict } from "../lib/db.ts";
import { formatRupees } from "../lib/money.ts";
import { db } from "../lib/server.ts";
import { claimDetail, countVerdicts, listClaims, listInvoices } from "../lib/view.ts";
import { DecideForm, ReplyForm, StatementForm } from "./forms.tsx";

export const dynamic = "force-dynamic";
/** Seconds. Checking one reply takes several Claude calls. */
export const maxDuration = 60;

const ICONS: Record<Verdict, string> = { open: "○", proven: "✓", contradicted: "✕", escalated: "!" };
const TYPES: Record<ClaimType, string> = { paid: "Says it is paid", promise: "Promises to pay", wrong_amount: "Disputes the amount", other: "Something else" };
const DECISIONS: Record<Message["status"], string> = { pending: "Draft reply", sent: "Approved (simulated, not sent)", rejected: "Rejected" };

function VerdictTag({ verdict }: { verdict: Verdict }) {
  return <strong className={`verdict ${verdict}`}><span aria-hidden="true">{ICONS[verdict]}</span> {verdict}</strong>;
}

function Quoted({ text, quote }: { text: string; quote: string }) {
  const at = text.indexOf(quote);
  return <blockquote>{text.slice(0, at)}<mark>{quote}</mark>{text.slice(at + quote.length)}</blockquote>;
}

function Counted({ count, one, many }: { count: number; one: string; many: string }) {
  return <li><strong>{count}</strong> {count === 1 ? one : many}</li>;
}

function Detail({ store, id }: { store: Db; id: number }) {
  const { claim, messages, payments, invoice, settledBy, record, screenshot } = claimDetail(store, id);
  const draft = messages.find((message) => message.status === "pending");
  return (
    <section className={`detail edge-${claim.verdict}`} id="claim" aria-labelledby="claim-title">
      <header>
        <h2 id="claim-title">{claim.buyer}{claim.invoice_ref && ` · ${claim.invoice_ref}`}</h2>
        <VerdictTag verdict={claim.verdict} />
      </header>
      <p className="reason">{claim.reason}</p>

      <div className="sides">
        <div>
          <h3>The buyer says</h3>
          <Quoted text={claim.text} quote={claim.quote} />
          <dl>
            <div><dt>Claim</dt><dd>{TYPES[claim.type]}</dd></div>
            <div><dt>Received</dt><dd>{claim.received}</dd></div>
            {claim.utr && <div><dt>Reference</dt><dd>{claim.utr}</dd></div>}
            {claim.amount !== null && <div><dt>Amount</dt><dd>{formatRupees(claim.amount)}</dd></div>}
            {claim.date && <div><dt>Promised by</dt><dd>{claim.date}</dd></div>}
          </dl>
          {screenshot.data && (
            <figure>
              <img src={`data:${screenshot.type};base64,${screenshot.data}`} alt="Payment screenshot sent by the buyer" />
              <figcaption>
                A screenshot is a claim, not proof.
                {claim.source === "screenshot" && " The reference and amount above were read from it. Check that they match the image."}
              </figcaption>
            </figure>
          )}
        </div>

        <div>
          <h3>The records say</h3>
          {!invoice ? (
            <p>This is not about a payment or an amount, so there is no record to check.</p>
          ) : (
            <>
              {payments.length === 0 && <p>No bank payment from this buyer is waiting to be matched.</p>}
              <ul className="rows">
                {payments.map((payment) => (
                  <li key={payment.utr}>
                    <span><strong>{payment.utr}</strong> {payment.date}</span>
                    <strong className="money">{formatRupees(payment.amount)}</strong>
                    <span>from {payment.payer}</span>
                    <span className="money">{payment.invoice_ref ? `paid ${payment.invoice_ref}` : "not matched"}</span>
                  </li>
                ))}
              </ul>
              <table className="sum">
                <caption>{invoice.ref} today</caption>
                <tbody>
                  <tr><th scope="row">Invoice total</th><td>{formatRupees(invoice.total)}</td></tr>
                  <tr><th scope="row">Credit notes</th><td>−{formatRupees(invoice.credit)}</td></tr>
                  <tr><th scope="row">Payments</th><td>−{formatRupees(invoice.paid)}</td></tr>
                  <tr><th scope="row">Balance due</th><td>{formatRupees(invoice.balance)}</td></tr>
                </tbody>
              </table>
            </>
          )}
        </div>
      </div>

      <div className="settle">
        <h3>What would settle this</h3>
        <p>{settledBy}</p>
      </div>

      <h3>Your reply</h3>
      {messages.map((message) => (
        <div className="message" key={message.id}>
          <span className="status">{DECISIONS[message.status]}</span>
          <p>{message.body}</p>
        </div>
      ))}
      {draft && <DecideForm key={claim.id} id={draft.id} />}

      <h3>{claim.buyer} so far</h3>
      <ul className="record">
        <Counted count={record.paid_proven} one="payment claim proven" many="payment claims proven" />
        <Counted count={record.paid_contradicted} one="payment claim contradicted" many="payment claims contradicted" />
        <Counted count={record.promises_kept} one="promise kept" many="promises kept" />
        <Counted count={record.promises_missed} one="promise missed" many="promises missed" />
      </ul>
    </section>
  );
}

export default async function Page({ searchParams }: { searchParams: Promise<{ claim?: string; verdict?: string }> }) {
  const { claim, verdict } = await searchParams;
  const store = db();
  const counts = countVerdicts(store);
  const total = counts.reduce((sum, { count }) => sum + count, 0);
  const claims = listClaims(store, verdict);
  const invoices = listInvoices(store);
  const [coverage] = all<{ through: string }>(store, "SELECT through FROM coverage");
  const selected = claim ? Number(claim) : undefined;
  const buyers = [...new Set(invoices.map((invoice) => invoice.buyer))];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const filter = verdict ? `verdict=${verdict}&` : "";
  // The selection always lives in the URL, so a new claim never replaces the one being read.
  if (selected === undefined && claims[0]) redirect(`/?${filter}claim=${claims[0].id}`);

  return (
    <>
      <header className="strip">
        <h1>Credora</h1>
        <p>Don&apos;t trust the reply. Prove it.</p>
        <p className="facts"><span>Fictional data</span><span>Bank statements to {coverage?.through ?? "no date yet"}</span></p>
      </header>
      <main>
        <div className="actions">
          <details name="action" open={total === 0}>
            <summary>Check reply</summary>
            <ReplyForm buyers={buyers} today={today} />
          </details>
          <details name="action">
            <summary>Upload statement</summary>
            <StatementForm />
          </details>
        </div>

        {total === 0 ? (
          <section className="empty">
            <h2>Start with something a buyer wrote</h2>
            <ol>
              <li><strong>Check a reply.</strong> Try “Paid INV-201 this morning, UTR7005” from Harbor Hardware, received 24 December 2026.</li>
              <li><strong>See the verdict.</strong> It stays open, because no bank statement shows that reference yet.</li>
              <li><strong>Upload a newer statement.</strong> The claim settles itself, and the reply to the buyer is redrafted.</li>
            </ol>
          </section>
        ) : (
          <div className="workspace">
            <nav aria-label="Claims">
              <ul className="filters">
                <li><Link href="/" aria-current={verdict ? undefined : "true"}>All claims {total}</Link></li>
                {counts.filter(({ count }) => count > 0).map((item) => (
                  <li key={item.verdict}>
                    <Link href={`/?verdict=${item.verdict}`} aria-current={verdict === item.verdict ? "true" : undefined}>{item.verdict} {item.count}</Link>
                  </li>
                ))}
              </ul>
              {claims.length === 0 && <p>No claims with this verdict.</p>}
              <ul className="claims">
                {claims.map((item) => (
                  <li key={item.id}>
                    <Link href={`/?${filter}claim=${item.id}#claim`} aria-current={item.id === selected ? "true" : undefined}>
                      <span className="who">{item.buyer}{item.invoice_ref && ` · ${item.invoice_ref}`}</span>
                      <VerdictTag verdict={item.verdict} />
                      <span className="quote">{item.quote}</span>
                      <span className="next">
                        {item.source === "screenshot" && "From a screenshot · "}
                        {item.pending ? "Reply needs your decision" : item.verdict === "open" ? "Waiting for evidence" : "Decided"}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            {selected !== undefined && <Detail store={store} id={selected} />}
          </div>
        )}

        <h2>Invoices</h2>
        <div className="scroll">
          <table>
            <thead><tr><th>Invoice</th><th>Buyer</th><th>Due</th><th className="money">Balance</th></tr></thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.ref}>
                  <td>{invoice.ref}</td><td>{invoice.buyer}</td><td>{invoice.due}</td><td className="money">{formatRupees(invoice.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </>
  );
}
