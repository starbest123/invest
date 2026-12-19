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
import { LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";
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
                  <h1 className="page-title">سجل التدقيق</h1>
                  <p className="page-subtitle">
                    توثيق غير قابل للتعديل أو الحذف لكافة العمليات والتغييرات في النظام
                  </p>
                </div>
                <span className="readonly-pill audit-readonly-pill">
                  <StatusIcon tone="info" />
                  <span>🔒 سجل إلحاقي محمي بمشغّل قاعدة البيانات</span>
                </span>
              </div>

              <div className="panel">
                <div className="audit-filters-grid">
                  <div className="form-field audit-filter-search">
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
                  <div className="form-field">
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
                  {setAuditFilterActor && (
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
                  )}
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
                    <div className="audit-diff-modal-head">
                      <div>
                        <h2 className="profits-panel-heading">
                          عارض مقارنة التغييرات: {translateAction(selectedAuditDiff.action)} —{" "}
                          {translateObjectType(selectedAuditDiff.object_type)}{" "}
                          <LtrBdi mono>#{selectedAuditDiff.object_id}</LtrBdi>
                        </h2>
                        <span className="audit-diff-meta">
                          <LtrBdi>{formatDateTime(selectedAuditDiff.at)}</LtrBdi> · الفاعل:{" "}
                          <LtrBdi>{selectedAuditDiff.actor}</LtrBdi>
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
                        <div className="audit-diff-box-head">
                          <StatusIcon tone="error" />
                          <span>البيانات السابقة (قبل العملية)</span>
                        </div>
                        <AuditValueView
                          value={selectedAuditDiff.old_value}
                          emptyText="لا توجد بيانات سابقة (سجل جديد)"
                        />
                      </div>

                      <div className="diff-box-new">
                        <div className="audit-diff-box-head">
                          <StatusIcon tone="success" />
                          <span>البيانات الجديدة (بعد العملية)</span>
                        </div>
                        <AuditValueView value={selectedAuditDiff.new_value} emptyText="—" />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="panel audit-table-panel">
                <h2 className="profits-panel-heading">سجل العمليات الموثّقة</h2>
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
                          <td data-label="التوقيت">
                            <LtrBdi>{formatDateTime(log.at)}</LtrBdi>
                          </td>
                          <td data-label="الفاعل">
                            <strong><LtrBdi>{log.actor}</LtrBdi></strong>
                          </td>
                          <td data-label="العملية">
                            <span className="badge badge-draft">{translateAction(log.action)}</span>
                          </td>
                          <td data-label="الكائن">
                            {translateObjectType(log.object_type)}{" "}
                            <LtrBdi mono>#{log.object_id}</LtrBdi>
                          </td>
                          <td data-label="السبب">{log.reason}</td>
                          <td data-label="مرجع القرار">
                            {log.decision_ref ? <LtrBdi mono>{log.decision_ref}</LtrBdi> : "—"}
                          </td>
                          <td data-label="تاريخ السريان">
                            <LtrBdi>{formatDate(log.effective_on)}</LtrBdi>
                          </td>
                          <td data-label="المقارنة" data-export-ignore="true">
                            <button
                              type="button"
                              className="btn btn-secondary btn-small"
                              onClick={() => setSelectedAuditDiff(log)}
                            >
                              مقارنة التغييرات
                            </button>
                          </td>
                        </tr>
                      ))}
                </DataTable>
                <div className="audit-pagination-bar">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={auditPage <= 1}
                    onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                  >
                    السابق
                  </button>
                  <span className="audit-pagination-info num-tabular">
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
