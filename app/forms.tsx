"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { parseCsv } from "../lib/csv.ts";
import { formatRupees } from "../lib/money.ts";
import type { Practice } from "../lib/practice.ts";
import { Icon, type Picture } from "./icons.tsx";
import { Pair } from "./pair.tsx";
import { accept, addReply, addStatement, changeInvoice, createInvoice, decide, settleUnread, tryToFool, undo, type Result } from "./actions.ts";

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

/** A button that opens a form in a dialog. */
export function Panel({ label, title, look = "solid", icon, children }: { label: string; title: string; look?: "solid" | "glass" | "small"; icon: Picture; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className={look} onClick={() => dialog.current!.showModal()}><Icon name={icon} />{label}</button>
      <dialog ref={dialog} aria-label={title}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="small" onClick={() => dialog.current!.close()}><Icon name="close" />Close</button>
        </header>
        {children}
      </dialog>
    </>
  );
}

const closeForm = (form: HTMLFormElement) => {
  form.reset();
  form.closest("dialog")!.close();
};

export function ReplyForm({ buyers, today }: { buyers: string[]; today: string }) {
  const router = useRouter();
  const { pending, error, onSubmit } = useAction(addReply, (form) => {
    closeForm(form);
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
        <textarea name="text" rows={3} required maxLength={4000} placeholder="Paid INV-201 this morning, UTR7005" aria-describedby={error ? "reply-problem" : undefined} />
      </label>
      <label>
        Payment screenshot, if they sent one (PNG or JPEG, up to 2 MB)
        <input type="file" name="screenshot" accept="image/png,image/jpeg" />
      </label>
      {error && <Problem id="reply-problem">{error}</Problem>}
      <button className="solid" disabled={pending}>{pending ? "Reading the reply…" : "Check reply"}</button>
    </form>
  );
}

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
      <button className="solid" disabled={pending || header.length === 0}>{pending ? "Rechecking open claims…" : "Upload statement"}</button>
    </form>
  );
}

type Editable = { ref: string; buyer: string; total: number; credit: number; due: string; paid: number };

/** Adds an invoice, or corrects the one given. Fields that others rely on are read-only, and the server checks them again. */
export function InvoiceForm({ buyers, invoice }: { buyers: string[]; invoice?: Editable }) {
  const { pending, error, onSubmit } = useAction(invoice ? changeInvoice : createInvoice, closeForm);
  const locked = invoice !== undefined && invoice.paid > 0;
  const list = `buyers-${invoice?.ref ?? "new"}`;
  return (
    <form onSubmit={onSubmit}>
      <div className="row">
        <label>Invoice number<input name="ref" required placeholder="INV-302" defaultValue={invoice?.ref} readOnly={invoice !== undefined} /></label>
        <label>
          Buyer, as the bank writes the name
          <input name="buyer" required list={list} defaultValue={invoice?.buyer} readOnly={locked} />
          <datalist id={list}>{buyers.map((buyer) => <option key={buyer} value={buyer} />)}</datalist>
        </label>
        <label>Total in rupees<input name="total" required inputMode="decimal" placeholder="1,18,000" defaultValue={invoice && invoice.total / 100} readOnly={locked} /></label>
        <label>Credit notes in rupees<input name="credit" required inputMode="decimal" defaultValue={invoice ? invoice.credit / 100 : 0} /></label>
        <label>Due date<input type="date" name="due" required defaultValue={invoice?.due} readOnly={locked} /></label>
      </div>
      {locked && <p className="help">A payment is matched to this invoice, so only its credit notes can change.</p>}
      {error && <Problem id="invoice-problem">{error}</Problem>}
      <button className="solid" disabled={pending}>{pending ? "Saving…" : invoice ? "Save changes" : "Add invoice"}</button>
    </form>
  );
}

type Trick = { name: string; buyer: string; text: string; icon: Picture };

/** Lets anyone try to trick Credora on a copy of the demo ledger. */
export function FoolForm({ tricks, buyers }: { tricks: Trick[]; buyers: string[] }) {
  const [buyer, setBuyer] = useState(tricks[0]!.buyer);
  const [text, setText] = useState(tricks[0]!.text);
  const [practice, setPractice] = useState<Practice | null>(null);
  const [turn, setTurn] = useState(0);
  const { pending, error, onSubmit } = useAction(
    async (form) => {
      setPractice(null);
      const result = await tryToFool(form);
      setPractice(result.practice);
      setTurn((last) => last + 1);
      return result;
    },
    () => {},
  );
  return (
    <div className="fool">
      <ul className="tricks">
        {tricks.map((trick) => (
          <li key={trick.name}>
            <button type="button" className="small" aria-pressed={trick.text === text && trick.buyer === buyer} onClick={() => { setBuyer(trick.buyer); setText(trick.text); setPractice(null); }}><Icon name={trick.icon} />{trick.name}</button>
          </li>
        ))}
      </ul>
      <Pair
        verdict={practice?.claims[0]!.verdict ?? "open"}
        name={buyer}
        note="You are writing as this buyer"
        turn={turn}
        said={
          <form onSubmit={onSubmit}>
            <label>
              Write as
              <select name="buyer" value={buyer} onChange={(event) => setBuyer(event.target.value)}>{buyers.map((name) => <option key={name}>{name}</option>)}</select>
            </label>
            <label>
              Your message
              <textarea name="text" rows={4} required maxLength={4000} value={text} onChange={(event) => setText(event.target.value)} />
            </label>
            <button className="solid" disabled={pending}><Icon name="send" />{pending ? "Checking…" : "Send it"}</button>
          </form>
        }
        shown={
          <div aria-live="polite" className="outcome">
            {error && <><p className="figure none">Refused</p><p>{error}</p><p>Nothing was recorded.</p></>}
            {!error && !practice && <><h2>Credora says</h2><p className="figure none">{pending ? "Checking…" : "Your move"}</p><div className="blanks" aria-hidden="true"><i /><i /><i /></div></>}
            {!error && practice && (
              <>
                {practice.claims.map((claim, at) => (
                  <article key={at} className={claim.verdict}>
                    <p className="stamp"><Icon name={claim.verdict} />{claim.word}</p>
                    <p>{claim.reason}</p>
                    <p className="help">It would answer: “{claim.reply}”</p>
                  </article>
                ))}
                <ul className="balances">
                  {practice.balances.map(({ ref, before, after }) => (
                    <li key={ref}><span>{ref} still due</span><span>{before === after ? `${formatRupees(after)}, unchanged` : `${formatRupees(before)}, now ${formatRupees(after)}`}</span></li>
                  ))}
                </ul>
              </>
            )}
          </div>
        }
      />
    </div>
  );
}

/** Lets the owner accept the payment a claim points to, or take back a match. */
export function MatchForm({ claim, kind }: { claim: number; kind: "accept" | "undo" }) {
  const { pending, error, onSubmit } = useAction(kind === "accept" ? accept : undo, () => {});
  return (
    <form onSubmit={onSubmit} className="match">
      <input type="hidden" name="claim" value={claim} />
      {error && <Problem id="match-problem">{error}</Problem>}
      <button className="small" disabled={pending}><Icon name={kind === "accept" ? "proven" : "undo"} />{kind === "accept" ? "Accept this payment" : "Undo match"}</button>
    </form>
  );
}

/** A reply that has no claims yet, because it is being read, was stopped or could not be read. The page looks again for a while, because the app finishes stopped replies when it starts. */
export function UnreadForm({ id, buyer, text }: { id: number; buyer: string; text: string }) {
  const router = useRouter();
  const { pending, error, onSubmit } = useAction(settleUnread, () => router.push("/"));
  useEffect(() => {
    let looks = 0;
    const timer = setInterval(() => (++looks > 30 ? clearInterval(timer) : router.refresh()), 2000);
    return () => clearInterval(timer);
  }, [router]);
  return (
    <form onSubmit={onSubmit}>
      <input type="hidden" name="reply" value={id} />
      <p role="status">Not read yet, from {buyer}: “{text}”</p>
      <p className="help">It is saved. Credora reads it when the app starts, or you can read it now.</p>
      {error && <Problem id={`unread-problem-${id}`}>{error}</Problem>}
      <div className="buttons">
        <button name="what" value="read" className="small" disabled={pending}>{pending ? "Reading…" : "Read it now"}</button>
        <button name="what" value="remove" className="small" disabled={pending}>Remove</button>
      </div>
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
        <button name="status" value="approved" className="solid" disabled={pending}><Icon name="proven" />Approve reply</button>
        <button name="status" value="rejected" className="glass" disabled={pending}>Reject</button>
      </div>
    </form>
  );
}
