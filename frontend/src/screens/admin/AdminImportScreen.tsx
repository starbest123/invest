import React, { useState } from "react";
import { apiDownloadBlob, apiFetch, getAccessToken } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { FieldError } from "../../components/SharedComponents";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";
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
  const [fyDialogError, setFyDialogError] = useState("");
  const [pendingImportData, setPendingImportData] = useState<any | null>(null);
  const [importDialogError, setImportDialogError] = useState("");
  const [excelDownloading, setExcelDownloading] = useState(false);
  const [excelParsing, setExcelParsing] = useState(false);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [excelParseData, setExcelParseData] = useState<ExcelParseResponse | null>(null);
  const [excelFile, setExcelFile] = useState<File | null>(null);
  const [jsonFileName, setJsonFileName] = useState("");

  const activeToken = token ?? getAccessToken();

  const handleDownloadExcelTemplate = async () => {
    clearMessages();
    setExcelDownloading(true);
    try {
      await apiDownloadBlob(
        "/api/imports/excel/template/",
        "kds_import_template.xlsx",
        activeToken
      );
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
      const json = await apiFetch<ExcelParseResponse>(
        "/api/imports/excel/parse/",
        { method: "POST", body: fd },
        activeToken
      );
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
    setFyDialogError("");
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
    setImportDialogError("");
    setPendingImportData(parsed);
  };

  return (
            <div>
              <div className="page-header">
                <div>
                  <h1 className="page-title">
                    {mode === "years"
                      ? "السنوات التجارية"
                      : mode === "import"
                        ? "الاستيراد والترحيل"
                        : "الاستيراد والترحيل من 2025 والسنوات التجارية"}
                  </h1>
                  <p className="page-subtitle">
                    {mode === "years"
                      ? "فتح السنوات التجارية ومراجعة تواريخ بدايتها ونهايتها المعتمدة"
                      : "معاينة واستيراد أرصدة وبيانات الترحيل الافتتاحية في 1 جانفي 2026"}
                  </p>
                </div>
              </div>

              {showYears && (
              <div className="panel admin-table-panel">
                <h2 className="profits-panel-heading">إدارة السنوات التجارية</h2>
                <div className="admin-fy-row">
                  <div className="form-field">
                    <label htmlFor="new-fy-year">سنة تجارية جديدة</label>
                    <input
                      id="new-fy-year"
                      type="number"
                      dir="ltr"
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
                        <td data-label="السنة التجارية">
                          <strong><LtrBdi>{fy.label}</LtrBdi></strong>
                        </td>
                        <td data-label="تاريخ البداية">
                          <LtrBdi>{formatDate(fy.start_date)}</LtrBdi>
                        </td>
                        <td data-label="تاريخ النهاية">
                          <LtrBdi>{formatDate(fy.end_date)}</LtrBdi>
                        </td>
                        <td data-label="عدد أيام السنة" className="num-tabular">
                          <LtrBdi>{fy.days_count}</LtrBdi> يوم
                        </td>
                      </tr>
                    ))}

                </DataTable>
              </div>
              )}

              {showImport && (
              <>
              <div className="panel admin-import-panel">
                <h2 className="profits-panel-heading">الاستيراد عبر Excel (.xlsx) للبيانات الأساسية</h2>
                <p className="page-subtitle admin-panel-subtitle">
                  حمّل القالب الرسمي أو ارفع ملف Excel خارجياً لربط الأعمدة والصفوف بسجلات قاعدة البيانات بشكل ذري (للمدير فقط).
                </p>
                <div className="admin-excel-bar">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={excelDownloading}
                    onClick={() => void handleDownloadExcelTemplate()}
                  >
                    {excelDownloading ? "جاري التحميل..." : "تحميل قالب Excel (.xlsx)"}
                  </button>
                  <div className="form-field admin-file-field">
                    <label htmlFor="excel-import-file">رفع ملف Excel (.xlsx)</label>
                    <div className={`admin-file-picker${excelParsing ? " is-disabled" : ""}`}>
                      <input
                        id="excel-import-file"
                        className="admin-file-input-native"
                        type="file"
                        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                        disabled={excelParsing}
                        onChange={(e) => void handleExcelFileSelected(e)}
                      />
                      <span className="admin-file-trigger" aria-hidden="true">
                        {excelParsing ? "جارٍ القراءة..." : "اختيار ملف Excel"}
                      </span>
                      <span className="admin-file-name" aria-hidden="true">
                        {excelParsing
                          ? "جارٍ تحليل أوراق العمل..."
                          : excelFile
                            ? excelFile.name
                            : "لم يتم اختيار ملف بعد"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="panel">
                <h2 className="profits-panel-heading">استيراد دفعة الترحيل الافتتاحية (1 جانفي 2026)</h2>
                <div className="form-field admin-modal-field">
                  <label htmlFor="import-file">رفع ملف JSON من الجهاز (اختياري)</label>
                  <div className="admin-file-picker">
                    <input
                      id="import-file"
                      className="admin-file-input-native"
                      type="file"
                      accept=".json,application/json"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setJsonFileName(file.name);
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
                    <span className="admin-file-trigger" aria-hidden="true">
                      اختيار ملف JSON
                    </span>
                    <span className="admin-file-name" aria-hidden="true">
                      {jsonFileName || "لم يتم اختيار ملف بعد"}
                    </span>
                  </div>
                </div>
                <div className="form-field admin-modal-field">
                  <label htmlFor="import-json">بيانات دفعة الترحيل (JSON)</label>
                  <textarea
                    id="import-json"
                    dir="ltr"
                    rows={6}
                    placeholder='{"fiscal_year": 2025, ...}'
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
                  <div className="alert-info admin-alert-flex">
                    <StatusIcon tone="info" />
                    <span>
                      معاينة الدفعة: ملف JSON صالح ({Object.keys(parsedPreview).length} أقسام رئيسية
                      {Array.isArray(parsedPreview?.subsidiaries) ? ` · ${parsedPreview.subsidiaries.length} فرعيات` : ""}
                      {Array.isArray(parsedPreview?.participants) ? ` · ${parsedPreview.participants.length} مشاركين` : ""}
                      {Array.isArray(parsedPreview?.capital_movements) ? ` · ${parsedPreview.capital_movements.length} حركات رأسمالية` : ""}
                      ).
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  className="btn admin-import-submit"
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
                error={fyDialogError}
                busy={guard.isBusy("fiscal-year-create")}
                onCancel={() => {
                  setConfirmFyOpen(false);
                  setFyDialogError("");
                }}
                onConfirm={() => {
                  void guard.run("fiscal-year-create", async () => {
                    clearMessages();
                    setFyDialogError("");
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
                      setFyDialogError(err?.message || "تعذر فتح السنة التجارية.");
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
                error={importDialogError}
                busy={guard.isBusy("import-run")}
                onCancel={() => {
                  setPendingImportData(null);
                  setImportDialogError("");
                }}
                onConfirm={() => {
                  const dataToSend = pendingImportData;
                  if (!dataToSend) return;
                  void guard.run("import-run", async () => {
                    clearMessages();
                    setImportDialogError("");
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
                      setImportDialogError(err?.message || "بيانات الاستيراد غير صالحة.");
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
