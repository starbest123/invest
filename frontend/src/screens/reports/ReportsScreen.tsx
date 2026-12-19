import React from "react";

import { apiDownloadBlob } from "../../api";
import { DataTable } from "../../components/DataTable";
import { PartnerStatementView } from "../../components/PartnerStatementView";
import { LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

function renderReportCellValue(val: unknown): React.ReactNode {
  if (typeof val !== "string") return val as React.ReactNode;
  const trimmed = val.trim();
  const dzdMatch = trimmed.match(/^(-?[\d,]+(?:\.\d+)?)\s*د\.ج$/);
  if (dzdMatch) {
    return (
      <span className="num-amount">
        <bdi dir="ltr" className="num-tabular">
          {dzdMatch[1]}
        </bdi>{" "}
        د.ج
      </span>
    );
  }
  if (/^-?[\d,]+(?:\.\d+)?%?$/.test(trimmed) || /^\d{4}\/\d{2}\/\d{2}(?:\s+\d{2}:\d{2})?$/.test(trimmed)) {
    return <LtrBdi>{trimmed}</LtrBdi>;
  }
  return val;
}

type ReportFilterKey = "company" | "participant" | "fy" | "month" | "kind" | "status";

const REPORT_GROUPS: {
  group: string;
  items: { key: string; label: string; desc: string }[];
}[] = [
  {
    group: "1. الهيكل والشركاء",
    items: [
      { key: "companies", label: "1. تقرير الشركات", desc: "أداء الفرعيات ورأس المال المجمّع" },
      { key: "participants", label: "2. تقرير المستثمرين والمشاركات", desc: "الحصص ونسب الجهد والملكية" },
    ],
  },
  {
    group: "2. رأس المال والنتائج",
    items: [
      { key: "capital", label: "3. تقرير رأس المال", desc: "الأرصدة والتخصيصات المتوازنة" },
      { key: "capital_movements", label: "4. تقرير الحركات الرأسمالية", desc: "الضخ والسحب والوزن الزمني" },
      { key: "profits_losses", label: "5. تقرير الأرباح والخسائر", desc: "أنصبة الجهد والمال والخسائر" },
      { key: "entitlements_payments", label: "6. تقرير الاستحقاقات والمدفوعات", desc: "السحب وإعادة الضخ والتسويات" },
      { key: "reallocations", label: "7. تقرير إعادة تخصيص رأس المال", desc: "التحويلات المعتمدة بقرار الأم" },
    ],
  },
  {
    group: "3. العمليات والالتزامات",
    items: [
      { key: "loans", label: "8. تقرير السلف", desc: "مستحقات وديون الوحدات الأخرى" },
      { key: "budgets", label: "9. تقرير الميزانيات", desc: "الميزانيات الختامية والتوازن" },
      { key: "assets_depreciation", label: "10. تقرير الأصول والاهتلاكات", desc: "القيمة الدفترية والأقساط السنوية" },
      { key: "zakat", label: "11. تقرير الزكاة", desc: "أوعية الشركاء والتسبيقات والمرحّل" },
    ],
  },
  {
    group: "4. الختام والتدقيق",
    items: [
      { key: "annual", label: "12. تقارير سنوية", desc: "الملخص السنوي الشامل للمجموعة" },
      { key: "audit_log", label: "13. تقرير سجل التدقيق", desc: "السجل الإلحاقي الموثق للعمليات" },
    ],
  },
];

const REPORT_FILTERS_MAP: Record<string, ReportFilterKey[]> = {
  companies: ["company"],
  participants: ["participant"],
  capital: ["company"],
  capital_movements: ["company", "participant", "month", "kind"],
  profits_losses: ["company", "participant", "fy", "status"],
  entitlements_payments: ["participant", "fy"],
  loans: ["company", "status"],
  reallocations: ["company", "month"],
  budgets: ["company", "fy", "status"],
  assets_depreciation: ["company", "fy"],
  zakat: ["fy", "status"],
  annual: ["fy"],
  audit_log: [],
};

export interface ReportsScreenProps {
  buildReportQuery: (reportKey: string, exportFmt?: string) => string;
  selectedReportType: string;
  setSelectedReportType: React.Dispatch<React.SetStateAction<string>>;
  repFilterCompany: string;
  setRepFilterCompany: React.Dispatch<React.SetStateAction<string>>;
  repFilterParticipant: string;
  setRepFilterParticipant: React.Dispatch<React.SetStateAction<string>>;
  repFilterMonth: string;
  setRepFilterMonth: React.Dispatch<React.SetStateAction<string>>;
  repFilterFy: string;
  setRepFilterFy: React.Dispatch<React.SetStateAction<string>>;
  repFilterKind: string;
  setRepFilterKind: React.Dispatch<React.SetStateAction<string>>;
  repFilterStatus: string;
  setRepFilterStatus: React.Dispatch<React.SetStateAction<string>>;
  companies: any[];
  participants: any[];
  fiscalYears: any[];
  reportData: any | null;
  token?: string | null;
  capitalOverview?: any | null;
  entitlements?: any[];
  activeTab?: "reports" | "statement";
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const ReportsScreen: React.FC<ReportsScreenProps> = ({
  buildReportQuery,
  selectedReportType,
  setSelectedReportType,
  repFilterCompany,
  setRepFilterCompany,
  repFilterParticipant,
  setRepFilterParticipant,
  repFilterMonth,
  setRepFilterMonth,
  repFilterFy,
  setRepFilterFy,
  repFilterKind,
  setRepFilterKind,
  repFilterStatus,
  setRepFilterStatus,
  companies,
  participants,
  fiscalYears,
  reportData,
  token = null,
  capitalOverview = null,
  entitlements = [],
  activeTab = "reports",
  loading = false,
  error = null,
  onRetry,
}) => {
  const [exporting, setExporting] = React.useState<"excel" | "pdf" | null>(null);
  const [exportError, setExportError] = React.useState("");
  const [statementReady, setStatementReady] = React.useState(false);

  React.useEffect(() => {
    setExportError("");
  }, [activeTab]);
  const activeFilters = REPORT_FILTERS_MAP[selectedReportType] ?? [
    "company",
    "participant",
    "fy",
    "month",
    "kind",
    "status",
  ];
  const hasFilter = (key: ReportFilterKey) => activeFilters.includes(key);

  const handleSelectReport = (key: string) => {
    setSelectedReportType(key);
    const nextFilters = REPORT_FILTERS_MAP[key] ?? [];
    if (!nextFilters.includes("company")) setRepFilterCompany("");
    if (!nextFilters.includes("participant")) setRepFilterParticipant("");
    if (!nextFilters.includes("fy")) setRepFilterFy("");
    if (!nextFilters.includes("month")) setRepFilterMonth("");
    if (!nextFilters.includes("kind")) setRepFilterKind("");
    if (!nextFilters.includes("status")) setRepFilterStatus("");
    setExportError("");
  };

  const canExportReport = !loading && !error && Boolean(reportData) && exporting === null;

  const handleExport = async (format: "excel" | "pdf") => {
    setExportError("");
    setExporting(format);
    try {
      const ext = format === "excel" ? "xlsx" : "pdf";
      await apiDownloadBlob(
        buildReportQuery(selectedReportType, format),
        `report_${selectedReportType}.${ext}`,
        token
      );
    } catch (err: any) {
      setExportError(err?.message || "تعذر تصدير التقرير، يرجى المحاولة مرة أخرى.");
    } finally {
      setExporting(null);
    }
  };

  return (
            <div>
              <div className={`page-header${activeTab === "statement" ? " statement-print-hide" : ""}`}>
                <div>
                  <h1 className="page-title">
                    {activeTab === "statement" ? "كشف حساب الشريك (A4)" : "التقارير والتصدير"}
                  </h1>
                  <p className="page-subtitle">
                    {activeTab === "statement"
                      ? "كشف حساب احترافي مبسّط وقابل للطباعة لكل شريك في شركات Group KDS"
                      : "إصدار ومعاينة وتصدير التقارير المالية والإدارية الـ 13 المصنفة بفلاتر سياقية"}
                  </p>
                </div>
                <div className="reports-header-actions">
                  {activeTab === "statement" ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={!statementReady}
                      onClick={() => {
                        if (statementReady) window.print();
                      }}
                    >
                      طباعة كشف الحساب
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={!canExportReport}
                        onClick={() => handleExport("excel")}
                      >
                        {exporting === "excel" ? "جارٍ التصدير..." : "تصدير جدول بيانات"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={!canExportReport}
                        onClick={() => handleExport("pdf")}
                      >
                        {exporting === "pdf" ? "جارٍ التصدير..." : "تصدير وثيقة مطبوعة"}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {exportError && (
                <div className="banner banner-error reports-alert-flex" role="alert">
                  <StatusIcon tone="error" />
                  <span>{exportError}</span>
                </div>
              )}

              {activeTab === "statement" ? (
                <PartnerStatementView
                  participants={participants}
                  selectedParticipantId={repFilterParticipant}
                  onSelectParticipant={setRepFilterParticipant}
                  fiscalYears={fiscalYears}
                  selectedFiscalYearId={repFilterFy}
                  onSelectFiscalYear={setRepFilterFy}
                  fiscalYearLabel={
                    fiscalYears.find(
                      (fy) =>
                        String(fy.id) === String(repFilterFy) ||
                        String(fy.label) === String(repFilterFy),
                    )?.label ?? ""
                  }
                  token={token}
                  capitalOverview={capitalOverview}
                  entitlements={entitlements}
                  onReadyChange={setStatementReady}
                />
              ) : (
              <>
              {/* Categorized 13 Reports Catalog (no duplicate select) */}
              <div className="panel">
                {REPORT_GROUPS.map((grp) => {
                  const colMod =
                    grp.items.length === 2
                      ? "is-cols-2"
                      : grp.items.length === 4
                        ? "is-cols-4"
                        : "is-cols-3";
                  return (
                    <div key={grp.group} className="reports-group-block">
                      <div className="reports-group-title">{grp.group}</div>
                      <div className={`reports-catalog-grid ${colMod}`}>
                        {grp.items.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            aria-pressed={selectedReportType === opt.key}
                            className={`report-card-btn ${
                              selectedReportType === opt.key ? "active" : ""
                            }`}
                            onClick={() => handleSelectReport(opt.key)}
                          >
                            <strong className="report-card-title">{opt.label}</strong>
                            <span className="report-card-desc">{opt.desc}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Contextual Filters for the selected report only */}
              {activeFilters.length > 0 && (
              <div className="panel">
                <div className="reports-filters-grid">
                  {hasFilter("company") && (
                  <div className="form-field">
                    <label htmlFor="rep-f-comp">الشركة</label>
                    <select
                      id="rep-f-comp"
                      value={repFilterCompany}
                      onChange={(e) => setRepFilterCompany(e.target.value)}
                    >
                      <option value="">جميع الشركات</option>
                      {companies.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  )}

                  {hasFilter("participant") && (
                  <div className="form-field">
                    <label htmlFor="rep-f-part">المستثمر / المشارك</label>
                    <select
                      id="rep-f-part"
                      value={repFilterParticipant}
                      onChange={(e) => setRepFilterParticipant(e.target.value)}
                    >
                      <option value="">جميع المساهمين</option>
                      {participants.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.full_name}
                        </option>
                      ))}
                    </select>
                  </div>
                  )}

                  {hasFilter("fy") && (
                  <div className="form-field">
                    <label htmlFor="rep-f-fy">السنة التجارية</label>
                    <select
                      id="rep-f-fy"
                      value={repFilterFy}
                      onChange={(e) => setRepFilterFy(e.target.value)}
                    >
                      <option value="">كافة السنوات</option>
                      {fiscalYears.map((fy) => (
                        <option key={fy.id} value={fy.id}>
                          {fy.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  )}

                  {hasFilter("month") && (
                  <div className="form-field">
                    <label htmlFor="rep-f-month">الشهر</label>
                    <select
                      id="rep-f-month"
                      value={repFilterMonth}
                      onChange={(e) => setRepFilterMonth(e.target.value)}
                    >
                      <option value="">كامل السنة</option>
                      <option value="1">جانفي (1)</option>
                      <option value="2">فيفري (2)</option>
                      <option value="3">مارس (3)</option>
                      <option value="4">أفريل (4)</option>
                      <option value="5">ماي (5)</option>
                      <option value="6">جوان (6)</option>
                      <option value="7">جويلية (7)</option>
                      <option value="8">أوت (8)</option>
                      <option value="9">سبتمبر (9)</option>
                      <option value="10">أكتوبر (10)</option>
                      <option value="11">نوفمبر (11)</option>
                      <option value="12">ديسمبر (12)</option>
                    </select>
                  </div>
                  )}

                  {hasFilter("kind") && (
                  <div className="form-field">
                    <label htmlFor="rep-f-kind">نوع الحركة</label>
                    <select
                      id="rep-f-kind"
                      value={repFilterKind}
                      onChange={(e) => setRepFilterKind(e.target.value)}
                    >
                      <option value="">كافة الأنواع</option>
                      <option value="opening_balance">رصيد افتتاحي</option>
                      <option value="addition">إضافة رأسمالية</option>
                      <option value="withdrawal">سحب رأسمالي</option>
                      <option value="reallocation">إعادة تخصيص</option>
                      <option value="profit_reinvest">إعادة ضخ أرباح</option>
                      <option value="loss_reduction">تخفيض خسارة</option>
                    </select>
                  </div>
                  )}

                  {hasFilter("status") && (
                  <div className="form-field">
                    <label htmlFor="rep-f-status">حالة الاعتماد</label>
                    <select
                      id="rep-f-status"
                      value={repFilterStatus}
                      onChange={(e) => setRepFilterStatus(e.target.value)}
                    >
                      <option value="">الكل</option>
                      <option value="approved">المعتمدة فقط</option>
                      <option value="submitted">بانتظار الاعتماد</option>
                      <option value="draft">مسودة</option>
                    </select>
                  </div>
                  )}
                </div>
                {(repFilterCompany ||
                  repFilterParticipant ||
                  repFilterFy ||
                  repFilterMonth ||
                  repFilterKind ||
                  repFilterStatus) && (
                  <div className="reports-filters-reset">
                    <button
                      type="button"
                      className="btn btn-secondary btn-small"
                      onClick={() => {
                        setRepFilterCompany("");
                        setRepFilterParticipant("");
                        setRepFilterFy("");
                        setRepFilterMonth("");
                        setRepFilterKind("");
                        setRepFilterStatus("");
                      }}
                    >
                      إعادة ضبط الفلاتر
                    </button>
                  </div>
                )}
              </div>
              )}

              {/* Live Report Preview Table */}
              {error && !reportData ? (
                <div className="screen-error-panel" role="alert">
                  <div className="screen-error-title reports-alert-flex">
                    <StatusIcon tone="error" />
                    <span>تعذر تحميل بيانات التقرير</span>
                  </div>
                  <p className="screen-error-desc">{error}</p>
                  {onRetry && (
                    <button type="button" className="btn btn-secondary" onClick={onRetry}>
                      إعادة المحاولة
                    </button>
                  )}
                </div>
              ) : loading && !reportData ? (
                <div className="panel" aria-busy="true" aria-label="جارٍ تحميل التقرير">
                  <div className="table-loading-stack">
                    <div className="skeleton-line skeleton-line-lg" />
                    <div className="skeleton-line skeleton-line-md" />
                    <div className="skeleton-line skeleton-line-sm" />
                  </div>
                </div>
              ) : reportData && (
                <div className="panel reports-preview-panel">
                  <div className="reports-preview-head">
                    <h2 className="profits-panel-heading">معاينة فورية: {reportData.title}</h2>
                    <div className="reports-preview-badges">
                      <span className="badge badge-draft num-tabular">
                        {(reportData.rows ?? []).length} صف
                      </span>
                      <span className="badge badge-approved reports-badge-icon">
                        <StatusIcon tone="success" />
                        <span>قراءة فقط من السجلات الأصلية</span>
                      </span>
                    </div>
                  </div>
                  <div className="reports-preview-table">
                  <DataTable
                    caption={reportData.title || "معاينة التقرير"}
                    colSpan={(reportData.columns ?? []).length || 1}
                    loading={loading}
                    error={error}
                    onRetry={onRetry}
                    isEmpty={(reportData.rows ?? []).length === 0}
                    head={
                      <>
                        {(reportData.columns ?? []).map((col: any) => (
                          <th key={col.key}>{col.label}</th>
                        ))}
                      </>
                    }
                  >
                    {(reportData.rows ?? []).map((row: any, rIdx: number) => (
                      <tr key={rIdx}>
                        {(reportData.columns ?? []).map((col: any) => (
                          <td key={col.key} data-label={col.label}>
                            {renderReportCellValue(row[col.key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </DataTable>
                  </div>
                </div>
              )}
              </>
              )}
            </div>
  );
};
