import React, { useEffect } from "react";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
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
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onCancel]);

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

        {description && (
          <p style={{ margin: "0.5rem 0 0.75rem", color: "var(--color-on-surface-variant)" }}>
            {description}
          </p>
        )}

        {children}

        {requireReason && onReasonChange && (
          <div className="form-field" style={{ marginTop: "0.75rem" }}>
            <label htmlFor="ui-confirm-reason">{reasonLabel}</label>
            <textarea
              id="ui-confirm-reason"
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
