import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  formatRatioPercent,
  ImpactSummary,
  ReasonDialog,
  StatusBadge,
} from "../../components/SharedComponents";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { DataTable } from "../../components/DataTable";
import { BudgetAmountInput } from "../../components/BudgetAmountInput";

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
        <tr style={{ background: "#f7fafc" }}>
          <td colSpan={2}>
            <strong>{grp.label}</strong>
          </td>
          <td>
            <strong
              data-testid={`budget-group-total-${grp.groupCode}`}
              style={{ color: "#1e40af", whiteSpace: "nowrap" }}
            >
              <bdi className="num-bidi">{formatDzd(groupTotal)}</bdi>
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
              style={line.is_derived ? { background: "#edf2f7" } : undefined}
            >
              <td>
                {line.is_derived ? "🔒 " : ""}
                {line.name_ar}
              </td>
              <td>{line.is_derived ? "بند مشتق تلقائياً 🔒" : "يدوي"}</td>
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
                    className="field-error"
                    role="alert"
                    style={{ marginTop: "0.25rem", fontSize: "0.8rem" }}
                  >
                    {fieldError}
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
    <div>
      <div className="form-row" style={{ alignItems: "center", justifyContent: "space-between" }}>
        <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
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
          <span className="badge badge-incomplete" role="status">
            تغييرات غير محفوظة {isPreviewLoading ? "— جارٍ تحديث المعاينة..." : previewError ? "— تعذر تحديث المعاينة" : "— معاينة حية"}
          </span>
        )}
      </div>

      {previewError && (
        <div className="alert-error" role="alert" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
          <span>{previewError}</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setPreviewRetryTick((t) => t + 1)}
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* Header Card of Balance Sheet */}
      <div className="panel">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            flexWrap: "wrap",
            gap: "1rem",
          }}
        >
          <div>
            <h3 style={{ margin: 0 }}>
              الميزانية الختامية — {selectedBudget.subsidiary_name} — السنة التجارية:{" "}
              {selectedBudget.fiscal_year} (الإصدار {selectedBudget.version}){" "}
              <StatusBadge status={selectedBudget.status} />
            </h3>
          </div>

          <div className="form-row" style={{ marginBottom: 0 }}>
            {isAdmin && selectedBudget.status === "submitted" && (
              <>
                <button
                  type="button"
                  className="btn btn-warning"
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
                  إعادة للمسودة للتعديل
                </button>
                <button
                  type="button"
                  className="btn btn-success"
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
                  {guard.isBusy("budget-approve") ? "جارٍ الاعتماد..." : "اعتماد الميزانية"}
                </button>
              </>
            )}

            {isAdmin && selectedBudget.status === "approved" && onGoToDistributionPreview && (
              <button
                type="button"
                className="btn btn-success"
                onClick={onGoToDistributionPreview}
              >
                الانتقال إلى معاينة التوزيع
              </button>
            )}

            {isAdmin && selectedBudget.status === "approved" && (
              <button
                type="button"
                className="btn btn-warning"
                disabled={isBusyBudget || selectedBudget.subsidiary_is_active === false}
                title={
                  selectedBudget.subsidiary_is_active === false
                    ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
                    : undefined
                }
                onClick={() => setShowCorrectionDialog(true)}
              >
                إصدار نسخة تصحيحية
              </button>
            )}
          </div>
          {selectedBudget.subsidiary_is_active === false && (
            <div className="muted" style={{ marginTop: "0.45rem", fontSize: "0.85rem" }}>
              الشركة مؤرشفة — ألغِ الأرشفة أولاً لتعديل أو تقديم أو اعتماد الميزانية.
            </div>
          )}
        </div>

        {/* S08. شاشة مطابقة الميزانية للـ admin */}
        {selectedBudget.status === "submitted" && (
          <div
            className={selectedBudget.needs_review ? "alert-warning" : "alert-info"}
            style={{ marginTop: "1rem" }}
          >
            <h4 style={{ margin: "0 0 0.35rem 0" }}>شاشة مطابقة الميزانية</h4>
            <div>
              النتيجة قبل خصم المنح لهذه السنة:{" "}
              <strong>{formatDzd(selectedBudget.totals.result_before_grants)}</strong>{" "}
              | نتيجة السنة السابقة:{" "}
              <strong>
                {selectedBudget.prev_result
                  ? formatDzd(selectedBudget.prev_result)
                  : "لا توجد"}
              </strong>
              {selectedBudget.diff_ratio !== null &&
                selectedBudget.diff_ratio !== undefined && (
                  <>
                    {" "}
                    | نسبة الفرق:{" "}
                    <strong>{formatRatioPercent(selectedBudget.diff_ratio)}</strong>
                  </>
                )}
            </div>
            {selectedBudget.needs_review && (
              <div>
                تنبيه مراجعة: فرق النتيجة يتجاوز حد المطابقة المعتمد (تنبيه للمراجعة لا
                يمنع الاعتماد).
              </div>
            )}
          </div>
        )}

        {/* Live Equation Summary Cards */}
        <div className="card-grid budget-kpi-grid" style={{ marginTop: "1rem", marginBottom: 0 }}>
          <div className="card">
            <div className="card-title">مجموع الأصول</div>
            <div className="card-value" data-testid="budget-total-assets">
              <bdi className="num-bidi">{formatDzd(displayedTotals.total_assets)}</bdi>
            </div>
          </div>
          <div className="card card-derived">
            <div className="card-title">🔒 رؤوس أموال الشركاء</div>
            <div className="card-value">
              <bdi className="num-bidi">{formatDzd(displayedTotals.total_capital)}</bdi>
            </div>
          </div>
          <div className="card">
            <div className="card-title">مجموع الديون</div>
            <div className="card-value">
              <bdi className="num-bidi">{formatDzd(displayedTotals.total_debts)}</bdi>
            </div>
          </div>
          <div className="card card-derived">
            <div className="card-title">🔒 النتيجة قبل خصم المنح</div>
            <div className="card-value" data-testid="budget-result-before-grants">
              <bdi className="num-bidi">{formatDzd(displayedTotals.result_before_grants)}</bdi>
            </div>
          </div>
          <div className="card card-derived">
            <div className="card-title">🔒 النتيجة الصافية للدورة</div>
            <div className="card-value" data-testid="budget-net-result">
              <bdi className="num-bidi">{formatDzd(displayedTotals.net_result)}</bdi>
            </div>
          </div>
        </div>
      </div>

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
            الأصول: <strong><bdi className="num-bidi">{formatDzd(displayedTotals.total_assets)}</bdi></strong>
          </span>
          <span>
            النتيجة الصافية: <strong><bdi className="num-bidi">{formatDzd(displayedTotals.net_result)}</bdi></strong>
          </span>
          {isPreviewLoading ? (
            <span className="badge badge-incomplete">جارٍ تحديث المعاينة…</span>
          ) : previewError ? (
            <span className="badge badge-loss">تعذر التحقق من التوازن</span>
          ) : isBalanced ? (
            <span className="badge badge-approved">التوازن: متوازن ✓</span>
          ) : (
            <span className="badge badge-loss">التوازن: غير متوازن</span>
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
              <span style={{ fontSize: "0.78rem", color: "#d6e3ff" }}>
                القيم بالدينار الجزائري (د.ج)
              </span>
            </div>
            <div style={{ padding: "1rem" }}>
              <DataTable caption="بنود الأصول" searchable={false} exportable={false} scrollRegionTabIndex={-1} head={<>
                    <th>البند</th>
                    <th>المصدر</th>
                    <th>المبلغ (د.ج)</th>

                </>} colSpan={3}>
                  {renderLineRows(assetGroups, "asset")}

              </DataTable>
            </div>
          </div>
          <div className="budget-col-footer">
            <span>إجمالي الأصول</span>
            <span><bdi className="num-bidi">{formatDzd(displayedTotals.total_assets)}</bdi></span>
          </div>
        </div>

        {/* Left Column: ثانياً: الخصوم والنتيجة */}
        <div className="budget-col-box">
          <div>
            <div className="budget-col-header">
              <h3>ثانياً: الخصوم والنتيجة</h3>
              <span style={{ fontSize: "0.78rem", color: "#d6e3ff" }}>
                القيم بالدينار الجزائري (د.ج)
              </span>
            </div>
            <div style={{ padding: "1rem" }}>
              <DataTable caption="بنود الخصوم والنتيجة" searchable={false} exportable={false} scrollRegionTabIndex={-1} head={<>
                    <th>البند</th>
                    <th>المصدر</th>
                    <th>المبلغ (د.ج)</th>

                </>} colSpan={3}>
                  {renderLineRows(liabilityGroups, "liab")}

              </DataTable>
            </div>
          </div>
          <div className="budget-col-footer">
            <span>إجمالي الخصوم والنتيجة قبل المنح</span>
            <span><bdi className="num-bidi">{formatDzd(liabilitiesSideTotal)}</bdi></span>
          </div>
        </div>
      </div>

      {/* Sticky Bottom Balance Bar */}
      {isBalanced ? (
        <div className="alert-success-bar">
          <span>
            ✓ حالة التوازن: الأصول تتطابق تماماً مع (رؤوس الأموال + الديون + النتيجة قبل
            خصم المنح)
          </span>
          <span>الفارق: <bdi className="num-bidi">0.00 د.ج</bdi></span>
        </div>
      ) : previewError ? (
        <div className="alert-error" role="alert" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
          <span>تعذر التحقق من توازن الميزانية بسبب خطأ في المعاينة.</span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setPreviewRetryTick((t) => t + 1)}
          >
            إعادة المحاولة
          </button>
        </div>
      ) : isPreviewLoading ? (
        <div className="alert-info" role="status">
          جارٍ احتساب التوازن والمعاينة الحية…
        </div>
      ) : (
        <div className="alert-error" role="alert" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "0.75rem" }}>
          <span>
            تنبيه توازن: مجموع الأصول لا يطابق (رؤوس الأموال + الديون + النتيجة قبل خصم المنح)
          </span>
          <span>الفارق: <bdi className="num-bidi">{formatDzd(balanceDiffText)}</bdi></span>
        </div>
      )}
    </div>
  );
};
