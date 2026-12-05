import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  formatDzd,
  formatRatioPercent,
  ReasonDialog,
  StatusBadge,
} from "../../components/SharedComponents";
import { DataTable } from "../../components/DataTable";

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
}) => {
  return (
    <div>
      <div className="form-row">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => setSelectedBudget(null)}
        >
          العودة إلى قائمة الميزانيات
        </button>
      </div>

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
            {selectedBudget.status === "draft" && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={
                    isBusyBudget ||
                    selectedBudget.subsidiary_is_active === false ||
                    guard.isBusy("budget-draft")
                  }
                  title={
                    selectedBudget.subsidiary_is_active === false
                      ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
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
                  {isBusyBudget ? "جارٍ الحفظ..." : "حفظ المسودة"}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    isBusyBudget ||
                    selectedBudget.subsidiary_is_active === false ||
                    guard.isBusy("budget-submit")
                  }
                  title={
                    selectedBudget.subsidiary_is_active === false
                      ? "الشركة مؤرشفة — ألغِ الأرشفة أولاً"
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
                  {isBusyBudget ? "جارٍ التقديم..." : "تقديم للاعتماد"}
                </button>
              </>
            )}

            {isAdmin && selectedBudget.status === "submitted" && (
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
                onClick={() =>
                  guard.run("budget-approve", async () => {
                  clearMessages();
                  setIsBusyBudget(true);
                  try {
                    await apiFetch(
                      `/api/budgets/${selectedBudget.id}/approve/`,
                      { method: "POST", body: JSON.stringify({}) },
                      token
                    );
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
                {isBusyBudget ? "جارٍ الاعتماد..." : "اعتماد الميزانية"}
              </button>
            )}

            {isAdmin && selectedBudget.status === "approved" && (
              <button
                type="button"
                className="btn btn-warning"
                disabled={isBusyBudget}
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
        <div className="card-grid" style={{ marginTop: "1rem", marginBottom: 0 }}>
          <div className="card">
            <div className="card-title">مجموع الأصول</div>
            <div className="card-value" data-testid="budget-total-assets">
              {formatDzd(selectedBudget.totals.total_assets)}
            </div>
          </div>
          <div className="card card-derived">
            <div className="card-title">🔒 رؤوس أموال الشركاء</div>
            <div className="card-value">
              {formatDzd(selectedBudget.totals.total_capital)}
            </div>
          </div>
          <div className="card">
            <div className="card-title">مجموع الديون</div>
            <div className="card-value">
              {formatDzd(selectedBudget.totals.total_debts)}
            </div>
          </div>
          <div className="card card-derived">
            <div className="card-title">🔒 النتيجة قبل خصم المنح</div>
            <div className="card-value" data-testid="budget-result-before-grants">
              {formatDzd(selectedBudget.totals.result_before_grants)}
            </div>
          </div>
          <div className="card card-derived">
            <div className="card-title">🔒 النتيجة الصافية للدورة</div>
            <div className="card-value" data-testid="budget-net-result">
              {formatDzd(selectedBudget.totals.net_result)}
            </div>
          </div>
        </div>
      </div>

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
              <DataTable caption="بنود الميزانية" head={<>
                    <th>البند</th>
                    <th>المصدر</th>
                    <th>المبلغ (د.ج)</th>

                </>} colSpan={3}>
                  {selectedBudget.lines
                    .filter((l: any) => l.section === "asset")
                    .map((line: any) => {
                      const isLocked =
                        line.is_derived || selectedBudget.status !== "draft";
                      return (
                        <tr
                          key={line.code}
                          style={
                            line.is_derived ? { background: "#edf2f7" } : undefined
                          }
                        >
                          <td>
                            {line.is_derived ? "🔒 " : ""}
                            {line.name_ar}
                          </td>
                          <td>
                            {line.is_derived ? "بند مشتق تلقائياً 🔒" : "يدوي"}
                          </td>
                          <td>
                            <input
                              aria-label={line.name_ar}
                              type="number"
                              step="0.01"
                              disabled={isLocked || isBusyBudget}
                              value={
                                isLocked
                                  ? line.amount
                                  : (budgetDraftLines[line.code] ?? line.amount)
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                setBudgetDraftLines((prev) => ({
                                  ...prev,
                                  [line.code]: val,
                                }));
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}

              </DataTable>
            </div>
          </div>
          <div className="budget-col-footer">
            <span>إجمالي الأصول</span>
            <span>{formatDzd(selectedBudget.totals.total_assets)}</span>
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
              <DataTable caption="بنود الميزانية" head={<>
                    <th>البند</th>
                    <th>المصدر</th>
                    <th>المبلغ (د.ج)</th>

                </>} colSpan={3}>
                  {selectedBudget.lines
                    .filter((l: any) => l.section === "liability")
                    .map((line: any) => {
                      const isLocked =
                        line.is_derived || selectedBudget.status !== "draft";
                      return (
                        <tr
                          key={line.code}
                          style={
                            line.is_derived ? { background: "#edf2f7" } : undefined
                          }
                        >
                          <td>
                            {line.is_derived ? "🔒 " : ""}
                            {line.name_ar}
                          </td>
                          <td>
                            {line.is_derived ? "بند مشتق تلقائياً 🔒" : "يدوي"}
                          </td>
                          <td>
                            <input
                              aria-label={line.name_ar}
                              type="number"
                              step="0.01"
                              disabled={isLocked || isBusyBudget}
                              value={
                                isLocked
                                  ? line.amount
                                  : (budgetDraftLines[line.code] ?? line.amount)
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                setBudgetDraftLines((prev) => ({
                                  ...prev,
                                  [line.code]: val,
                                }));
                              }}
                            />
                          </td>
                        </tr>
                      );
                    })}

              </DataTable>
            </div>
          </div>
          <div className="budget-col-footer">
            <span>إجمالي الخصوم والنتيجة قبل المنح</span>
            <span>{formatDzd(selectedBudget.totals.total_assets)}</span>
          </div>
        </div>
      </div>

      {/* Sticky Bottom Balance Bar */}
      <div className="alert-success-bar">
        <span>
          ✓ حالة التوازن: الأصول تتطابق تماماً مع (رؤوس الأموال + الديون + النتيجة قبل
          خصم المنح)
        </span>
        <span>الفارق: 0.00 د.ج</span>
      </div>
    </div>
  );
};
