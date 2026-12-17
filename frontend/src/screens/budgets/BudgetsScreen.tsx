import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { StatusBadge, SubmitReason } from "../../components/SharedComponents";
import { DataTable } from "../../components/DataTable";
import { LtrBdi } from "../../components/ui/Bdi";

export interface BudgetsScreenProps {
  guard: SubmitGuard;
  newBudgetSubId: string;
  setNewBudgetSubId: React.Dispatch<React.SetStateAction<string>>;
  subsidiaries: any[];
  newBudgetFyId: string;
  setNewBudgetFyId: React.Dispatch<React.SetStateAction<string>>;
  fiscalYears: any[];
  clearMessages: () => void;
  token: string | null;
  setBudgets: React.Dispatch<React.SetStateAction<any[]>>;
  openBudgetDetail: (budgetId: number, keepMessages?: boolean) => Promise<void>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  budgetFilterSubId: string;
  setBudgetFilterSubId: React.Dispatch<React.SetStateAction<string>>;
  budgetFilterFy: string;
  setBudgetFilterFy: React.Dispatch<React.SetStateAction<string>>;
  budgetFilterStatus: string;
  setBudgetFilterStatus: React.Dispatch<React.SetStateAction<string>>;
  budgets: any[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isAdmin?: boolean;
  allowedSubsidiaryIds?: number[];
}

export const BudgetsScreen: React.FC<BudgetsScreenProps> = ({
  guard,
  newBudgetSubId,
  setNewBudgetSubId,
  subsidiaries,
  newBudgetFyId,
  setNewBudgetFyId,
  fiscalYears,
  clearMessages,
  token,
  setBudgets,
  openBudgetDetail,
  setErrorMsg,
  budgetFilterSubId,
  setBudgetFilterSubId,
  budgetFilterFy,
  setBudgetFilterFy,
  budgetFilterStatus,
  setBudgetFilterStatus,
  budgets,
  loading = false,
  error = null,
  onRetry,
  isAdmin = true,
  allowedSubsidiaryIds,
}) => {
  const creatableSubsidiaries = React.useMemo(() => {
    const activeSubs = subsidiaries.filter((s) => s.is_active !== false);
    if (isAdmin || !allowedSubsidiaryIds) return activeSubs;
    return activeSubs.filter((s) => allowedSubsidiaryIds.includes(s.id));
  }, [subsidiaries, isAdmin, allowedSubsidiaryIds]);

  const effectiveSubId = creatableSubsidiaries.some((s) => String(s.id) === String(newBudgetSubId))
    ? newBudgetSubId
    : (creatableSubsidiaries[0] ? String(creatableSubsidiaries[0].id) : "");

  const filteredBudgets = React.useMemo(
    () =>
      budgets.filter(
        (b) =>
          (!budgetFilterSubId || String(b.subsidiary_id) === budgetFilterSubId) &&
          (!budgetFilterFy || String(b.fiscal_year) === budgetFilterFy) &&
          (!budgetFilterStatus || b.status === budgetFilterStatus)
      ),
    [budgets, budgetFilterSubId, budgetFilterFy, budgetFilterStatus]
  );

  const missingIds = !Number(effectiveSubId) || !Number(newBudgetFyId);
  return (
    <div className="screen-stack">
      <section className="panel budgets-create-panel">
        <div className="screen-panel-head">
          <div>
            <h2>ميزانية جديدة</h2>
            <p className="screen-panel-sub">
              إنشاء مسودة ميزانية ختامية جديدة لإحدى الشركات الفرعية النشطة
            </p>
          </div>
        </div>
        <div className="budgets-create-grid">
          <div className="form-field">
            <label htmlFor="new-b-sub">الشركة الفرعية</label>
            <select
              id="new-b-sub"
              value={effectiveSubId}
              disabled={loading || creatableSubsidiaries.length === 0}
              onChange={(e) => setNewBudgetSubId(e.target.value)}
            >
              {creatableSubsidiaries.length === 0 ? (
                <option value="">لا توجد شركات فرعية متاحة</option>
              ) : (
                creatableSubsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))
              )}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="new-b-fy">السنة التجارية</label>
            <select
              id="new-b-fy"
              value={newBudgetFyId}
              disabled={loading || fiscalYears.length === 0}
              onChange={(e) => setNewBudgetFyId(e.target.value)}
            >
              {fiscalYears.map((fy) => (
                <option key={fy.id} value={fy.id}>
                  {fy.label}
                </option>
              ))}
            </select>
          </div>
          <div className="budgets-create-action">
            <button
              type="button"
              className="btn"
              disabled={loading || Boolean(error) || missingIds || guard.isBusy("budget-create")}
              aria-describedby="budget-create-reason"
              onClick={() =>
                guard.run("budget-create", async () => {
                  clearMessages();
                  if (missingIds) {
                    setErrorMsg("اختر الفرعية والسنة التجارية أولاً");
                    return;
                  }
                  try {
                    const created = await apiFetch<{ id: number }>(
                      "/api/budgets/",
                      {
                        method: "POST",
                        body: JSON.stringify({
                          subsidiary_id: Number(effectiveSubId),
                          fiscal_year_id: Number(newBudgetFyId),
                        }),
                      },
                      token
                    );
                    setBudgets(await apiFetch("/api/budgets/", {}, token));
                    await openBudgetDetail(created.id);
                  } catch (err: any) {
                    setErrorMsg(err.message);
                  }
                })
              }
            >
              {guard.isBusy("budget-create") ? "جارٍ الإنشاء…" : "ميزانية جديدة"}
            </button>
          </div>
        </div>
        <SubmitReason
          id="budget-create-reason"
          reasons={missingIds ? ["اختر الفرعية والسنة التجارية أولاً"] : []}
        />
      </section>

      <section className="panel budgets-table-panel">
        <div className="screen-panel-head">
          <div>
            <h2>قائمة الميزانيات</h2>
            <p className="screen-panel-sub">
              استعراض وتصفية الميزانيات الختامية حسب الشركة الفرعية والسنة والحالة
            </p>
          </div>
        </div>
        <div className="budgets-filter-grid">
          <div className="form-field">
            <label htmlFor="bf-sub">فلتر الفرعية</label>
            <select
              id="bf-sub"
              value={budgetFilterSubId}
              onChange={(e) => setBudgetFilterSubId(e.target.value)}
            >
              <option value="">الكل</option>
              {subsidiaries.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="bf-fy">فلتر السنة</label>
            <select
              id="bf-fy"
              value={budgetFilterFy}
              onChange={(e) => setBudgetFilterFy(e.target.value)}
            >
              <option value="">الكل</option>
              {fiscalYears.map((fy) => (
                <option key={fy.id} value={fy.label}>
                  {fy.label}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label htmlFor="bf-st">فلتر الحالة</label>
            <select
              id="bf-st"
              value={budgetFilterStatus}
              onChange={(e) => setBudgetFilterStatus(e.target.value)}
            >
              <option value="">الكل</option>
              <option value="draft">مسودة</option>
              <option value="submitted">مقدَّمة</option>
              <option value="approved">معتمدة</option>
              <option value="superseded">مستبدَلة</option>
            </select>
          </div>
        </div>
        <div className="mobile-cards-panel">
          <DataTable
            caption="الميزانيات الختامية"
            colSpan={6}
            loading={loading}
            error={error}
            onRetry={onRetry}
            isEmpty={filteredBudgets.length === 0}
            emptyMessage="لا توجد ميزانيات مطابقة للفلاتر المحددة."
            head={
              <>
                <th>الشركة الفرعية</th>
                <th>السنة</th>
                <th>الإصدار</th>
                <th>النوع</th>
                <th>الحالة</th>
                <th data-export-ignore="true">الإجراء</th>
              </>
            }
          >
            {filteredBudgets.map((b) => (
              <tr key={b.id}>
                <td data-label="الشركة الفرعية">
                  <strong>{b.subsidiary_name}</strong>
                </td>
                <td data-label="السنة" className="cell-nowrap">
                  <LtrBdi>{b.fiscal_year}</LtrBdi>
                </td>
                <td data-label="الإصدار" className="cell-nowrap">
                  <LtrBdi>{b.version}</LtrBdi>
                </td>
                <td data-label="النوع">
                  {b.kind === "original" ? "أصلية" : "تصحيحية"}
                </td>
                <td data-label="الحالة">
                  <StatusBadge status={b.status} />
                </td>
                <td data-label="الإجراء" data-export-ignore="true">
                  <button
                    type="button"
                    className="btn btn-secondary btn-small budgets-open-btn"
                    onClick={() => openBudgetDetail(b.id)}
                  >
                    فتح الميزانية
                  </button>
                </td>
              </tr>
            ))}
          </DataTable>
        </div>
      </section>
    </div>
  );
};
