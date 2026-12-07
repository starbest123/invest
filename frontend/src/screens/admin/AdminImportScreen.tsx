import React, { useState } from "react";
import { apiFetch, getAccessToken } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { FieldError } from "../../components/SharedComponents";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { ExcelImportModal, ExcelParseResponse } from "./ExcelImportModal";

export interface AdminImportScreenProps {
  mode?: "years" | "import" | "all";
  guard: SubmitGuard;
  token: string | null;
  fiscalYears: any[];
  newFyYear: string;
  setNewFyYear: React.Dispatch<React.SetStateAction<string>>;
  importJsonText: string;
  setImportJsonText: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  loadCommonData: (activeToken: string | null) => Promise<void>;
}

export const AdminImportScreen: React.FC<AdminImportScreenProps> = ({
  mode = "all",
  guard,
  token,
  fiscalYears,
  newFyYear,
  setNewFyYear,
  importJsonText,
  setImportJsonText,
  clearMessages,
  setSuccessMsg,
  setErrorMsg,
  loadCommonData,
}) => {
  const [jsonError, setJsonError] = useState("");
  const [fyError, setFyError] = useState("");
  const [confirmFyOpen, setConfirmFyOpen] = useState(false);
  const [pendingImportData, setPendingImportData] = useState<any | null>(null);
  const [excelDownloading, setExcelDownloading] = useState(false);
  const [excelParsing, setExcelParsing] = useState(false);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [excelParseData, setExcelParseData] = useState<ExcelParseResponse | null>(null);
  const [excelFile, setExcelFile] = useState<File | null>(null);

  const activeToken = token ?? getAccessToken();

  const handleDownloadExcelTemplate = async () => {
    clearMessages();
    setExcelDownloading(true);
    try {
      const res = await fetch("/api/imports/excel/template/", {
        method: "GET",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
        credentials: "same-origin",
      });
      if (!res.ok) {
        let msg = "تعذر تحميل قالب Excel.";
        try {
          const errJson = await res.json();
          if (errJson?.detail) msg = errJson.detail;
        } catch {
          // ignore non-json error body
        }
        throw new Error(msg);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "kds_import_template.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      setErrorMsg(err.message || "تعذر تحميل قالب Excel.");
    } finally {
      setExcelDownloading(false);
    }
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    clearMessages();
    setExcelParsing(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/imports/excel/parse/", {
        method: "POST",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
        credentials: "same-origin",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail || "تعذر تحليل ملف Excel.");
      }
      setExcelFile(file);
      setExcelParseData(json);
      setExcelModalOpen(true);
    } catch (err: any) {
      setErrorMsg(err.message || "تعذر قراءة ملف Excel.");
    } finally {
      setExcelParsing(false);
    }
  };

  const showYears = mode === "all" || mode === "years";
  const showImport = mode === "all" || mode === "import";

  const parsedPreview = (() => {
    if (!importJsonText.trim()) return null;
    try {
      const obj = JSON.parse(importJsonText);
      if (typeof obj !== "object" || obj === null) return null;
      return obj;
    } catch {
      return null;
    }
  })();

  const handleOpenYearClick = () => {
    clearMessages();
    const yr = Number(newFyYear);
    if (!newFyYear.trim() || !Number.isInteger(yr) || yr < 2024 || yr > 2100) {
      setFyError("أدخل سنة تجارية صالحة بين 2024 و2100.");
      return;
    }
    const isDuplicate = fiscalYears.some(
      (fy) => Number(fy.year ?? fy.label) === yr || String(fy.label).trim() === String(yr)
    );
    if (isDuplicate) {
      setFyError(`السنة التجارية ${yr} مسجلة مسبقاً.`);
      return;
    }
    setFyError("");
    setConfirmFyOpen(true);
  };

  const handleImportPreviewConfirm = () => {
    clearMessages();
    let parsed: any;
    try {
      parsed = JSON.parse(importJsonText);
    } catch {
      setJsonError("صيغة ملف JSON غير صالحة. يرجى التحقق من الأقواس والفواصل.");
      return;
    }
    setPendingImportData(parsed);
  };

  return (
            <div>
              <div className="page-header">
                <div>
                  <h2>{mode === "years" ? "السنوات التجارية" : mode === "import" ? "الاستيراد والترحيل" : "الاستيراد والترحيل من 2025 والسنوات التجارية"}</h2>
                  <p className="page-subtitle">
                    {mode === "years"
                      ? "فتح السنوات التجارية ومراجعة تواريخ بدايتها ونهايتها المعتمدة"
                      : "معاينة واستيراد أرصدة وبيانات الترحيل الافتتاحية في 1 جانفي 2026"}
                  </p>
                </div>
              </div>

              {showYears && (
              <div className="panel">
                <h3>إدارة السنوات التجارية</h3>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="new-fy-year">سنة تجارية جديدة</label>
                    <input
                      id="new-fy-year"
                      type="number"
                      min="2024"
                      max="2100"
                      value={newFyYear}
                      aria-invalid={fyError ? true : undefined}
                      aria-describedby={fyError ? "new-fy-error" : undefined}
                      className={fyError ? "input-invalid" : undefined}
                      onChange={(e) => {
                        setNewFyYear(e.target.value);
                        setFyError("");
                      }}
                    />
                    {fyError && <FieldError id="new-fy-error">{fyError}</FieldError>}
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={guard.isBusy("fiscal-year-create")}
                    onClick={handleOpenYearClick}
                  >
                    فتح سنة تجارية
                  </button>
                </div>

                <DataTable
                  caption="السنوات التجارية"
                  isEmpty={fiscalYears.length === 0}
                  emptyMessage="لا توجد سنوات تجارية مسجلة بعد."
                  head={<>
                      <th>السنة التجارية</th>
                      <th>تاريخ البداية</th>
                      <th>تاريخ النهاية</th>
                      <th>عدد أيام السنة</th>

                  </>} colSpan={4}>
                    {fiscalYears.map((fy) => (
                      <tr key={fy.id}>
                        <td>
                          <strong>{fy.label}</strong>
                        </td>
                        <td>{formatDate(fy.start_date)}</td>
                        <td>{formatDate(fy.end_date)}</td>
                        <td>{fy.days_count} يوم</td>
                      </tr>
                    ))}

                </DataTable>
              </div>
              )}

              {showImport && (
              <>
              <div className="panel" style={{ marginBottom: "1rem" }}>
                <h3>الاستيراد عبر Excel (.xlsx) للبيانات الأساسية</h3>
                <p className="page-subtitle" style={{ marginTop: 0 }}>
                  حمّل القالب الرسمي أو ارفع ملف Excel خارجياً لربط الأعمدة والصفوف بسجلات قاعدة البيانات بشكل ذري (للمدير فقط).
                </p>
                <div className="form-row" style={{ alignItems: "flex-end" }}>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={excelDownloading}
                    onClick={() => void handleDownloadExcelTemplate()}
                  >
                    {excelDownloading ? "جاري التحميل..." : "تحميل قالب Excel (.xlsx)"}
                  </button>
                  <div className="form-field">
                    <label htmlFor="excel-import-file">رفع ملف Excel (.xlsx)</label>
                    <input
                      id="excel-import-file"
                      type="file"
                      accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                      disabled={excelParsing}
                      onChange={(e) => void handleExcelFileSelected(e)}
                    />
                  </div>
                </div>
              </div>

              <div className="panel">
                <h3>استيراد دفعة الترحيل الافتتاحية (1 جانفي 2026)</h3>
                <div className="form-field" style={{ marginBottom: "0.75rem" }}>
                  <label htmlFor="import-file">رفع ملف JSON من الجهاز (اختياري)</label>
                  <input
                    id="import-file"
                    type="file"
                    accept=".json,application/json"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => {
                        if (typeof reader.result === "string") {
                          setImportJsonText(reader.result);
                          setJsonError("");
                        }
                      };
                      reader.readAsText(file);
                    }}
                  />
                </div>
                <div className="form-field" style={{ marginBottom: "0.75rem" }}>
                  <label htmlFor="import-json">بيانات دفعة الترحيل (JSON)</label>
                  <textarea
                    id="import-json"
                    dir="ltr"
                    rows={6}
                    placeholder="أدخل بيانات الدفعة بصيغة JSON أو ارفع ملفاً أعلاه..."
                    value={importJsonText}
                    aria-invalid={jsonError ? true : undefined}
                    aria-describedby={jsonError ? "import-json-error" : undefined}
                    className={jsonError ? "input-invalid" : undefined}
                    onChange={(e) => {
                      setImportJsonText(e.target.value);
                      setJsonError("");
                    }}
                  />
                  {jsonError && <FieldError id="import-json-error">{jsonError}</FieldError>}
                </div>
                {parsedPreview && (
                  <div className="alert-info" style={{ marginBottom: "0.75rem" }}>
                    معاينة الدفعة: ملف JSON صالح ({Object.keys(parsedPreview).length} أقسام رئيسية
                    {Array.isArray(parsedPreview?.subsidiaries) ? ` · ${parsedPreview.subsidiaries.length} فرعيات` : ""}
                    {Array.isArray(parsedPreview?.participants) ? ` · ${parsedPreview.participants.length} مشاركين` : ""}
                    {Array.isArray(parsedPreview?.capital_movements) ? ` · ${parsedPreview.capital_movements.length} حركات رأسمالية` : ""}
                    ).
                  </div>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={guard.isBusy("import-run")}
                  onClick={handleImportPreviewConfirm}
                >
                  تنفيذ الاستيراد المتوازن
                </button>
              </div>
              </>
              )}

              <ConfirmDialog
                open={confirmFyOpen}
                title="تأكيد فتح سنة تجارية جديدة"
                description={`هل تريد فتح السنة التجارية ${newFyYear} (من 1 جانفي ${newFyYear} إلى 31 ديسمبر ${newFyYear})؟`}
                confirmLabel="تأكيد فتح السنة"
                busy={guard.isBusy("fiscal-year-create")}
                onCancel={() => setConfirmFyOpen(false)}
                onConfirm={() => {
                  void guard.run("fiscal-year-create", async () => {
                    clearMessages();
                    try {
                      await apiFetch(
                        "/api/fiscal-years/",
                        {
                          method: "POST",
                          body: JSON.stringify({ year: Number(newFyYear) }),
                        },
                        token
                      );
                      setConfirmFyOpen(false);
                      setSuccessMsg(`تم إنشاء السنة التجارية ${newFyYear} بنجاح.`);
                      await loadCommonData(token);
                    } catch (err: any) {
                      setErrorMsg(err.message);
                    }
                  });
                }}
              />

              <ConfirmDialog
                open={pendingImportData !== null}
                title="تأكيد تنفيذ الاستيراد المتوازن"
                description={
                  pendingImportData
                    ? `سيتم استيراد دفعة الترحيل (${Object.keys(pendingImportData).length} أقسام رئيسية${
                        Array.isArray(pendingImportData?.subsidiaries)
                          ? ` · ${pendingImportData.subsidiaries.length} فرعيات`
                          : ""
                      }${
                        Array.isArray(pendingImportData?.participants)
                          ? ` · ${pendingImportData.participants.length} مشاركين`
                          : ""
                      }${
                        Array.isArray(pendingImportData?.capital_movements)
                          ? ` · ${pendingImportData.capital_movements.length} حركات رأسمالية`
                          : ""
                      }) بعد التحقق من التوازن.`
                    : undefined
                }
                confirmLabel="تأكيد الاستيراد"
                tone="warning"
                busy={guard.isBusy("import-run")}
                onCancel={() => setPendingImportData(null)}
                onConfirm={() => {
                  const dataToSend = pendingImportData;
                  if (!dataToSend) return;
                  void guard.run("import-run", async () => {
                    clearMessages();
                    try {
                      await apiFetch(
                        "/api/imports/",
                        {
                          method: "POST",
                          body: JSON.stringify(dataToSend),
                        },
                        token
                      );
                      setPendingImportData(null);
                      setSuccessMsg("تم استيراد دفعة الترحيل والتحقق من توازنها بنجاح.");
                      await loadCommonData(token);
                    } catch (err: any) {
                      setErrorMsg(err.message || "بيانات الاستيراد غير صالحة.");
                    }
                  });
                }}
              />

              <ExcelImportModal
                open={excelModalOpen}
                onClose={() => setExcelModalOpen(false)}
                initialData={excelParseData}
                file={excelFile}
                token={activeToken}
                onCompleted={async (result) => {
                  setSuccessMsg(
                    `تم الاستيراد عبر Excel بنجاح (ربط: ${result.linked_count} · إنشاء: ${result.created_count} · تجاهل: ${result.ignored_count}).`
                  );
                  await loadCommonData(token);
                }}
              />
            </div>
  );
};
