/**
 * Arabic date field. The user types day/month/year as eight joined digits
 * (`02032026`) or with separators (`02/03/2026`); the form keeps the ISO
 * `yyyy-mm-dd` value the API expects. While typing, the text stays exactly as
 * typed (no separators inserted under the cursor); it is reshaped once the
 * eighth digit arrives or the field is left. On screen the value reads
 * year/month/day, so the day sits on the right (`2026/03/02`). Impossible dates
 * (31/02) are refused instead of being silently shifted, and day is never read
 * as month.
 */
import React, { useEffect, useId, useRef, useState } from "react";

import {
  formatDateOrEmpty,
  parseDateText,
  sanitizeDateTyping,
  toInputDateText,
} from "../utils/format";

export interface DateFieldProps {
  id: string;
  label: string;
  /** ISO `yyyy-mm-dd`, or "". */
  value: string;
  onChange: (iso: string) => void;
  min?: string;
  disabled?: boolean;
  hint?: string;
}

export const DateField: React.FC<DateFieldProps> = ({
  id,
  label,
  value,
  onChange,
  min,
  disabled = false,
  hint = "",
}) => {
  const [text, setText] = useState<string>(formatDateOrEmpty(value));
  const [error, setError] = useState<string>("");
  const [focused, setFocused] = useState<boolean>(false);
  const lastEmitted = useRef<string>(value);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const errorId = useId();
  const hintId = useId();

  // The form owns the value: resetting it (after save, on expiry, on tab switch)
  // must reset what the field shows.
  useEffect(() => {
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    setText(focused ? toInputDateText(value) : formatDateOrEmpty(value));
    setError("");
  }, [value, focused]);

  const emit = (iso: string) => {
    if (lastEmitted.current === iso) return;
    lastEmitted.current = iso;
    onChange(iso);
  };

  const validate = (iso: string): string => {
    if (min && iso && iso < min) return "التاريخ أسبق من الحد الأدنى المسموح.";
    return "";
  };

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const typed = sanitizeDateTyping(event.target.value).slice(0, 10);
    const parsed = parseDateText(typed);
    // Reshape once the date becomes whole (the eighth digit or a full paste),
    // never while it is still being written in the middle of the field.
    const caret = event.target.selectionStart;
    const atEnd = caret === null || caret >= typed.length;
    const justCompleted = parsed.complete && !parseDateText(text).complete;
    const shape = parsed.complete && !parsed.invalid && atEnd;

    if (!parsed.complete) {
      setText(typed);
      setError("");
      emit("");
      return;
    }
    if (parsed.invalid) {
      setText(typed);
      setError("تاريخ غير صحيح. راجع الشهر واليوم (مثال: 2026/03/02).");
      emit("");
      return;
    }
    const minError = validate(parsed.iso);
    if (minError) {
      setText(typed);
      setError(minError);
      emit("");
      return;
    }

    setError("");
    emit(parsed.iso);
    setText(justCompleted || shape ? parsed.display : typed);
  };

  const handleFocus = () => {
    setFocused(true);
    // Editing shows day first; year-first text is only for reading.
    setText(toInputDateText(value));
    const input = inputRef.current;
    if (input) {
      requestAnimationFrame(() => {
        const end = input.value.length;
        input.setSelectionRange(end, end);
      });
    }
  };

  const handleBlur = () => {
    setFocused(false);
    if (!text.trim()) {
      setText("");
      setError("");
      emit("");
      return;
    }
    const parsed = parseDateText(text);
    if (!parsed.complete) {
      setError("التاريخ غير مكتمل. اكتب التاريخ مثل 2026/03/02 أو 02/03/2026.");
      emit("");
      return;
    }
    if (parsed.invalid) {
      setError("تاريخ غير صحيح. راجع الشهر واليوم (مثال: 2026/03/02).");
      emit("");
      return;
    }
    const minError = validate(parsed.iso);
    if (minError) {
      setError(minError);
      emit("");
      return;
    }
    setError("");
    emit(parsed.iso);
    setText(parsed.display);
  };

  return (
    <div className="form-field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        type="text"
        dir="ltr"
        data-date-field="true"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder="2026/03/02"
        value={text}
        disabled={disabled}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        aria-invalid={error ? true : undefined}
        aria-describedby={
          [hint ? hintId : "", error ? errorId : ""].filter(Boolean).join(" ") || undefined
        }
        className={error ? "input-invalid" : undefined}
      />
      {hint && (
        <span className="field-hint" id={hintId}>
          {hint}
        </span>
      )}
      {error && (
        <span className="field-error" id={errorId} role="alert">
          {error}
        </span>
      )}
    </div>
  );
};
