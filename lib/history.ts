import { all, type Db, type Step, type Verdict } from "./db.ts";

/** Adds one step to a claim's history. `day` is the day the evidence speaks for, not the time of the click. */
export function addStep(db: Db, claimId: number, day: string, what: string, verdict: Verdict | null = null): void {
  db.prepare("INSERT INTO steps (claim_id, day, what, verdict) VALUES (?, ?, ?, ?)").run(claimId, day, what, verdict);
}

export function history(db: Db, claimId: number): Step[] {
  return all(db, "SELECT * FROM steps WHERE claim_id = ? ORDER BY id", claimId);
}
