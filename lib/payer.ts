/** Lower case, with everything but letters and digits as single spaces, and a space at each end. */
const plain = (text: string) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

/** True when a bank description holds these words, whatever their case, spacing or punctuation. */
export function mentions(description: string, words: string): boolean {
  return plain(description).includes(plain(words));
}

/** Capital letters and digits only. A long reference may or may not carry "UTR" in front. */
const bare = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^UTR(?=[A-Z0-9]{8,}$)/, "");

/** True when a bank description holds this reference as whole words, however either side spaces it. */
export function hasReference(description: string, reference: string): boolean {
  const wanted = bare(reference);
  const words = description.toUpperCase().match(/[A-Z0-9]+/g) ?? [];
  return words.some((_, from) => {
    let joined = "";
    for (const word of words.slice(from)) {
      joined += word;
      if (bare(joined) === wanted || joined === `UTR${wanted}`) return true;
      if (joined.length > wanted.length + 3) return false;
    }
    return false;
  });
}

/** The buyer a bank description names, or null when it names none. The longest name wins, so "Harbor" never hides "Harbor Hardware". */
export function namedBuyer(description: string, buyers: string[]): string | null {
  return buyers.filter((buyer) => mentions(description, buyer)).sort((a, b) => b.length - a.length)[0] ?? null;
}
