import { formatDay, today } from "./dates.ts";
import { all, balance, buyers, one, transaction, type Allocation, type Claim, type Db, type Invoice, type Payment, type Verdict } from "./db.ts";
import { addStep } from "./history.ts";
import { draftMessages } from "./messages.ts";
import { formatRupees } from "./money.ts";
import { hasReference, namedBuyer } from "./payer.ts";
import { VERDICT_STEP } from "./words.ts";

/** `payment_id` is the bank payment a verdict rests on: one that was matched, or one the owner may accept. */
type Outcome = { verdict: Verdict; reason: string; payment_id: number | null };
type OpenClaim = Claim & { buyer: string; received: string };

/** The largest shortfall that may be tax deducted at source, as a share of the balance. */
const TDS_LIMIT = 0.1;

const outcome = (verdict: Verdict, reason: string, payment_id: number | null = null): Outcome => ({ verdict, reason, payment_id });

function allocate(db: Db, paymentId: number, ref: string, amount: number): void {
  db.prepare("INSERT INTO allocations (payment_id, invoice_ref, amount) VALUES (?, ?, ?)").run(paymentId, ref, amount);
}

function allocations(db: Db, paymentId: number): Allocation[] {
  return all(db, "SELECT * FROM allocations WHERE payment_id = ? ORDER BY invoice_ref", paymentId);
}

function paymentsWithReference(db: Db, utr: string): Payment[] {
  // The database narrows it down by the last characters, which no spacing can hide for long.
  return all<Payment>(db, "SELECT * FROM payments WHERE instr(upper(description), upper(?)) > 0", utr.slice(-2)).filter(({ description }) => hasReference(description, utr));
}

/** The parts of a bank description that can tell one transfer from another. */
const numbered = (description: string) => (description.toUpperCase().match(/[A-Z0-9]+/g) ?? []).filter((word) => word.replace(/\D/g, "").length >= 4);

/**
 * A used payment that may be this same transfer in other words, because banks describe one transfer differently in
 * different files. Same buyer, day and amount, unless both descriptions carry references and share none.
 */
function usedTwin(db: Db, payment: Payment, buyer: string): Payment | undefined {
  const known = buyers(db);
  const mine = numbered(payment.description);
  return all<Payment>(db, "SELECT * FROM payments WHERE date = ? AND amount = ? AND id != ? AND EXISTS (SELECT 1 FROM allocations WHERE payment_id = payments.id)", payment.date, payment.amount, payment.id).find(({ description }) => {
    const theirs = numbered(description);
    return namedBuyer(description, known) === buyer && (!mine.length || !theirs.length || mine.some((word) => theirs.includes(word)));
  });
}

const twinReason = (found: string, twin: Payment) => `${found} It may be the same transfer as "${twin.description}", which is already matched.`;

/** Matches one transfer to every invoice the same reply claims it paid, if it equals their balances exactly and no stated amount disagrees. */
function judgeSharedTransfer(db: Db, claimed: { ref: string; amount: number | null }[], payment: Payment, found: string): Outcome {
  const refs = [...new Set(claimed.map(({ ref }) => ref))];
  const owed = refs.map((ref) => ({ ref, due: balance(db, ref) }));
  const list = refs.join(" and ");
  const wrong = claimed.find(({ ref, amount }) => amount !== null && amount !== payment.amount && amount !== balance(db, ref));
  if (wrong) return outcome("escalated", `${found} It is claimed for ${list}, but the buyer said ${formatRupees(wrong.amount!)} for ${wrong.ref}.`, payment.id);
  const total = owed.reduce((sum, { due }) => sum + due, 0);
  if (total !== payment.amount || owed.some(({ due }) => due === 0))
    return outcome("escalated", `${found} It is claimed for ${list}, which owe ${formatRupees(total)} together.`, payment.id);
  for (const { ref, due } of owed) allocate(db, payment.id, ref, due);
  return outcome("proven", `${found} It pays ${list} in full.`, payment.id);
}

/** The references one reply gives for one invoice. */
function referencesFor(db: Db, claim: OpenClaim): string[] {
  return all<{ utr: string }>(db, "SELECT DISTINCT utr FROM claims WHERE reply_id = ? AND type = 'paid' AND invoice_ref = ? AND utr IS NOT NULL ORDER BY utr", claim.reply_id, claim.invoice_ref).map(({ utr }) => utr);
}

/** Judges one of several transfers that a reply names for one invoice. They must all be in the bank and add up to the balance. */
function judgeParts(db: Db, claim: OpenClaim, payment: Payment, references: string[], found: string): Outcome {
  const ref = claim.invoice_ref!;
  const known = buyers(db);
  const free = (part: Payment) => !allocations(db, part.id).length;
  const usable = (part: Payment) => namedBuyer(part.description, known) === claim.buyer && allocations(db, part.id).every((used) => used.invoice_ref === ref) && !(free(part) && usedTwin(db, part, claim.buyer));
  const rows = references.map((utr) => ({ utr, parts: paymentsWithReference(db, utr) }));
  const bad = rows.find(({ parts }) => parts.length > 1 || !parts.every(usable));
  if (bad) return outcome("escalated", `${found} The buyer also names ${bad.utr}, which cannot be used for ${ref}.`, payment.id);

  const parts = rows.flatMap((row) => row.parts).filter((part, at, every) => every.findIndex(({ id }) => id === part.id) === at);
  const sum = (some: Payment[]) => some.reduce((total, { amount }) => total + amount, 0);
  // One real transfer proves nothing about the others, so nothing is matched until all of them are there.
  const missing = rows.find((row) => !row.parts.length);
  if (missing) return outcome("open", `${found} The buyer also names ${missing.utr}. Reference ${missing.utr} is not in any uploaded statement.`, payment.id);
  if (claim.amount !== null && claim.amount !== sum(parts)) return outcome("escalated", `${found} The buyer said ${formatRupees(claim.amount)}.`, payment.id);
  const due = balance(db, ref);
  const unused = parts.filter(free);
  if (sum(unused) !== due)
    return outcome("escalated", `${found} The ${parts.length} transfers named for ${ref} come to ${formatRupees(sum(parts))}, which does not fit the balance of ${formatRupees(due)}.`, payment.id);
  for (const part of unused) allocate(db, part.id, ref, part.amount);
  return outcome("proven", `${found} It is one of ${references.length} transfers named for ${ref}.`, payment.id);
}

function judgePaid(db: Db, claim: OpenClaim): Outcome {
  if (!claim.utr) return outcome("open", "No reference number was given.");
  const ref = claim.invoice_ref!;
  const [payment, second] = paymentsWithReference(db, claim.utr);
  if (!payment) return outcome("open", `Reference ${claim.utr} is not in any uploaded statement.`);
  if (second) return outcome("escalated", `More than one bank payment mentions reference ${claim.utr}.`);
  const payer = namedBuyer(payment.description, buyers(db));
  if (payer !== null && payer !== claim.buyer) return outcome("contradicted", `Reference ${claim.utr} is a payment from ${payer}.`, payment.id);
  const found = `Statement shows ${formatRupees(payment.amount)} on ${formatDay(payment.date)} with reference ${claim.utr}.`;

  const used = allocations(db, payment.id);
  const mine = used.find((allocation) => allocation.invoice_ref === ref);
  if (mine) {
    const named = referencesFor(db, claim).flatMap((utr) => paymentsWithReference(db, utr));
    const together = named.length > 1 ? named.reduce((total, { amount }) => total + amount, 0) : payment.amount;
    if (claim.amount !== null && ![payment.amount, mine.amount, together].includes(claim.amount))
      return outcome("contradicted", `${found} The buyer said ${formatRupees(claim.amount)}.`, payment.id);
    return outcome("proven", found, payment.id);
  }
  if (used.length) {
    const other = used[0]!.invoice_ref;
    // The buyer's own words are better evidence than a match Credora made from the amount alone.
    const named = all(db, "SELECT 1 FROM claims WHERE type = 'paid' AND verdict = 'proven' AND payment_id = ?", payment.id).length > 0;
    return named
      ? outcome("contradicted", `Reference ${claim.utr} already paid invoice ${other}.`, payment.id)
      : outcome("escalated", `${found} Credora matched it to a promise on ${other}, but the buyer says it is for ${ref}. If the buyer is right, undo that match first.`, payment.id);
  }
  if (payer === null) {
    const said = claim.amount !== null && claim.amount !== payment.amount ? ` The buyer said ${formatRupees(claim.amount)}.` : "";
    return outcome("escalated", `${found}${said} The bank's description does not name ${claim.buyer}.`, payment.id);
  }
  const twin = usedTwin(db, payment, claim.buyer);
  if (twin) return outcome("escalated", twinReason(found, twin), payment.id);

  const claimed = all<{ ref: string; amount: number | null }>(
    db,
    "SELECT invoice_ref AS ref, amount FROM claims WHERE reply_id = ? AND type = 'paid' AND utr = ? ORDER BY ref",
    claim.reply_id, claim.utr,
  );
  if (claimed.some((other) => other.ref !== ref)) return judgeSharedTransfer(db, claimed, payment, found);

  const references = referencesFor(db, claim);
  if (references.length > 1 && claim.amount !== payment.amount) return judgeParts(db, claim, payment, references, found);
  if (claim.amount !== null && claim.amount !== payment.amount)
    return outcome("contradicted", `${found} The buyer said ${formatRupees(claim.amount)}.`, payment.id);
  const due = balance(db, ref);
  const { total, credit } = one<Invoice>(db, "SELECT * FROM invoices WHERE ref = ?", ref);
  if (due === 0 && payment.amount === total - credit)
    return outcome("escalated", `${found} ${ref} was already paid in full, so this looks like a second payment. You may owe ${claim.buyer} ${formatRupees(payment.amount)}.`, payment.id);
  // At a zero balance there is nothing to pay more than, so the reference is simply wrong.
  if (payment.amount > due && (claim.amount !== null || due > 0)) return outcome("escalated", `${found} That is ${formatRupees(payment.amount - due)} more than the balance.`, payment.id);
  if (claim.amount === null && payment.amount !== due) {
    const short = due - payment.amount;
    if (short > 0 && short <= due * TDS_LIMIT) {
      const share = Math.round((1000 * short) / due) / 10;
      return outcome("escalated", `${found} That is ${formatRupees(short)} (${share}%) short of the balance. It may be tax deducted at source (TDS).`, payment.id);
    }
    return outcome("contradicted", `${found} The balance was ${formatRupees(due)}.`, payment.id);
  }
  allocate(db, payment.id, ref, payment.amount);
  return outcome("proven", found, payment.id);
}

const UNUSED = "NOT EXISTS (SELECT 1 FROM allocations WHERE payment_id = payments.id)";

/** The first unused payment of the promised amount that this buyer made after the promised date. */
export function latePayment(db: Db, claim: Claim & { buyer: string }): Payment | undefined {
  const known = buyers(db);
  return all<Payment>(db, `SELECT * FROM payments WHERE amount = ? AND date > ? AND ${UNUSED} ORDER BY date`, claim.amount, claim.date).find(
    ({ description }) => namedBuyer(description, known) === claim.buyer,
  );
}

/** True when the same payment would also fit this buyer's promise on another invoice. */
function fitsAnotherPromise(db: Db, claim: OpenClaim, payment: Payment): boolean {
  return all(
    db,
    "SELECT 1 FROM claims JOIN replies ON replies.id = claims.reply_id WHERE type = 'promise' AND verdict IN ('open', 'escalated') AND buyer = ? AND invoice_ref != ? AND amount = ? AND ? BETWEEN received AND claims.date",
    claim.buyer, claim.invoice_ref, claim.amount, payment.date,
  ).length > 0;
}

function judgePromise(db: Db, claim: OpenClaim): Outcome {
  if (!claim.date) return outcome("escalated", "The promise has no clear date.");
  const ref = claim.invoice_ref!;
  const amount = formatRupees(claim.amount!);
  const known = buyers(db);
  const inTime = all<Payment>(
    db,
    "SELECT * FROM payments WHERE amount = ? AND date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM allocations WHERE payment_id = payments.id AND invoice_ref != ?) ORDER BY date",
    claim.amount, claim.received, claim.date, ref,
  );
  const [payment, second] = inTime.filter(({ description }) => namedBuyer(description, known) === claim.buyer);
  if (second) return outcome("escalated", `More than one payment of ${amount} could keep this promise.`);
  if (payment) {
    const found = `${amount} arrived on ${formatDay(payment.date)}: "${payment.description}".`;
    if (allocations(db, payment.id).length) return outcome("proven", found, payment.id);
    const twin = usedTwin(db, payment, claim.buyer);
    if (twin) return outcome("escalated", twinReason(found, twin), payment.id);
    if (fitsAnotherPromise(db, claim, payment)) return outcome("escalated", `${found} It also fits a promise on another invoice.`);
    if (payment.amount > balance(db, ref)) return outcome("escalated", `${found} That is more than the balance.`);
    allocate(db, payment.id, ref, payment.amount);
    return outcome("proven", found, payment.id);
  }
  const [coverage] = all<{ through: string }>(db, "SELECT through FROM coverage");
  if (!coverage || coverage.through < claim.date) return outcome("open", `Waiting for a statement that covers ${formatDay(claim.date)}.`);
  const nameless = inTime.find(({ id, description }) => namedBuyer(description, known) === null && !allocations(db, id).length);
  if (nameless)
    return outcome("escalated", `${amount} arrived on ${formatDay(nameless.date)}, but the bank's description does not name ${claim.buyer}: "${nameless.description}".`, nameless.id);
  const late = latePayment(db, claim);
  const missed = `Uploaded statements show no payment of ${amount} by ${formatDay(claim.date)}.`;
  return outcome("contradicted", late ? `${missed} One arrived later, on ${formatDay(late.date)}.` : missed, late?.id ?? null);
}

function judgeWrongAmount(db: Db, claim: OpenClaim): Outcome {
  const due = balance(db, claim.invoice_ref!);
  return outcome(claim.amount === due ? "proven" : "escalated", `The balance recalculates to ${formatRupees(due)}.`);
}

const JUDGES = {
  paid: judgePaid,
  promise: judgePromise,
  wrong_amount: judgeWrongAmount,
  other: () => outcome("escalated", "Only the owner can answer this."),
};

/** Saves a verdict and adds it to the claim's history, after the payment it rests on. */
function setVerdict(db: Db, claimId: number, { verdict, reason, payment_id }: Outcome, day: string, step = VERDICT_STEP[verdict]): void {
  if (payment_id !== null && !all(db, "SELECT 1 FROM claims WHERE id = ? AND payment_id = ?", claimId, payment_id).length) {
    const { date, amount } = one<Payment>(db, "SELECT * FROM payments WHERE id = ?", payment_id);
    addStep(db, claimId, date, `${formatRupees(amount)} reaches the bank`);
  }
  addStep(db, claimId, day, step, verdict);
  db.prepare("UPDATE claims SET verdict = ?, reason = ?, payment_id = ? WHERE id = ?").run(verdict, reason, payment_id, claimId);
}

/** Re-judges every open claim. `day` is the day the new evidence speaks for. Reference numbers are judged before promises because they are stronger evidence. */
export function settle(db: Db, day: string): void {
  const open = all<OpenClaim>(
    db,
    "SELECT claims.*, replies.buyer, replies.received FROM claims JOIN replies ON replies.id = claims.reply_id WHERE verdict = 'open' ORDER BY type != 'paid', claims.id",
  );
  for (const claim of open) {
    const result = JUDGES[claim.type](db, claim);
    if (result.verdict !== claim.verdict || result.reason !== claim.reason) setVerdict(db, claim.id, result, day);
  }
}

/** The owner accepts the payment an escalated claim points to, for whatever amount arrived. */
export function acceptPayment(db: Db, claimId: number): void {
  transaction(db, () => {
    const claim = one<Claim>(db, "SELECT * FROM claims WHERE id = ?", claimId);
    if (claim.verdict !== "escalated" || claim.payment_id === null) throw new Error("This claim has no payment to accept.");
    const payment = one<Payment>(db, "SELECT * FROM payments WHERE id = ?", claim.payment_id);
    if (allocations(db, payment.id).length) throw new Error("That payment has since been matched to an invoice.");
    if (payment.amount > balance(db, claim.invoice_ref!)) throw new Error("That payment is now more than the invoice's balance.");
    allocate(db, payment.id, claim.invoice_ref!, payment.amount);
    setVerdict(db, claim.id, outcome("proven", `${claim.reason} You accepted it.`, payment.id), today(), "You accepted the payment");
    draftMessages(db);
  });
}

/** The owner takes back a match. The payment is free again, and every claim that rested on it goes to the owner. */
export function undoMatch(db: Db, claimId: number): void {
  transaction(db, () => {
    const claim = one<Claim>(db, "SELECT * FROM claims WHERE id = ?", claimId);
    if (claim.verdict !== "proven" || claim.payment_id === null) throw new Error("This claim has no match to undo.");
    db.prepare("DELETE FROM allocations WHERE payment_id = ?").run(claim.payment_id);
    for (const { id } of all<Claim>(db, "SELECT * FROM claims WHERE verdict = 'proven' AND payment_id = ?", claim.payment_id))
      setVerdict(db, id, outcome("escalated", "You undid the match with this payment."), today(), "You undid the match");
    settle(db, today());
    draftMessages(db);
  });
}
