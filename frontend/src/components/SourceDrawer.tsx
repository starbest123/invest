import React from "react";
import { useDialogA11y } from "../hooks/useDialogA11y";

export interface SourceInfo {
  title: string;
  value: string;
  formula: string;
  tables: string[];
  note?: string;
}

export interface SourceDrawerProps {
  source: SourceInfo | null;
  onClose: () => void;
}

export const SourceDrawer: React.FC<SourceDrawerProps> = ({ source, onClose }) => {
  const drawerRef = useDialogA11y(Boolean(source), onClose);

  if (!source) return null;

  return (
    <div className="source-drawer-backdrop" onClick={onClose}>
      <div
        ref={drawerRef}
        className="source-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`مصدر الرقم: ${source.title}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="source-drawer-head">
          <h3>مصدر الرقم: {source.title}</h3>
          <button
            type="button"
            className="filters-close-btn"
            onClick={onClose}
            aria-label="إغلاق لوحة المصدر"
          >
            ✕
          </button>
        </div>
        <div className="source-drawer-body">
          <div className="source-metric-box">
            <span className="source-metric-label">القيمة المعروضة</span>
            <strong className="source-metric-val">{source.value}</strong>
          </div>
          <div className="source-section">
            <div className="source-section-title">المعادلة والمنهجية</div>
            <p className="source-section-text">{source.formula}</p>
          </div>
          {source.tables.length > 0 && (
            <div className="source-section">
              <div className="source-section-title">السجلات المرجعية</div>
              <ul className="source-table-list">
                {source.tables.map((tbl, idx) => (
                  <li key={idx}>{tbl}</li>
                ))}
              </ul>
            </div>
          )}
          {source.note && <div className="alert-info">{source.note}</div>}
        </div>
      </div>
    </div>
  );
};
