"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { decideMessage } from "../lib/messages.ts";
import { readScreenshot } from "../lib/image.ts";
import { handleReply } from "../lib/reply.ts";
import { agent, db } from "../lib/server.ts";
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
  revalidatePath("/");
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

export async function addStatement(form: FormData): Promise<Result> {
  return attempt(async () => {
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("Choose a CSV file.");
    importStatement(db(), await file.text(), field(form, "through"));
  });
}

export async function decide(form: FormData): Promise<Result> {
  return attempt(() => {
    const status = field(form, "status");
    if (status !== "sent" && status !== "rejected") throw new Error("Choose approve or reject.");
    decideMessage(db(), Number(field(form, "id")), status);
  });
}
