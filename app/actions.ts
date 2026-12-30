"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { decideMessage } from "../lib/messages.ts";
import { readScreenshot } from "../lib/image.ts";
import { addInvoice, editInvoice, type NewInvoice } from "../lib/invoice.ts";
import { handleReply, readAgain, removeUnread } from "../lib/reply.ts";
import { practise, type Practice } from "../lib/practice.ts";
import { agent, db } from "../lib/server.ts";
import { acceptPayment, undoMatch } from "../lib/settle.ts";
import { importStatement } from "../lib/statement.ts";

export type Result = { error: string | null };

/** Runs one action and returns its error to the form, because production Next.js hides thrown messages. */
async function attempt(work: () => unknown): Promise<Result> {
  let error: string | null = null;
  try {
    await work();
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
  }
  revalidatePath("/", "layout");
  return { error };
}

function field(form: FormData, name: string): string {
  const value = form.get(name);
  if (typeof value !== "string") throw new Error(`Missing field: ${name}`);
  return value;
}

export async function addReply(form: FormData): Promise<Result> {
  return attempt(async () => {
    const file = form.get("screenshot");
    // A browser sends an empty file when none was chosen.
    const screenshot = file instanceof File && file.size > 0 ? readScreenshot(new Uint8Array(await file.arrayBuffer())) : null;
    const traced = agent();
    // Vercel can pause the app once it has answered, so the traces are sent before that.
    after(() => traced.provider.forceFlush());
    return handleReply(traced, db, { buyer: field(form, "buyer"), text: field(form, "text"), received: field(form, "received"), screenshot });
  });
}

/** Reads a reply that was stopped halfway, or removes it. */
export async function settleUnread(form: FormData): Promise<Result> {
  return attempt(async () => {
    const id = Number(field(form, "reply"));
    if (field(form, "what") === "remove") return removeUnread(db(), id);
    const traced = agent();
    after(() => traced.provider.forceFlush());
    return readAgain(traced, db, id);
  });
}

export async function addStatement(form: FormData): Promise<Result> {
  return attempt(async () => {
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("Choose a CSV file.");
    const columns = { date: field(form, "date"), description: field(form, "description"), amount: field(form, "amount") };
    importStatement(db(), await file.text(), columns, field(form, "through"));
  });
}

function invoiceFields(form: FormData): NewInvoice {
  return { ref: field(form, "ref"), buyer: field(form, "buyer"), total: field(form, "total"), credit: field(form, "credit"), due: field(form, "due") };
}

export async function createInvoice(form: FormData): Promise<Result> {
  return attempt(() => addInvoice(db(), invoiceFields(form)));
}

export async function changeInvoice(form: FormData): Promise<Result> {
  return attempt(() => editInvoice(db(), invoiceFields(form)));
}

/** Checks a reply on a throwaway copy of the demo ledger. */
export async function tryToFool(form: FormData): Promise<Result & { practice: Practice | null }> {
  let practice: Practice | null = null;
  const result = await attempt(async () => {
    const traced = agent();
    after(() => traced.provider.forceFlush());
    practice = await practise(traced, field(form, "buyer"), field(form, "text"));
  });
  return { ...result, practice };
}

export async function accept(form: FormData): Promise<Result> {
  return attempt(() => acceptPayment(db(), Number(field(form, "claim"))));
}

export async function undo(form: FormData): Promise<Result> {
  return attempt(() => undoMatch(db(), Number(field(form, "claim"))));
}

export async function decide(form: FormData): Promise<Result> {
  return attempt(() => {
    const status = field(form, "status");
    if (status !== "approved" && status !== "rejected") throw new Error("Choose approve or reject.");
    decideMessage(db(), Number(field(form, "id")), status);
  });
}
