import React from "react";

import { apiDownloadBlob } from "../../api";
import { DataTable } from "../../components/DataTable";
import { PartnerStatementView } from "../../components/PartnerStatementView";

const REPORT_OPTIONS: { key: string; label: string; desc: string }[] = [
  { key: "companies", label: "1. تقرير الشركات", desc: "أداء الفرعيات ورأس المال المجمّع" },
  {
    key: "participants",
    label: "2. تقرير المستثمرين والمشاركات",
    desc: "الحصص ونسب الجهد والملكية",
  },
  { key: "capital", label: "3. تقرير رأس المال", desc: "الأرصدة والتخصيصات المتوازنة" },
  {
    key: "capital_movements",
    label: "4. تقرير الحركات الرأسمالية",
    desc: "الضخ والسحب والوزن الزمني",
  },
  { key: "profits_losses", label: "5. تقرير الأرباح والخسائر", desc: "أنصبة الجهد والمال والخسائر" },
  {
    key: "entitlements_payments",
    label: "6. تقرير الاستحقاقات والمدفوعات",
    desc: "السحب وإعادة الضخ والتسويات",
  },
  { key: "loans", label: "7. تقرير السلف", desc: "مستحقات وديون الوحدات الأخرى" },
  {
    key: "reallocations",
    label: "8. تقرير إعادة تخصيص رأس المال",
    desc: "التحويلات المعتمدة بقرار الأم",
  },
  { key: "budgets", label: "9. تقرير الميزانيات", desc: "الميزانيات الختامية والتوازن" },
  {
    key: "assets_depreciation",
    label: "10. تقرير الأصول والاهتلاكات",
    desc: "القيمة الدفترية والأقساط اليومية",
  },
  { key: "zakat", label: "11. تقرير الزكاة", desc: "أوعية الشركاء والتسبيقات والمرحّل" },
  { key: "annual", label: "12. تقارير سنوية", desc: "الملخص السنوي الشامل للمجموعة" },
  { key: "audit_log", label: "13. تقرير سجل التدقيق", desc: "السجل الإلحاقي الموثق للعمليات" },
];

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
}) => {
  const [showStatement, setShowStatement] = React.useState(false);
  const [exporting, setExporting] = React.useState<"excel" | "pdf" | null>(null);
  const [exportError, setExportError] = React.useState("");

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
              <div className="page-header">
                <div>
                  <h2>التقارير والتصدير</h2>
                  <p className="page-subtitle">
                    إصدار ومعاينة وتصدير التقارير المالية والإدارية الـ 13 المعتمدة بالفلاتر الستة
                  </p>
                </div>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setShowStatement((v) => !v)}
                  >
                    {showStatement ? "إخفاء كشف الشريك" : "كشف حساب الشريك (A4)"}
                  </button>
                  {showStatement && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => window.print()}
                    >
                      طباعة كشف الحساب
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={exporting !== null}
                    onClick={() => handleExport("excel")}
                  >
                    {exporting === "excel" ? "جارٍ التصدير..." : "تصدير جدول بيانات"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={exporting !== null}
                    onClick={() => handleExport("pdf")}
                  >
                    {exporting === "pdf" ? "جارٍ التصدير..." : "تصدير وثيقة مطبوعة"}
                  </button>
                </div>
              </div>

              {exportError && (
                <div className="banner banner-error" role="alert" style={{ marginBottom: "0.75rem" }}>
                  {exportError}
                </div>
              )}

              {/* Unified 6-Filter Bar (spec.md §15) */}
              <div className="panel">
                <div className="form-row" style={{ marginBottom: 0 }}>
                  <div className="form-field">
                    <label htmlFor="report-select">اختر التقرير</label>
                    <select
                      id="report-select"
                      value={selectedReportType}
                      onChange={(e) => setSelectedReportType(e.target.value)}
                    >
                      {REPORT_OPTIONS.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="form-field">
                    <label htmlFor="rep-f-comp">1. الشركة</label>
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

                  <div className="form-field">
                    <label htmlFor="rep-f-part">2. المستثمر / المشارك</label>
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

                  <div className="form-field">
                    <label htmlFor="rep-f-fy">3. السنة التجارية</label>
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

                  <div className="form-field">
                    <label htmlFor="rep-f-month">4. الشهر</label>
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

                  <div className="form-field">
                    <label htmlFor="rep-f-kind">5. نوع الحركة</label>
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

                  <div className="form-field">
                    <label htmlFor="rep-f-status">6. حالة الاعتماد</label>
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
                </div>
                {(repFilterCompany ||
                  repFilterParticipant ||
                  repFilterFy ||
                  repFilterMonth ||
                  repFilterKind ||
                  repFilterStatus) && (
                  <div style={{ marginTop: "0.65rem", display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      style={{ padding: "0.25rem 0.7rem", fontSize: "0.8rem" }}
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

              {/* 13 Reports Interactive Cards Catalog */}
              <div className="reports-catalog-grid">
                {REPORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`report-card-btn ${
                      selectedReportType === opt.key ? "active" : ""
                    }`}
                    onClick={() => setSelectedReportType(opt.key)}
                  >
                    <strong style={{ color: "var(--color-primary)", fontSize: "0.86rem" }}>
                      {opt.label}
                    </strong>
                    <span style={{ color: "var(--color-on-surface-variant)", fontSize: "0.75rem" }}>
                      {opt.desc}
                    </span>
                  </button>
                ))}
              </div>

              {showStatement && (
                <PartnerStatementView
                  participants={participants}
                  selectedParticipantId={repFilterParticipant}
                  onSelectParticipant={setRepFilterParticipant}
                  fiscalYearLabel={
                    fiscalYears.find(
                      (fy) =>
                        String(fy.id) === String(repFilterFy) ||
                        String(fy.label) === String(repFilterFy),
                    )?.label ??
                    fiscalYears[0]?.label ??
                    ""
                  }
                  token={token}
                  capitalOverview={capitalOverview}
                  entitlements={entitlements}
                />
              )}

              {/* Live Report Preview Table */}
              {reportData && (
                <div className="panel">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      borderBottom: "1px solid var(--color-outline-variant)",
                      paddingBottom: "0.5rem",
                      marginBottom: "0.75rem",
                    }}
                  >
                    <h3 style={{ margin: 0 }}>معاينة فورية: {reportData.title}</h3>
                    <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                      <span className="badge badge-draft">{(reportData.rows ?? []).length} صف</span>
                      <span className="badge badge-approved">قراءة فقط من السجلات الأصلية</span>
                    </div>
                  </div>
                  <div className="mobile-cards-panel">
                  <DataTable
                    caption={reportData.title || "معاينة التقرير"}
                    colSpan={(reportData.columns ?? []).length || 1}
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
                          <td key={col.key} data-label={col.label}>{row[col.key]}</td>
                        ))}
                      </tr>
                    ))}
                  </DataTable>
                  </div>
                </div>
              )}
            </div>
  );
};
