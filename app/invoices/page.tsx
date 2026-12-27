import { formatDay } from "../../lib/dates.ts";
import { buyers } from "../../lib/db.ts";
import { formatRupees } from "../../lib/money.ts";
import { db } from "../../lib/server.ts";
import { listInvoices } from "../../lib/view.ts";
import { InvoiceForm, Panel } from "../forms.tsx";
import { Header } from "../header.tsx";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export default function Invoices() {
  const store = db();
  const invoices = listInvoices(store);
  const known = buyers(store);
  const due = invoices.reduce((sum, invoice) => sum + invoice.balance, 0);
  return (
    <>
      <Header store={store} here="/invoices" />
      <main className="page">
        <div className="heading">
          <h1>{formatRupees(due)} still due</h1>
          <Panel label="Add invoice" title="Add an invoice" look="plain"><InvoiceForm buyers={known} /></Panel>
        </div>
        <div className="scroll">
          <table className="book wide">
            <thead><tr><th scope="col">Invoice</th><th scope="col">Buyer</th><th scope="col">Due date</th><th scope="col">Total</th><th scope="col">Credit</th><th scope="col">Paid</th><th scope="col">Still due</th><th scope="col">Change</th></tr></thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.ref}>
                  <th scope="row">{invoice.ref}</th>
                  <td>{invoice.buyer}</td>
                  <td>{formatDay(invoice.due)}</td>
                  <td>{formatRupees(invoice.total)}</td>
                  <td>{formatRupees(invoice.credit)}</td>
                  <td>{formatRupees(invoice.paid)}</td>
                  <td><strong>{formatRupees(invoice.balance)}</strong></td>
                  <td><Panel label="Edit" title={`Edit ${invoice.ref}`} look="small"><InvoiceForm buyers={known} invoice={invoice} /></Panel></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="help">All businesses, invoices and payments here are fictional.</p>
      </main>
    </>
  );
}
