/**
 * عارض قيم سجل التدقيق (A2): يحوّل حمولة `old_value` / `new_value`
 * من JSON إنجليزي خام إلى جدول عربي بعناوين مترجمة وقيم منسّقة.
 * عرض فقط — لا يغيّر أي قيمة مخزّنة.
 */
import React from "react";

import { formatAuditValue, labelAuditField } from "../i18n/technicalLabels";

export interface AuditValueViewProps {
  value: unknown;
  emptyText?: string;
}

const cellStyle: React.CSSProperties = { padding: "0.28rem 0.5rem", verticalAlign: "top" };
const headStyle: React.CSSProperties = {
  ...cellStyle,
  fontWeight: 600,
  textAlign: "right",
  color: "var(--color-on-surface-variant)",
  whiteSpace: "nowrap",
};
const tableStyle: React.CSSProperties = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "0.82rem",
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const AuditValueView: React.FC<AuditValueViewProps> = ({
  value,
  emptyText = "لا توجد بيانات سابقة",
}) => {
  if (value === null || value === undefined || value === "") {
    return <span>{emptyText}</span>;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) return <span>لا يوجد</span>;
    if (!value.every(isPlainObject)) {
      return <span>{value.map((item) => formatAuditValue("", item)).join("، ")}</span>;
    }
    const rows = value as Record<string, unknown>[];
    const columns = Array.from(new Set(rows.flatMap((row) => Object.keys(row))));
    return (
      <table style={tableStyle}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} style={headStyle}>
                {labelAuditField(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => (
                <td key={column} style={cellStyle}>
                  {formatAuditValue(column, row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  if (!isPlainObject(value)) {
    return <span>{formatAuditValue("", value)}</span>;
  }

  return (
    <table style={tableStyle}>
      <tbody>
        {Object.entries(value).map(([field, fieldValue]) => (
          <tr key={field}>
            <th scope="row" style={headStyle}>
              {labelAuditField(field)}
            </th>
            <td style={cellStyle}>
              {isPlainObject(fieldValue) || Array.isArray(fieldValue) ? (
                <AuditValueView value={fieldValue} emptyText="—" />
              ) : (
                formatAuditValue(field, fieldValue)
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
};
