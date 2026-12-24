import { all, balance, type Claim, type Invoice, type Message } from "../lib/db.ts";
import { formatRupees } from "../lib/money.ts";
import { db } from "../lib/server.ts";
import { addReply, addStatement, decide } from "./actions.ts";

export const dynamic = "force-dynamic";

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const store = db();
  const invoices = all<Invoice>(store, "SELECT * FROM invoices ORDER BY ref");
  const claims = all<Claim & { buyer: string }>(store, "SELECT claims.*, replies.buyer FROM claims JOIN replies ON replies.id = reply_id ORDER BY claims.id DESC");
  const messages = all<Message>(store, "SELECT * FROM messages ORDER BY id");
  const [coverage] = all<{ through: string }>(store, "SELECT through FROM coverage");
  const buyers = [...new Set(invoices.map((invoice) => invoice.buyer))];
  const today = new Date().toISOString().slice(0, 10);

  return (
    <main>
      <h1>Credora</h1>
      <p className="tagline">Don&apos;t trust the reply. Prove it.</p>
      {error && <p role="alert">{error}</p>}

      <div className="forms">
        <form action={addReply}>
          <h2>Buyer reply</h2>
          <label>
            Buyer
            <select name="buyer">{buyers.map((buyer) => <option key={buyer}>{buyer}</option>)}</select>
          </label>
          <label>
            Received
            <input type="date" name="received" defaultValue={today} required />
          </label>
          <label>
            Reply
            <textarea name="text" rows={3} required />
          </label>
          <button>Check claims</button>
        </form>

        <form action={addStatement}>
          <h2>Bank statement</h2>
          <p>Complete up to {coverage?.through ?? "no date yet"}.</p>
          <label>
            CSV file (date, utr, amount, payer)
            <input type="file" name="file" accept=".csv" required />
          </label>
          <label>
            Complete up to
            <input type="date" name="through" required />
          </label>
          <button>Upload and recheck</button>
        </form>
      </div>

      <h2>Claim ledger</h2>
      {claims.length === 0 && <p>No claims yet.</p>}
      {claims.map((claim) => (
        <article key={claim.id}>
          <header>
            <strong className={claim.verdict}>{claim.verdict}</strong>
            <span>
              {claim.buyer} · {claim.invoice_ref ?? "no invoice"} · {claim.type.replace("_", " ")}
              {claim.date && ` by ${claim.date}`}
            </span>
          </header>
          <blockquote>{claim.quote}</blockquote>
          <p>{claim.reason}</p>
          {messages
            .filter((message) => message.claim_id === claim.id)
            .map((message) => (
              <div className="message" key={message.id}>
                <span>
                  <em>{message.status}</em> {message.body}
                </span>
                {message.status === "pending" && (
                  <form action={decide}>
                    <input type="hidden" name="id" value={message.id} />
                    <button name="status" value="sent">Approve</button>
                    <button name="status" value="rejected" className="quiet">Reject</button>
                  </form>
                )}
              </div>
            ))}
        </article>
      ))}

      <h2>Invoices</h2>
      <table>
        <thead>
          <tr><th>Invoice</th><th>Buyer</th><th>Due</th><th>Balance</th></tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice.ref}>
              <td>{invoice.ref}</td>
              <td>{invoice.buyer}</td>
              <td>{invoice.due}</td>
              <td>{formatRupees(balance(store, invoice.ref))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </main>
  );
}
