const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY_FIRST = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? ${MONTH}(?:,? (\\d{4}))?$`);
const MONTH_FIRST = new RegExp(`^${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$`);

const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);

const SHOWN = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** Shows a stored date to people, such as "28 Dec 2026". */
export function formatDay(date: string): string {
  return SHOWN.format(Date.parse(date)).replace("Sept", "Sep");
}

/** Today's date in India. */
export function today(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

/** True for a date that exists, written as YYYY-MM-DD. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(text);
  return !Number.isNaN(time) && toIso(time) === text;
}

/** Reads a date the way Indian banks write it, always day first. Null when it is not a real date. */
export function readBankDate(text: string): string | null {
  if (isDate(text)) return text;
  const parts = /^(\d{1,2})[/ -](\d{1,2}|[a-z]{3})[/ -](\d{4}|\d{2})$/i.exec(text);
  if (!parts) return null;
  const [, day, monthText, yearText] = parts as unknown as [string, string, string, string];
  const month = /^\d/.test(monthText) ? Number(monthText) : MONTHS.indexOf(monthText.toLowerCase()) + 1;
  const date = `${yearText.length === 2 ? "20" + yearText : yearText}-${String(month).padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isDate(date) ? date : null;
}

function calendarDate(day: string, month: string, year: string | undefined, received: string): string {
  const build = (y: number) => `${y}-${String(MONTHS.indexOf(month.slice(0, 3)) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (year) return build(Number(year));
  const thisYear = build(Number(received.slice(0, 4)));
  return thisYear >= received ? thisYear : build(Number(received.slice(0, 4)) + 1);
}

function read(words: string, received: string): string | null {
  const start = Date.parse(received);
  // In a promise the Hindi "kal" means tomorrow and "parso" the day after, although both can also look back.
  if (words === "today" || words === "aaj") return received;
  if (words === "tomorrow" || words === "kal") return toIso(start + DAY);
  if (words === "day after tomorrow" || words === "parso") return toIso(start + 2 * DAY);
  if (/^(?:the )?(?:month end|end of (?:the |this )?month)$/.test(words)) return toIso(Date.UTC(Number(received.slice(0, 4)), Number(received.slice(5, 7)), 0));
  const ahead = /^(?:in|within) (\d{1,2}|an?|one) (day|week)s?$/.exec(words);
  if (ahead) return toIso(start + (Number(ahead[1]) || 1) * (ahead[2] === "week" ? 7 : 1) * DAY);
  const numbers = /^(\d{1,2})[/-](\d{1,2})$/.exec(words);
  if (numbers) return MONTHS[Number(numbers[2]) - 1] ? calendarDate(numbers[1]!, MONTHS[Number(numbers[2]) - 1]!, undefined, received) : null;
  const named = words.replace(/^(?:this|coming) /, "");
  const weekday = WEEKDAYS.findIndex((name) => name === named || name.slice(0, 3) === named);
  if (weekday >= 0) {
    const days = (weekday - new Date(start).getUTCDay() + 7) % 7;
    return days === 0 ? null : toIso(start + days * DAY);
  }
  const dayFirst = DAY_FIRST.exec(words);
  if (dayFirst) return calendarDate(dayFirst[1]!, dayFirst[2]!, dayFirst[3], received);
  const monthFirst = MONTH_FIRST.exec(words);
  if (monthFirst) return calendarDate(monthFirst[2]!, monthFirst[1]!, monthFirst[3], received);
  return readBankDate(words);
}

/**
 * The date a buyer promised, worked out from their own words and the day the reply arrived.
 * Null when the words do not name one real day within 90 days, so the owner decides.
 */
export function resolveDate(text: string, received: string): string | null {
  const date = read(text.trim().toLowerCase().replace(/^(on|by|till|until) /, "").replace(/ (ko|tak)$/, ""), received);
  if (date === null || !isDate(date)) return null;
  const days = (Date.parse(date) - Date.parse(received)) / DAY;
  return days >= 0 && days <= 90 ? date : null;
}
