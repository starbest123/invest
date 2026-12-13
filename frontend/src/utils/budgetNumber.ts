import { normalizeDigits } from "./format";

export interface ParsedBudgetNumber {
  ok: boolean;
  canonical: string;
  error?: string;
}

const AMBIGUOUS_MSG =
  "صيغة الرقم ملتبسة — استخدم النقطة للكسور فقط أو أدخل الرقم بدون فواصل آلاف.";
const INVALID_CHARS_MSG = "صيغة الرقم غير صالحة — أدخل أرقاماً فقط.";

function isValidThreeDigitGroups(parts: string[]): boolean {
  if (parts.length < 2) return false;
  if (!/^-?\d{1,3}$/.test(parts[0])) return false;
  return parts.slice(1).every((p) => /^\d{3}$/.test(p));
}

/**
 * Parse a user-typed or pasted budget amount string into a canonical decimal string
 * (preserving exact decimals without rounding), or reject ambiguous/invalid formats.
 */
export function parseBudgetAmountInput(rawInput: string): ParsedBudgetNumber {
  // Normalize Arabic/Persian digits and Arabic decimal separator, and strip spaces / Arabic thousands separator
  const cleaned = normalizeDigits(rawInput)
    .replace(/\u066B/g, ".")
    .replace(/[\s\u00A0\u202F\u066C]/g, "");
  if (cleaned === "") {
    return { ok: true, canonical: "" };
  }
  if (cleaned === "-") {
    return { ok: true, canonical: "-" };
  }

  if (!/^-?[\d.,]+$/.test(cleaned)) {
    return { ok: false, canonical: rawInput, error: INVALID_CHARS_MSG };
  }

  // Ensure minus only at start
  if (cleaned.slice(1).includes("-")) {
    return { ok: false, canonical: rawInput, error: INVALID_CHARS_MSG };
  }

  const hasDot = cleaned.includes(".");
  const hasComma = cleaned.includes(",");

  if (hasDot && hasComma) {
    const lastDot = cleaned.lastIndexOf(".");
    const lastComma = cleaned.lastIndexOf(",");
    if (lastComma > lastDot) {
      // European / Maghrebi style: "1.250.000,50"
      const [intRaw, decRaw] = cleaned.split(",");
      if (cleaned.split(",").length > 2) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      const dotParts = intRaw.split(".");
      if (!isValidThreeDigitGroups(dotParts)) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      if (!/^\d*$/.test(decRaw)) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      return { ok: true, canonical: `${dotParts.join("")}.${decRaw}` };
    } else {
      // US/UK style: "1,250,000.50"
      const [intRaw, decRaw] = cleaned.split(".");
      if (cleaned.split(".").length > 2) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      const commaParts = intRaw.split(",");
      if (!isValidThreeDigitGroups(commaParts)) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      if (!/^\d*$/.test(decRaw)) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      return { ok: true, canonical: `${commaParts.join("")}.${decRaw}` };
    }
  }

  if (hasComma) {
    const commaParts = cleaned.split(",");
    if (commaParts.length > 2) {
      // Multiple commas: must be valid 3-digit thousands groups (e.g. "1,250,000")
      if (!isValidThreeDigitGroups(commaParts)) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      return { ok: true, canonical: commaParts.join("") };
    }
    // Single comma: "1250,50" (decimal) vs "1,250" (ambiguous!)
    const [left, right] = commaParts;
    if (right.length === 3 && /^-?\d{1,3}$/.test(left)) {
      return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
    }
    if (!/^-?\d+$/.test(left) || !/^\d*$/.test(right)) {
      return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
    }
    return { ok: true, canonical: `${left}.${right}` };
  }

  if (hasDot) {
    const dotParts = cleaned.split(".");
    if (dotParts.length > 2) {
      if (!isValidThreeDigitGroups(dotParts)) {
        return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
      }
      return { ok: true, canonical: dotParts.join("") };
    }
    const [left, right] = dotParts;
    if (!/^-?\d*$/.test(left) || !/^\d*$/.test(right)) {
      return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
    }
    if (right.length === 3 && /^-?[1-9]\d{0,2}$/.test(left)) {
      return { ok: false, canonical: rawInput, error: AMBIGUOUS_MSG };
    }
    const normalizedLeft = left === "" ? "0" : left === "-" ? "-0" : left;
    return { ok: true, canonical: `${normalizedLeft}.${right}` };
  }

  return { ok: true, canonical: cleaned };
}

/**
 * Format a canonical numeric string with thousands commas while preserving
 * exact decimal digits and trailing decimal point (e.g. "1250000.50" -> "1,250,000.50").
 */
export function formatBudgetNumberDisplay(canonical: string): string {
  if (canonical === "" || canonical === "-") return canonical;
  const isNeg = canonical.startsWith("-");
  const unsigned = isNeg ? canonical.slice(1) : canonical;
  const dotIdx = unsigned.indexOf(".");
  const intPart = dotIdx >= 0 ? unsigned.slice(0, dotIdx) : unsigned;
  const decPart = dotIdx >= 0 ? unsigned.slice(dotIdx) : "";
  const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${isNeg ? "-" : ""}${formattedInt}${decPart}`;
}

/**
 * Strip auto-inserted thousands commas during live editing of a formatted value,
 * while preserving any comma that the user explicitly inserted in this edit.
 */
export function normalizeEditedBudgetInput(
  prevDisplay: string,
  nextRaw: string,
  preserveCommas: boolean
): string {
  if (preserveCommas || !prevDisplay.includes(",") || !nextRaw.includes(",")) {
    return nextRaw;
  }

  let prefixLen = 0;
  const maxPrefix = Math.min(prevDisplay.length, nextRaw.length);
  while (prefixLen < maxPrefix && prevDisplay[prefixLen] === nextRaw[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  const maxSuffix = Math.min(
    prevDisplay.length - prefixLen,
    nextRaw.length - prefixLen
  );
  while (
    suffixLen < maxSuffix &&
    prevDisplay[prevDisplay.length - 1 - suffixLen] ===
      nextRaw[nextRaw.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const inserted = nextRaw.slice(prefixLen, nextRaw.length - suffixLen);
  if (inserted.includes(",")) {
    return nextRaw;
  }

  return nextRaw.replace(/,/g, "");
}
