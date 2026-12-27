import type { Claim, ClaimType, Verdict } from "./db.ts";

type Said = Pick<Claim, "type" | "verdict" | "invoice_ref"> & { buyer: string };

/** The verdict as people read it. A contradicted promise is simply broken. */
export function verdictWord({ type, verdict }: { type: ClaimType; verdict: Verdict }): string {
  if (verdict === "contradicted" && type === "promise") return "Broken";
  return { open: "Open", proven: "Proven", contradicted: "Contradicted", escalated: "Your call" }[verdict];
}

const TITLES: Record<ClaimType, Record<Verdict, (buyer: string, ref: string) => string>> = {
  paid: {
    open: (buyer, ref) => `${buyer} says ${ref} is paid`,
    proven: (buyer, ref) => `${buyer} paid ${ref}`,
    contradicted: (buyer, ref) => `${buyer} did not prove a payment for ${ref}`,
    escalated: (buyer, ref) => `${buyer} may have paid ${ref}`,
  },
  promise: {
    open: (buyer, ref) => `${buyer} promised to pay ${ref}`,
    proven: (buyer, ref) => `${buyer} kept a promise on ${ref}`,
    contradicted: (buyer, ref) => `${buyer} missed a promise on ${ref}`,
    escalated: (buyer, ref) => `${buyer} made an unclear promise on ${ref}`,
  },
  wrong_amount: {
    open: (buyer, ref) => `${buyer} disputes ${ref}`,
    proven: (buyer, ref) => `${buyer} is right about ${ref}`,
    contradicted: (buyer, ref) => `${buyer} disputes ${ref}`,
    escalated: (buyer, ref) => `${buyer} disputes ${ref}`,
  },
  other: {
    open: (buyer) => `${buyer} wrote to you`,
    proven: (buyer) => `${buyer} wrote to you`,
    contradicted: (buyer) => `${buyer} wrote to you`,
    escalated: (buyer) => `${buyer} wrote to you`,
  },
};

export function claimTitle({ type, verdict, invoice_ref, buyer }: Said): string {
  return TITLES[type][verdict](buyer, invoice_ref ?? "");
}

/** What the bank side says when no payment was found. */
export function nothingFound({ type, verdict }: { type: ClaimType; verdict: Verdict }): string {
  if (type === "other") return "Nothing to look up";
  if (verdict === "escalated") return "No clear match";
  if (verdict === "contradicted") return type === "promise" ? "Nothing came" : "No match";
  return "Nothing yet";
}

/** The first step of a claim's history. */
export const FIRST_STEP: Record<ClaimType, string> = {
  paid: "Buyer says it is paid",
  promise: "Buyer promises to pay",
  wrong_amount: "Buyer disputes the amount",
  other: "Buyer writes",
};

/** The step a verdict adds to a claim's history. */
export const VERDICT_STEP: Record<Verdict, string> = {
  open: "No proof yet, so it stays open",
  proven: "Proven",
  contradicted: "The records say otherwise",
  escalated: "Left for you to decide",
};
