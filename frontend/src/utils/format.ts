/**
 * One place for how amounts and dates look and how dates are typed.
 *
 * Amounts are shown with Latin digits, a thousands separator and exactly two
 * decimals (UI.md/GLOSSARY.md). Dates are shown year/month/day so the day sits
 * on the right of the screen (`2026/03/02`), while the API always receives (and
 * stores) ISO `yyyy-mm-dd` strings: formatting is display only.
 *
 * The user may type the date as eight joined digits in day/month/year order
 * (`02032026` = 2 March 2026) or with separators (`02/03/2026`), and an ISO
 * value pasted into the field is accepted as-is.
 */

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInMonth(year: number, month: number): number {
  if (month === 2 && isLeapYear(year)) return 29;
  return MONTH_DAYS[month - 1] ?? 0;
}

/** Validates a calendar date, e.g. 31/02 is rejected. */
export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

const pad2 = (value: number): string => String(value).padStart(2, "0");

const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** Phone keypads on Arabic layouts can send Arabic-Indic digits. */
export function normalizeDigits(text: string): string {
  return text.replace(/[٠-٩۰-۹]/g, (digit) => {
    const arabic = ARABIC_DIGITS.indexOf(digit);
    if (arabic >= 0) return String(arabic);
    return String(PERSIAN_DIGITS.indexOf(digit));
  });
}

/** `2026-03-02` → `2026/03/02` (year first, so the day shows on the right). */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return `${match[1]}/${match[2]}/${match[3]}`;
}

/** Same as `formatDate` but keeps an empty value empty (inputs, optional cells). */
export function formatDateOrEmpty(value: string | null | undefined): string {
  return value ? formatDate(value) : "";
}

/** ISO `2026-03-02` → `2026/03/02` (yyyy/mm/dd for both reading and editing). */
export function toInputDateText(value: string | null | undefined): string {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return `${match[1]}/${match[2]}/${match[3]}`;
}

export interface DateTextResult {
  /** ISO value to send to the API, or "" when the text is not a date yet. */
  iso: string;
  /** True once the text is a full date (valid or not). */
  complete: boolean;
  /** True when the text is a full but impossible date. */
  invalid: boolean;
  /** Canonical display form (`2026/03/02`) once the date is valid. */
  display: string;
  /** What the user typed, after digit normalization. */
  text: string;
}

const EMPTY: DateTextResult = { iso: "", complete: false, invalid: false, display: "", text: "" };

const buildResult = (
  year: number,
  month: number,
  day: number,
  text: string
): DateTextResult => {
  if (!isValidCalendarDate(year, month, day)) {
    return { iso: "", complete: true, invalid: true, display: text, text };
  }
  const iso = `${year}-${pad2(month)}-${pad2(day)}`;
  return { iso, complete: true, invalid: false, display: formatDate(iso), text };
};

/**
 * Reads what the user typed. Day comes first: `02032026` and `02/03/2026` are
 * both 2 March, never February 3, and `31/02/2026` is invalid instead of
 * silently becoming 3 March. Year-first text (`2026/03/02`, an ISO paste) is
 * read as year/month/day, so coming back to an edit never swaps day and year.
 */
export function parseDateText(raw: string): DateTextResult {
  const text = normalizeDigits(raw).replace(/\s+/g, "").trim();
  if (!text) return EMPTY;

  // Eight joined digits: yyyyMMdd (e.g. `20260302`) or legacy ddMMyyyy (`02032026`).
  if (/^\d+$/.test(text)) {
    if (text.length < 8) return { iso: "", complete: false, invalid: false, display: text, text };
    if (text.length > 8) {
      return { iso: "", complete: true, invalid: true, display: text, text };
    }
    if (text.startsWith("19") || text.startsWith("20")) {
      const yearFirstResult = buildResult(
        Number(text.slice(0, 4)),
        Number(text.slice(4, 6)),
        Number(text.slice(6, 8)),
        text
      );
      if (!yearFirstResult.invalid) {
        return yearFirstResult;
      }
      // Fallback for 19th/20th of a month typed as ddMMyyyy (e.g. 19032026 -> 2026-03-19)
      const dayFirstFallback = buildResult(
        Number(text.slice(4, 8)),
        Number(text.slice(2, 4)),
        Number(text.slice(0, 2)),
        text
      );
      if (!dayFirstFallback.invalid) {
        return dayFirstFallback;
      }
      return yearFirstResult;
    }
    return buildResult(
      Number(text.slice(4, 8)),
      Number(text.slice(2, 4)),
      Number(text.slice(0, 2)),
      text
    );
  }

  // Year first: `2026/03/02`, `2026-03-02`, `2026.3.2`.
  const yearFirst = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(text);
  if (yearFirst) {
    return buildResult(Number(yearFirst[1]), Number(yearFirst[2]), Number(yearFirst[3]), text);
  }

  // Day first: `02/03/2026`, `2-3-2026`, `02.03.2026`.
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (dayFirst) {
    return buildResult(Number(dayFirst[3]), Number(dayFirst[2]), Number(dayFirst[1]), text);
  }

  return { iso: "", complete: false, invalid: false, display: text, text };
}

/** Keeps only digits and separators, so a stray key never breaks the field. */
export function sanitizeDateTyping(raw: string): string {
  return normalizeDigits(raw).replace(/[^\d/.-]/g, "");
}

/** Amount without the currency, for compact table cells. */
export function formatNumber(value: string | number | null | undefined): string {
  const raw = typeof value === "number" ? value : Number(value ?? 0);
  if (Number.isNaN(raw)) return "0.00";
  const num = Math.abs(raw) < 0.005 ? 0 : raw;
  return num.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Amount in Algerian dinars, the only currency the system reports. */
export function formatDzd(value: string | number | null | undefined): string {
  return `${formatNumber(value)} د.ج`;
}

/** A stored fraction (0.026) as a percentage (2.60%). */
export function formatFractionPercent(value: string | number | null | undefined): string {
  const num = typeof value === "number" ? value : Number(value ?? 0);
  if (Number.isNaN(num)) return "0.00%";
  return `${(num * 100).toFixed(2)}%`;
}

export const formatMoney = formatDzd;
export const formatRatio = formatFractionPercent;

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}:\d{2})/.exec(value);
  if (match) return `${match[1]}/${match[2]}/${match[3]} ${match[4]}`;
  return formatDate(value);
}
