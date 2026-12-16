import React from "react";
import {
  auditSearchHaystack,
  translateAction,
  translateObjectType,
} from "../../i18n/technicalLabels";
import { formatDate, formatDateTime } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { AuditValueView } from "../../components/AuditValueView";
import { DateField } from "../../components/DateField";
import { useDialogA11y } from "../../hooks/useDialogA11y";

export interface AuditLogScreenProps {
  auditFilterSearch: string;
  setAuditFilterSearch: React.Dispatch<React.SetStateAction<string>>;
  auditFilterObject: string;
  setAuditFilterObject: React.Dispatch<React.SetStateAction<string>>;
  auditFilterActor?: string;
  setAuditFilterActor?: React.Dispatch<React.SetStateAction<string>>;
  auditFilterDateFrom?: string;
  setAuditFilterDateFrom?: React.Dispatch<React.SetStateAction<string>>;
  auditFilterDateTo?: string;
  setAuditFilterDateTo?: React.Dispatch<React.SetStateAction<string>>;
  auditLogs: any[];
  serverTotalCount?: number | null;
  serverObjectTypes?: string[];
  selectedAuditDiff: any | null;
  setSelectedAuditDiff: React.Dispatch<React.SetStateAction<any | null>>;
  auditPage: number;
  setAuditPage: React.Dispatch<React.SetStateAction<number>>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const AuditLogScreen: React.FC<AuditLogScreenProps> = ({
  auditFilterSearch,
  setAuditFilterSearch,
  auditFilterObject,
  setAuditFilterObject,
  auditFilterActor,
  setAuditFilterActor,
  auditFilterDateFrom,
  setAuditFilterDateFrom,
  auditFilterDateTo,
  setAuditFilterDateTo,
  auditLogs,
  serverTotalCount = null,
  serverObjectTypes,
  selectedAuditDiff,
  setSelectedAuditDiff,
  auditPage,
  setAuditPage,
  loading = false,
  error = null,
  onRetry,
}) => {
  const diffDialogRef = useDialogA11y(
    Boolean(selectedAuditDiff),
    () => setSelectedAuditDiff(null)
  );
  const pageSize = 25;
  const isServerPaged = serverTotalCount !== null && serverTotalCount !== undefined;
  const visibleLogs = isServerPaged
    ? auditLogs
    : auditLogs.filter((log) => {
        if (auditFilterObject && log.object_type !== auditFilterObject) return false;
        if (!auditFilterSearch.trim()) return true;
        const q = auditFilterSearch.trim().toLowerCase();
        return auditSearchHaystack(log).includes(q);
      });
  const totalCount = isServerPaged ? serverTotalCount : visibleLogs.length;
  const pagedLogs = isServerPaged
    ? visibleLogs
    : visibleLogs.slice((auditPage - 1) * pageSize, auditPage * pageSize);
  const availableObjectTypes =
    serverObjectTypes && serverObjectTypes.length > 0
      ? serverObjectTypes
      : Array.from(new Set(auditLogs.map((l) => l.object_type)));

  return (
            <div>
              <div className="page-header">
                <div>
                  <h2>سجل التدقيق</h2>
                  <p className="page-subtitle">
                    توثيق غير قابل للتعديل أو الحذف لكافة العمليات والتغييرات في النظام
                  </p>
                </div>
                <span className="readonly-pill">🔒 سجل إلحاقي محمي بمشغّل قاعدة البيانات</span>
              </div>

              <div className="panel">
                <div className="form-row" style={{ marginBottom: 0 }}>
                  <div className="form-field" style={{ flex: 2 }}>
                    <label htmlFor="audit-search">بحث في سجل التدقيق (الفاعل / العملية / السبب)</label>
                    <input
                      id="audit-search"
                      placeholder="ابحث باسم المستخدم أو نوع العملية أو مرجع القرار..."
                      value={auditFilterSearch}
                      onChange={(e) => {
                        setAuditFilterSearch(e.target.value);
                        setAuditPage(1);
                      }}
                    />
                  </div>
                  <div className="form-field" style={{ flex: 1 }}>
                    <label htmlFor="audit-obj">فلتر نوع الكائن</label>
                    <select
                      id="audit-obj"
                      value={auditFilterObject}
                      onChange={(e) => {
                        setAuditFilterObject(e.target.value);
                        setAuditPage(1);
                      }}
                    >
                      <option value="">الكل</option>
                      {availableObjectTypes.map((ot) => (
                        <option key={ot} value={ot}>
                          {translateObjectType(ot)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {setAuditFilterDateFrom && (
                    <DateField
                      id="audit-date-from"
                      label="من تاريخ"
                      value={auditFilterDateFrom ?? ""}
                      onChange={(val) => {
                        setAuditFilterDateFrom(val);
                        setAuditPage(1);
                      }}
                    />
                  )}
                  {setAuditFilterDateTo && (
                    <DateField
                      id="audit-date-to"
                      label="إلى تاريخ"
                      value={auditFilterDateTo ?? ""}
                      onChange={(val) => {
                        setAuditFilterDateTo(val);
                        setAuditPage(1);
                      }}
                    />
                  )}
                </div>
                {setAuditFilterActor && (
                  <div className="form-row" style={{ marginTop: "0.5rem", marginBottom: 0 }}>
                    <div className="form-field">
                      <label htmlFor="audit-actor">فلتر الفاعل (اسم المستخدم)</label>
                      <input
                        id="audit-actor"
                        value={auditFilterActor ?? ""}
                        onChange={(e) => {
                          setAuditFilterActor(e.target.value);
                          setAuditPage(1);
                        }}
                        placeholder="مثال: admin"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Side-by-Side Diff Viewer Modal */}
              {selectedAuditDiff && (
                <div
                  className="detail-modal-overlay"
                  role="presentation"
                  onClick={() => setSelectedAuditDiff(null)}
                >
                  <div
                    ref={diffDialogRef}
                    className="detail-modal-card"
                    role="dialog"
                    aria-modal="true"
                    aria-label="عارض مقارنة التغييرات"
                    onClick={(ev) => ev.stopPropagation()}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        borderBottom: "1px solid var(--color-outline-variant)",
                        paddingBottom: "0.5rem",
                        marginBottom: "0.85rem",
                        flexWrap: "wrap",
                        gap: "0.5rem",
                      }}
                    >
                      <div>
                        <h3 style={{ margin: 0 }}>
                          عارض مقارنة التغييرات: {translateAction(selectedAuditDiff.action)} —{" "}
                          {translateObjectType(selectedAuditDiff.object_type)} #{selectedAuditDiff.object_id}
                        </h3>
                        <span style={{ fontSize: "0.8rem", color: "var(--color-on-surface-variant)" }}>
                          {formatDateTime(selectedAuditDiff.at)} · الفاعل: {selectedAuditDiff.actor}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="filters-close-btn"
                        aria-label="إغلاق مقارنة التغييرات"
                        onClick={() => setSelectedAuditDiff(null)}
                      >
                        ✕
                      </button>
                    </div>

                    <div className="diff-grid">
                      <div className="diff-box-old">
                        <div
                          style={{
                            fontWeight: 700,
                            borderBottom: "1px solid rgba(0,0,0,0.12)",
                            paddingBottom: "0.35rem",
                            marginBottom: "0.5rem",
                          }}
                        >
                          البيانات السابقة (قبل العملية)
                        </div>
                        <AuditValueView
                          value={selectedAuditDiff.old_value}
                          emptyText="لا توجد بيانات سابقة (سجل جديد)"
                        />
                      </div>

                      <div className="diff-box-new">
                        <div
                          style={{
                            fontWeight: 700,
                            borderBottom: "1px solid rgba(0,0,0,0.12)",
                            paddingBottom: "0.35rem",
                            marginBottom: "0.5rem",
                          }}
                        >
                          البيانات الجديدة (بعد العملية)
                        </div>
                        <AuditValueView value={selectedAuditDiff.new_value} emptyText="—" />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="panel">
                <h3>سجل العمليات الموثّقة</h3>
                <div className="mobile-cards-panel">
                <DataTable
                  caption="سجل العمليات الموثّقة"
                  colSpan={8}
                  loading={loading}
                  error={error}
                  onRetry={onRetry}
                  searchable={false}
                  isEmpty={pagedLogs.length === 0}
                  emptyMessage="لا توجد عمليات مطابقة للفلاتر المحددة."
                  head={
                    <>
                      <th>التوقيت</th>
                      <th>الفاعل</th>
                      <th>العملية</th>
                      <th>الكائن</th>
                      <th>السبب</th>
                      <th>مرجع القرار</th>
                      <th>تاريخ السريان</th>
                      <th>المقارنة</th>
                    </>
                  }
                >
                    {pagedLogs.map((log) => (
                        <tr key={log.id}>
                          <td data-label="التوقيت">{formatDateTime(log.at)}</td>
                          <td data-label="الفاعل">
                            <strong>{log.actor}</strong>
                          </td>
                          <td data-label="العملية">
                            <span className="badge badge-draft">{translateAction(log.action)}</span>
                          </td>
                          <td data-label="الكائن">
                            {translateObjectType(log.object_type)} #{log.object_id}
                          </td>
                          <td data-label="السبب">{log.reason}</td>
                          <td data-label="مرجع القرار">{log.decision_ref || "—"}</td>
                          <td data-label="تاريخ السريان">{formatDate(log.effective_on)}</td>
                          <td data-label="المقارنة" data-export-ignore="true">
                            <button
                              type="button"
                              className="btn btn-secondary"
                              style={{ padding: "0.2rem 0.55rem", fontSize: "0.76rem" }}
                              onClick={() => setSelectedAuditDiff(log)}
                            >
                              مقارنة التغييرات
                            </button>
                          </td>
                        </tr>
                      ))}
                </DataTable>
                </div>
                <div className="form-row" style={{ marginTop: "0.75rem", marginBottom: 0, justifyContent: "space-between", alignItems: "center" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                  >
                    السابق
                  </button>
                  <span style={{ fontSize: "0.85rem" }}>
                    <span>صفحة {auditPage}</span>
                    <span> · {totalCount} عملية</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={auditPage * pageSize >= totalCount}
                    onClick={() => setAuditPage((p) => p + 1)}
                  >
                    التالي
                  </button>
                </div>
              </div>
            </div>
  );
};
