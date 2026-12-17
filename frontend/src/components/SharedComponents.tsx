/**
 * Shared RTL Arabic UI components (UI.md §4 & GLOSSARY.md).
 * All user-visible text is strictly in Arabic; numbers use Latin digits with 2 decimals and "د.ج".
 */
import React, { useId, useState } from "react";

import { formatDate, formatFractionPercent, formatNumber } from "../utils/format";
import { Amount, StatusIcon } from "./ui";

// One implementation lives in utils/format.ts; these exports keep the existing
// call sites (and their tests) on the same formatter.
export { formatDzd } from "../utils/format";
export const formatRatioPercent = formatFractionPercent;
export const formatAmount = formatNumber;

const STATUS_LABELS: Record<string, { label: string; css: string }> = {
  draft: { label: "مسودة", css: "badge-draft" },
  submitted: { label: "مقدَّمة", css: "badge-submitted" },
  reviewed: { label: "مراجَعة", css: "badge-reviewed" },
  approved: { label: "معتمدة", css: "badge-approved" },
  superseded: { label: "مستبدَلة", css: "badge-superseded" },
  archived: { label: "مؤرشفة", css: "badge-archived" },
  inactive: { label: "معطّل", css: "badge-archived" },
  pending: { label: "بانتظار الاعتماد", css: "badge-pending" },
  draft_incomplete: { label: "مسودة غير مكتملة", css: "badge-incomplete" },
  active: { label: "قائمة", css: "badge-active" },
  settled: { label: "مسددة", css: "badge-approved" },
  completed: { label: "مكتملة", css: "badge-completed" },
  profit: { label: "ربح", css: "badge-approved" },
  loss: { label: "خسارة", css: "badge-loss" },
  rejected: { label: "مرفوضة", css: "badge-rejected" },
  zero: { label: "متعادل", css: "badge-draft" },
};

export const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const info = STATUS_LABELS[status] ?? { label: status, css: "badge-draft" };
  return <span className={`badge ${info.css}`}>{info.label}</span>;
};

// A5 — inline validation message tied to the field that failed.
export const FieldError: React.FC<{ id: string; children: React.ReactNode }> = ({
  id,
  children,
}) => (
  <span className="field-error" id={id} role="alert">
    <StatusIcon tone="error" size={14} />
    <span>{children}</span>
  </span>
);

// A5 — why a submit button is disabled, shown under the button row.
export const SubmitReason: React.FC<{ id?: string; reasons: string[] }> = ({ id, reasons }) =>
  reasons.length === 0 ? null : (
    <span className="submit-reason" id={id}>
      {reasons.join(" ")}
    </span>
  );

export interface MoneyInputProps {
  label: string;
  value: string;
  onChange: (newValue: string) => void;
  allowNegative?: boolean;
  disabled?: boolean;
  id?: string;
}

export const MoneyInput: React.FC<MoneyInputProps> = ({
  label,
  value,
  onChange,
  allowNegative = false,
  disabled = false,
  id,
}) => {
  const [error, setError] = useState<string>("");
  const errorId = useId();

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (!allowNegative && raw.startsWith("-")) {
      setError("لا يجوز إدخال مبلغ سالب في هذا الحقل.");
      return;
    }
    setError("");
    onChange(raw);
  };

  return (
    <div className="form-field">
      <label htmlFor={id}>{label} (د.ج)</label>
      <input
        id={id}
        type="number"
        dir="ltr"
        step="0.01"
        value={value}
        disabled={disabled}
        onChange={handleChange}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        className={error ? "input-invalid" : undefined}
      />
      {error && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
};

export interface PercentInputProps {
  label: string;
  fractionValue: string;
  onChangeFraction: (newFraction: string) => void;
  id?: string;
}

export const PercentInput: React.FC<PercentInputProps> = ({
  label,
  fractionValue,
  onChangeFraction,
  id,
}) => {
  const pctDisplay = Number((Number(fractionValue || 0) * 100).toFixed(6)).toString();

  const handlePctChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = Number(e.target.value || 0);
    const pct = Number.isNaN(raw) ? 0 : Math.min(100, Math.max(0, raw));
    const fraction = (pct / 100).toFixed(8);
    onChangeFraction(fraction);
  };

  return (
    <div className="form-field">
      <label htmlFor={id}>{label} (%)</label>
      <input
        id={id}
        type="number"
        dir="ltr"
        min="0"
        max="100"
        step="0.01"
        value={pctDisplay}
        onChange={handlePctChange}
      />
    </div>
  );
};

export const ImpactSummary: React.FC<{ summaryText: string }> = ({ summaryText }) => (
  <div className="alert-info alert-with-icon" role="status">
    <StatusIcon tone="info" size={18} />
    <div className="alert-with-icon-body">
      <strong>ملخص الأثر قبل التأكيد: </strong>
      <span>{summaryText}</span>
    </div>
  </div>
);

export const BalanceCheck: React.FC<{
  poolTotal: number;
  allocatedTotal: number;
  unallocatedTotal?: number;
}> = ({ poolTotal, allocatedTotal, unallocatedTotal }) => {
  const unalloc =
    unallocatedTotal !== undefined ? unallocatedTotal : Math.max(0, poolTotal - allocatedTotal);
  const isBalanced = Math.abs(poolTotal - (allocatedTotal + unalloc)) < 0.005 && unalloc >= -0.005;
  return (
    <div className={`${isBalanced ? "alert-info" : "alert-error"} alert-with-icon`} role={isBalanced ? "status" : "alert"}>
      <StatusIcon tone={isBalanced ? "info" : "error"} size={18} />
      <div className="alert-with-icon-body">
        <div>
          <strong>فحص توازن رأس المال: </strong>
          <span>
            إجمالي رأس المال في الشركة الأم: <Amount value={poolTotal} /> | المخصّص للفرعيات:{" "}
            <Amount value={allocatedTotal} /> | الرصيد غير المخصّص (صندوق الأم):{" "}
            <Amount value={unalloc} />
          </span>
        </div>
        <div>
          {isBalanced
            ? unalloc > 0.005
              ? (
                <>
                  التوازن متحقق (رأس مال المستثمرين = المخصص للفرعيات + <Amount value={unalloc} /> في صندوق الشركة الأم بانتظار التخصيص)
                </>
              )
              : "التوازن متحقق (مجموع التخصيصات يساوي رأس المال المجمّع تماماً 100%)"
            : "تحذير: معادلة توازن رأس المال غير متحققة — العملية مرفوضة"}
        </div>
      </div>
    </div>
  );
};

export interface TimelineItem {
  id: string | number;
  effective_from: string;
  effective_to?: string | null;
  description: string;
  decision_ref?: string;
}

export const Timeline: React.FC<{ title: string; items: TimelineItem[] }> = ({
  title,
  items,
}) => (
  <div className="panel">
    <h3>{title}</h3>
    {items.length === 0 ? (
      <p>لا توجد سجلات تاريخية بعد.</p>
    ) : (
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <span>من {formatDate(item.effective_from)}</span>
            {item.effective_to ? <span> إلى {formatDate(item.effective_to)}</span> : <span> (سارٍ)</span>}
            {" — "}
            <strong>{item.description}</strong>
            {item.decision_ref && <span> (مرجع القرار: {item.decision_ref})</span>}
          </li>
        ))}
      </ul>
    )}
  </div>
);

export const DecisionRef: React.FC<{
  value: string;
  onChange: (val: string) => void;
  id?: string;
}> = ({ value, onChange, id = "decision-ref" }) => (
  <div className="form-field">
    <label htmlFor={id}>مرجع القرار / المستند</label>
    <input
      id={id}
      type="text"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder="مثال: قرار-تخصيص-السنة"
    />
  </div>
);

export const ReasonDialog: React.FC<{
  title: string;
  reason: string;
  onChangeReason: (val: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  isBusy?: boolean;
  label?: string;
}> = ({
  title,
  reason,
  onChangeReason,
  onConfirm,
  onCancel,
  isBusy = false,
  label = "السبب الإلزامي للتصحيح أو العكس",
}) => {
  const inputId = useId();
  const hintId = useId();
  return (
    <div className="panel reason-dialog-panel" role="region" aria-label={title}>
      <h3>{title}</h3>
      <div className="form-field" style={{ marginBottom: "0.75rem" }}>
        <label htmlFor={inputId}>{label}</label>
        <textarea
          id={inputId}
          rows={3}
          value={reason}
          onChange={(e) => onChangeReason(e.target.value)}
        />
      </div>
      <div className="form-row">
        <button
          type="button"
          className="btn btn-warning"
          disabled={!reason.trim() || isBusy}
          aria-describedby={hintId}
          onClick={onConfirm}
        >
          تأكيد العملية الموثقة
        </button>
        <button type="button" className="btn btn-secondary" disabled={isBusy} onClick={onCancel}>
          إلغاء
        </button>
      </div>
      <SubmitReason id={hintId} reasons={reason.trim() ? [] : ["اكتب سبب العملية أولاً."]} />
    </div>
  );
};
