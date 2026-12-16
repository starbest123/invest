import React, { useId } from "react";
import { useDialogA11y } from "../../hooks/useDialogA11y";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  error?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "primary" | "warning" | "danger";
  requireReason?: boolean;
  reason?: string;
  onReasonChange?: (value: string) => void;
  reasonLabel?: string;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  error = "",
  confirmLabel = "تأكيد",
  cancelLabel = "إلغاء",
  tone = "primary",
  requireReason = false,
  reason = "",
  onReasonChange,
  reasonLabel = "السبب الإلزامي",
  busy = false,
  onConfirm,
  onCancel,
  children,
}) => {
  const cardRef = useDialogA11y(open, onCancel, busy);
  const reasonId = useId();

  if (!open) return null;

  const confirmDisabled = busy || (requireReason && !reason.trim());
  const btnClass =
    tone === "danger"
      ? "btn btn-danger"
      : tone === "warning"
      ? "btn btn-warning"
      : "btn";

  return (
    <div
      className="detail-modal-overlay"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        ref={cardRef}
        className="detail-modal-card ui-confirm-card"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wizard-modal-head">
          <h3 style={{ margin: 0 }}>{title}</h3>
          <button
            type="button"
            className="filters-close-btn"
            disabled={busy}
            onClick={onCancel}
            aria-label="إغلاق"
          >
            ✕
          </button>
        </div>

        {error && (
          <div className="alert-error modal-inline-error" role="alert">
            {error}
          </div>
        )}

        {description && (
          <p className="ui-confirm-desc">{description}</p>
        )}

        {children}

        {requireReason && onReasonChange && (
          <div className="form-field" style={{ marginTop: "0.75rem" }}>
            <label htmlFor={reasonId}>{reasonLabel}</label>
            <textarea
              id={reasonId}
              rows={3}
              value={reason}
              onChange={(e) => onReasonChange(e.target.value)}
            />
          </div>
        )}

        <div className="wizard-modal-foot" style={{ marginTop: "1rem" }}>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={btnClass}
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {busy ? "جارٍ التنفيذ…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
