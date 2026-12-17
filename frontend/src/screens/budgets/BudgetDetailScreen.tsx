import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  ImpactSummary,
  ReasonDialog,
  StatusBadge,
} from "../../components/SharedComponents";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { DataTable } from "../../components/DataTable";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";
import { Amount, LtrBdi, Pct } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

export interface BudgetDetailScreenProps {
  guard: SubmitGuard;
  selectedBudget: any;
  setSelectedBudget: React.Dispatch<React.SetStateAction<any>>;
  isBusyBudget: boolean;
  setIsBusyBudget: React.Dispatch<React.SetStateAction<boolean>>;
  clearMessages: () => void;
  budgetDraftLines: Record<string, string>;
  setBudgetDraftLines: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  token: string | null;
  openBudgetDetail: (budgetId: number, keepMessages?: boolean) => Promise<void>;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  setDashboard: React.Dispatch<React.SetStateAction<any>>;
  setBudgets: React.Dispatch<React.SetStateAction<any[]>>;
  isAdmin: boolean;
  showCorrectionDialog: boolean;
  setShowCorrectionDialog: React.Dispatch<React.SetStateAction<boolean>>;
  correctionReason: string;
  setCorrectionReason: React.Dispatch<React.SetStateAction<string>>;
  fiscalYears: any[];
  hasUnsavedChanges?: boolean;
  confirmLeaveUnsaved?: () => boolean;
  onGoToDistributionPreview?: () => void;
  allowedSubsidiaryIds?: number[];
}

const BUDGET_GROUP_LABELS: Record<string, string> = {
  investments: "1. الاستثمارات (الأصول الثابتة الصافية)",
  inventories: "2. المخزونات",
  receivables: "3. المستحقات والتسبيقات",
  liquidity: "4. السيولة النقدية والبنكية",
  capital: "1. رؤوس أموال الشركاء",
  debts: "2. الديون والالتزامات",
  result_before_grants: "3. النتيجة قبل خصم المنح",
  grants: "4. المنح المقتطعة",
  net_result: "5. النتيجة الصافية للدورة",
};

function groupBudgetLines(lines: any[]): Array<{ groupCode: string; label: string; items: any[] }> {
  const groups: Array<{ groupCode: string; label: string; items: any[] }> = [];
  const byCode = new Map<string, { groupCode: string; label: string; items: any[] }>();
  for (const line of lines) {
    const code = String(line.group_code || "other");
    let g = byCode.get(code);
    if (!g) {
      g = { groupCode: code, label: BUDGET_GROUP_LABELS[code] || code, items: [] };
      byCode.set(code, g);
      groups.push(g);
    }
    g.items.push(line);
  }
  return groups;
}

export const BudgetDetailScreen: React.FC<BudgetDetailScreenProps> = ({
  guard,
  selectedBudget,
  setSelectedBudget,
  isBusyBudget,
  setIsBusyBudget,
  clearMessages,
  budgetDraftLines,
  setBudgetDraftLines,
  token,
  openBudgetDetail,
  setSuccessMsg,
  setErrorMsg,
  setDashboard,
  setBudgets,
  isAdmin,
  showCorrectionDialog,
  setShowCorrectionDialog,
  correctionReason,
  setCorrectionReason,
  fiscalYears,
  hasUnsavedChanges = false,
  confirmLeaveUnsaved,
  onGoToDistributionPreview,
  allowedSubsidiaryIds,
}) => {
  const [livePreview, setLivePreview] = React.useState<{
    totals: any;
    derived_lines: Record<string, string>;
  } | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = React.useState(false);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [previewRetryTick, setPreviewRetryTick] = React.useState(0);
  const [lineErrors, setLineErrors] = React.useState<Record<string, string>>({});
  const [showReturnDraftDialog, setShowReturnDraftDialog] = React.useState(false);
  const [returnDraftReason, setReturnDraftReason] = React.useState("");
  const [showApproveConfirm, setShowApproveConfirm] = React.useState(false);
  const prevBudgetKeyRef = React.useRef<string>(`${selectedBudget?.id ?? ""}:${selectedBudget?.status ?? ""}`);

  const canEditBudget =
    isAdmin ||
    !allowedSubsidiaryIds ||
    allowedSubsidiaryIds.includes(selectedBudget.subsidiary_id);

  React.useEffect(() => {
    const nextKey = `${selectedBudget?.id ?? ""}:${selectedBudget?.status ?? ""}`;
    if (prevBudgetKeyRef.current === nextKey) return;
    prevBudgetKeyRef.current = nextKey;
    setLivePreview(null);
    setPreviewError(null);
    setLineErrors({});
    setShowReturnDraftDialog(false);
    setReturnDraftReason("");
    setShowApproveConfirm(false);
  }, [selectedBudget?.id, selectedBudget?.status]);

  React.useEffect(() => {
    if (!selectedBudget || selectedBudget.status !== "draft" || !hasUnsavedChanges || !token) {
      if (!hasUnsavedChanges) {
        setLivePreview(null);
        setPreviewError(null);
      }
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const previewLines = (selectedBudget.lines || [])
        .filter((l: any) => !l.is_derived)
        .map((l: any) => {
          const raw = budgetDraftLines[l.code] ?? String(l.amount ?? "0.00");
          return { item_code: l.code, raw };
        })
        .filter((x: { item_code: string; raw: string }) => {
          const trimmed = x.raw.trim();
          return trimmed !== "" && !Number.isNaN(Number(trimmed)) && Number(trimmed) >= 0;
        })
        .map((x: { item_code: string; raw: string }) => ({
          item_code: x.item_code,
          amount: x.raw.trim(),
        }));

      setIsPreviewLoading(true);
      setPreviewError(null);
      try {
        const res = await apiFetch<{
          totals: any;
          derived_lines: Record<string, string>;
        }>(
          `/api/budgets/${selectedBudget.id}/preview/`,
          { method: "POST", body: JSON.stringify({ lines: previewLines }) },
          token
        );
        if (!cancelled) {
          setLivePreview(res);
          setPreviewError(null);
        }
      } catch (err: any) {
        if (!cancelled) {
          setLivePreview(null);
          setPreviewError(
            err?.message || "تعذر تحديث معاينة الميزانية. أعد المحاولة قبل التقديم."
          );
        }
      } finally {
        if (!cancelled) setIsPreviewLoading(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [selectedBudget, budgetDraftLines, hasUnsavedChanges, token, previewRetryTick]);

  const displayedTotals =
    selectedBudget.status === "draft" && livePreview?.totals
      ? livePreview.totals
      : selectedBudget.totals;

  const assetsCents = Math.round(Number(displayedTotals?.total_assets || 0) * 100);
  const liabilitiesSideCents =
    Math.round(Number(displayedTotals?.total_capital || 0) * 100) +
    Math.round(Number(displayedTotals?.total_debts || 0) * 100) +
    Math.round(Number(displayedTotals?.result_before_grants || 0) * 100);
  const balanceDiffCents = assetsCents - liabilitiesSideCents;
  const liabilitiesSideTotal = (liabilitiesSideCents / 100).toFixed(2);
  const balanceDiffText = (balanceDiffCents / 100).toFixed(2);
  const isBalanceReady = !isPreviewLoading && !previewError;
  const isBalanced = isBalanceReady && Math.abs(balanceDiffCents) <= 1;

  const getDisplayedAmount = (line: any): string => {
    if (
      line.is_derived &&
      selectedBudget.status === "draft" &&
      livePreview?.derived_lines &&
      livePreview.derived_lines[line.code] !== undefined
    ) {
      return livePreview.derived_lines[line.code];
    }
    return line.amount;
  };

  const assetGroups = groupBudgetLines(
    (selectedBudget.lines || []).filter((l: any) => l.section === "asset")
  );
  const liabilityGroups = groupBudgetLines(
    (selectedBudget.lines || []).filter((l: any) => l.section === "liability")
  );

  const handleExportBudgetCsv = () => {
    if (typeof URL.createObjectURL !== "function") return;
    const esc = (v: string) => {
      const cleaned = v.replace(/\s+/g, " ").trim();
      return /[",\n\r]/.test(cleaned) ? `"${cleaned.replace(/"/g, '""')}"` : cleaned;
    };
    const header = ["القسم", "المجموعة", "البند", "المصدر", "المبلغ (د.ج)"].map(esc).join(",");
    const rows = (selectedBudget.lines || []).map((l: any) => {
      const sec = l.section === "asset" ? "الأصول" : "الخصوم والنتيجة";
      const grp = BUDGET_GROUP_LABELS[String(l.group_code || "")] || String(l.group_code || "");
      const src = l.is_derived ? "مشتق تلقائياً" : "يدوي";
      const amt = l.is_derived
        ? getDisplayedAmount(l)
        : (budgetDraftLines[l.code] ?? String(l.amount ?? "0.00"));
      return [sec, grp, String(l.name_ar || ""), src, String(amt || "0")].map(esc).join(",");
    });
    const csv = `\uFEFF${[header, ...rows].join("\r\n")}`;
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `budget_${selectedBudget.subsidiary_name}_${selectedBudget.fiscal_year}_v${selectedBudget.version}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const hasAnyLineError = Object.values(lineErrors).some(Boolean);

  const computeGroupTotal = (items: any[]): string => {
    let totalCents = 0;
    for (const line of items) {
      const isLocked = line.is_derived || selectedBudget.status !== "draft" || !canEditBudget;
      const raw = isLocked
        ? getDisplayedAmount(line)
        : (budgetDraftLines[line.code] ?? line.amount);
      const parsed = Number(String(raw ?? "0").trim());
      if (Number.isFinite(parsed)) {
        totalCents += Math.round(parsed * 100);
      }
    }
    return (totalCents / 100).toFixed(2);
  };

  const renderLineRows = (
    groups: Array<{ groupCode: string; label: string; items: any[] }>,
    prefix: string
  ) =>
    groups.map((grp) => {
      const groupTotal = computeGroupTotal(grp.items);
      return (
      <React.Fragment key={`${prefix}-grp-${grp.groupCode}`}>
        <tr className="budget-group-row">
          <td colSpan={2}>
            <strong className="budget-group-title">{grp.label}</strong>
          </td>
          <td>
            <strong
              data-testid={`budget-group-total-${grp.groupCode}`}
              className="budget-group-total cell-nowrap"
            >
              <Amount value={groupTotal} />
            </strong>
          </td>
        </tr>
        {grp.items.map((line: any) => {
          const isLocked = line.is_derived || selectedBudget.status !== "draft" || !canEditBudget;
          const currentVal = isLocked
            ? getDisplayedAmount(line)
            : (budgetDraftLines[line.code] ?? line.amount);
          const fieldError = isLocked ? "" : (lineErrors[line.code] || "");
          const errorId = fieldError ? `budget-line-err-${line.code}` : undefined;
          return (
            <tr
              key={line.code}
              className={line.is_derived ? "budget-derived-row" : undefined}
            >
              <td className="budget-line-name">
                {line.is_derived ? "🔒 " : ""}
                {line.name_ar}
              </td>
              <td>
                <span
                  className={`budget-source-pill ${
                    line.is_derived ? "is-derived" : "is-manual"
                  }`}
                >
                  {line.is_derived ? "بند مشتق تلقائياً 🔒" : "يدوي"}
                </span>
              </td>
              <td>
                <BudgetAmountInput
                  ariaLabel={line.name_ar}
                  ariaDescribedBy={errorId}
                  className="budget-manual-input"
                  disabled={isLocked || isBusyBudget}
                  value={currentVal}
                  error={fieldError}
                  onChangeCanonical={(canonical, parseError) => {
                    if (parseError) {
                      setLineErrors((prev) => ({ ...prev, [line.code]: parseError }));
                      return;
                    }
                    if (canonical.startsWith("-")) {
                      setBudgetDraftLines((prev) => ({
                        ...prev,
                        [line.code]: canonical,
                      }));
                      setLineErrors((prev) => ({
                        ...prev,
                        [line.code]: "قيمة البند لا يجوز أن تكون سالبة.",
                      }));
                      return;
                    }
                    setBudgetDraftLines((prev) => ({
                      ...prev,
                      [line.code]: canonical,
                    }));
                    setLineErrors((prev) => {
                      if (!prev[line.code]) return prev;
                      const next = { ...prev };
                      delete next[line.code];
                      return next;
                    });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      const inputs = Array.from(
                        document.querySelectorAll<HTMLInputElement>(
                          "input.budget-manual-input:not(:disabled)"
                        )
                      );
                      const idx = inputs.indexOf(e.currentTarget);
                      if (idx >= 0 && idx + 1 < inputs.length) {
                        inputs[idx + 1].focus();
                        inputs[idx + 1].select();
                      }
                    }
                  }}
                />
                {fieldError && (
                  <div
                    id={errorId}
                    className="field-error budget-line-error"
                    role="alert"
                  >
                    <StatusIcon tone="error" size={14} />
                    <span>{fieldError}</span>
                  </div>
                )}
              </td>
            </tr>
          );
        })}
      </React.Fragment>
      );
    });

  return (
    <div className="screen-stack budget-detail-screen">
      <div className="budget-top-toolbar">
        <div className="budget-top-toolbar-actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              if (confirmLeaveUnsaved && !confirmLeaveUnsaved()) return;
              setSelectedBudget(null);
            }}
          >
            العودة إلى قائمة الميزانيات
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isPreviewLoading || Boolean(previewError)}
            onClick={handleExportBudgetCsv}
          >
            تصدير جدول الميزانية
          </button>
        </div>
        {hasUnsavedChanges && (
          <span className="badge badge-incomplete effort-status-badge" role="status">
            <StatusIcon tone={previewError ? "error" : "warning"} size={14} />
            <span>
              تغييرات غير محفوظة{" "}
              {isPreviewLoading
                ? "— جارٍ تحديث المعاينة..."
                : previewError
                  ? "— تعذر تحديث المعاينة"
                  : "— معاينة حية"}
            </span>
          </span>
        )}
      </div>

      {previewError && (
        <div className="alert-error alert-with-icon budget-alert-row" role="alert">
          <StatusIcon tone="error" size={18} />
          <div className="alert-with-icon-body">{previewError}</div>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setPreviewRetryTick((t) => t + 1)}
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Header Card of Balance Sheet */}
      <section className="panel budget-header-panel">
        <div className="budget-header-bar">
          <div className="budget-header-title-wrap">
            <h2 className="budget-header-title">
              الميزانية الختامية — {selectedBudget.subsidiary_name} — السنة التجارية:{" "}
              <LtrBdi>{selectedBudget.fiscal_year}</LtrBdi> (الإصدار{" "}
              <LtrBdi>{selectedBudget.version}</LtrBdi>)
            </h2>
            <StatusBadge status={selectedBudget.status} />
          </div>

          <div className="budget-header-actions">
            {isAdmin && selectedBudget.status === "submitted" && (
              <>
                <button
                  type="button"
                  className="btn btn-warning budget-cta-btn"
                  disabled={
                    isBusyBudget ||
                    selectedBudget.subsidiary_is_active === false ||
                    guard.isBusy("budget-return-draft")
                  }
                  onClick={() => {
                    clearMessages();
                    setReturnDraftReason("");
                    setShowReturnDraftDialog(true);
                  }}
                >
                  <StatusIcon tone="warning" size={16} />
                  <span>إعادة للمسودة للتعديل</span>
                </button>
                <button
                  type="button"
                  className="btn btn-success budget-cta-btn"
                  disabled={
                    isBusyBudget ||
                    selectedBudget.subsidiary_is_active === false ||
                    guard.isBusy("budget-approve")
                  }
                  title={
                    selectedBudget.subsidiary_is_active === false
                      ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                      : undefined
                  }
                  onClick={() => {
                    clearMessages();
                    setShowApproveConfirm(true);
                  }}
                >
                  <StatusIcon tone="success" size={16} />
                  <span>
                    {guard.isBusy("budget-approve") ? "جارٍ الاعتماد..." : "اعتماد الميزانية"}
                  </span>
                </button>
              </>
            )}

            {isAdmin && selectedBudget.status === "approved" && onGoToDistributionPreview && (
              <button
                type="button"
                className="btn budget-cta-btn"
                onClick={onGoToDistributionPreview}
              >
                الانتقال إلى معاينة التوزيع
              </button>
            )}

            {isAdmin && selectedBudget.status === "approved" && (
              <button
                type="button"
                className="btn btn-warning budget-cta-btn"
                disabled={isBusyBudget || selectedBudget.subsidiary_is_active === false}
                title={
                  selectedBudget.subsidiary_is_active === false
                    ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                    : undefined
                }
                onClick={() => setShowCorrectionDialog(true)}
              >
                <StatusIcon tone="warning" size={16} />
                <span>إصدار نسخة تصحيحية</span>
              </button>
            )}
          </div>
        </div>

        {selectedBudget.subsidiary_is_active === false && (
          <div className="alert-warning alert-with-icon budget-archived-notice" role="status">
            <StatusIcon tone="warning" size={18} />
            <div className="alert-with-icon-body">
              الشركة مؤرشفة — ألغِ الأرشفة أولاً لتعديل أو تقديم أو اعتماد الميزانية.
            </div>
          </div>
        )}

        {/* S08. شاشة مطابقة الميزانية للـ admin */}
        {selectedBudget.status === "submitted" && (
          <div
            className={`${
              selectedBudget.needs_review ? "alert-warning" : "alert-info"
            } alert-with-icon budget-reconcile-box`}
            role="status"
          >
            <StatusIcon tone={selectedBudget.needs_review ? "warning" : "info"} size={18} />
            <div className="alert-with-icon-body">
              <h3 className="budget-reconcile-title">شاشة مطابقة الميزانية</h3>
              <div className="budget-reconcile-metrics">
                <span>
                  النتيجة قبل خصم المنح لهذه السنة:{" "}
                  <strong>
                    <Amount value={selectedBudget.totals.result_before_grants} />
                  </strong>
                </span>
                <span aria-hidden="true">|</span>
                <span>
                  نتيجة السنة السابقة:{" "}
                  <strong>
                    {selectedBudget.prev_result ? (
                      <Amount value={selectedBudget.prev_result} />
                    ) : (
                      "لا توجد"
                    )}
                  </strong>
                </span>
                {selectedBudget.diff_ratio !== null &&
                  selectedBudget.diff_ratio !== undefined && (
                    <>
                      <span aria-hidden="true">|</span>
                      <span>
                        نسبة الفرق:{" "}
                        <strong>
                          <Pct fraction={selectedBudget.diff_ratio} />
                        </strong>
                      </span>
                    </>
                  )}
              </div>
              {selectedBudget.needs_review && (
                <div className="budget-reconcile-note">
                  تنبيه مراجعة: فرق النتيجة يتجاوز حد المطابقة المعتمد (تنبيه للمراجعة لا
                  يمنع الاعتماد).
                </div>
              )}
            </div>
          </div>
        )}

        {/* Live Equation Summary Cards */}
        <div className="budget-kpi-grid">
          <div className="card budget-kpi-card">
            <div className="card-title">مجموع الأصول</div>
            <div className="card-value cell-nowrap" data-testid="budget-total-assets">
              <Amount value={displayedTotals.total_assets} />
            </div>
          </div>
          <div className="card card-derived budget-kpi-card">
            <div className="card-title">🔒 رؤوس أموال الشركاء</div>
            <div className="card-value cell-nowrap">
              <Amount value={displayedTotals.total_capital} />
            </div>
          </div>
          <div className="card budget-kpi-card">
            <div className="card-title">مجموع الديون</div>
            <div className="card-value cell-nowrap">
              <Amount value={displayedTotals.total_debts} />
            </div>
          </div>
          <div className="card card-derived budget-kpi-card">
            <div className="card-title">🔒 النتيجة قبل خصم المنح</div>
            <div className="card-value cell-nowrap" data-testid="budget-result-before-grants">
              <Amount value={displayedTotals.result_before_grants} />
            </div>
          </div>
          <div className="card card-derived budget-kpi-card">
            <div className="card-title">🔒 النتيجة الصافية للدورة</div>
            <div className="card-value cell-nowrap" data-testid="budget-net-result">
              <Amount value={displayedTotals.net_result} />
            </div>
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={showApproveConfirm}
        title="تأكيد اعتماد الميزانية النهائية"
        description="سيؤدي اعتماد هذه الميزانية إلى تثبيت النتيجة الختامية ومنع تعديلها المباشر، ولن يمكن تعديلها لاحقاً إلا بإصدار نسخة تصحيحية موثقة."
        confirmLabel="تأكيد الاعتماد النهائي"
        tone="warning"
        busy={guard.isBusy("budget-approve") || isBusyBudget}
        onCancel={() => setShowApproveConfirm(false)}
        onConfirm={() =>
          guard.run("budget-approve", async () => {
            clearMessages();
            setIsBusyBudget(true);
            try {
              await apiFetch(
                `/api/budgets/${selectedBudget.id}/approve/`,
                { method: "POST", body: JSON.stringify({}) },
                token
              );
              setShowApproveConfirm(false);
              setSuccessMsg("تم اعتماد الميزانية والنتيجة الختامية بنجاح.");
              await openBudgetDetail(selectedBudget.id, true);
              const [dashboardData, budgetRows] = await Promise.all([
                apiFetch("/api/dashboard/", {}, token),
                apiFetch<any[]>("/api/budgets/", {}, token),
              ]);
              setDashboard(dashboardData);
              setBudgets(budgetRows);
            } catch (err: any) {
              setErrorMsg(err.message);
            } finally {
              setIsBusyBudget(false);
            }
          })
        }
      >
        <ImpactSummary
          summaryText={`الشركة: ${selectedBudget.subsidiary_name} — السنة: ${selectedBudget.fiscal_year} (الإصدار ${selectedBudget.version}) — النتيجة الصافية: ${formatDzd(displayedTotals?.net_result)}.`}
        />
      </ConfirmDialog>

      {showReturnDraftDialog && (
        <ReasonDialog
          title="إعادة الميزانية إلى حالة المسودة للتعديل"
          label="سبب إعادة الميزانية للمسودة (إلزامي)"
          reason={returnDraftReason}
          onChangeReason={setReturnDraftReason}
          onCancel={() => {
            setShowReturnDraftDialog(false);
            setReturnDraftReason("");
          }}
          isBusy={guard.isBusy("budget-return-draft")}
          onConfirm={() =>
            guard.run("budget-return-draft", async () => {
              clearMessages();
              setIsBusyBudget(true);
              try {
                await apiFetch(
                  `/api/budgets/${selectedBudget.id}/return-to-draft/`,
                  {
                    method: "POST",
                    body: JSON.stringify({ reason: returnDraftReason.trim() }),
                  },
                  token
                );
                setShowReturnDraftDialog(false);
                setReturnDraftReason("");
                setSuccessMsg("تمت إعادة الميزانية إلى حالة المسودة للتعديل.");
                await openBudgetDetail(selectedBudget.id, true);
                const [dashboardData, budgetRows] = await Promise.all([
                  apiFetch("/api/dashboard/", {}, token),
                  apiFetch<any[]>("/api/budgets/", {}, token),
                ]);
                setDashboard(dashboardData);
                setBudgets(budgetRows);
              } catch (err: any) {
                setErrorMsg(err.message);
              } finally {
                setIsBusyBudget(false);
              }
            })
          }
        />
      )}

      {showCorrectionDialog && (
        <ReasonDialog
          title="إصدار نسخة تصحيحية للميزانية المعتمدة"
          reason={correctionReason}
          onChangeReason={setCorrectionReason}
          onCancel={() => setShowCorrectionDialog(false)}
          isBusy={guard.isBusy("budget-correction")}
          onConfirm={() =>
            guard.run("budget-correction", async () => {
            clearMessages();
            setIsBusyBudget(true);
            try {
              const fyObj = fiscalYears.find(
                (f) => f.label === selectedBudget.fiscal_year
              );
              const created = await apiFetch<{ id: number }>(
                "/api/budgets/",
                {
                  method: "POST",
                  body: JSON.stringify({
                    subsidiary_id: selectedBudget.subsidiary_id,
                    fiscal_year_id: fyObj?.id,
                    kind: "correction",
                    supersedes_id: selectedBudget.id,
                    correction_reason: correctionReason,
                  }),
                },
                token
              );
              setShowCorrectionDialog(false);
              setCorrectionReason("");
              setSuccessMsg("تم إنشاء مسودة النسخة التصحيحية.");
              await openBudgetDetail(created.id, true);
              const [dashboardData, budgetRows] = await Promise.all([
                apiFetch("/api/dashboard/", {}, token),
                apiFetch<any[]>("/api/budgets/", {}, token),
              ]);
              setDashboard(dashboardData);
              setBudgets(budgetRows);
            } catch (err: any) {
              setErrorMsg(err.message);
            } finally {
              setIsBusyBudget(false);
            }
            })
          }
        />
      )}

      {/* Sticky Permanent Summary & Action Bar */}
      <div className="budget-sticky-bar" role="region" aria-label="ملخص وإجراءات الميزانية">
        <div className="budget-sticky-metrics">
          <span>
            الأصول:{" "}
            <strong>
              <Amount value={displayedTotals.total_assets} />
            </strong>
          </span>
          <span>
            النتيجة الصافية:{" "}
            <strong>
              <Amount value={displayedTotals.net_result} />
            </strong>
          </span>
          {isPreviewLoading ? (
            <span className="badge badge-incomplete effort-status-badge">
              <StatusIcon tone="info" size={14} />
              <span>جارٍ تحديث المعاينة…</span>
            </span>
          ) : previewError ? (
            <span className="badge badge-loss effort-status-badge">
              <StatusIcon tone="error" size={14} />
              <span>تعذر التحقق من التوازن</span>
            </span>
          ) : isBalanced ? (
            <span className="badge badge-approved effort-status-badge">
              <StatusIcon tone="success" size={14} />
              <span>التوازن: متوازن</span>
            </span>
          ) : (
            <span className="badge badge-loss effort-status-badge">
              <StatusIcon tone="error" size={14} />
              <span>التوازن: غير متوازن</span>
            </span>
          )}
        </div>
        {selectedBudget.status === "draft" && canEditBudget && (
          <div className="budget-sticky-actions">
            <button
              type="button"
              className="btn btn-secondary"
              disabled={
                isBusyBudget ||
                selectedBudget.subsidiary_is_active === false ||
                hasAnyLineError ||
                guard.isBusy("budget-draft")
              }
              title={
                selectedBudget.subsidiary_is_active === false
                  ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                  : hasAnyLineError
                    ? "صحّح الأخطاء في الحقول أولاً"
                    : undefined
              }
              onClick={() =>
                guard.run("budget-draft", async () => {
                clearMessages();
                setIsBusyBudget(true);
                try {
                  const changedLines = (selectedBudget.lines || [])
                    .filter(
                      (l: any) =>
                        !l.is_derived &&
                        (budgetDraftLines[l.code] ?? l.amount) !== String(l.amount)
                    )
                    .map((l: any) => ({
                      item_code: l.code,
                      amount: (budgetDraftLines[l.code] ?? l.amount) || "0.00",
                    }));
                  if (changedLines.length > 0) {
                    await apiFetch(
                      `/api/budgets/${selectedBudget.id}/`,
                      {
                        method: "PATCH",
                        body: JSON.stringify({ lines: changedLines }),
                      },
                      token
                    );
                    await openBudgetDetail(selectedBudget.id, true);
                  }
                  setSuccessMsg("تم حفظ مسودة الميزانية بنجاح.");
                } catch (err: any) {
                  setErrorMsg(err.message);
                } finally {
                  setIsBusyBudget(false);
                }
                })
              }
            >
              {guard.isBusy("budget-draft") ? "جارٍ الحفظ..." : "حفظ المسودة"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={
                isBusyBudget ||
                isPreviewLoading ||
                Boolean(previewError) ||
                selectedBudget.subsidiary_is_active === false ||
                hasAnyLineError ||
                guard.isBusy("budget-submit")
              }
              title={
                selectedBudget.subsidiary_is_active === false
                  ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                  : previewError
                    ? "أعد محاولة تحديث المعاينة أولاً"
                    : hasAnyLineError
                      ? "صحّح الأخطاء في الحقول أولاً"
                      : undefined
              }
              onClick={() =>
                guard.run("budget-submit", async () => {
                clearMessages();
                setIsBusyBudget(true);
                try {
                  const changedLines = (selectedBudget.lines || [])
                    .filter(
                      (l: any) =>
                        !l.is_derived &&
                        (budgetDraftLines[l.code] ?? l.amount) !== String(l.amount)
                    )
                    .map((l: any) => ({
                      item_code: l.code,
                      amount: (budgetDraftLines[l.code] ?? l.amount) || "0.00",
                    }));
                  if (changedLines.length > 0) {
                    await apiFetch(
                      `/api/budgets/${selectedBudget.id}/`,
                      {
                        method: "PATCH",
                        body: JSON.stringify({ lines: changedLines }),
                      },
                      token
                    );
                  }
                  await apiFetch(
                    `/api/budgets/${selectedBudget.id}/submit/`,
                    { method: "POST", body: JSON.stringify({}) },
                    token
                  );
                  setSuccessMsg("تم تقديم الميزانية للاعتماد.");
                  await openBudgetDetail(selectedBudget.id, true);
                  const [dashboardData, budgetRows] = await Promise.all([
                    apiFetch("/api/dashboard/", {}, token),
                    apiFetch<any[]>("/api/budgets/", {}, token),
                  ]);
                  setDashboard(dashboardData);
                  setBudgets(budgetRows);
                } catch (err: any) {
                  setErrorMsg(err.message);
                } finally {
                  setIsBusyBudget(false);
                }
                })
              }
            >
              {guard.isBusy("budget-submit") ? "جارٍ التقديم..." : "تقديم للاعتماد"}
            </button>
          </div>
        )}
      </div>

      {/* S07. Two-Column Parallel Balance Sheet Editor (Assets vs Liabilities) */}
      <div className="budget-two-cols">
        {/* Right Column: أولاً: الأصول */}
        <div className="budget-col-box">
          <div>
            <div className="budget-col-header">
              <h3>أولاً: الأصول</h3>
              <span className="budget-col-unit">القيم بالدينار الجزائري (د.ج)</span>
            </div>
            <div className="budget-col-table-pad">
              <DataTable
                caption="بنود الأصول"
                searchable={false}
                exportable={false}
                scrollRegionTabIndex={-1}
                head={
                  <>
                    <th>البند</th>
                    <th>المصدر</th>
                    <th>المبلغ (د.ج)</th>
                  </>
                }
                colSpan={3}
              >
                {renderLineRows(assetGroups, "asset")}
              </DataTable>
            </div>
          </div>
          <div className="budget-col-footer">
            <span>إجمالي الأصول</span>
            <span className="cell-nowrap">
              <Amount value={displayedTotals.total_assets} />
            </span>
          </div>
        </div>

        {/* Left Column: ثانياً: الخصوم والنتيجة */}
        <div className="budget-col-box">
          <div>
            <div className="budget-col-header">
              <h3>ثانياً: الخصوم والنتيجة</h3>
              <span className="budget-col-unit">القيم بالدينار الجزائري (د.ج)</span>
            </div>
            <div className="budget-col-table-pad">
              <DataTable
                caption="بنود الخصوم والنتيجة"
                searchable={false}
                exportable={false}
                scrollRegionTabIndex={-1}
                head={
                  <>
                    <th>البند</th>
                    <th>المصدر</th>
                    <th>المبلغ (د.ج)</th>
                  </>
                }
                colSpan={3}
              >
                {renderLineRows(liabilityGroups, "liab")}
              </DataTable>
            </div>
          </div>
          <div className="budget-col-footer">
            <span>إجمالي الخصوم والنتيجة قبل المنح</span>
            <span className="cell-nowrap">
              <Amount value={liabilitiesSideTotal} />
            </span>
          </div>
        </div>
      </div>

      {/* Sticky Bottom Balance Bar */}
      {isBalanced ? (
        <div className="alert-success-bar alert-with-icon budget-balance-bar">
          <StatusIcon tone="success" size={18} />
          <div className="alert-with-icon-body budget-balance-bar-body">
            <span>
              حالة التوازن: الأصول تتطابق تماماً مع (رؤوس الأموال + الديون + النتيجة قبل
              خصم المنح)
            </span>
            <span className="cell-nowrap">
              الفارق: <Amount value="0.00" />
            </span>
          </div>
        </div>
      ) : previewError ? (
        <div className="alert-error alert-with-icon budget-alert-row" role="alert">
          <StatusIcon tone="error" size={18} />
          <div className="alert-with-icon-body">
            تعذر التحقق من توازن الميزانية بسبب خطأ في المعاينة.
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-small"
            onClick={() => setPreviewRetryTick((t) => t + 1)}
          >
            إعادة المحاولة
          </button>
        </div>
      ) : isPreviewLoading ? (
        <div className="alert-info alert-with-icon" role="status">
          <StatusIcon tone="info" size={18} />
          <div className="alert-with-icon-body">جارٍ احتساب التوازن والمعاينة الحية…</div>
        </div>
      ) : (
        <div className="alert-error alert-with-icon budget-balance-bar" role="alert">
          <StatusIcon tone="error" size={18} />
          <div className="alert-with-icon-body budget-balance-bar-body">
            <span>
              تنبيه توازن: مجموع الأصول لا يطابق (رؤوس الأموال + الديون + النتيجة قبل خصم
              المنح)
            </span>
            <span className="cell-nowrap">
              الفارق: <Amount value={balanceDiffText} />
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
