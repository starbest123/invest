import React from "react";
import { useDialogA11y } from "../../hooks/useDialogA11y";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  error?: string;
  busy?: boolean;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: string;
}

export const Drawer: React.FC<DrawerProps> = ({
  open,
  onClose,
  title,
  subtitle,
  error = "",
  busy = false,
  children,
  footer,
  width = "480px",
}) => {
  const panelRef = useDialogA11y(open, onClose, busy);

  if (!open) return null;

  return (
    <div
      className="ui-drawer-backdrop"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="ui-drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ maxWidth: width }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ui-drawer-head">
          <div>
            <h3 style={{ margin: 0 }}>{title}</h3>
            {subtitle && <p className="ui-drawer-subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="filters-close-btn"
            disabled={busy}
            onClick={onClose}
            aria-label="إغلاق"
          >
            ✕
          </button>
        </div>
        <div className="ui-drawer-body">
          {error && (
            <div className="alert-error modal-inline-error" role="alert">
              {error}
            </div>
          )}
          {children}
        </div>
        {footer && <div className="ui-drawer-foot">{footer}</div>}
      </div>
    </div>
  );
};
