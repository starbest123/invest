import { describe, expect, it } from "vitest";
import {
  formatBudgetNumberDisplay,
  normalizeEditedBudgetInput,
  parseBudgetAmountInput,
} from "./budgetNumber";

describe("budgetNumber — parsing, formatting, and ambiguity rejection", () => {
  it("handles 0, decimals, and very large numbers without rounding", () => {
    expect(parseBudgetAmountInput("0")).toEqual({ ok: true, canonical: "0" });
    expect(parseBudgetAmountInput("12500000.75")).toEqual({
      ok: true,
      canonical: "12500000.75",
    });
    expect(parseBudgetAmountInput("999999999999.1234")).toEqual({
      ok: true,
      canonical: "999999999999.1234",
    });
    expect(formatBudgetNumberDisplay("999999999999.1234")).toBe(
      "999,999,999,999.1234"
    );
    expect(formatBudgetNumberDisplay("1250.")).toBe("1,250.");
  });

  it("parses pasted commas, spaces, and European decimal comma '1.250.000,50'", () => {
    expect(parseBudgetAmountInput("1,250,000")).toEqual({
      ok: true,
      canonical: "1250000",
    });
    expect(parseBudgetAmountInput("1 250 000")).toEqual({
      ok: true,
      canonical: "1250000",
    });
    expect(parseBudgetAmountInput("1.250.000,50")).toEqual({
      ok: true,
      canonical: "1250000.50",
    });
    expect(parseBudgetAmountInput("1,250,000.50")).toEqual({
      ok: true,
      canonical: "1250000.50",
    });
    expect(parseBudgetAmountInput("1250,50")).toEqual({
      ok: true,
      canonical: "1250.50",
    });
  });

  it("rejects ambiguous or invalid formats with an Arabic error", () => {
    expect(parseBudgetAmountInput("1,250").ok).toBe(false);
    expect(parseBudgetAmountInput("1.250").ok).toBe(false);
    expect(parseBudgetAmountInput("12.500").ok).toBe(false);
    expect(parseBudgetAmountInput("0.250")).toEqual({ ok: true, canonical: "0.250" });
    expect(parseBudgetAmountInput("1.250.000")).toEqual({ ok: true, canonical: "1250000" });
    expect(parseBudgetAmountInput("1,25,000").ok).toBe(false);
    expect(parseBudgetAmountInput("1.25.000").ok).toBe(false);
    expect(parseBudgetAmountInput("1.25,00").ok).toBe(false);
    expect(parseBudgetAmountInput("abc").ok).toBe(false);
  });

  it("normalizes live edits on formatted values without stripping user-typed commas", () => {
    expect(normalizeEditedBudgetInput("1,000", "1,0000", false)).toBe("10000");
    expect(normalizeEditedBudgetInput("1,000", "1,00", false)).toBe("100");
    expect(normalizeEditedBudgetInput("1,250,000.50", "1,2590,000.50", false)).toBe(
      "12590000.50"
    );
    expect(normalizeEditedBudgetInput("1,250", "1,250,", false)).toBe("1,250,");
    expect(normalizeEditedBudgetInput("1,000", "1,,000", false)).toBe("1,,000");
    expect(normalizeEditedBudgetInput("1,250", "1,25", true)).toBe("1,25");
  });

  it("normalizes Arabic-Indic digits and Arabic decimal/thousands separators", () => {
    expect(parseBudgetAmountInput("١٠٠٠٠")).toEqual({ ok: true, canonical: "10000" });
    expect(parseBudgetAmountInput("١٠٬٠٠٠٫٥٠")).toEqual({ ok: true, canonical: "10000.50" });
  });
});
