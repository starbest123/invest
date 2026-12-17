import React from "react";
import { formatFractionPercent, formatNumber } from "../../utils/format";

/**
 * Isolates Latin tokens, codes, dates, or bare numbers inside `<bdi dir="ltr">`
 * with tabular numerals and slashed zero.
 */
export const LtrBdi: React.FC<{
  children: React.ReactNode;
  mono?: boolean;
  className?: string;
}> = ({ children, mono = false, className }) => {
  const cls = [mono ? "code-bdi" : "num-tabular", className].filter(Boolean).join(" ");
  return (
    <bdi dir="ltr" className={cls}>
      {children}
    </bdi>
  );
};

/**
 * Displays a DZD amount with ONLY the number and its sign inside `<bdi dir="ltr">`,
 * keeping the Arabic currency label "د.ج" outside `<bdi>` in natural RTL flow.
 * Does not alter `formatDzd` or any calculation.
 */
export const Amount: React.FC<{
  value: string | number | null | undefined;
  className?: string;
}> = ({ value, className }) => (
  <span className={["num-amount", className].filter(Boolean).join(" ")}>
    <bdi dir="ltr" className="num-tabular">
      {formatNumber(value)}
    </bdi>{" "}
    د.ج
  </span>
);

/**
 * Displays a percentage (with sign and `%`) isolated inside `<bdi dir="ltr">`.
 */
export const Pct: React.FC<{
  fraction?: string | number | null;
  text?: string;
  className?: string;
}> = ({ fraction, text, className }) => (
  <bdi dir="ltr" className={["num-tabular", className].filter(Boolean).join(" ")}>
    {text ?? formatFractionPercent(fraction)}
  </bdi>
);
