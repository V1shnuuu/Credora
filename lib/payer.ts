/** Lower case, with everything but letters and digits as single spaces, and a space at each end. */
const plain = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** True when a bank description holds these words, whatever their case, spacing or punctuation. */
export function mentions(description: string, words: string): boolean {
  return plain(description).includes(plain(words));
}

/** The buyer a bank description names, or null when it names none. The longest name wins, so "Harbor" never hides "Harbor Hardware". */
export function namedBuyer(description: string, buyers: string[]): string | null {
  return buyers.filter((buyer) => mentions(description, buyer)).sort((a, b) => b.length - a.length)[0] ?? null;
}
