import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  ImpactSummary,
  StatusBadge,
  SubmitReason,
} from "../../components/SharedComponents";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { DateField } from "../../components/DateField";
import { DataTable } from "../../components/DataTable";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { Amount, LtrBdi, Pct } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";
import { formatDate } from "../../utils/format";

interface ZakatReadinessSubsidiary {
  id: number;
  name: string;
  budget_id: number | null;
  budget_status: string;
}

interface ZakatReadinessData {
  fiscal_year: {
    id: number;
    label: string;
    start_date: string;
    end_date: string;
  };
  nisab: {
    is_set: boolean;
    value: string | null;
    effective_from: string | null;
    version: number | null;
    suggested_effective_from: string;
  };
  zakat_rate: {
    value: string;
    percent: string;
    version: number;
  };
  subsidiaries: ZakatReadinessSubsidiary[];
  approved_budgets_count: number;
  required_budgets_count: number;
  all_budgets_approved: boolean;
  latest_status: "not_calculated" | "draft_incomplete" | "draft" | "approved";
  can_approve: boolean;
  missing_requirements: string[];
  group_summary: {
    total_own_funds: string;
    group_investments: string;
    group_rent_advances: string;
    group_non_zakat_total: string;
    group_zakat_base: string;
    zakatable_ratio_pct: string;
    total_due: string;
    total_advances: string;
    total_remaining: string;
    total_carried_out: string;
    eligible_partners_count: number;
    total_partners_count: number;
  };
}

export interface ZakatScreenProps {
  guard: SubmitGuard;
  isAdmin: boolean;
  token: string | null;
  fiscalYears: any[];
  subsidiaries: any[];
  budgets?: any[];
  onOpenBudgets?: () => void;
  zakatFyId: string;
  setZakatFyId: React.Dispatch<React.SetStateAction<string>>;
  zakatAdvSubId: string;
  setZakatAdvSubId: React.Dispatch<React.SetStateAction<string>>;
  zakatAdvAmount: string;
  setZakatAdvAmount: React.Dispatch<React.SetStateAction<string>>;
  zakatAdvDate: string;
  setZakatAdvDate: React.Dispatch<React.SetStateAction<string>>;
  clearMessages: () => void;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  zakatList: any[];
  setZakatList: React.Dispatch<React.SetStateAction<any[]>>;
  selectedZakatCard: any | null;
  setSelectedZakatCard: React.Dispatch<React.SetStateAction<any | null>>;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

function formatRatePercentFallback(rawRate: unknown): string {
  if (rawRate === null || rawRate === undefined || rawRate === "") return "";
  const num = Number(rawRate);
  if (!Number.isFinite(num) || num <= 0) return "";
  const pct = Number((num * 100).toFixed(6));
  return `${pct}%`;
}

function getLatestNonSupersededRows(rows: any[]): any[] {
  const byKey = new Map<string, any>();
  for (const row of rows) {
    if (row.status === "superseded") continue;
    const key = `${row.fiscal_year ?? ""}::${row.person_id ?? row.person_name ?? row.id}`;
    const existing = byKey.get(key);
    if (!existing || Number(row.version || 0) > Number(existing.version || 0)) {
      byKey.set(key, row);
    }
  }
  return Array.from(byKey.values());
}

const BUDGET_STATUS_LABELS: Record<
  string,
  { label: string; css: string; tone: "success" | "info" | "warning" }
> = {
  approved: { label: "معتمدة", css: "badge-approved", tone: "success" },
  submitted: { label: "مقدَّمة (بانتظار الاعتماد)", css: "badge-submitted", tone: "warning" },
  draft: { label: "مسودة", css: "badge-draft", tone: "info" },
  missing: { label: "غير منشأة", css: "badge-incomplete", tone: "warning" },
};

export const ZakatScreen: React.FC<ZakatScreenProps> = ({
  guard,
  isAdmin,
  token,
  fiscalYears,
  subsidiaries,
  budgets = [],
  onOpenBudgets,
  zakatFyId,
  setZakatFyId,
  zakatAdvSubId,
  setZakatAdvSubId,
  zakatAdvAmount,
  setZakatAdvAmount,
  zakatAdvDate,
  setZakatAdvDate,
  clearMessages,
  setSuccessMsg,
  setErrorMsg,
  zakatList,
  setZakatList,
  selectedZakatCard,
  setSelectedZakatCard,
  loading = false,
  error = null,
  onRetry,
}) => {
  const noFiscalYears = fiscalYears.length === 0;
  const [zakatArchiveWarning, setZakatArchiveWarning] = React.useState("");
  const [zakatAdvances, setZakatAdvances] = React.useState<any[]>([]);
  const [advAmountErr, setAdvAmountErr] = React.useState("");
  const [readiness, setReadiness] = React.useState<ZakatReadinessData | null>(null);
  const [readinessLoading, setReadinessLoading] = React.useState(false);
  const [readinessError, setReadinessError] = React.useState<string | null>(null);
  const [nisabInput, setNisabInput] = React.useState("");
  const [nisabErr, setNisabErr] = React.useState("");
  const [showAllYears, setShowAllYears] = React.useState(false);
  const [showApproveConfirm, setShowApproveConfirm] = React.useState(false);
  const readinessSeqRef = React.useRef(0);

  const selectedFy = fiscalYears.find((fy) => String(fy.id) === zakatFyId);

  const loadAdvances = React.useCallback(async () => {
    if (!token) return;
    try {
      const rows = await apiFetch<any[]>("/api/zakat/advances/", {}, token);
      if (Array.isArray(rows)) setZakatAdvances(rows);
    } catch {
      // Optional log fetch failure does not block main zakat screen
    }
  }, [token]);

  const loadReadiness = React.useCallback(
    async (signal?: AbortSignal) => {
      const seq = ++readinessSeqRef.current;
      const requestedFyId = zakatFyId;
      if (!token || !requestedFyId) {
        setReadiness(null);
        setReadinessLoading(false);
        setReadinessError(null);
        setNisabInput("");
        setNisabErr("");
        return;
      }
      setReadinessLoading(true);
      setReadinessError(null);
      try {
        const data = await apiFetch<any>(
          `/api/zakat/readiness/?fiscal_year_id=${encodeURIComponent(requestedFyId)}`,
          signal ? { signal } : {},
          token
        );
        if (signal?.aborted || seq !== readinessSeqRef.current) return;
        if (
          data &&
          !Array.isArray(data) &&
          data.fiscal_year &&
          String(data.fiscal_year.id) === String(requestedFyId)
        ) {
          setReadiness(data as ZakatReadinessData);
          setNisabInput(data.nisab?.value ?? "");
          setNisabErr("");
        } else {
          setReadiness(null);
          setNisabInput("");
        }
        setReadinessError(null);
      } catch (err: any) {
        if (signal?.aborted || seq !== readinessSeqRef.current) return;
        setReadiness(null);
        setNisabInput("");
        setReadinessError(err?.message || "تعذر تحميل حالة جاهزية الزكاة لهذه السنة.");
      } finally {
        if (!signal?.aborted && seq === readinessSeqRef.current) {
          setReadinessLoading(false);
        }
      }
    },
    [token, zakatFyId]
  );

  React.useEffect(() => {
    void loadAdvances();
  }, [loadAdvances]);

  React.useEffect(() => {
    const controller = new AbortController();
    setReadiness(null);
    setNisabInput("");
    setNisabErr("");
    void loadReadiness(controller.signal);
    return () => controller.abort();
  }, [loadReadiness]);

  const latestAllRows = React.useMemo(() => getLatestNonSupersededRows(zakatList), [zakatList]);
  const latestRowsForFy = React.useMemo(
    () =>
      selectedFy ? latestAllRows.filter((z) => z.fiscal_year === selectedFy.label) : [],
    [latestAllRows, selectedFy]
  );

  // Keep selectedZakatCard aligned with selected fiscal year unless inspecting all years
  React.useEffect(() => {
    if (!selectedFy || showAllYears) return;
    if (latestRowsForFy.length === 0) {
      if (selectedZakatCard && selectedZakatCard.fiscal_year !== selectedFy.label) {
        setSelectedZakatCard(null);
      }
      return;
    }
    const stillValid =
      selectedZakatCard &&
      latestRowsForFy.some((r) => r.id === selectedZakatCard.id);
    if (!stillValid) {
      setSelectedZakatCard(latestRowsForFy[0]);
    }
  }, [selectedFy, showAllYears, latestRowsForFy, selectedZakatCard, setSelectedZakatCard]);

  const activeReadiness =
    readiness && String(readiness.fiscal_year.id) === String(zakatFyId) ? readiness : null;

  // Fallback readiness metrics when readiness API is absent in minimal mocks
  const fallbackFyBudgets = selectedFy
    ? budgets.filter((b) => b.fiscal_year === selectedFy.label && b.status !== "superseded")
    : [];
  const fallbackActiveSubs = subsidiaries.filter((s) => s.is_active !== false);
  const approvedBudgetsCount = activeReadiness
    ? activeReadiness.approved_budgets_count
    : fallbackFyBudgets.filter((b) => b.status === "approved").length;
  const requiredBudgetsCount = activeReadiness
    ? activeReadiness.required_budgets_count
    : fallbackActiveSubs.length || fallbackFyBudgets.length;
  const allBudgetsApproved = activeReadiness
    ? activeReadiness.all_budgets_approved
    : requiredBudgetsCount > 0 && approvedBudgetsCount >= requiredBudgetsCount;

  const subsidiariesList: ZakatReadinessSubsidiary[] = activeReadiness
    ? activeReadiness.subsidiaries
    : fallbackActiveSubs.map((sub) => {
        const subBudget = fallbackFyBudgets.find(
          (b) => b.subsidiary_id === sub.id || b.subsidiary_name === sub.name
        );
        return {
          id: sub.id,
          name: sub.name,
          budget_id: subBudget?.id ?? null,
          budget_status: subBudget?.status ?? "missing",
        };
      });

  const latestStatus: "not_calculated" | "draft_incomplete" | "draft" | "approved" = activeReadiness
    ? activeReadiness.latest_status
    : latestRowsForFy.length === 0
      ? "not_calculated"
      : latestRowsForFy.some((z) => z.status === "draft_incomplete")
        ? "draft_incomplete"
        : latestRowsForFy.every((z) => z.status === "approved")
          ? "approved"
          : "draft";

  const activeRatePercent =
    activeReadiness?.zakat_rate?.percent || formatRatePercentFallback(latestRowsForFy[0]?.rate);
  const activeNisabValue = activeReadiness?.nisab?.value ?? latestRowsForFy[0]?.nisab ?? null;
  const isNisabSet = activeReadiness ? activeReadiness.nisab.is_set : Boolean(activeNisabValue);
  const missingRequirements = activeReadiness?.missing_requirements ?? [];

  const isYearApproved = latestStatus === "approved";

  const calcReasons = noFiscalYears
    ? ["لا توجد سنة تجارية معرّفة؛ أنشئها من «الاستيراد والترحيل»."]
    : !zakatFyId
      ? ["اختر السنة التجارية."]
      : isYearApproved
        ? ["زكاة هذه السنة معتمدة بالفعل."]
        : [];

  const canApprove =
    !noFiscalYears &&
    Boolean(zakatFyId) &&
    (activeReadiness
      ? activeReadiness.can_approve
      : latestRowsForFy.length > 0 && latestStatus === "draft");

  const approveReasons = [
    ...(noFiscalYears
      ? ["لا توجد سنة تجارية معرّفة؛ أنشئها من «الاستيراد والترحيل»."]
      : !zakatFyId
        ? ["اختر السنة التجارية."]
        : []),
    ...(!noFiscalYears && zakatFyId && latestStatus === "not_calculated"
      ? ["لا توجد حسابات زكاة لهذه السنة؛ احسب الزكاة أولاً في الخطوة 2."]
      : []),
    ...(!noFiscalYears && zakatFyId && isYearApproved
      ? ["زكاة هذه السنة معتمدة بالفعل."]
      : []),
    ...(!noFiscalYears && zakatFyId && latestStatus === "draft_incomplete"
      ? missingRequirements.length > 0
        ? [
            ...missingRequirements,
            "أكمل النواقص أعلاه (مسودة غير مكتملة) ثم أعد حساب الزكاة قبل الاعتماد.",
          ]
        : ["أكمل النصاب واعتماد ميزانيات الفرعيات (مسودة غير مكتملة) ثم أعد حساب الزكاة قبل الاعتماد."]
      : []),
    ...(!noFiscalYears && zakatFyId && latestStatus === "draft" && !canApprove
      ? missingRequirements.length > 0
        ? missingRequirements
        : ["أعد حساب الزكاة لتحديث المسودة قبل الاعتماد."]
      : []),
  ];

  // Fallback group summary computed from latestRowsForFy if readiness is unavailable
  const groupSummary = React.useMemo(() => {
    if (activeReadiness && activeReadiness.group_summary.total_partners_count > 0) {
      return activeReadiness.group_summary;
    }
    if (latestRowsForFy.length === 0) return null;
    const totalOwn = latestRowsForFy.reduce((acc, r) => acc + Number(r.own_funds || 0), 0);
    const totalPosOwn = latestRowsForFy.reduce(
      (acc, r) => acc + Math.max(0, Number(r.own_funds || 0)),
      0
    );
    const totalNonZakat = latestRowsForFy.reduce(
      (acc, r) => acc + Number(r.non_zakat_share || 0),
      0
    );
    const groupBase = Math.max(0, totalPosOwn - totalNonZakat);
    const ratioPct = totalPosOwn > 0 ? ((groupBase * 100) / totalPosOwn).toFixed(2) : "0.00";
    return {
      total_own_funds: totalOwn.toFixed(2),
      group_investments: "0.00",
      group_rent_advances: "0.00",
      group_non_zakat_total: totalNonZakat.toFixed(2),
      group_zakat_base: groupBase.toFixed(2),
      zakatable_ratio_pct: ratioPct,
      total_due: latestRowsForFy.reduce((acc, r) => acc + Number(r.due || 0), 0).toFixed(2),
      total_advances: latestRowsForFy
        .reduce((acc, r) => acc + Number(r.advances_share || 0), 0)
        .toFixed(2),
      total_remaining: latestRowsForFy
        .reduce((acc, r) => acc + Number(r.remaining || 0), 0)
        .toFixed(2),
      total_carried_out: latestRowsForFy
        .reduce((acc, r) => acc + Number(r.carried_out || 0), 0)
        .toFixed(2),
      eligible_partners_count: latestRowsForFy.filter((r) => Number(r.due || 0) > 0).length,
      total_partners_count: latestRowsForFy.length,
    };
  }, [activeReadiness, latestRowsForFy]);

  const nisabSaveReasons = [
    ...calcReasons,
    ...(!isYearApproved && (!nisabInput.trim() || Number(nisabInput) <= 0)
      ? ["أدخل قيمة موجبة لنصاب الزكاة."]
      : []),
    ...(nisabErr ? [nisabErr] : []),
  ];

  const selectedAdvSub = subsidiaries.find((s) => String(s.id) === zakatAdvSubId);
  const isAdvSubArchived = selectedAdvSub?.is_active === false;
  const advAmountNum = Number(zakatAdvAmount || 0);
  const advanceReasons = [
    ...(advAmountNum > 0 ? [] : ["أدخل مبلغ تسبيق أكبر من الصفر."]),
    ...(zakatAdvDate ? [] : ["أدخل تاريخ الدفع."]),
    ...(isAdvSubArchived ? ["الشركة مؤرشفة — ألغِ الأرشفة أولاً."] : []),
  ];

  const tableRows = showAllYears ? latestAllRows : latestRowsForFy;
  const visibleAdvances = showAllYears || !selectedFy
    ? zakatAdvances
    : zakatAdvances.filter((adv) => String(adv.fiscal_year) === String(selectedFy.label));

  const handleSaveNisab = () =>
    guard.run("zakat-save-nisab", async () => {
      clearMessages();
      try {
        const effectiveFrom =
          activeReadiness?.nisab?.suggested_effective_from ||
          selectedFy?.start_date ||
          `${selectedFy?.label || new Date().getFullYear()}-01-01`;
        await apiFetch(
          "/api/settings/",
          {
            method: "POST",
            body: JSON.stringify({
              key: "nisab",
              value: nisabInput.trim(),
              effective_from: effectiveFrom,
              reason: `تحديد نصاب الزكاة لسنة ${selectedFy?.label || ""}`.trim(),
            }),
          },
          token
        );
        setSuccessMsg(`تم حفظ نصاب الزكاة لسنة ${selectedFy?.label || ""}.`);
        await loadReadiness();
      } catch (err: any) {
        setErrorMsg(err.message);
      }
    });

  const handleCalculateZakat = () =>
    guard.run("zakat-calculate", async () => {
      clearMessages();
      try {
        setZakatArchiveWarning("");
        const calcResp = await apiFetch<any>(
          "/api/zakat/",
          {
            method: "POST",
            body: JSON.stringify({ fiscal_year_id: Number(zakatFyId) }),
          },
          token
        );
        setSuccessMsg("تم حساب الزكاة للسنة المحددة.");
        if (calcResp?.warning) setZakatArchiveWarning(calcResp.warning);
        const updated = await apiFetch<any[]>("/api/zakat/", {}, token);
        setZakatList(updated);
        const updatedForFy = selectedFy
          ? getLatestNonSupersededRows(updated).filter((z) => z.fiscal_year === selectedFy.label)
          : getLatestNonSupersededRows(updated);
        if (updatedForFy.length > 0) setSelectedZakatCard(updatedForFy[0]);
        await loadReadiness();
      } catch (err: any) {
        setErrorMsg(err.message);
      }
    });

  const handleApproveZakat = () =>
    guard.run("zakat-approve", async () => {
      clearMessages();
      try {
        await apiFetch(
          "/api/zakat/approve/",
          {
            method: "POST",
            body: JSON.stringify({ fiscal_year_id: Number(zakatFyId) }),
          },
          token
        );
        setSuccessMsg("تم اعتماد حساب الزكاة وتسوية التسبيقات.");
        setShowApproveConfirm(false);
        const updated = await apiFetch<any[]>("/api/zakat/", {}, token);
        setZakatList(updated);
        const updatedForFy = selectedFy
          ? getLatestNonSupersededRows(updated).filter((z) => z.fiscal_year === selectedFy.label)
          : getLatestNonSupersededRows(updated);
        if (updatedForFy.length > 0) setSelectedZakatCard(updatedForFy[0]);
        await loadReadiness();
      } catch (err: any) {
        setErrorMsg(err.message);
      }
    });

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">وحدة الزكاة</h1>
          <p className="page-subtitle">
            مسار موحّد لحساب واعتماد الزكاة السنوية للشركاء (الجاهزية والنصاب ← الحساب والمراجعة ← الاعتماد)
          </p>
        </div>
      </div>

      {/* Readiness Bar + Fiscal Year Selector */}
      <div className="panel" role="region" aria-label="شريط جاهزية الزكاة">
        <div className="zakat-readiness-bar">
          <div className="zakat-readiness-main">
            <div className="form-field zakat-fy-field">
              <label htmlFor="zakat-fy">السنة التجارية</label>
              <select
                id="zakat-fy"
                value={zakatFyId}
                onChange={(e) => setZakatFyId(e.target.value)}
              >
                {fiscalYears.map((fy) => (
                  <option key={fy.id} value={fy.id}>
                    {fy.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div>
                <strong>
                  جاهزية السنة <LtrBdi>{selectedFy?.label || "—"}</LtrBdi>:
                </strong>{" "}
                <span>
                  الميزانيات المعتمدة:{" "}
                  <LtrBdi>
                    {approvedBudgetsCount} / {requiredBudgetsCount}
                  </LtrBdi>
                </span>
              </div>
              <div className="muted zakat-readiness-sub">
                <span>
                  النصاب:{" "}
                  <strong>
                    {isNisabSet && activeNisabValue ? (
                      <Amount value={activeNisabValue} />
                    ) : (
                      "غير محدد"
                    )}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  نسبة الزكاة:{" "}
                  <strong>
                    {activeRatePercent ? <Pct text={activeRatePercent} /> : "—"}
                  </strong>
                </span>
              </div>
            </div>
          </div>
          <div className="zakat-readiness-badges">
            {latestStatus === "not_calculated" ? (
              <span className="badge badge-draft zakat-badge-with-icon">
                <StatusIcon tone="info" />
                <span>لم تُحسب الزكاة بعد</span>
              </span>
            ) : latestStatus === "draft_incomplete" ? (
              <span className="badge badge-incomplete zakat-badge-with-icon">
                <StatusIcon tone="warning" />
                <span>بانتظار اكتمال الميزانيات والنصاب</span>
              </span>
            ) : latestStatus === "approved" ? (
              <span className="badge badge-approved zakat-badge-with-icon">
                <StatusIcon tone="success" />
                <span>معتمدة</span>
              </span>
            ) : (
              <span className="badge badge-submitted zakat-badge-with-icon">
                <StatusIcon tone="info" />
                <span>محسوبة وجاهزة للاعتماد</span>
              </span>
            )}
          </div>
        </div>
        {readinessError && (
          <div className="alert-error zakat-alert-row" role="alert">
            <span className="zakat-alert-flex">
              <StatusIcon tone="error" />
              <span>{readinessError}</span>
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-small"
              onClick={() => void loadReadiness()}
            >
              إعادة المحاولة
            </button>
          </div>
        )}
      </div>

      {/* Shariah Alert with Dynamic Rate & Simplified Formula */}
      <div className="alert-info zakat-alert-flex" role="note">
        <StatusIcon tone="info" />
        <div>
          <strong>تنبيه شرعي:</strong> تُحسب الزكاة{" "}
          {activeRatePercent ? (
            <>
              بنسبة <strong><Pct text={activeRatePercent} /></strong>
            </>
          ) : (
            "وفق النسبة المعتمدة في الإعدادات"
          )}{" "}
          على صافي وعاء كل شريك إذا بلغ النصاب الشرعي. ويمكن اختصار وعاء الشريك كالتالي:{" "}
          <strong>وعاء الشريك = أمواله الخاصة × نسبة الجزء الزكوي في المجموعة</strong> (بعد خصم
          الاستثمارات الصافية وتسبيقات الإيجار)، وتُسوى التسبيقات والفوائض المرحّلة تلقائياً عند
          الاعتماد.
        </div>
      </div>

      {/* Step 1: Readiness Checklist & Inline Nisab */}
      <div className="panel">
        <h2 className="profits-panel-heading">
          1. التحقق من الجاهزية وإدخال النصاب لسنة <LtrBdi>{selectedFy?.label || "—"}</LtrBdi>
        </h2>

        {missingRequirements.length > 0 && (
          <div className="alert-warning zakat-alert-block" role="status">
            <div className="zakat-alert-head">
              <StatusIcon tone="warning" />
              <strong>شروط مطلوبة قبل الاعتماد:</strong>
            </div>
            <ul className="zakat-alert-list">
              {missingRequirements.map((req, idx) => (
                <li key={idx}>{req}</li>
              ))}
            </ul>
          </div>
        )}

        {/* Per-subsidiary budgets checklist */}
        <div className="zakat-checklist-section">
          <div className="zakat-checklist-head">
            <strong>
              حالة ميزانيات الشركات الفرعية (
              <LtrBdi>
                {approvedBudgetsCount} / {requiredBudgetsCount}
              </LtrBdi>
              ):
            </strong>
            {!allBudgetsApproved && onOpenBudgets && (
              <button
                type="button"
                className="btn btn-secondary btn-small"
                onClick={onOpenBudgets}
              >
                الانتقال إلى الميزانيات
              </button>
            )}
          </div>
          {subsidiariesList.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              لا توجد شركات فرعية نشطة مسجلة لهذه السنة.
            </p>
          ) : (
            <div className="zakat-sub-chips">
              {subsidiariesList.map((sub) => {
                const badgeInfo = BUDGET_STATUS_LABELS[sub.budget_status] ?? {
                  label: sub.budget_status,
                  css: "badge-draft",
                  tone: "info" as const,
                };
                return (
                  <div key={sub.id} className="card zakat-sub-chip">
                    <span>{sub.name}</span>
                    <span className={`badge ${badgeInfo.css} zakat-badge-with-icon`}>
                      <StatusIcon tone={badgeInfo.tone} />
                      <span>{badgeInfo.label}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Inline Nisab entry for admin */}
        {isAdmin && (
          <div className="zakat-nisab-section">
            <div className="form-row zakat-nisab-row">
              <div className="form-field">
                <label htmlFor="zakat-nisab-input">
                  نصاب الزكاة لسنة <LtrBdi>{selectedFy?.label || "—"}</LtrBdi> (د.ج)
                </label>
                <BudgetAmountInput
                  id="zakat-nisab-input"
                  ariaLabel="نصاب الزكاة للسنة"
                  value={nisabInput}
                  disabled={isYearApproved || Boolean(readinessError) || guard.isBusy("zakat-save-nisab")}
                  error={nisabErr}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setNisabErr(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setNisabInput(canonical);
                      setNisabErr("قيمة النصاب يجب أن تكون أكبر من الصفر.");
                      return;
                    }
                    setNisabInput(canonical);
                    setNisabErr("");
                  }}
                />
                {nisabErr && (
                  <div className="field-error zakat-field-error" role="alert">
                    <StatusIcon tone="error" />
                    <span>{nisabErr}</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={Boolean(readinessError) || nisabSaveReasons.length > 0 || guard.isBusy("zakat-save-nisab")}
                aria-describedby="zakat-nisab-reason"
                onClick={handleSaveNisab}
              >
                حفظ النصاب
              </button>
            </div>
            <SubmitReason id="zakat-nisab-reason" reasons={nisabSaveReasons} />
            {activeReadiness?.nisab?.is_set && activeReadiness.nisab.effective_from && (
              <div className="muted zakat-nisab-meta">
                النصاب الساري حالياً: <Amount value={activeReadiness.nisab.value || 0} /> (الإصدار{" "}
                <LtrBdi>{activeReadiness.nisab.version}</LtrBdi> · بتاريخ سريان{" "}
                <LtrBdi>{formatDate(activeReadiness.nisab.effective_from)}</LtrBdi>)
              </div>
            )}
          </div>
        )}
      </div>

      {/* Step 2: Calculate & Review Simplified Group Formula */}
      <div className="panel">
        <div className="zakat-panel-head">
          <h2 className="profits-panel-heading">2. حساب الزكاة ومراجعة ملخص المجموعة</h2>
          {isAdmin && (
            <button
              type="button"
              className="btn"
              disabled={Boolean(readinessError) || calcReasons.length > 0 || guard.isBusy("zakat-calculate")}
              aria-describedby="zakat-calc-reason"
              onClick={handleCalculateZakat}
            >
              حساب الزكاة
            </button>
          )}
        </div>
        {isAdmin && <SubmitReason id="zakat-calc-reason" reasons={calcReasons} />}
        {zakatArchiveWarning && (
          <div className="alert-warning zakat-alert-flex zakat-archive-warn" role="status">
            <StatusIcon tone="warning" />
            <span>{zakatArchiveWarning}</span>
          </div>
        )}

        {groupSummary && (
          <div className="zakat-group-wrap">
            <div className="zakat-group-grid">
              <div className="card">
                <div className="card-title">إجمالي أموال المجموعة الخاصة</div>
                <div className="card-value">
                  <Amount value={groupSummary.total_own_funds} />
                </div>
              </div>
              <div className="card">
                <div className="card-title">إجمالي غير الزكوية (استثمارات + تسبيق كراء)</div>
                <div className="card-value zakat-deduction-val">
                  <Amount value={groupSummary.group_non_zakat_total} />
                </div>
              </div>
              <div className="card card-derived">
                <div className="card-title">الوعاء الزكوي الإجمالي للمجموعة</div>
                <div className="card-value">
                  <Amount value={groupSummary.group_zakat_base} />
                </div>
              </div>
              <div className="card card-derived">
                <div className="card-title">نسبة الجزء الزكوي في المجموعة</div>
                <div className="card-value">
                  <Pct text={`${groupSummary.zakatable_ratio_pct}%`} />
                </div>
                <div className="muted zakat-ratio-hint">
                  وعاء كل شريك = أمواله الخاصة ×{" "}
                  <Pct text={`${groupSummary.zakatable_ratio_pct}%`} />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Step 3: Final Approval with Impact Summary (Admin) */}
      {isAdmin && (
        <div className="panel">
          <h2 className="profits-panel-heading">3. الاعتماد النهائي وتسوية التسبيقات</h2>
          {canApprove && groupSummary && (
            <div className="zakat-impact-wrap">
              <ImpactSummary
                summaryText={`سيُعتمد حساب زكاة سنة ${selectedFy?.label || "—"} لعدد ${
                  groupSummary.total_partners_count
                } شريك (${groupSummary.eligible_partners_count} بلغوا النصاب)، بإجمالي زكاة مستحقة ${formatDzd(
                  groupSummary.total_due
                )}، وتسوية تسبيقات بقيمة ${formatDzd(
                  groupSummary.total_advances
                )}، وترحيل فائض ${formatDzd(groupSummary.total_carried_out)} للسنة القادمة.`}
              />
            </div>
          )}
          <div className="form-row">
            <button
              type="button"
              className="btn btn-success zakat-approve-btn"
              disabled={!canApprove || Boolean(readinessError) || guard.isBusy("zakat-approve")}
              aria-describedby="zakat-approve-reason"
              onClick={() => {
                clearMessages();
                setShowApproveConfirm(true);
              }}
            >
              <StatusIcon tone="success" />
              <span>اعتماد الزكاة</span>
            </button>
          </div>
          <SubmitReason id="zakat-approve-reason" reasons={approveReasons} />
          <ConfirmDialog
            open={showApproveConfirm}
            title="تأكيد الاعتماد النهائي للزكاة"
            description={
              groupSummary
                ? `سيُعتمد حساب زكاة سنة ${selectedFy?.label || "—"} لعدد ${groupSummary.total_partners_count} شريك (${groupSummary.eligible_partners_count} بلغوا النصاب)، بإجمالي زكاة مستحقة ${formatDzd(groupSummary.total_due)}، وتُسوى التسبيقات والفوائض المرحّلة نهائياً.`
                : `هل تريد اعتماد حساب زكاة سنة ${selectedFy?.label || "—"} نهائياً وتسوية التسبيقات؟`
            }
            confirmLabel="تأكيد اعتماد الزكاة"
            tone="warning"
            busy={guard.isBusy("zakat-approve")}
            onCancel={() => setShowApproveConfirm(false)}
            onConfirm={handleApproveZakat}
          />
        </div>
      )}

      {/* Partner Zakat Breakdown Card */}
      {selectedZakatCard && (
        <div className="panel">
          <div className="zakat-card-head">
            <h2 className="profits-panel-heading">
              بطاقة حساب الزكاة السنوية — الشريك: {selectedZakatCard.person_name} — السنة:{" "}
              <LtrBdi>{selectedZakatCard.fiscal_year}</LtrBdi>
              {selectedZakatCard.version != null ? (
                <>
                  {" "}
                  (الإصدار <LtrBdi>{selectedZakatCard.version}</LtrBdi>)
                </>
              ) : (
                ""
              )}
            </h2>
            <div className="zakat-readiness-badges">
              <span
                className={`badge zakat-badge-with-icon ${
                  selectedZakatCard.status === "draft_incomplete"
                    ? "badge-incomplete"
                    : Number(selectedZakatCard.due || 0) > 0
                      ? "badge-approved"
                      : "badge-submitted"
                }`}
              >
                <StatusIcon
                  tone={
                    selectedZakatCard.status === "draft_incomplete"
                      ? "warning"
                      : Number(selectedZakatCard.due || 0) > 0
                        ? "success"
                        : "info"
                  }
                />
                <span>
                  {selectedZakatCard.status === "draft_incomplete"
                    ? "بانتظار اكتمال الميزانيات والنصاب"
                    : Number(selectedZakatCard.due || 0) > 0
                      ? "بلغ النصاب الشرعي"
                      : "دون النصاب"}
                </span>
              </span>
              <StatusBadge status={selectedZakatCard.status} />
            </div>
          </div>

          <div className="zakat-breakdown-grid">
            <div className="zakat-breakdown-col">
              <div className="card">
                <div className="card-title">
                  1. الأموال الخاصة للشريك (رأس المال + حصة النتيجة)
                </div>
                <div className="card-value">
                  <Amount value={selectedZakatCard.own_funds} />
                </div>
                {selectedZakatCard.capital_end_of_year != null && (
                  <div className="muted zakat-own-hint">
                    رأس المال آخر السنة: <Amount value={selectedZakatCard.capital_end_of_year} /> +
                    حصة النتيجة: <Amount value={selectedZakatCard.result_share ?? 0} />
                  </div>
                )}
              </div>
              <div className="card">
                <div className="card-title">
                  2. يُخصم: الحصة التناسبية من الأموال غير الزكوية (الاستثمارات الصافية + تسبيق
                  الكراء)
                </div>
                <div className="card-value zakat-deduction-val">
                  <Amount value={-Number(selectedZakatCard.non_zakat_share || 0)} />
                </div>
              </div>
              <div className="card card-derived">
                <div className="card-title">
                  🔒 صافي وعاء الزكاة للشريك (النصاب المرجعي:{" "}
                  {selectedZakatCard.nisab ? (
                    <Amount value={selectedZakatCard.nisab} />
                  ) : (
                    "غير محدد"
                  )}
                  )
                </div>
                <div className="card-value">
                  <Amount value={selectedZakatCard.base} />
                </div>
              </div>
            </div>

            <div className="zakat-breakdown-col">
              <div className="card">
                <div className="card-title">إجمالي الزكاة المستحقة</div>
                <div className="card-value">
                  <Amount value={selectedZakatCard.due} />
                </div>
              </div>
              <div className="card">
                <div className="card-title">
                  يُخصم: نصيب الشريك من تسبيقات الزكاة والرصيد المرحّل
                </div>
                <div className="card-value">
                  <Amount
                    value={
                      Number(selectedZakatCard.advances_share || 0) +
                      Number(selectedZakatCard.carried_in || 0)
                    }
                  />
                </div>
              </div>
              <div className="card zakat-remaining-card">
                <div className="card-title">
                  صافي الزكاة المتبقية على الشريك (أو الفائض المرحّل:{" "}
                  <Amount value={selectedZakatCard.carried_out} />)
                </div>
                <div className="card-value">
                  <Amount value={selectedZakatCard.remaining} />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Partner Calculations Table */}
      <div className="panel zakat-table-panel">
        <div className="zakat-panel-head">
          <h2 className="profits-panel-heading">
            سجل حسابات الزكاة للشركاء (انقر على أي سطر لعرض بطاقة تفصيل الوعاء)
          </h2>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setShowAllYears((prev) => !prev)}
          >
            {showAllYears
              ? `عرض سنة ${selectedFy?.label || "المحددة"} فقط`
              : "عرض كل السنوات"}
          </button>
        </div>
        <DataTable
          caption="سجلات الزكاة"
          colSpan={10}
          loading={loading || (readinessLoading && tableRows.length === 0)}
          error={error}
          onRetry={onRetry}
          isEmpty={tableRows.length === 0}
          emptyMessage="لا توجد حسابات زكاة لهذه السنة بعد."
          head={
            <>
              <th>الشريك</th>
              <th>السنة</th>
              <th>الحالة</th>
              <th>الأموال الخاصة</th>
              <th>غير الزكوية</th>
              <th>وعاء الزكاة</th>
              <th>الزكاة المستحقة</th>
              <th>التسبيقات والمرحل سابقاً</th>
              <th>المتبقي (للعرض)</th>
              <th>المرحَّل</th>
            </>
          }
        >
          {tableRows.map((z) => {
            const isSelected = selectedZakatCard?.id === z.id;
            return (
              <tr
                key={z.id}
                className={isSelected ? "zakat-row-selected" : undefined}
                style={{ cursor: "pointer" }}
                onClick={() => setSelectedZakatCard(z)}
              >
                <td data-label="الشريك">
                  <button
                    type="button"
                    className="row-select-btn"
                    aria-pressed={isSelected}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedZakatCard(z);
                    }}
                  >
                    {z.person_name}
                  </button>
                </td>
                <td data-label="السنة">
                  <LtrBdi>{z.fiscal_year}</LtrBdi>
                </td>
                <td data-label="الحالة">
                  <StatusBadge status={z.status} />
                </td>
                <td data-label="الأموال الخاصة">
                  <Amount value={z.own_funds} />
                </td>
                <td data-label="غير الزكوية">
                  <Amount value={z.non_zakat_share} />
                </td>
                <td data-label="وعاء الزكاة">
                  <Amount value={z.base} />
                </td>
                <td data-label="الزكاة المستحقة">
                  <Amount value={z.due} />
                </td>
                <td data-label="التسبيقات">
                  <Amount
                    value={Number(z.advances_share || 0) + Number(z.carried_in || 0)}
                  />
                </td>
                <td data-label="المتبقي">
                  <Amount value={z.remaining} />
                </td>
                <td data-label="المرحَّل">
                  <Amount value={z.carried_out} />
                </td>
              </tr>
            );
          })}
        </DataTable>
      </div>

      {/* Independent Section: Mid-year Zakat Advances */}
      <div className="panel zakat-advances-panel">
        <h2 className="profits-panel-heading">تسبيقات الزكاة خلال السنة</h2>
        {isAdmin && (
          <div className="zakat-adv-form">
            <div className="zakat-adv-grid">
              <div className="form-field">
                <label htmlFor="z-adv-sub">الشركة الفرعية الدافعة لتسبيق الزكاة</label>
                <select
                  id="z-adv-sub"
                  value={zakatAdvSubId}
                  onChange={(e) => setZakatAdvSubId(e.target.value)}
                >
                  {subsidiaries.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field">
                <label htmlFor="z-adv-amt">مبلغ تسبيق الزكاة (د.ج)</label>
                <BudgetAmountInput
                  id="z-adv-amt"
                  ariaLabel="مبلغ تسبيق الزكاة"
                  value={zakatAdvAmount}
                  error={advAmountErr}
                  onChangeCanonical={(canonical, parseErr) => {
                    if (parseErr) {
                      setAdvAmountErr(parseErr);
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setZakatAdvAmount(canonical);
                      setAdvAmountErr("قيمة المبلغ لا يجوز أن تكون سالبة.");
                      return;
                    }
                    setZakatAdvAmount(canonical);
                    setAdvAmountErr("");
                  }}
                />
                {advAmountErr && (
                  <div className="field-error zakat-field-error" role="alert">
                    <StatusIcon tone="error" />
                    <span>{advAmountErr}</span>
                  </div>
                )}
              </div>
              <DateField
                id="z-adv-date"
                label="تاريخ الدفع"
                value={zakatAdvDate}
                onChange={setZakatAdvDate}
              />
              <button
                type="button"
                className="btn btn-secondary zakat-adv-submit"
                disabled={
                  advAmountNum <= 0 ||
                  !zakatAdvDate ||
                  isAdvSubArchived ||
                  Boolean(advAmountErr) ||
                  guard.isBusy("zakat-advance")
                }
                aria-describedby="zakat-advance-reason"
                onClick={() =>
                  guard.run("zakat-advance", async () => {
                    clearMessages();
                    try {
                      await apiFetch(
                        "/api/zakat/advances/",
                        {
                          method: "POST",
                          body: JSON.stringify({
                            fiscal_year_id: Number(zakatFyId),
                            payer_subsidiary_id: Number(zakatAdvSubId),
                            amount: zakatAdvAmount,
                            paid_on: zakatAdvDate,
                          }),
                        },
                        token
                      );
                      setSuccessMsg("تم تسجيل تسبيق الزكاة وتحديث بند تسبيقات الزكاة.");
                      setZakatAdvAmount("");
                      setZakatAdvDate("");
                      const updated = await apiFetch<any[]>("/api/zakat/", {}, token);
                      setZakatList(updated);
                      const updatedLatest = getLatestNonSupersededRows(updated);
                      const updatedForFy = selectedFy
                        ? updatedLatest.filter((z) => z.fiscal_year === selectedFy.label)
                        : updatedLatest;
                      if (updatedForFy.length > 0) setSelectedZakatCard(updatedForFy[0]);
                      else if (updatedLatest.length > 0) setSelectedZakatCard(updatedLatest[0]);
                      await Promise.all([loadAdvances(), loadReadiness()]);
                    } catch (err: any) {
                      setErrorMsg(err.message);
                    }
                  })
                }
              >
                تسجيل تسبيق زكاة
              </button>
            </div>
            <SubmitReason id="zakat-advance-reason" reasons={advanceReasons} />
          </div>
        )}

        <DataTable
          caption="تسبيقات الزكاة"
          colSpan={4}
          isEmpty={visibleAdvances.length === 0}
          emptyMessage="لا توجد تسبيقات زكاة مسجلة لهذه السنة بعد."
          head={
            <>
              <th>الشركة الدافعة</th>
              <th>السنة التجارية</th>
              <th>المبلغ</th>
              <th>تاريخ الدفع</th>
            </>
          }
        >
          {visibleAdvances.map((adv) => (
            <tr key={adv.id}>
              <td data-label="الشركة الدافعة">
                <strong>{adv.payer_subsidiary_name}</strong>
              </td>
              <td data-label="السنة التجارية">
                <LtrBdi>{adv.fiscal_year}</LtrBdi>
              </td>
              <td data-label="المبلغ">
                <Amount value={adv.amount} />
              </td>
              <td data-label="تاريخ الدفع">
                <LtrBdi>{formatDate(adv.paid_on)}</LtrBdi>
              </td>
            </tr>
          ))}
        </DataTable>
      </div>
    </div>
  );
};
