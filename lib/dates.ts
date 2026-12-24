const DAY = 86_400_000;
const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const DAY_FIRST = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)? ${MONTH}(?:,? (\\d{4}))?$`);
const MONTH_FIRST = new RegExp(`^${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?$`);

const toIso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** True for a date that exists, written as YYYY-MM-DD. */
export function isDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const time = Date.parse(text);
  return !Number.isNaN(time) && toIso(time) === text;
}

function calendarDate(day: string, month: string, year: string | undefined, received: string): string {
  const build = (y: number) => `${y}-${String(MONTHS.indexOf(month.slice(0, 3)) + 1).padStart(2, "0")}-${day.padStart(2, "0")}`;
  if (year) return build(Number(year));
  const thisYear = build(Number(received.slice(0, 4)));
  return thisYear >= received ? thisYear : build(Number(received.slice(0, 4)) + 1);
}

function read(words: string, received: string): string | null {
  const start = Date.parse(received);
  if (words === "today") return received;
  if (words === "tomorrow") return toIso(start + DAY);
  const weekday = WEEKDAYS.findIndex((name) => name === words || name.slice(0, 3) === words);
  if (weekday >= 0) {
    const ahead = (weekday - new Date(start).getUTCDay() + 7) % 7;
    return ahead === 0 ? null : toIso(start + ahead * DAY);
  }
  const dayFirst = DAY_FIRST.exec(words);
  if (dayFirst) return calendarDate(dayFirst[1]!, dayFirst[2]!, dayFirst[3], received);
  const monthFirst = MONTH_FIRST.exec(words);
  if (monthFirst) return calendarDate(monthFirst[2]!, monthFirst[1]!, monthFirst[3], received);
  return words;
}

/**
 * The date a buyer promised, worked out from their own words and the day the reply arrived.
 * Null when the words do not name one real day within 90 days, so the owner decides.
 */
export function resolveDate(text: string, received: string): string | null {
  const date = read(text.trim().toLowerCase().replace(/^(on|by) /, ""), received);
  if (date === null || !isDate(date)) return null;
  const days = (Date.parse(date) - Date.parse(received)) / DAY;
  return days >= 0 && days <= 90 ? date : null;
}
