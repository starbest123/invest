import React from "react";
import { StatusIcon } from "../ui";

export interface FiltersPanelProps {
  open: boolean;
  onClose: () => void;
  anchorRef: React.RefObject<HTMLDivElement | null>;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  fiscalYearLabel: string;
  onFiscalYearChange: (value: string) => void;
  fiscalYears: any[];
  scopeId: string;
  onScopeChange: (value: string) => void;
  subsidiaries: any[];
}

export const FiltersPanel: React.FC<FiltersPanelProps> = ({
  open,
  onClose,
  anchorRef,
  triggerRef,
  fiscalYearLabel,
  onFiscalYearChange,
  fiscalYears,
  scopeId,
  onScopeChange,
  subsidiaries,
}) => {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const firstFieldRef = React.useRef<HTMLSelectElement>(null);
  const wasOpen = React.useRef(open);

  React.useEffect(() => {
    if (open) firstFieldRef.current?.focus();
    else if (wasOpen.current) triggerRef.current?.focus();
    wasOpen.current = open;
  }, [open, triggerRef]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, onClose, anchorRef]);

  return (
    <>
      {open && (
        <div
          className="filters-backdrop"
          aria-hidden="true"
          onClick={onClose}
        />
      )}
      <div
        id="global-filters-panel"
        ref={panelRef}
        className="filters-panel"
        role="dialog"
        aria-label="الفلاتر العامة"
        hidden={!open}
      >
      <div className="filters-panel-head">
        <h3>الفلاتر العامة</h3>
        <button
          type="button"
          className="filters-close-btn"
          onClick={onClose}
          aria-label="إغلاق الفلاتر"
        >
          ✕
        </button>
      </div>
      <div className="filters-panel-body">
        <div className="filters-field">
          <label htmlFor="global-fiscal-year">السنة التجارية:</label>
          <select
            id="global-fiscal-year"
            ref={firstFieldRef}
            value={fiscalYearLabel}
            onChange={(e) => onFiscalYearChange(e.target.value)}
          >
            {fiscalYears.length === 0 ? (
              <option value="">لا توجد سنة تجارية</option>
            ) : (
              <>
                {!fiscalYearLabel && (
                  <option value="">السنة الحالية غير موجودة — اختر سنة</option>
                )}
                {fiscalYears.map((fy) => (
                  <option key={fy.id} value={fy.label}>
                    {fy.label}
                  </option>
                ))}
              </>
            )}
          </select>
        </div>

        {!fiscalYearLabel && (
          <div className="alert-info filters-warning alert-with-icon" role="status">
            <StatusIcon tone="info" size={16} />
            <div className="alert-with-icon-body">
              {fiscalYears.length === 0
                ? "لا توجد سنوات تجارية؛ لن يُنشأ شيء تلقائياً. أضف سنة من إدارة النظام."
                : "السنة الحالية غير موجودة ضمن السنوات التجارية. اختر سنة يدوياً، ولن يُنشأ شيء تلقائياً."}
            </div>
          </div>
        )}

        <div className="filters-field">
          <label htmlFor="global-company-filter">نطاق العرض:</label>
          <select
            id="global-company-filter"
            value={scopeId}
            onChange={(e) => onScopeChange(e.target.value)}
          >
            <option value="all">عرض المجموعة كاملة</option>
            {subsidiaries.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </div>
    </div>
    </>
  );
};
