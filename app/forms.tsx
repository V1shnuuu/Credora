"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { addReply, addStatement, decide, type Result } from "./actions.ts";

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

export function StatementForm() {
  const { pending, error, onSubmit } = useAction(addStatement, (form) => {
    form.reset();
    form.closest("details")!.open = false;
  });
  return (
    <form onSubmit={onSubmit}>
      <div className="row">
        <label>
          CSV file
          <input type="file" name="file" accept=".csv" required aria-describedby="statement-help" />
        </label>
        <label>
          Complete up to
          <input type="date" name="through" required aria-describedby="statement-help" />
        </label>
      </div>
      <p className="help" id="statement-help">
        First line: <code>date,utr,amount,payer</code>. Amounts have no commas, such as 42800. You confirm that no payment is
        missing up to this date, because promises with no payment by then are marked contradicted.
      </p>
      {error && <Problem id="statement-problem">{error}</Problem>}
      <button disabled={pending}>{pending ? "Rechecking open claims…" : "Upload statement"}</button>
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
