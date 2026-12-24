const PLAIN = "\\d+";
const INDIAN = "\\d{1,2}(?:,\\d{2})*,\\d{3}";
const WESTERN = "\\d{1,3}(?:,\\d{3})+";
const AMOUNT = new RegExp(`^(?:₹|rs\\.?|inr)?\\s*((?:${PLAIN}|${INDIAN}|${WESTERN})(?:\\.\\d{1,2})?)\\s*(?:/-|rupees|inr)?$`, "i");

/** All amounts are whole paise. */
export function parseRupees(text: string): number {
  const digits = AMOUNT.exec(text.trim())?.[1]?.replaceAll(",", "");
  const paise = Math.round(Number(digits) * 100);
  if (!Number.isSafeInteger(paise)) throw new Error(`Not a rupee amount: "${text}"`);
  return paise;
}

export function formatRupees(paise: number): string {
  return "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: paise % 100 ? 2 : 0 });
}
