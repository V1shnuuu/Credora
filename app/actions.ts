"use server";

import { redirect } from "next/navigation";
import { decideMessage } from "../lib/messages.ts";
import { handleReply } from "../lib/reply.ts";
import { claude, db } from "../lib/server.ts";
import { importStatement } from "../lib/statement.ts";

/** Runs one action and shows its error on the page, because production Next.js hides thrown messages. */
async function show(work: () => unknown): Promise<never> {
  let target = "/";
  try {
    await work();
  } catch (error) {
    console.error(error);
    target = "/?error=" + encodeURIComponent(error instanceof Error ? error.message : String(error));
  }
  redirect(target);
}

const field = (form: FormData, name: string) => String(form.get(name));

export async function addReply(form: FormData) {
  await show(() => handleReply(claude(), db(), { buyer: field(form, "buyer"), text: field(form, "text"), received: field(form, "received") }));
}

export async function addStatement(form: FormData) {
  await show(async () => importStatement(db(), await (form.get("file") as File).text(), field(form, "through")));
}

export async function decide(form: FormData) {
  await show(() => decideMessage(db(), Number(field(form, "id")), field(form, "status") === "sent" ? "sent" : "rejected"));
}
