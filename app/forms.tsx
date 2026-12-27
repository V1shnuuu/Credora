"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { parseCsv } from "../lib/csv.ts";
import { accept, addReply, addStatement, createInvoice, decide, undo, type Result } from "./actions.ts";

/** Submits without resetting the form, so nothing typed is lost when an action fails. */
function useAction(action: (form: FormData) => Promise<Result>, onSuccess: (form: HTMLFormElement) => void) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    const form = event.currentTarget;
    const data = new FormData(form, (event.nativeEvent as SubmitEvent).submitter);
    start(async () => {
      try {
        const result = await action(data);
        setError(result.error);
        if (!result.error) onSuccess(form);
      } catch {
        setError("Credora could not be reached. Nothing you typed was lost. Check the ledger before trying again.");
      } finally {
        busy.current = false;
      }
    });
  };
  return { pending, error, onSubmit };
}

function Problem({ id, children }: { id: string; children: ReactNode }) {
  return <p className="problem" id={id} role="alert">{children}</p>;
}

export function ReplyForm({ buyers, today }: { buyers: string[]; today: string }) {
  const router = useRouter();
  const { pending, error, onSubmit } = useAction(addReply, (form) => {
    form.reset();
    form.closest("details")!.open = false;
    router.push("/");
  });
  return (
    <form onSubmit={onSubmit}>
      <div className="row">
        <label>
          Buyer
          <select name="buyer">{buyers.map((buyer) => <option key={buyer}>{buyer}</option>)}</select>
        </label>
        <label>
          Received
          <input type="date" name="received" defaultValue={today} required />
        </label>
      </div>
      <label>
        What the buyer wrote
        <textarea name="text" rows={3} required placeholder="Paid INV-201 this morning, UTR7005" aria-describedby={error ? "reply-problem" : undefined} />
      </label>
      <label>
        Payment screenshot, if they sent one (PNG or JPEG, up to 2 MB)
        <input type="file" name="screenshot" accept="image/png,image/jpeg" />
      </label>
      {error && <Problem id="reply-problem">{error}</Problem>}
      <button disabled={pending}>{pending ? "Reading the reply…" : "Check reply"}</button>
    </form>
  );
}

const closeForm = (form: HTMLFormElement) => {
  form.reset();
  form.closest("details")!.open = false;
};

const COLUMNS = [
  { name: "date", label: "Date column" },
  { name: "description", label: "Description column" },
  { name: "amount", label: "Money received column" },
];

export function StatementForm() {
  const [header, setHeader] = useState<string[]>([]);
  const { pending, error, onSubmit } = useAction(addStatement, (form) => {
    closeForm(form);
    setHeader([]);
  });
  const readHeader = async (file: File | undefined) => setHeader(file ? (parseCsv(await file.text())[0] ?? []) : []);
  return (
    <form onSubmit={onSubmit}>
      <div className="row">
        <label>
          CSV file from your bank
          <input type="file" name="file" accept=".csv" required aria-describedby="statement-help" onChange={(event) => readHeader(event.target.files?.[0])} />
        </label>
        <label>
          Complete up to
          <input type="date" name="through" required aria-describedby="statement-help" />
        </label>
      </div>
      {header.length > 0 && (
        <div className="row" key={header.join()}>
          {COLUMNS.map(({ name, label }, at) => (
            <label key={name}>
              {label}
              <select name={name} defaultValue={header[at]}>{header.map((column, index) => <option key={index}>{column}</option>)}</select>
            </label>
          ))}
        </div>
      )}
      <p className="help" id="statement-help">
        The first line must hold the column names, so delete any lines your bank puts above them. You confirm that no payment is
        missing up to this date, because promises with no payment by then are marked contradicted.
      </p>
      {error && <Problem id="statement-problem">{error}</Problem>}
      <button disabled={pending || header.length === 0}>{pending ? "Rechecking open claims…" : "Upload statement"}</button>
    </form>
  );
}

export function InvoiceForm({ buyers }: { buyers: string[] }) {
  const { pending, error, onSubmit } = useAction(createInvoice, closeForm);
  return (
    <form onSubmit={onSubmit}>
      <div className="row">
        <label>Invoice number<input name="ref" required placeholder="INV-302" /></label>
        <label>
          Buyer, as the bank writes the name
          <input name="buyer" required list="buyers" />
          <datalist id="buyers">{buyers.map((buyer) => <option key={buyer} value={buyer} />)}</datalist>
        </label>
        <label>Total in rupees<input name="total" required inputMode="decimal" placeholder="1,18,000" /></label>
        <label>Credit notes in rupees<input name="credit" required inputMode="decimal" defaultValue="0" /></label>
        <label>Due date<input type="date" name="due" required /></label>
      </div>
      {error && <Problem id="invoice-problem">{error}</Problem>}
      <button disabled={pending}>{pending ? "Adding…" : "Add invoice"}</button>
    </form>
  );
}

/** Lets the owner accept the payment a claim points to, or take back a match. */
export function MatchForm({ claim, kind }: { claim: number; kind: "accept" | "undo" }) {
  const { pending, error, onSubmit } = useAction(kind === "accept" ? accept : undo, () => {});
  return (
    <form onSubmit={onSubmit} className="match">
      <input type="hidden" name="claim" value={claim} />
      {error && <Problem id="match-problem">{error}</Problem>}
      <button className="quiet" disabled={pending}>{kind === "accept" ? "Accept this payment" : "Undo match"}</button>
    </form>
  );
}

export function DecideForm({ id }: { id: number }) {
  const { pending, error, onSubmit } = useAction(decide, () => {});
  return (
    <form onSubmit={onSubmit}>
      <input type="hidden" name="id" value={id} />
      {error && <Problem id="decide-problem">{error}</Problem>}
      <div className="buttons">
        <button name="status" value="sent" disabled={pending}>Approve reply</button>
        <button name="status" value="rejected" className="quiet" disabled={pending}>Reject</button>
      </div>
      <p className="help">Simulated: approving records your decision here. No message is sent to the buyer.</p>
    </form>
  );
}
