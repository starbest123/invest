/**
 * A4 — one data table for the whole app.
 *
 * It owns the scroll container (so a wide table never breaks the page on a
 * phone), the header row, and the three states every list needs: loading,
 * error with retry, and empty. The body rows stay plain `<tr>` markup owned by
 * the screen, so existing cells, badges and test ids keep working.
 */
import React from "react";

export interface DataTableProps {
  /** Arabic table caption, also used as the accessible name of the region. */
  caption: string;
  /** Header cells (`<th>` elements). */
  head: React.ReactNode;
  /** Body rows (`<tr>` elements). */
  children: React.ReactNode;
  /** Number of columns, used by the state rows. */
  colSpan: number;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isEmpty?: boolean;
  emptyMessage?: string;
  testId?: string;
  exportable?: boolean;
  searchable?: boolean;
  scrollRegionTabIndex?: number;
}

function extractNodeText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodeText).join(" ");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return "";
}

function escapeCsvCell(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (/[",\n\r]/.test(cleaned)) {
    return `"${cleaned.replace(/"/g, '""')}"`;
  }
  return cleaned;
}

export function buildCsvFromTable(table: HTMLTableElement): string {
  const rows: string[] = [];
  const headerCells = Array.from(table.querySelectorAll("thead tr th")).filter(
    (th) => th.getAttribute("data-export-ignore") !== "true"
  );
  const ignoredIndices = new Set<number>();
  Array.from(table.querySelectorAll("thead tr th")).forEach((th, idx) => {
    if (th.getAttribute("data-export-ignore") === "true") {
      ignoredIndices.add(idx);
    }
  });
  if (headerCells.length > 0) {
    rows.push(headerCells.map((th) => escapeCsvCell(th.textContent ?? "")).join(","));
  }
  const bodyRows = Array.from(table.querySelectorAll("tbody tr"));
  for (const tr of bodyRows) {
    if (tr.querySelector(".table-state-cell")) continue;
    const cells = Array.from(tr.querySelectorAll("td, th")).filter(
      (c, idx) =>
        c.getAttribute("data-export-ignore") !== "true" && !ignoredIndices.has(idx)
    );
    if (cells.length > 0) {
      rows.push(cells.map((c) => escapeCsvCell(c.textContent ?? "")).join(","));
    }
  }
  return `\uFEFF${rows.join("\r\n")}`;
}

export const DataTable: React.FC<DataTableProps> = ({
  caption,
  head,
  children,
  colSpan,
  loading = false,
  error = "",
  onRetry,
  isEmpty,
  emptyMessage = "لا توجد بيانات لعرضها.",
  testId,
  exportable = true,
  searchable,
  scrollRegionTabIndex = 0,
}) => {
  const tableRef = React.useRef<HTMLTableElement>(null);
  const [filterText, setFilterText] = React.useState("");
  const allRows = React.Children.toArray(children);
  const effectiveEmpty = isEmpty !== undefined ? isEmpty : allRows.length === 0;
  const state = loading ? "loading" : error ? "error" : effectiveEmpty ? "empty" : "";
  const showSearch =
    state === "" && (searchable === true || (searchable !== false && allRows.length >= 5));
  const q = filterText.trim().toLowerCase();
  const visibleRows =
    q && showSearch
      ? allRows.filter((row) => extractNodeText(row).toLowerCase().includes(q))
      : allRows;

  const handleExportCsv = () => {
    const table = tableRef.current;
    if (!table || typeof URL.createObjectURL !== "function") return;
    const csv = buildCsvFromTable(table);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${caption.replace(/[^\p{L}\p{N}_-]+/gu, "_") || "table"}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="data-table-wrapper">
      {(exportable || showSearch) && state === "" && (
        <div className="data-table-toolbar">
          {showSearch && (
            <div className="data-table-search-wrap">
              <input
                type="search"
                className="data-table-search"
                placeholder="تصفية سريعة في الجدول..."
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                aria-label={`بحث في ${caption}`}
              />
              {q && (
                <span className="data-table-count">
                  {visibleRows.length} / {allRows.length}
                </span>
              )}
            </div>
          )}
          {exportable && (
            <button
              type="button"
              className="btn btn-secondary btn-small data-table-export-btn"
              onClick={handleExportCsv}
            >
              تصدير جدول البيانات
            </button>
          )}
        </div>
      )}
      <div
        className="table-scroll"
        role="region"
        aria-label={caption}
        tabIndex={scrollRegionTabIndex}
        data-testid={testId}
      >
        <table ref={tableRef} className="data-table">
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>{head}</tr>
        </thead>
        <tbody>
          {state === "loading" && (
            <tr>
              <td className="table-state-cell" colSpan={colSpan} aria-live="polite">
                <div className="table-loading-stack">
                  <div>
                    <span className="table-spinner" aria-hidden="true" />
                    جارٍ تحميل البيانات…
                  </div>
                  <div className="skeleton-line skeleton-line-lg" aria-hidden="true" />
                  <div className="skeleton-line skeleton-line-md" aria-hidden="true" />
                </div>
              </td>
            </tr>
          )}
          {state === "error" && (
            <tr>
              <td className="table-state-cell table-state-error" colSpan={colSpan} role="alert">
                <span>تعذر تحميل البيانات: {error}</span>
                {onRetry && (
                  <button type="button" className="btn btn-secondary btn-small" onClick={onRetry}>
                    إعادة المحاولة
                  </button>
                )}
              </td>
            </tr>
          )}
          {state === "empty" && (
            <tr>
              <td className="table-state-cell" colSpan={colSpan}>
                {emptyMessage}
              </td>
            </tr>
          )}
          {state === "" && visibleRows.length === 0 && q && (
            <tr>
              <td className="table-state-cell" colSpan={colSpan}>
                لا توجد صفوف مطابقة لعبارة البحث.
              </td>
            </tr>
          )}
          {state === "" && visibleRows}
        </tbody>
      </table>
      </div>
    </div>
  );
};
