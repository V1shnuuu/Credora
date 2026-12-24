/** All amounts are whole paise. */
export function parseRupees(text: string): number {
  const digits = text.replace(/₹|Rs\.?|INR|,|\s|\/-/gi, "");
  if (!/^\d+(\.\d{1,2})?$/.test(digits)) throw new Error(`Not a rupee amount: "${text}"`);
  return Math.round(Number(digits) * 100);
}

export function formatRupees(paise: number): string {
  return "₹" + (paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 });
}
