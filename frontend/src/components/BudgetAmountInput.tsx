import React from "react";
import {
  formatBudgetNumberDisplay,
  normalizeEditedBudgetInput,
  parseBudgetAmountInput,
} from "../utils/budgetNumber";

export interface BudgetAmountInputProps {
  id?: string;
  ariaLabel: string;
  ariaDescribedBy?: string;
  value: string;
  disabled?: boolean;
  className?: string;
  error?: string;
  onChangeCanonical: (canonical: string, parseError?: string) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}

export const BudgetAmountInput: React.FC<BudgetAmountInputProps> = ({
  id,
  ariaLabel,
  ariaDescribedBy,
  value,
  disabled = false,
  className = "",
  error = "",
  onChangeCanonical,
  onKeyDown,
}) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const pendingCursorRef = React.useRef<number | null>(null);
  const rawOverrideHasUserCommaRef = React.useRef<boolean>(false);
  const [rawOverride, setRawOverride] = React.useState<string | null>(null);
  const [cursorTick, setCursorTick] = React.useState<number>(0);

  // Clear rawOverride whenever parent resets value externally (e.g. budget switch / save)
  React.useEffect(() => {
    if (!error) {
      rawOverrideHasUserCommaRef.current = false;
      setRawOverride(null);
    }
  }, [value, error]);

  const parsed = React.useMemo(() => parseBudgetAmountInput(value), [value]);
  const formattedCanonical = React.useMemo(
    () => (parsed.ok ? formatBudgetNumberDisplay(parsed.canonical) : value),
    [parsed, value]
  );
  const displayValue = rawOverride !== null ? rawOverride : formattedCanonical;

  React.useLayoutEffect(() => {
    const el = inputRef.current;
    const targetNonCommaCount = pendingCursorRef.current;
    if (!el || targetNonCommaCount === null) return;
    pendingCursorRef.current = null;
    if (document.activeElement !== el) return;

    let count = 0;
    let pos = 0;
    while (pos < displayValue.length && count < targetNonCommaCount) {
      if (displayValue[pos] !== ",") {
        count += 1;
      }
      pos += 1;
    }
    el.setSelectionRange(pos, pos);
  }, [displayValue, cursorTick]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const selStart = e.target.selectionStart ?? raw.length;
    const nonCommaBeforeCursor = raw
      .slice(0, selStart)
      .replace(/,/g, "").length;

    // If user undid an invalid keystroke and returned to the exact formatted valid value, recover immediately
    if (rawOverride !== null && parsed.ok && raw === formattedCanonical) {
      rawOverrideHasUserCommaRef.current = false;
      setRawOverride(null);
      pendingCursorRef.current = nonCommaBeforeCursor;
      setCursorTick((t) => t + 1);
      onChangeCanonical(parsed.canonical, undefined);
      return;
    }

    const normalized = normalizeEditedBudgetInput(
      displayValue,
      raw,
      rawOverrideHasUserCommaRef.current
    );
    const res = parseBudgetAmountInput(normalized);
    if (!res.ok) {
      rawOverrideHasUserCommaRef.current = normalized.includes(",");
      setRawOverride(raw);
      onChangeCanonical(value, res.error);
      return;
    }

    rawOverrideHasUserCommaRef.current = false;
    setRawOverride(null);
    pendingCursorRef.current = nonCommaBeforeCursor;
    if (parsed.ok && res.canonical === parsed.canonical) {
      setCursorTick((t) => t + 1);
    }
    onChangeCanonical(res.canonical, undefined);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) return;
    e.preventDefault();
    const res = parseBudgetAmountInput(pasted);
    if (!res.ok) {
      rawOverrideHasUserCommaRef.current = pasted.includes(",");
      setRawOverride(pasted);
      onChangeCanonical(value, res.error);
      return;
    }
    rawOverrideHasUserCommaRef.current = false;
    setRawOverride(null);
    pendingCursorRef.current = res.canonical.length;
    onChangeCanonical(res.canonical, undefined);
  };

  return (
    <input
      id={id}
      ref={inputRef}
      aria-label={ariaLabel}
      aria-invalid={error ? true : undefined}
      aria-describedby={ariaDescribedBy || undefined}
      type="text"
      inputMode="decimal"
      dir="ltr"
      placeholder="0"
      disabled={disabled}
      value={displayValue}
      className={`budget-amount-input ${className}${error ? " input-invalid" : ""}`.trim()}
      onChange={handleChange}
      onPaste={handlePaste}
      onKeyDown={onKeyDown}
    />
  );
};
