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

const ARABIC_DIGIT_MAP: Record<string, string> = {
  "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4",
  "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4",
  "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9",
};

export function normalizeArabicText(value: string): string {
  if (!value) return "";
  let text = value.replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGIT_MAP[d] ?? d);
  text = text.replace(/\u0640/g, "");
  text = text.replace(/[\u064B-\u065F\u0670]/g, "");
  text = text.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function parseRatioPercent(rawValue: string): number | null {
  const cleaned = rawValue
    .replace(/[٠-٩۰-۹]/g, (d) => ARABIC_DIGIT_MAP[d] ?? d)
    .replace(/\u00a0/g, "")
    .replace(/[,٬\s]/g, "")
    .replace(/٫/g, ".")
    .trim();
  if (!cleaned) return null;
  const isPercent = cleaned.endsWith("%") || cleaned.endsWith("٪");
  const numStr = isPercent ? cleaned.slice(0, -1).trim() : cleaned;
  const num = Number(numStr);
  if (!Number.isFinite(num)) return null;
  return isPercent || num > 1 ? num : num * 100;
}

function isParentCompanyType(rawType: string): boolean {
  const norm = normalizeArabicText(rawType);
  return norm === "ام" || norm === "الشركه الام" || norm === "شركه ام" || norm === "parent";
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
  const [reviewedRows, setReviewedRows] = useState<Record<string, Record<number, boolean>>>({});
  const [showNeedsReviewOnly, setShowNeedsReviewOnly] = useState(false);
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
      setReviewedRows({});
      setShowNeedsReviewOnly(false);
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
        const cType = typeCol ? (r.raw[typeCol] ?? "").trim() : "";
        if (!cName) continue;
        if (isParentCompanyType(cType)) continue;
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

  const validationSummary = useMemo(() => {
    const rowIssuesBySheet: Record<string, Record<number, string[]>> = {};
    const attentionCountBySheet: Record<string, number> = {};
    const blockingMessages: string[] = [];
    const effortTotalsBySub: Record<string, { label: string; totalPct: number }> = {};

    const subsidiariesRef = parseData?.reference_data?.subsidiaries ?? [];
    const participantsRef = parseData?.reference_data?.participants ?? [];

    const addIssue = (sheetName: string, rowIndex: number, msg: string) => {
      if (!rowIssuesBySheet[sheetName]) rowIssuesBySheet[sheetName] = {};
      if (!rowIssuesBySheet[sheetName][rowIndex]) rowIssuesBySheet[sheetName][rowIndex] = [];
      rowIssuesBySheet[sheetName][rowIndex].push(msg);
      blockingMessages.push(msg);
    };

    const companyNamesGlobal = new Map<string, { sheet: string; row: number; rawName: string }>();
    const parentRowsGlobal: Array<{ sheet: string; row: number }> = [];
    const partNamesGlobal = new Map<string, { sheet: string; row: number; rawName: string }>();

    for (const s of enabledSheets) {
      const prefix = enabledSheets.length > 1 ? `في ورقة «${s.sheet_name}»: ` : "";
      const activeEntries = s.rows.filter((r) => {
        const rm = s.rowMappings[r.row_index];
        return rm && rm.action !== "ignore";
      });

      if (activeEntries.length === 0) {
        blockingMessages.push(`${prefix}يجب اختيار صف واحد على الأقل للاستيراد (أو ربطه بسجل موجود).`);
      }

      const effortPairsSeen = new Map<string, number>();

      for (const row of activeEntries) {
        const rm = s.rowMappings[row.row_index];
        const isReviewed = Boolean(reviewedRows[s.sheet_name]?.[row.row_index]);

        if (rm.action === "link" && !rm.target_id) {
          addIssue(s.sheet_name, row.row_index, `${prefix}الصف ${row.row_index}: يرجى اختيار السجل المقابل في قاعدة البيانات.`);
        } else if (row.match_status === "needs_review" && !isReviewed) {
          addIssue(s.sheet_name, row.row_index, `${prefix}الصف ${row.row_index}: يحتاج مراجعة وتأكيد الربط.`);
        }

        if (s.target_type === "companies") {
          const nameCol = s.columnMapping.name ?? "";
          const typeCol = s.columnMapping.company_type ?? "";
          const effCol = s.columnMapping.effort_share ?? "";
          const monCol = s.columnMapping.money_share ?? "";

          const rawName = nameCol ? (row.raw[nameCol] ?? "").trim() : "";
          const normName = normalizeArabicText(rawName);
          if (normName) {
            const prev = companyNamesGlobal.get(normName);
            if (prev) {
              addIssue(
                s.sheet_name,
                row.row_index,
                `${prefix}تكرار اسم الشركة «${rawName}» (الصف ${prev.row} والصف ${row.row_index}).`
              );
            } else {
              companyNamesGlobal.set(normName, { sheet: s.sheet_name, row: row.row_index, rawName });
            }
          }

          const rawType = typeCol ? (row.raw[typeCol] ?? "").trim() : "";
          const isParent = isParentCompanyType(rawType);
          if (isParent) {
            parentRowsGlobal.push({ sheet: s.sheet_name, row: row.row_index });
            if (parentRowsGlobal.length > 1) {
              addIssue(
                s.sheet_name,
                row.row_index,
                `${prefix}الصف ${row.row_index}: لا يمكن وجود أكثر من شركة أم واحدة في الملف.`
              );
            }
            const dbHasParent = s.db_records.some((rec) => rec.company_type === "parent");
            if (rm.action === "create_new" && dbHasParent) {
              addIssue(
                s.sheet_name,
                row.row_index,
                `${prefix}الصف ${row.row_index}: توجد شركة أم مسجلة مسبقاً في قاعدة البيانات؛ اختر ربطها بدلاً من إنشاء شركة أم جديدة.`
              );
            }
          } else {
            const effRaw = effCol ? (row.raw[effCol] ?? "").trim() : "";
            const monRaw = monCol ? (row.raw[monCol] ?? "").trim() : "";
            if (effRaw || monRaw) {
              const effPct = parseRatioPercent(effRaw);
              const monPct = parseRatioPercent(monRaw);
              if (effPct === null || monPct === null) {
                addIssue(
                  s.sheet_name,
                  row.row_index,
                  `${prefix}الصف ${row.row_index}: يجب تحديد كل من حصة الجهد وحصة المال معاً للفرعية «${rawName || row.row_index}».`
                );
              } else if (Math.abs(effPct + monPct - 100) >= 0.01) {
                addIssue(
                  s.sheet_name,
                  row.row_index,
                  `${prefix}الصف ${row.row_index}: مجموع حصة الجهد وحصة المال للفرعية «${rawName || row.row_index}» يساوي ${(effPct + monPct).toFixed(2).replace(/\.00$/, "")}% ويجب أن يساوي 100%.`
                );
              }
            }
          }
        } else if (s.target_type === "participants") {
          const nameCol = s.columnMapping.full_name ?? "";
          const rawName = nameCol ? (row.raw[nameCol] ?? "").trim() : "";
          const normName = normalizeArabicText(rawName);
          if (normName) {
            const prev = partNamesGlobal.get(normName);
            if (prev) {
              addIssue(
                s.sheet_name,
                row.row_index,
                `${prefix}تكرار اسم المشارك «${rawName}» (الصف ${prev.row} والصف ${row.row_index}).`
              );
            } else {
              partNamesGlobal.set(normName, { sheet: s.sheet_name, row: row.row_index, rawName });
            }
          }
        } else if (s.target_type === "effort_assignments") {
          const subCol = s.columnMapping.subsidiary ?? "";
          const partCol = s.columnMapping.participant ?? "";
          const ratioCol = s.columnMapping.effort_ratio ?? "";

          const linkedEa =
            rm.action === "link" && rm.target_id
              ? s.db_records.find((rec) => String(rec.id) === String(rm.target_id))
              : undefined;

          const resolvedSubId = rm.subsidiary_id ?? linkedEa?.subsidiary_id ?? null;
          const resolvedPartId = rm.participation_id ?? linkedEa?.participation_id ?? null;

          let subLabel = subCol ? (row.raw[subCol] ?? "").trim() : "";
          if (resolvedSubId !== null && resolvedSubId !== undefined && String(resolvedSubId) !== "") {
            const foundDb = subsidiariesRef.find((sub) => String(sub.id) === String(resolvedSubId));
            const foundVirtual = virtualNewSubsidiaries.find((vs) => vs.tempId === String(resolvedSubId));
            if (foundDb) subLabel = foundDb.name;
            else if (foundVirtual) subLabel = foundVirtual.name;
          }

          const subKey =
            resolvedSubId !== null && resolvedSubId !== undefined && String(resolvedSubId) !== ""
              ? `id:${resolvedSubId}`
              : `name:${normalizeArabicText(subLabel)}`;

          const rawPart = partCol ? (row.raw[partCol] ?? "").trim() : "";
          const partKey =
            resolvedPartId !== null && resolvedPartId !== undefined && String(resolvedPartId) !== ""
              ? `id:${resolvedPartId}`
              : `name:${normalizeArabicText(rawPart)}`;

          if (subKey !== "name:" && partKey !== "name:") {
            const pairKey = `${subKey}::${partKey}`;
            const prevRow = effortPairsSeen.get(pairKey);
            if (prevRow !== undefined) {
              const partDisplay =
                participantsRef.find((p) => String(p.id) === String(resolvedPartId))?.full_name ??
                virtualNewParticipants.find((vp) => vp.tempId === String(resolvedPartId))?.name ??
                rawPart;
              addIssue(
                s.sheet_name,
                row.row_index,
                `${prefix}تكرار المشارك «${partDisplay}» مع الفرعية «${subLabel}» (الصف ${prevRow} والصف ${row.row_index}).`
              );
            } else {
              effortPairsSeen.set(pairKey, row.row_index);
            }
          }

          const ratioPct = parseRatioPercent(ratioCol ? (row.raw[ratioCol] ?? "") : "");
          if (subLabel && ratioPct !== null) {
            const groupKey = normalizeArabicText(subLabel) || subKey;
            if (!effortTotalsBySub[groupKey]) {
              effortTotalsBySub[groupKey] = { label: subLabel, totalPct: 0 };
            }
            effortTotalsBySub[groupKey].totalPct += ratioPct;
          }
        }
      }

      let count = 0;
      for (const row of s.rows) {
        const rm = s.rowMappings[row.row_index];
        if (!rm || rm.action === "ignore") continue;
        const hasIssues = Boolean(rowIssuesBySheet[s.sheet_name]?.[row.row_index]?.length);
        const isReviewed = Boolean(reviewedRows[s.sheet_name]?.[row.row_index]);
        if (hasIssues || (row.match_status === "needs_review" && !isReviewed) || (rm.action === "link" && !rm.target_id)) {
          count += 1;
        }
      }
      attentionCountBySheet[s.sheet_name] = count;
    }

    const effortSummaryBySub = Object.values(effortTotalsBySub).map((item) => {
      const rounded = Math.round(item.totalPct * 100) / 100;
      return {
        name: item.label,
        totalPct: rounded,
        isValid: Math.abs(item.totalPct - 100) < 0.01,
      };
    });

    for (const item of effortSummaryBySub) {
      if (!item.isValid) {
        blockingMessages.push(`مجموع نسب الجهد للفرعية «${item.name}» يساوي ${item.totalPct}% ويجب أن يساوي 100%.`);
      }
    }

    const totalAttentionCount = Object.values(attentionCountBySheet).reduce((a, b) => a + b, 0);

    return {
      rowIssuesBySheet,
      attentionCountBySheet,
      totalAttentionCount,
      effortSummaryBySub,
      blockingMessages,
      hasBlockingIssues: blockingMessages.length > 0,
    };
  }, [enabledSheets, parseData, reviewedRows, virtualNewSubsidiaries, virtualNewParticipants]);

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

  const markRowReviewed = (sheetName: string, rowIndex: number) => {
    setReviewedRows((prev) => ({
      ...prev,
      [sheetName]: { ...(prev[sheetName] ?? {}), [rowIndex]: true },
    }));
  };

  const handleBulkCreateNewUnlinked = () => {
    setErrorMsg("");
    const targetSheet = activeSheet.sheet_name;
    const updatedRowIndices: number[] = [];
    for (const row of activeSheet.rows) {
      const cur = activeSheet.rowMappings[row.row_index];
      if (!cur || cur.action === "ignore") continue;
      if (!cur.target_id || row.match_status === "needs_review") {
        updatedRowIndices.push(row.row_index);
      }
    }
    if (updatedRowIndices.length === 0) return;

    updateActiveSheet((prev) => {
      const nextMappings = { ...prev.rowMappings };
      for (const rIdx of updatedRowIndices) {
        const cur = nextMappings[rIdx];
        if (!cur) continue;
        nextMappings[rIdx] = {
          ...cur,
          row_index: rIdx,
          action: "create_new",
          target_id: null,
        };
      }
      return { ...prev, rowMappings: nextMappings };
    });
    setReviewedRows((prev) => {
      const sheetRev = { ...(prev[targetSheet] ?? {}) };
      for (const rIdx of updatedRowIndices) sheetRev[rIdx] = true;
      return { ...prev, [targetSheet]: sheetRev };
    });
  };

  const handleBulkIgnoreIncomplete = () => {
    setErrorMsg("");
    const targetSheet = activeSheet.sheet_name;
    const sheetIssues = validationSummary.rowIssuesBySheet[targetSheet] ?? {};
    const updatedRowIndices: number[] = [];
    for (const row of activeSheet.rows) {
      const cur = activeSheet.rowMappings[row.row_index];
      if (!cur || cur.action === "ignore") continue;
      const isUnreviewed = row.match_status === "needs_review" && !reviewedRows[targetSheet]?.[row.row_index];
      const missingLink = cur.action === "link" && !cur.target_id;
      const hasIssue = Boolean(sheetIssues[row.row_index]?.length);
      if (isUnreviewed || missingLink || hasIssue) {
        updatedRowIndices.push(row.row_index);
      }
    }
    if (updatedRowIndices.length === 0) return;

    updateActiveSheet((prev) => {
      const nextMappings = { ...prev.rowMappings };
      for (const rIdx of updatedRowIndices) {
        const cur = nextMappings[rIdx];
        if (!cur) continue;
        nextMappings[rIdx] = {
          ...cur,
          row_index: rIdx,
          action: "ignore",
          target_id: null,
        };
      }
      return { ...prev, rowMappings: nextMappings };
    });
    setReviewedRows((prev) => {
      const sheetRev = { ...(prev[targetSheet] ?? {}) };
      for (const rIdx of updatedRowIndices) sheetRev[rIdx] = true;
      return { ...prev, [targetSheet]: sheetRev };
    });
  };

  const handleNextFromStep2 = () => {
    setErrorMsg("");
    if (enabledSheets.length === 0) {
      setErrorMsg("يرجى تفعيل ورقة عمل واحدة على الأقل للاستيراد.");
      return;
    }
    if (validationSummary.hasBlockingIssues) {
      for (const s of enabledSheets) {
        if ((validationSummary.attentionCountBySheet[s.sheet_name] ?? 0) > 0) {
          setActiveSheetName(s.sheet_name);
          break;
        }
      }
      setErrorMsg(validationSummary.blockingMessages[0]);
      return;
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

  const renderEffortSummaryBanner = () => {
    if (validationSummary.effortSummaryBySub.length === 0) return null;
    const hasInvalidEffort = validationSummary.effortSummaryBySub.some((item) => !item.isValid);
    return (
      <div
        className={hasInvalidEffort ? "alert-error" : "alert-info"}
        role="status"
        aria-label="ملخص نسب الجهد لكل فرعية"
        style={{ marginBottom: "0.75rem" }}
      >
        <div style={{ fontWeight: 700, marginBottom: "0.35rem" }}>
          ملخص نسب الجهد لكل فرعية:
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          {validationSummary.effortSummaryBySub.map((item) => (
            <span
              key={item.name}
              className={`badge ${item.isValid ? "badge-approved" : "badge-pending"}`}
            >
              {item.name}: {item.totalPct}% {item.isValid ? "✓" : "✗"}
            </span>
          ))}
        </div>
        {hasInvalidEffort && (
          <div style={{ marginTop: "0.35rem", fontSize: "0.9em" }}>
            تنبيه: مجموع نسب الجهد لكل فرعية نشطة يجب أن يساوي 100% قبل الحفظ.
          </div>
        )}
      </div>
    );
  };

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

            {renderEffortSummaryBanner()}

            {validationSummary.hasBlockingIssues && (
              <div className="alert-error" role="status" style={{ marginBottom: "0.75rem" }}>
                <strong>تنبيهات قبل المتابعة ({validationSummary.blockingMessages.length}):</strong>{" "}
                {validationSummary.blockingMessages[0]}
              </div>
            )}

            <p style={{ marginTop: 0, color: "var(--color-on-surface-variant)" }}>
              راجع كل صف في ورقة <strong>«{activeSheet.sheet_name}»</strong> واربطه بسجله المطابق في قاعدة البيانات أو بأحد السجلات الجديدة من الأوراق السابقة، أو اختر «إنشاء سجل جديد» أو «تجاهل الصف».
            </p>

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                gap: "0.5rem",
                marginBottom: "0.75rem",
              }}
            >
              {activeSheet.target_type !== "effort_assignments" && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleBulkCreateNewUnlinked}
                >
                  تعيين غير المربوطة ← إنشاء جديد
                </button>
              )}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleBulkIgnoreIncomplete}
              >
                تجاهل غير المكتمل
              </button>
              <label
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "0.35rem",
                  marginInlineStart: "auto",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={showNeedsReviewOnly}
                  onChange={(e) => setShowNeedsReviewOnly(e.target.checked)}
                />
                <span>عرض التي تحتاج مراجعة فقط</span>
                <span className="badge badge-pending">
                  {validationSummary.attentionCountBySheet[activeSheet.sheet_name] ?? 0}
                </span>
              </label>
            </div>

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
                  {(() => {
                    const sheetIssues = validationSummary.rowIssuesBySheet[activeSheet.sheet_name] ?? {};
                    const visibleRows = showNeedsReviewOnly
                      ? activeSheet.rows.filter((row) => {
                          const cur = activeSheet.rowMappings[row.row_index];
                          if (!cur || cur.action === "ignore") return false;
                          const isReviewed = Boolean(reviewedRows[activeSheet.sheet_name]?.[row.row_index]);
                          return (
                            Boolean(sheetIssues[row.row_index]?.length) ||
                            (row.match_status === "needs_review" && !isReviewed) ||
                            (cur.action === "link" && !cur.target_id)
                          );
                        })
                      : activeSheet.rows;

                    if (visibleRows.length === 0) {
                      return (
                        <tr>
                          <td colSpan={4} style={{ textAlign: "center", padding: "1rem" }}>
                            لا توجد صفوف تحتاج مراجعة في هذه الورقة.
                          </td>
                        </tr>
                      );
                    }

                    return visibleRows.map((row) => {
                    const current = activeSheet.rowMappings[row.row_index] ?? {
                      row_index: row.row_index,
                      action: "create_new",
                      target_id: null,
                    };
                    const rowIssues = sheetIssues[row.row_index] ?? [];
                    const selectVal =
                      current.action === "link" && current.target_id !== null && current.target_id !== undefined
                        ? `link:${current.target_id}`
                        : current.action;
                    const badgeClass =
                      rowIssues.length > 0
                        ? "badge-pending"
                        : row.match_status === "auto_matched"
                        ? "badge-approved"
                        : row.match_status === "needs_review"
                        ? "badge-pending"
                        : "badge-draft";
                    const badgeText =
                      rowIssues.length > 0
                        ? "تضارب / مراجعة"
                        : row.match_status === "auto_matched"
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
                          {rowIssues.map((iss, i) => (
                            <div
                              key={i}
                              style={{ color: "var(--color-error, #b91c1c)", fontSize: "0.82rem", marginTop: "0.2rem" }}
                            >
                              {iss}
                            </div>
                          ))}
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
                              markRowReviewed(activeSheet.sheet_name, row.row_index);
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
                                    markRowReviewed(activeSheet.sheet_name, row.row_index);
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
                                      markRowReviewed(activeSheet.sheet_name, row.row_index);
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
                  });
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {step === 3 && (
          <div>
            {renderEffortSummaryBanner()}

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
              disabled={busy || validationSummary.hasBlockingIssues}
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
