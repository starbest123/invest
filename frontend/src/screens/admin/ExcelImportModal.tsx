import React, { useEffect, useRef, useState } from "react";
import { apiFetch, getAccessToken } from "../../api";

export interface ExcelTargetField {
  key: string;
  label: string;
  required: boolean;
}

export interface ExcelDbRecord {
  id: number;
  label: string;
  [key: string]: any;
}

export interface ExcelParsedRow {
  row_index: number;
  raw: Record<string, string>;
  suggested_action: "link" | "create_new" | "ignore";
  suggested_target_id: number | null;
  match_status: "auto_matched" | "new" | "needs_review";
  match_reason: string;
  suggested_subsidiary_id?: number | null;
  suggested_participation_id?: number | null;
}

export interface ExcelParseResponse {
  file_name?: string;
  sheets: string[];
  selected_sheet: string;
  target_type: "companies" | "participants" | "effort_assignments" | "capital_opening";
  target_fields: ExcelTargetField[];
  columns: string[];
  suggested_mapping: Record<string, string>;
  rows: ExcelParsedRow[];
  db_records: ExcelDbRecord[];
  reference_data?: {
    subsidiaries?: Array<{ id: number; name: string; is_active: boolean }>;
    participants?: Array<{ id: number; full_name: string; kind: string }>;
  };
}

export interface ExcelRowMappingState {
  row_index: number;
  action: "link" | "create_new" | "ignore";
  target_id: number | null;
  subsidiary_id?: number | null;
  participation_id?: number | null;
}

export interface ExcelImportCommitResult {
  batch_id: number;
  target_type: string;
  created_count: number;
  linked_count: number;
  ignored_count: number;
  row_count: number;
}

export interface ExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  initialData: ExcelParseResponse | null;
  file: File | null;
  token: string | null;
  onCompleted: (result: ExcelImportCommitResult) => Promise<void>;
}

const TARGET_TYPE_OPTIONS: Array<{ value: ExcelParseResponse["target_type"]; label: string }> = [
  { value: "companies", label: "الشركات (الأم والفرعيات)" },
  { value: "participants", label: "المشاركون (المستثمرون وشركاء الجهد)" },
  { value: "effort_assignments", label: "نسب الجهد" },
  { value: "capital_opening", label: "رأس المال والتخصيص" },
];

function buildInitialRowMappings(rows: ExcelParsedRow[]): Record<number, ExcelRowMappingState> {
  const map: Record<number, ExcelRowMappingState> = {};
  for (const r of rows) {
    map[r.row_index] = {
      row_index: r.row_index,
      action: r.suggested_action,
      target_id: r.suggested_target_id ?? null,
      subsidiary_id: r.suggested_subsidiary_id ?? null,
      participation_id: r.suggested_participation_id ?? null,
    };
  }
  return map;
}

export const ExcelImportModal: React.FC<ExcelImportModalProps> = ({
  open,
  onClose,
  initialData,
  file,
  token,
  onCompleted,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [parseData, setParseData] = useState<ExcelParseResponse | null>(initialData);
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>(
    initialData?.suggested_mapping ?? {}
  );
  const [rowMappings, setRowMappings] = useState<Record<number, ExcelRowMappingState>>(() =>
    buildInitialRowMappings(initialData?.rows ?? [])
  );
  const [decisionRef, setDecisionRef] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [reparsing, setReparsing] = useState(false);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (open && initialData) {
      setStep(1);
      setParseData(initialData);
      setColumnMapping(initialData.suggested_mapping ?? {});
      setRowMappings(buildInitialRowMappings(initialData.rows ?? []));
      setDecisionRef("");
      setErrorMsg("");
      setBusy(false);
      submitLockRef.current = false;
    }
  }, [open, initialData]);

  if (!open || !parseData) return null;

  const activeToken = token ?? getAccessToken();

  const reparseFile = async (nextSheet?: string, nextTarget?: ExcelParseResponse["target_type"]) => {
    if (!file) return;
    setReparsing(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (nextSheet) fd.append("sheet_name", nextSheet);
      if (nextTarget) fd.append("target_type", nextTarget);

      const res = await fetch("/api/imports/excel/parse/", {
        method: "POST",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
        credentials: "same-origin",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.detail || "تعذر تحليل الورقة المختارة.");
      }
      setParseData(json);
      setColumnMapping(json.suggested_mapping ?? {});
      setRowMappings(buildInitialRowMappings(json.rows ?? []));
    } catch (err: any) {
      setErrorMsg(err.message || "تعذر إعادة تحليل ملف Excel.");
    } finally {
      setReparsing(false);
    }
  };

  const handleNextFromStep1 = () => {
    setErrorMsg("");
    for (const field of parseData.target_fields) {
      if (field.required && !String(columnMapping[field.key] ?? "").trim()) {
        setErrorMsg(`يرجى ربط العمود الإلزامي: «${field.label}».`);
        return;
      }
    }
    setStep(2);
  };

  const handleNextFromStep2 = () => {
    setErrorMsg("");
    const activeEntries = Object.values(rowMappings).filter((m) => m.action !== "ignore");
    if (activeEntries.length === 0) {
      setErrorMsg("يجب اختيار صف واحد على الأقل للاستيراد (أو ربطه بسجل موجود).");
      return;
    }
    for (const entry of activeEntries) {
      if (entry.action === "link" && !entry.target_id) {
        setErrorMsg(`الصف ${entry.row_index}: يرجى اختيار السجل المقابل في قاعدة البيانات.`);
        return;
      }
    }
    setStep(3);
  };

  const handleCommit = async () => {
    if (submitLockRef.current || busy) return;
    submitLockRef.current = true;
    setBusy(true);
    setErrorMsg("");
    try {
      const result = await apiFetch<ExcelImportCommitResult>(
        "/api/imports/excel/commit/",
        {
          method: "POST",
          body: JSON.stringify({
            target_type: parseData.target_type,
            column_mapping: columnMapping,
            row_mappings: parseData.rows.map((r) => rowMappings[r.row_index]),
            rows: parseData.rows.map((r) => ({ row_index: r.row_index, raw: r.raw })),
            decision_ref: decisionRef.trim(),
            file_name: parseData.file_name || file?.name || "excel_import.xlsx",
          }),
        },
        activeToken
      );
      await onCompleted(result);
      onClose();
    } catch (err: any) {
      setErrorMsg(err.message || "فشل تنفيذ الاستيراد الذري.");
    } finally {
      submitLockRef.current = false;
      setBusy(false);
    }
  };

  const summaryCounts = parseData.rows.reduce(
    (acc, r) => {
      const act = rowMappings[r.row_index]?.action ?? "ignore";
      if (act === "link") acc.linked += 1;
      else if (act === "create_new") acc.created += 1;
      else acc.ignored += 1;
      return acc;
    },
    { linked: 0, created: 0, ignored: 0 }
  );

  const subsidiariesList = parseData.reference_data?.subsidiaries ?? [];
  const participantsList = parseData.reference_data?.participants ?? [];

  return (
    <div
      className="detail-modal-overlay"
      onClick={() => {
        if (!busy && !reparsing) onClose();
      }}
    >
      <div
        className="detail-modal-card wizard-modal-card"
        style={{ maxWidth: "900px", width: "95%" }}
        role="dialog"
        aria-modal="true"
        aria-label="معالج الاستيراد عبر Excel"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wizard-modal-head">
          <div>
            <h3 style={{ margin: 0 }}>استيراد البيانات عبر Excel (.xlsx)</h3>
            <p className="page-subtitle" style={{ margin: "0.25rem 0 0" }}>
              الخطوة {step} من 3:{" "}
              {step === 1
                ? "اختيار الورقة ونوع البيانات وربط الأعمدة يدوياً"
                : step === 2
                ? "ربط صفوف الإكسل بسجلات قاعدة البيانات"
                : "المعاينة النهائية والتنفيذ الذري"}
            </p>
          </div>
          <button
            type="button"
            className="filters-close-btn"
            disabled={busy || reparsing}
            onClick={onClose}
            aria-label="إغلاق"
          >
            ✕
          </button>
        </div>

        {errorMsg && (
          <div className="alert-error" role="alert" style={{ margin: "0.75rem 0" }}>
            {errorMsg}
          </div>
        )}

        {step === 1 && (
          <div>
            <div className="form-row" style={{ marginBottom: "1rem" }}>
              <div className="form-field">
                <label htmlFor="excel-sheet-select">ورقة العمل في الملف</label>
                <select
                  id="excel-sheet-select"
                  value={parseData.selected_sheet}
                  disabled={reparsing}
                  onChange={(e) => void reparseFile(e.target.value, parseData.target_type)}
                >
                  {parseData.sheets.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="excel-target-select">نوع البيانات المستهدف</label>
                <select
                  id="excel-target-select"
                  value={parseData.target_type}
                  disabled={reparsing}
                  onChange={(e) =>
                    void reparseFile(
                      parseData.selected_sheet,
                      e.target.value as ExcelParseResponse["target_type"]
                    )
                  }
                >
                  {TARGET_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>حقل قاعدة البيانات</th>
                    <th>الحالة</th>
                    <th>العمود المقابل في ملف Excel</th>
                  </tr>
                </thead>
                <tbody>
                  {parseData.target_fields.map((field) => (
                    <tr key={field.key}>
                      <td>
                        <label htmlFor={`col-map-${field.key}`}>
                          <strong>{field.label}</strong>
                        </label>
                      </td>
                      <td>
                        <span className={`badge ${field.required ? "badge-pending" : "badge-draft"}`}>
                          {field.required ? "إلزامي" : "اختياري"}
                        </span>
                      </td>
                      <td>
                        <select
                          id={`col-map-${field.key}`}
                          value={columnMapping[field.key] ?? ""}
                          onChange={(e) =>
                            setColumnMapping((prev) => ({
                              ...prev,
                              [field.key]: e.target.value,
                            }))
                          }
                        >
                          <option value="">— غير مربوط —</option>
                          {parseData.columns.map((col) => (
                            <option key={col} value={col}>
                              {col}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {step === 2 && (
          <div>
            <p style={{ marginTop: 0, color: "var(--color-on-surface-variant)" }}>
              راجع كل صف واربطه بسجله المطابق في قاعدة البيانات أو اختر «إنشاء سجل جديد» أو «تجاهل الصف».
            </p>
            <div className="table-scroll" style={{ maxHeight: "380px", overflowY: "auto" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>الصف</th>
                    <th>معاينة البيانات</th>
                    <th>حالة المطابقة</th>
                    <th>الربط بسجل قاعدة البيانات</th>
                  </tr>
                </thead>
                <tbody>
                  {parseData.rows.map((row) => {
                    const current = rowMappings[row.row_index] ?? {
                      row_index: row.row_index,
                      action: "create_new",
                      target_id: null,
                    };
                    const selectVal =
                      current.action === "link" && current.target_id
                        ? `link:${current.target_id}`
                        : current.action;
                    const badgeClass =
                      row.match_status === "auto_matched"
                        ? "badge-approved"
                        : row.match_status === "needs_review"
                        ? "badge-pending"
                        : "badge-draft";
                    const badgeText =
                      row.match_status === "auto_matched"
                        ? "مطابقة تلقائية"
                        : row.match_status === "needs_review"
                        ? "يحتاج مراجعة"
                        : "جديد";

                    const previewValues = parseData.target_fields
                      .map((f) => {
                        const col = columnMapping[f.key];
                        const val = col ? row.raw[col] : "";
                        return val ? `${f.label}: ${val}` : "";
                      })
                      .filter(Boolean)
                      .slice(0, 4)
                      .join(" · ");

                    return (
                      <tr key={row.row_index}>
                        <td>{row.row_index}</td>
                        <td>
                          <div>{previewValues || "—"}</div>
                          <small style={{ color: "var(--color-on-surface-variant)" }}>
                            {row.match_reason}
                          </small>
                        </td>
                        <td>
                          <span className={`badge ${badgeClass}`}>{badgeText}</span>
                        </td>
                        <td>
                          <select
                            aria-label={`ربط الصف ${row.row_index}`}
                            value={selectVal}
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val.startsWith("link:")) {
                                const tid = Number(val.slice(5));
                                setRowMappings((prev) => ({
                                  ...prev,
                                  [row.row_index]: {
                                    ...prev[row.row_index],
                                    row_index: row.row_index,
                                    action: "link",
                                    target_id: tid,
                                  },
                                }));
                              } else {
                                setRowMappings((prev) => ({
                                  ...prev,
                                  [row.row_index]: {
                                    ...prev[row.row_index],
                                    row_index: row.row_index,
                                    action: val as "create_new" | "ignore",
                                    target_id: null,
                                  },
                                }));
                              }
                            }}
                          >
                            <option value="create_new">إنشاء سجل جديد</option>
                            <option value="ignore">تجاهل الصف</option>
                            {parseData.db_records.map((rec) => (
                              <option key={rec.id} value={`link:${rec.id}`}>
                                ربط بـ: {rec.label}
                              </option>
                            ))}
                          </select>

                          {(parseData.target_type === "effort_assignments" ||
                            parseData.target_type === "capital_opening") &&
                            current.action !== "ignore" && (
                              <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.35rem" }}>
                                <select
                                  aria-label={`الفرعية للصف ${row.row_index}`}
                                  value={current.subsidiary_id ?? ""}
                                  onChange={(e) =>
                                    setRowMappings((prev) => ({
                                      ...prev,
                                      [row.row_index]: {
                                        ...prev[row.row_index],
                                        subsidiary_id: e.target.value ? Number(e.target.value) : null,
                                      },
                                    }))
                                  }
                                >
                                  <option value="">
                                    {parseData.target_type === "capital_opening"
                                      ? "غير مخصّص (صندوق الأم)"
                                      : "اختر الفرعية (أو من النص)"}
                                  </option>
                                  {subsidiariesList.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name}
                                    </option>
                                  ))}
                                </select>
                                {parseData.target_type === "effort_assignments" && (
                                  <select
                                    aria-label={`المشارك للصف ${row.row_index}`}
                                    value={current.participation_id ?? ""}
                                    onChange={(e) =>
                                      setRowMappings((prev) => ({
                                        ...prev,
                                        [row.row_index]: {
                                          ...prev[row.row_index],
                                          participation_id: e.target.value
                                            ? Number(e.target.value)
                                            : null,
                                        },
                                      }))
                                    }
                                  >
                                    <option value="">المشارك (من النص)</option>
                                    {participantsList.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.full_name}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            <div className="alert-info" style={{ marginBottom: "1rem" }}>
              <strong>ملخص الاستيراد الذري:</strong>{" "}
              سيتم ربط <strong>{summaryCounts.linked}</strong> صف بسجلات موجودة، وإنشاء{" "}
              <strong>{summaryCounts.created}</strong> سجل جديد، وتجاهل{" "}
              <strong>{summaryCounts.ignored}</strong> صف. لن يُحفظ أي سجل إذا فشل التحقق من التوازن أو النسب.
            </div>
            <div className="form-field">
              <label htmlFor="excel-decision-ref">مرجع القرار (اختياري)</label>
              <input
                id="excel-decision-ref"
                type="text"
                placeholder="مثال: EXCEL-2026-01 (يُنشأ تلقائياً إن تُرك فارغاً)"
                value={decisionRef}
                onChange={(e) => setDecisionRef(e.target.value)}
              />
            </div>
          </div>
        )}

        <div className="wizard-modal-foot">
          {step > 1 ? (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => {
                setErrorMsg("");
                setStep((prev) => (prev === 3 ? 2 : 1));
              }}
            >
              → السابق
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || reparsing}
              onClick={onClose}
            >
              إلغاء
            </button>
          )}

          {step === 1 && (
            <button
              type="button"
              className="btn"
              disabled={reparsing}
              onClick={handleNextFromStep1}
            >
              التالي: ربط الصفوف ←
            </button>
          )}

          {step === 2 && (
            <button type="button" className="btn" onClick={handleNextFromStep2}>
              التالي: المعاينة والتأكيد ←
            </button>
          )}

          {step === 3 && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => void handleCommit()}
            >
              {busy ? "جاري التنفيذ الذري..." : "تأكيد وتنفيذ الاستيراد الذري"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
