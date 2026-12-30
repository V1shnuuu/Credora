import { formatDay } from "../../lib/dates.ts";
import { buyers } from "../../lib/db.ts";
import { formatRupees } from "../../lib/money.ts";
import { db } from "../../lib/server.ts";
import { listInvoices } from "../../lib/view.ts";
import { InvoiceForm, Panel } from "../forms.tsx";
import { Header } from "../header.tsx";
import { Amount } from "../amount.tsx";
import { Avatar } from "../icons.tsx";
import { Slide } from "../slide.tsx";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** How much of an amount is covered, as a bar. Percentages, never negative. */
function Bar({ total, paid, credit }: { total: number; paid: number; credit: number }) {
  return (
    <span className="bar" aria-hidden="true">
      <i className="paid" style={{ width: `${(paid / total) * 100}%` }} />
      <i className="credit" style={{ width: `${(credit / total) * 100}%` }} />
    </span>
  );
}

export default function Invoices() {
  const store = db();
  const invoices = listInvoices(store);
  const known = buyers(store);
  const sum = (field: "balance" | "total" | "paid" | "credit") => invoices.reduce((all, invoice) => all + invoice[field], 0);
  return (
    <>
      <Header store={store} here="/invoices" />
      <Slide><main className="page">
        <div className="heading spread">
          <h1><Amount paise={sum("balance")} /> still due</h1>
          <Panel label="Add invoice" title="Add an invoice" icon="add"><InvoiceForm buyers={known} /></Panel>
        </div>
        <div className="total">
          <Bar total={sum("total")} paid={sum("paid")} credit={sum("credit")} />
          <p><span className="paid">{formatRupees(sum("paid"))} paid</span><span className="credit">{formatRupees(sum("credit"))} in credit notes</span><span className="due">{formatRupees(sum("balance"))} still due</span><span>of {formatRupees(sum("total"))} billed</span></p>
        </div>
        <div className="scroll">
          <table className="invoices">
            <thead><tr><th scope="col">Invoice</th><th scope="col">Buyer</th><th scope="col">Due date</th><th scope="col">Total</th><th scope="col">Credit</th><th scope="col">Paid</th><th scope="col">Still due</th><th scope="col">Change</th></tr></thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.ref}>
                  <th scope="row">{invoice.ref}</th>
                  <td><span className="buyer"><Avatar name={invoice.buyer} />{invoice.buyer}</span></td>
                  <td data-label="Due date">{formatDay(invoice.due)}</td>
                  <td data-label="Total">{formatRupees(invoice.total)}</td>
                  <td data-label="Credit">{formatRupees(invoice.credit)}</td>
                  <td data-label="Paid">{formatRupees(invoice.paid)}<Bar total={invoice.total} paid={invoice.paid} credit={invoice.credit} /></td>
                  <td data-label="Still due"><strong>{formatRupees(invoice.balance)}</strong></td>
                  <td><Panel label="Edit" icon="edit" title={`Edit ${invoice.ref}`} look="small"><InvoiceForm buyers={known} invoice={invoice} /></Panel></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="help">All businesses, invoices and payments here are fictional.</p>
      </main></Slide>
    </>
  );
}
