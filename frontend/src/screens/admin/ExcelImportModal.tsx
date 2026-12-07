import React, { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, getAccessToken } from "../../api";

export type ExcelTargetType =
  | "companies"
  | "participants"
  | "effort_assignments"
  | "capital_opening";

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

export interface ExcelParsedSheet {
  sheet_name: string;
  detected_target_type: ExcelTargetType;
  target_type?: ExcelTargetType;
  target_fields: ExcelTargetField[];
  columns: string[];
  suggested_column_mapping: Record<string, string>;
  suggested_mapping?: Record<string, string>;
  rows: ExcelParsedRow[];
  row_suggestions?: ExcelParsedRow[];
  db_records: ExcelDbRecord[];
  has_data: boolean;
}

export interface ExcelParseResponse {
  file_name?: string;
  sheets: string[];
  selected_sheet: string;
  target_type: ExcelTargetType;
  target_fields: ExcelTargetField[];
  all_target_fields?: Record<ExcelTargetType, ExcelTargetField[]>;
  columns: string[];
  suggested_mapping: Record<string, string>;
  rows: ExcelParsedRow[];
  db_records: ExcelDbRecord[];
  parsed_sheets?: ExcelParsedSheet[];
  reference_data?: {
    subsidiaries?: Array<{ id: number; name: string; is_active: boolean }>;
    participants?: Array<{ id: number; full_name: string; kind: string }>;
  };
}

export interface ExcelRowMappingState {
  row_index: number;
  action: "link" | "create_new" | "ignore";
  target_id: number | string | null;
  subsidiary_id?: number | string | null;
  participation_id?: number | string | null;
}

export interface ExcelImportCommitResult {
  batch_id: number;
  target_type: string;
  created_count: number;
  linked_count: number;
  ignored_count: number;
  row_count: number;
  sheets_summary?: Array<{
    sheet_name: string;
    target_type: string;
    created_count: number;
    linked_count: number;
    ignored_count: number;
  }>;
}

export interface ExcelImportModalProps {
  open: boolean;
  onClose: () => void;
  initialData: ExcelParseResponse | null;
  file: File | null;
  token: string | null;
  onCompleted: (result: ExcelImportCommitResult) => Promise<void>;
}

interface SheetDraftState {
  sheet_name: string;
  enabled: boolean;
  has_data: boolean;
  target_type: ExcelTargetType;
  target_fields: ExcelTargetField[];
  columns: string[];
  columnMapping: Record<string, string>;
  rows: ExcelParsedRow[];
  rowMappings: Record<number, ExcelRowMappingState>;
  db_records: ExcelDbRecord[];
}

const TARGET_TYPE_OPTIONS: Array<{ value: ExcelTargetType; label: string }> = [
  { value: "companies", label: "الشركات (الأم والفرعيات)" },
  { value: "participants", label: "المشاركون (المستثمرون وشركاء الجهد)" },
  { value: "effort_assignments", label: "نسب الجهد" },
  { value: "capital_opening", label: "رأس المال والتخصيص" },
];

const TARGET_TYPE_LABEL: Record<ExcelTargetType, string> = {
  companies: "الشركات",
  participants: "المشاركون",
  effort_assignments: "نسب الجهد",
  capital_opening: "رأس المال والتخصيص",
};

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

function buildInitialDrafts(data: ExcelParseResponse | null): {
  order: string[];
  drafts: Record<string, SheetDraftState>;
  activeSheet: string;
} {
  if (!data) {
    return { order: [], drafts: {}, activeSheet: "" };
  }
  if (data.parsed_sheets && data.parsed_sheets.length > 0) {
    const order: string[] = [];
    const drafts: Record<string, SheetDraftState> = {};
    for (const s of data.parsed_sheets) {
      order.push(s.sheet_name);
      drafts[s.sheet_name] = {
        sheet_name: s.sheet_name,
        enabled: s.has_data,
        has_data: s.has_data,
        target_type: s.detected_target_type,
        target_fields: s.target_fields,
        columns: s.columns,
        columnMapping: { ...(s.suggested_column_mapping ?? s.suggested_mapping ?? {}) },
        rows: s.rows,
        rowMappings: buildInitialRowMappings(s.rows),
        db_records: s.db_records ?? [],
      };
    }
    const firstEnabled = order.find((name) => drafts[name].enabled);
    const activeSheet =
      firstEnabled ?? (drafts[data.selected_sheet] ? data.selected_sheet : order[0] ?? "");
    return { order, drafts, activeSheet };
  }

  const sheetName = data.selected_sheet;
  return {
    order: [sheetName],
    drafts: {
      [sheetName]: {
        sheet_name: sheetName,
        enabled: true,
        has_data: (data.rows ?? []).length > 0,
        target_type: data.target_type,
        target_fields: data.target_fields ?? [],
        columns: data.columns ?? [],
        columnMapping: { ...(data.suggested_mapping ?? {}) },
        rows: data.rows ?? [],
        rowMappings: buildInitialRowMappings(data.rows ?? []),
        db_records: data.db_records ?? [],
      },
    },
    activeSheet: sheetName,
  };
}

function parseRefValue(rawVal: string): number | string | null {
  if (!rawVal) return null;
  if (rawVal.startsWith("temp:")) return rawVal;
  const num = Number(rawVal);
  return Number.isFinite(num) ? num : null;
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
  const [sheetOrder, setSheetOrder] = useState<string[]>(() => buildInitialDrafts(initialData).order);
  const [sheetDrafts, setSheetDrafts] = useState<Record<string, SheetDraftState>>(
    () => buildInitialDrafts(initialData).drafts
  );
  const [activeSheetName, setActiveSheetName] = useState<string>(
    () => buildInitialDrafts(initialData).activeSheet
  );
  const [decisionRef, setDecisionRef] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [reparsing, setReparsing] = useState(false);
  const submitLockRef = useRef(false);

  useEffect(() => {
    if (open && initialData) {
      const init = buildInitialDrafts(initialData);
      setStep(1);
      setParseData(initialData);
      setSheetOrder(init.order);
      setSheetDrafts(init.drafts);
      setActiveSheetName(init.activeSheet);
      setDecisionRef("");
      setErrorMsg("");
      setBusy(false);
      submitLockRef.current = false;
    }
  }, [open, initialData]);

  const enabledSheets = useMemo(
    () => sheetOrder.map((n) => sheetDrafts[n]).filter((s) => s && s.enabled),
    [sheetOrder, sheetDrafts]
  );

  // Virtual new subsidiaries & participants defined in earlier sheets of the same file
  const virtualNewSubsidiaries = useMemo(() => {
    const items: Array<{ tempId: string; name: string; label: string }> = [];
    for (const s of enabledSheets) {
      if (s.target_type !== "companies") continue;
      const nameCol = s.columnMapping.name ?? "";
      const typeCol = s.columnMapping.company_type ?? "";
      for (const r of s.rows) {
        const rm = s.rowMappings[r.row_index];
        if (!rm || rm.action !== "create_new") continue;
        const cName = nameCol ? (r.raw[nameCol] ?? "").trim() : "";
        const cType = typeCol ? (r.raw[typeCol] ?? "").trim().toLowerCase() : "";
        if (!cName) continue;
        if (cType === "أم" || cType === "ام" || cType === "parent" || cType === "شركة أم") continue;
        items.push({
          tempId: `temp:${s.sheet_name}:${r.row_index}`,
          name: cName,
          label: `${cName} (جديد من ورقة ${s.sheet_name})`,
        });
      }
    }
    return items;
  }, [enabledSheets]);

  const virtualNewParticipants = useMemo(() => {
    const items: Array<{ tempId: string; name: string; label: string }> = [];
    for (const s of enabledSheets) {
      if (s.target_type !== "participants") continue;
      const nameCol = s.columnMapping.full_name ?? "";
      for (const r of s.rows) {
        const rm = s.rowMappings[r.row_index];
        if (!rm || rm.action !== "create_new") continue;
        const pName = nameCol ? (r.raw[nameCol] ?? "").trim() : "";
        if (!pName) continue;
        items.push({
          tempId: `temp:${s.sheet_name}:${r.row_index}`,
          name: pName,
          label: `${pName} (جديد من ورقة ${s.sheet_name})`,
        });
      }
    }
    return items;
  }, [enabledSheets]);

  if (!open || !parseData) return null;

  const activeToken = token ?? getAccessToken();
  const activeSheet = sheetDrafts[activeSheetName] ?? sheetDrafts[sheetOrder[0]];
  if (!activeSheet) return null;

  const isMultiSheetPayload = Boolean(parseData.parsed_sheets && parseData.parsed_sheets.length > 0);

  const updateActiveSheet = (updater: (prev: SheetDraftState) => SheetDraftState) => {
    setSheetDrafts((prev) => {
      const cur = prev[activeSheet.sheet_name];
      if (!cur) return prev;
      return { ...prev, [activeSheet.sheet_name]: updater(cur) };
    });
  };

  const toggleSheetEnabled = (sheetName: string) => {
    setErrorMsg("");
    setSheetDrafts((prev) => {
      const cur = prev[sheetName];
      if (!cur) return prev;
      return { ...prev, [sheetName]: { ...cur, enabled: !cur.enabled } };
    });
  };

  const reparseSheet = async (targetSheet: string, nextTarget?: ExcelTargetType) => {
    if (!file) return;
    setReparsing(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("sheet_name", targetSheet);
      if (nextTarget) fd.append("target_type", nextTarget);

      const res = await fetch("/api/imports/excel/parse/", {
        method: "POST",
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
        credentials: "same-origin",
        body: fd,
      });
      const json: ExcelParseResponse = await res.json();
      if (!res.ok) {
        throw new Error((json as any)?.detail || "تعذر تحليل الورقة المختارة.");
      }
      setParseData(json);
      setActiveSheetName(json.selected_sheet);
      setSheetDrafts((prev) => {
        const existing = prev[json.selected_sheet];
        return {
          ...prev,
          [json.selected_sheet]: {
            sheet_name: json.selected_sheet,
            enabled: existing ? existing.enabled : true,
            has_data: json.rows.length > 0,
            target_type: json.target_type,
            target_fields: json.target_fields,
            columns: json.columns,
            columnMapping: { ...(json.suggested_mapping ?? {}) },
            rows: json.rows,
            rowMappings: buildInitialRowMappings(json.rows),
            db_records: json.db_records,
          },
        };
      });
    } catch (err: any) {
      setErrorMsg(err.message || "تعذر إعادة تحليل ملف Excel.");
    } finally {
      setReparsing(false);
    }
  };

  const handleNextFromStep1 = () => {
    setErrorMsg("");
    if (enabledSheets.length === 0) {
      setErrorMsg("يرجى تفعيل ورقة عمل واحدة على الأقل للاستيراد.");
      return;
    }
    for (const s of enabledSheets) {
      for (const field of s.target_fields) {
        if (field.required && !String(s.columnMapping[field.key] ?? "").trim()) {
          setActiveSheetName(s.sheet_name);
          const prefix = enabledSheets.length > 1 ? `في ورقة «${s.sheet_name}»: ` : "";
          setErrorMsg(`${prefix}يرجى ربط العمود الإلزامي: «${field.label}».`);
          return;
        }
      }
    }
    if (!activeSheet.enabled) {
      setActiveSheetName(enabledSheets[0].sheet_name);
    }
    setStep(2);
  };

  const handleNextFromStep2 = () => {
    setErrorMsg("");
    if (enabledSheets.length === 0) {
      setErrorMsg("يرجى تفعيل ورقة عمل واحدة على الأقل للاستيراد.");
      return;
    }
    for (const s of enabledSheets) {
      const activeEntries = s.rows
        .map((r) => s.rowMappings[r.row_index])
        .filter((m) => m && m.action !== "ignore");
      const prefix = enabledSheets.length > 1 ? `في ورقة «${s.sheet_name}»: ` : "";
      if (activeEntries.length === 0) {
        setActiveSheetName(s.sheet_name);
        setErrorMsg(`${prefix}يجب اختيار صف واحد على الأقل للاستيراد (أو ربطه بسجل موجود).`);
        return;
      }
      for (const entry of activeEntries) {
        if (entry.action === "link" && !entry.target_id) {
          setActiveSheetName(s.sheet_name);
          setErrorMsg(`${prefix}الصف ${entry.row_index}: يرجى اختيار السجل المقابل في قاعدة البيانات.`);
          return;
        }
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
      const payload = isMultiSheetPayload
        ? {
            sheets: enabledSheets.map((s) => ({
              sheet_name: s.sheet_name,
              target_type: s.target_type,
              column_mapping: s.columnMapping,
              row_mappings: s.rows.map((r) => s.rowMappings[r.row_index]),
              rows: s.rows.map((r) => ({ row_index: r.row_index, raw: r.raw })),
            })),
            decision_ref: decisionRef.trim(),
            file_name: parseData.file_name || file?.name || "excel_import.xlsx",
          }
        : {
            target_type: activeSheet.target_type,
            column_mapping: activeSheet.columnMapping,
            row_mappings: activeSheet.rows.map((r) => activeSheet.rowMappings[r.row_index]),
            rows: activeSheet.rows.map((r) => ({ row_index: r.row_index, raw: r.raw })),
            decision_ref: decisionRef.trim(),
            file_name: parseData.file_name || file?.name || "excel_import.xlsx",
          };

      const result = await apiFetch<ExcelImportCommitResult>(
        "/api/imports/excel/commit/",
        {
          method: "POST",
          body: JSON.stringify(payload),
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

  const perSheetSummaries = enabledSheets.map((s) => {
    const counts = s.rows.reduce(
      (acc, r) => {
        const act = s.rowMappings[r.row_index]?.action ?? "ignore";
        if (act === "link") acc.linked += 1;
        else if (act === "create_new") acc.created += 1;
        else acc.ignored += 1;
        return acc;
      },
      { linked: 0, created: 0, ignored: 0 }
    );
    return { sheet_name: s.sheet_name, target_type: s.target_type, ...counts };
  });

  const summaryCounts = perSheetSummaries.reduce(
    (acc, s) => ({
      linked: acc.linked + s.linked,
      created: acc.created + s.created,
      ignored: acc.ignored + s.ignored,
    }),
    { linked: 0, created: 0, ignored: 0 }
  );

  const subsidiariesList = parseData.reference_data?.subsidiaries ?? [];
  const participantsList = parseData.reference_data?.participants ?? [];

  const renderSheetTabs = (onlyEnabled: boolean) => {
    const list = sheetOrder
      .map((n) => sheetDrafts[n])
      .filter((s) => s && (!onlyEnabled || s.enabled));
    if (list.length === 0) return null;

    return (
      <div
        role="tablist"
        aria-label="أوراق عمل ملف Excel"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginBottom: "1rem",
          paddingBottom: "0.5rem",
          borderBottom: "1px solid var(--color-outline-variant, #e2e8f0)",
        }}
      >
        {list.map((s) => {
          const isSelected = s.sheet_name === activeSheet.sheet_name;
          return (
            <div
              key={s.sheet_name}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "0.35rem",
                padding: "0.3rem 0.65rem",
                borderRadius: "8px",
                border: isSelected
                  ? "2px solid var(--color-primary, #1e3a8a)"
                  : "1px solid var(--color-outline-variant, #cbd5e1)",
                background: isSelected ? "var(--color-primary-container, #eff6ff)" : "transparent",
                opacity: s.enabled ? 1 : 0.6,
              }}
            >
              {!onlyEnabled && (
                <input
                  type="checkbox"
                  aria-label={`تفعيل ورقة ${s.sheet_name}`}
                  checked={s.enabled}
                  disabled={reparsing || busy}
                  onChange={() => toggleSheetEnabled(s.sheet_name)}
                />
              )}
              <button
                type="button"
                role="tab"
                aria-selected={isSelected}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  cursor: "pointer",
                  fontWeight: isSelected ? 700 : 500,
                  color: "inherit",
                }}
                onClick={() => {
                  setErrorMsg("");
                  setActiveSheetName(s.sheet_name);
                }}
              >
                {s.sheet_name}{" "}
                <span className={`badge ${s.has_data ? "badge-approved" : "badge-draft"}`}>
                  {s.has_data ? `${s.rows.length} صف` : "فارغة"}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      className="detail-modal-overlay"
      onClick={() => {
        if (!busy && !reparsing) onClose();
      }}
    >
      <div
        className="detail-modal-card wizard-modal-card"
        style={{ maxWidth: "940px", width: "95%" }}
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
                ? "اختيار الأوراق المفعّلة ونوع البيانات وربط الأعمدة يدوياً"
                : step === 2
                ? "ربط صفوف كل ورقة مفعّلة بسجلات قاعدة البيانات"
                : "المعاينة المجمّعة والتنفيذ الذري"}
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
            {renderSheetTabs(false)}

            {!activeSheet.enabled && (
              <div className="alert-info" style={{ marginBottom: "0.75rem" }}>
                الورقة «{activeSheet.sheet_name}» مستبعدة حالياً ولن تُستورد. فعّل مربع الاختيار بجانب اسمها لتضمينها.
              </div>
            )}

            <div className="form-row" style={{ marginBottom: "1rem" }}>
              <div className="form-field">
                <label htmlFor="excel-sheet-select">ورقة العمل المعروضة</label>
                <select
                  id="excel-sheet-select"
                  value={activeSheet.sheet_name}
                  disabled={reparsing}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    if (sheetDrafts[nextName]) {
                      setActiveSheetName(nextName);
                    } else {
                      void reparseSheet(nextName);
                    }
                  }}
                >
                  {(sheetOrder.length > 0 ? sheetOrder : parseData.sheets).map((s) => (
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
                  value={activeSheet.target_type}
                  disabled={reparsing}
                  onChange={(e) => {
                    const nextTarget = e.target.value as ExcelTargetType;
                    if (file && !isMultiSheetPayload) {
                      void reparseSheet(activeSheet.sheet_name, nextTarget);
                    } else if (file) {
                      void reparseSheet(activeSheet.sheet_name, nextTarget);
                    }
                  }}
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
                  {activeSheet.target_fields.map((field) => (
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
                          value={activeSheet.columnMapping[field.key] ?? ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateActiveSheet((prev) => ({
                              ...prev,
                              columnMapping: { ...prev.columnMapping, [field.key]: val },
                            }));
                          }}
                        >
                          <option value="">— غير مربوط —</option>
                          {activeSheet.columns.map((col) => (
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
            {renderSheetTabs(true)}

            <p style={{ marginTop: 0, color: "var(--color-on-surface-variant)" }}>
              راجع كل صف في ورقة <strong>«{activeSheet.sheet_name}»</strong> واربطه بسجله المطابق في قاعدة البيانات أو بأحد السجلات الجديدة من الأوراق السابقة، أو اختر «إنشاء سجل جديد» أو «تجاهل الصف».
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
                  {activeSheet.rows.map((row) => {
                    const current = activeSheet.rowMappings[row.row_index] ?? {
                      row_index: row.row_index,
                      action: "create_new",
                      target_id: null,
                    };
                    const selectVal =
                      current.action === "link" && current.target_id !== null && current.target_id !== undefined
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

                    const previewValues = activeSheet.target_fields
                      .map((f) => {
                        const col = activeSheet.columnMapping[f.key];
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
                                const tid = parseRefValue(val.slice(5));
                                updateActiveSheet((prev) => ({
                                  ...prev,
                                  rowMappings: {
                                    ...prev.rowMappings,
                                    [row.row_index]: {
                                      ...prev.rowMappings[row.row_index],
                                      row_index: row.row_index,
                                      action: "link",
                                      target_id: tid,
                                    },
                                  },
                                }));
                              } else {
                                updateActiveSheet((prev) => ({
                                  ...prev,
                                  rowMappings: {
                                    ...prev.rowMappings,
                                    [row.row_index]: {
                                      ...prev.rowMappings[row.row_index],
                                      row_index: row.row_index,
                                      action: val as "create_new" | "ignore",
                                      target_id: null,
                                    },
                                  },
                                }));
                              }
                            }}
                          >
                            <option value="create_new">إنشاء سجل جديد</option>
                            <option value="ignore">تجاهل الصف</option>
                            {activeSheet.db_records.map((rec) => (
                              <option key={rec.id} value={`link:${rec.id}`}>
                                ربط بـ: {rec.label}
                              </option>
                            ))}
                            {activeSheet.target_type === "capital_opening" &&
                              virtualNewParticipants.map((vp) => (
                                <option key={vp.tempId} value={`link:${vp.tempId}`}>
                                  ربط بـ: {vp.label}
                                </option>
                              ))}
                          </select>

                          {(activeSheet.target_type === "effort_assignments" ||
                            activeSheet.target_type === "capital_opening") &&
                            current.action !== "ignore" && (
                              <div style={{ display: "flex", gap: "0.4rem", marginTop: "0.35rem" }}>
                                <select
                                  aria-label={`الفرعية للصف ${row.row_index}`}
                                  value={current.subsidiary_id ?? ""}
                                  onChange={(e) => {
                                    const nextSub = parseRefValue(e.target.value);
                                    updateActiveSheet((prev) => ({
                                      ...prev,
                                      rowMappings: {
                                        ...prev.rowMappings,
                                        [row.row_index]: {
                                          ...prev.rowMappings[row.row_index],
                                          subsidiary_id: nextSub,
                                        },
                                      },
                                    }));
                                  }}
                                >
                                  <option value="">
                                    {activeSheet.target_type === "capital_opening"
                                      ? "غير مخصّص (صندوق الأم)"
                                      : "اختر الفرعية (أو من النص)"}
                                  </option>
                                  {subsidiariesList.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {s.name}
                                    </option>
                                  ))}
                                  {virtualNewSubsidiaries.map((vs) => (
                                    <option key={vs.tempId} value={vs.tempId}>
                                      {vs.label}
                                    </option>
                                  ))}
                                </select>
                                {activeSheet.target_type === "effort_assignments" && (
                                  <select
                                    aria-label={`المشارك للصف ${row.row_index}`}
                                    value={current.participation_id ?? ""}
                                    onChange={(e) => {
                                      const nextPart = parseRefValue(e.target.value);
                                      updateActiveSheet((prev) => ({
                                        ...prev,
                                        rowMappings: {
                                          ...prev.rowMappings,
                                          [row.row_index]: {
                                            ...prev.rowMappings[row.row_index],
                                            participation_id: nextPart,
                                          },
                                        },
                                      }));
                                    }}
                                  >
                                    <option value="">المشارك (من النص)</option>
                                    {participantsList.map((p) => (
                                      <option key={p.id} value={p.id}>
                                        {p.full_name}
                                      </option>
                                    ))}
                                    {virtualNewParticipants.map((vp) => (
                                      <option key={vp.tempId} value={vp.tempId}>
                                        {vp.label}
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
              عبر <strong>{enabledSheets.length}</strong> ورقة مفعّلة: سيتم ربط{" "}
              <strong>{summaryCounts.linked}</strong> صف بسجلات موجودة، وإنشاء{" "}
              <strong>{summaryCounts.created}</strong> سجل جديد، وتجاهل{" "}
              <strong>{summaryCounts.ignored}</strong> صف. لن يُحفظ أي سجل إذا فشل التحقق من التوازن أو النسب.
            </div>

            {perSheetSummaries.length > 1 && (
              <div className="table-scroll" style={{ marginBottom: "1rem" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>الورقة</th>
                      <th>النوع</th>
                      <th>ربط</th>
                      <th>إنشاء جديد</th>
                      <th>تجاهل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {perSheetSummaries.map((item) => (
                      <tr key={item.sheet_name}>
                        <td><strong>{item.sheet_name}</strong></td>
                        <td>{TARGET_TYPE_LABEL[item.target_type]}</td>
                        <td>{item.linked}</td>
                        <td>{item.created}</td>
                        <td>{item.ignored}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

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
                if (step === 2 && !activeSheet.enabled && enabledSheets.length > 0) {
                  setActiveSheetName(enabledSheets[0].sheet_name);
                }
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
