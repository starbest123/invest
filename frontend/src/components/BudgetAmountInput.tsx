import React from "react";
import {
  formatBudgetNumberDisplay,
  parseBudgetAmountInput,
} from "../utils/budgetNumber";

export interface BudgetAmountInputProps {
  id?: string;
  ariaLabel: string;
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
  value,
  disabled = false,
  className = "",
  error = "",
  onChangeCanonical,
  onKeyDown,
}) => {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const pendingCursorRef = React.useRef<number | null>(null);
  const [rawOverride, setRawOverride] = React.useState<string | null>(null);

  // Clear rawOverride whenever parent resets value externally (e.g. budget switch / save)
  React.useEffect(() => {
    if (!error) {
      setRawOverride(null);
    }
  }, [value, error]);

  const parsed = React.useMemo(() => parseBudgetAmountInput(value), [value]);
  const displayValue =
    rawOverride !== null
      ? rawOverride
      : parsed.ok
        ? formatBudgetNumberDisplay(parsed.canonical)
        : value;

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
  }, [displayValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const selStart = e.target.selectionStart ?? raw.length;
    const nonCommaBeforeCursor = raw
      .slice(0, selStart)
      .replace(/,/g, "").length;

    // Detect if user just typed a single char vs pasted/edited
    const res = parseBudgetAmountInput(raw);
    if (!res.ok) {
      setRawOverride(raw);
      onChangeCanonical(value, res.error);
      return;
    }

    setRawOverride(null);
    pendingCursorRef.current = nonCommaBeforeCursor;
    onChangeCanonical(res.canonical, undefined);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (!pasted) return;
    e.preventDefault();
    const res = parseBudgetAmountInput(pasted);
    if (!res.ok) {
      setRawOverride(pasted);
      onChangeCanonical(value, res.error);
      return;
    }
    setRawOverride(null);
    pendingCursorRef.current = res.canonical.length;
    onChangeCanonical(res.canonical, undefined);
  };

  return (
    <input
      id={id}
      ref={inputRef}
      aria-label={ariaLabel}
      type="text"
      inputMode="decimal"
      dir="ltr"
      placeholder="0"
      disabled={disabled}
      value={displayValue}
      className={`${className}${error ? " input-error" : ""}`.trim()}
      style={{ textAlign: "left" }}
      onChange={handleChange}
      onPaste={handlePaste}
      onKeyDown={onKeyDown}
    />
  );
};
