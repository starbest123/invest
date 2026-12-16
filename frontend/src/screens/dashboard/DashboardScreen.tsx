import React from "react";
import {
  formatDzd,
  formatRatioPercent,
  StatusBadge,
} from "../../components/SharedComponents";
import { ScreenKey } from "../../types";
import { DataTable } from "../../components/DataTable";
import { formatDate, formatNumber } from "../../utils/format";
import { SourceDrawer, SourceInfo } from "../../components/SourceDrawer";
import { translateAction } from "../../i18n/technicalLabels";
import { buildCapitalSlices, CapitalDonutChart } from "../../components/CapitalDonutChart";
import { ProfitSimulatorModal } from "../../components/ProfitSimulatorModal";
import { GroupOrgMap } from "../../components/GroupOrgMap";

export interface DashboardScreenProps {
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  isAdmin?: boolean;
  partnerSubsidiaryIds?: number[];
  parentCompanyName?: string;
  globalFyLabel: string;
  globalSubId?: string;
  dashboard: any;
  subsidiaries: any[];
  budgets?: any[];
  openBudgetDetail?: (budgetId: number, keepMessages?: boolean) => Promise<void> | void;
  setNewBudgetSubId: React.Dispatch<React.SetStateAction<string>>;
  setScreen: React.Dispatch<React.SetStateAction<ScreenKey>>;
  showConsistencyDetails: boolean;
  setShowConsistencyDetails: React.Dispatch<React.SetStateAction<boolean>>;
}

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  loading = false,
  error = "",
  onRetry,
  isAdmin = true,
  partnerSubsidiaryIds,
  parentCompanyName,
  globalFyLabel,
  globalSubId = "",
  dashboard,
  subsidiaries,
  budgets = [],
  openBudgetDetail,
  setNewBudgetSubId,
  setScreen,
  showConsistencyDetails,
  setShowConsistencyDetails,
}) => {
  const [activeSource, setActiveSource] = React.useState<SourceInfo | null>(null);
  const [showSimulator, setShowSimulator] = React.useState(false);
  const [orgMapOpen, setOrgMapOpen] = React.useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true
  );

  const openSubsidiaryBudget = (subId: string) => {
    setNewBudgetSubId(subId);
    const matching = budgets
      .filter(
        (b) =>
          String(b.subsidiary_id) === subId &&
          (!globalFyLabel || b.fiscal_year === globalFyLabel) &&
          b.status !== "superseded"
      )
      .sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0))[0];
    setScreen("S06");
    if (matching && openBudgetDetail) {
      void openBudgetDetail(matching.id);
    }
  };

  const isDataReady = Boolean(dashboard) && !loading;

  if (error && !dashboard) {
    return (
      <div className="exec-dashboard">
        <div className="page-header">
          <div>
            <h2>الرئيسية والمهام</h2>
            <p className="page-subtitle">تعذر تحميل بيانات لوحة المتابعة من الخادم.</p>
          </div>
        </div>
        <div className="panel screen-error-panel" role="alert">
          <h3>تعذر تحميل لوحة المتابعة</h3>
          <p>{error}</p>
          {onRetry && (
            <button type="button" className="btn" onClick={onRetry}>
              إعادة المحاولة
            </button>
          )}
        </div>
      </div>
    );
  }

  const poolNum = Number(dashboard?.cards?.pool_balance ?? 0);
  const allocNum = Number(dashboard?.cards?.allocated_balance ?? 0);
  const unallocNum = Number(dashboard?.cards?.unallocated_balance ?? 0);
  const pendingEntNum = Number(dashboard?.cards?.pending_entitlements ?? 0);
  const totalEntNum = Number(dashboard?.cards?.total_entitled ?? 0);
  const totalPaidNum = Number(dashboard?.cards?.total_paid ?? 0);
  const totalReinvestedNum = Number(dashboard?.cards?.total_reinvested ?? 0);
  const partnerDebtsNum = Number(dashboard?.cards?.partner_debts ?? 0);

  const allCompanyResults: any[] = dashboard?.company_results ?? [];
  const isScopedSub = Boolean(globalSubId && globalSubId !== "all");
  const selectedSub = isScopedSub
    ? subsidiaries.find((s) => String(s.id) === globalSubId)
    : undefined;
  const companyResults = isScopedSub
    ? allCompanyResults.filter(
        (r) =>
          String(r.subsidiary_id ?? "") === globalSubId ||
          (selectedSub && r.subsidiary_name === selectedSub.name)
      )
    : allCompanyResults;
  const totalNetResult = companyResults.reduce(
    (sum, r) => sum + Number(r.net_result ?? 0),
    0,
  );

  // Merge subsidiaries with any approved/draft company_results for the selected year
  const scopedSubsidiaries = isScopedSub
    ? subsidiaries.filter((s) => String(s.id) === globalSubId)
    : subsidiaries;
  const perfRows = scopedSubsidiaries.map((sub) => {
    const res = companyResults.find(
      (r) =>
        String(r.subsidiary_id ?? "") === String(sub.id) ||
        r.subsidiary_name === sub.name,
    );
    const allocated = Number(sub.allocated_capital ?? 0);
    const netAfterGrants = res ? Number(res.net_result ?? 0) : null;
    const moneyShareRatio = Number(sub.money_share ?? 0);
    const moneyShareAmt =
      netAfterGrants !== null
        ? netAfterGrants > 0
          ? netAfterGrants * moneyShareRatio
          : netAfterGrants
        : null;
    const roiPct =
      netAfterGrants !== null && netAfterGrants > 0 && allocated > 0
        ? ((moneyShareAmt ?? 0) / allocated) * 100
        : null;

    return {
      sub,
      allocated,
      netAfterGrants,
      moneyShareAmt,
      roiPct,
      status: res ? (netAfterGrants !== null && netAfterGrants < 0 ? "loss" : "approved") : sub.latest_budget_status || "draft",
    };
  });

  const totalSubAllocated = perfRows.reduce((s, r) => s + r.allocated, 0);
  const totalMoneyShare = perfRows.reduce((s, r) => s + (r.moneyShareAmt ?? 0), 0);

  // Actionable tasks list
  const pendingApprovals: any[] = dashboard?.pending_approvals ?? [];
  const actionableTasks: {
    id: string;
    tag: string;
    tagTone: "warn" | "info" | "brass";
    title: string;
    subtitle: string;
    targetScreen: ScreenKey;
    onAction?: () => void;
  }[] = [];

  if (!globalFyLabel && isAdmin) {
    actionableTasks.push({
      id: "missing-fy",
      tag: "إعداد",
      tagTone: "warn",
      title: "لا توجد سنة تجارية معلنة أو مختارة",
      subtitle: "أضف أو اختر سنة تجارية لتفعيل احتساب الأوزان الزمنية والميزانيات",
      targetScreen: "S17",
    });
  }

  if (isAdmin) {
    for (let i = 0; i < pendingApprovals.length; i++) {
      const item = pendingApprovals[i];
      const targetScreen = (item.screen as ScreenKey) || "S06";
      const onAction =
        item.kind === "budget"
          ? () => {
              const subName = String(item.title ?? "").split("—")[1]?.trim() ?? "";
              const fyPart = String(item.subtitle ?? "").split("·")[1]?.trim() ?? "";
              const matchedBudget = budgets
                .filter(
                  (b) =>
                    (item.id && Number(b.id) === Number(item.id)) ||
                    ((!subName || b.subsidiary_name === subName) &&
                      (!fyPart || b.fiscal_year === fyPart) &&
                      b.status !== "superseded")
                )
                .sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0))[0];
              setScreen("S06");
              if (matchedBudget && openBudgetDetail) {
                void openBudgetDetail(matchedBudget.id);
              }
            }
          : undefined;
      actionableTasks.push({
        id: `appr-${i}`,
        tag: "اعتماد",
        tagTone: "brass",
        title: item.title || "معاملة بانتظار الاعتماد",
        subtitle: item.subtitle || "مراجعة واعتماد المدير",
        targetScreen,
        onAction,
      });
    }
  } else if (partnerSubsidiaryIds && partnerSubsidiaryIds.length > 0) {
    const partnerDrafts = budgets.filter(
      (b) =>
        partnerSubsidiaryIds.includes(Number(b.subsidiary_id)) &&
        b.status === "draft" &&
        (!globalFyLabel || b.fiscal_year === globalFyLabel)
    );
    for (const draft of partnerDrafts) {
      actionableTasks.push({
        id: `partner-draft-${draft.id}`,
        tag: "مسودة",
        tagTone: "warn",
        title: `استكمال وتقديم ميزانية ${draft.subsidiary_name} (${draft.fiscal_year})`,
        subtitle: "بانتظار إكمال البنود اليدوية وتقديمها لاعتماد المدير",
        targetScreen: "S06",
        onAction: () => {
          setScreen("S06");
          if (openBudgetDetail) void openBudgetDetail(draft.id);
        },
      });
    }
  }

  if (isDataReady && companyResults.length === 0 && scopedSubsidiaries.length > 0) {
    actionableTasks.push({
      id: "budgets-empty",
      tag: "ميزانية",
      tagTone: "info",
      title: `إدخال واعتماد ميزانيات الفرعيات (${scopedSubsidiaries.length} شركات)`,
      subtitle: "لم تُعتمد نتائج ختامية للسنة المحددة بعد",
      targetScreen: "S06",
      onAction: selectedSub ? () => openSubsidiaryBudget(String(selectedSub.id)) : undefined,
    });
  }

  const checks: any[] = dashboard?.consistency_checks ?? [];
  const passedCount = checks.filter((c) => c.passed === true).length;

  const formatCheckSummary = (chk: any): string => {
    const cmd = String(chk?.command ?? "");
    if (!chk?.passed) return "يتطلب مراجعة";
    if (cmd.includes("capital_balance")) return "Σ التخصيصات = Σ الحركات";
    if (cmd.includes("effort_ratios")) return "100% في كل فرعية نشطة";
    if (cmd.includes("budget")) return "الأصول = الخصوم + النتيجة";
    if (cmd.includes("distribution")) return "Σ الأنصبة = النتيجة الصافية";
    if (cmd.includes("entitlement")) return "لا استحقاق يتجاوز النتيجة";
    if (cmd.includes("maker_checker") || cmd.includes("separation") || cmd.includes("approval")) {
      return "المعتمد غير المُدخِل";
    }
    return "سليم ومطابق";
  };

  return (
    <div className="exec-dashboard">
      {/* Executive Page Header */}
      <div className="page-header">
        <div>
          <h2>الرئيسية والمهام</h2>
          <p className="page-subtitle">
            صورة تنفيذية للسنة التجارية {globalFyLabel || "الحالية"} · النطاق:{" "}
            {selectedSub ? selectedSub.name : "المجموعة كاملة"} — كل رقم قابل للتتبع إلى سجله الأصلي.
          </p>
        </div>
        <div className="exec-page-actions">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={!isDataReady}
            onClick={() => setShowSimulator(true)}
          >
            محاكي الأرباح والتوزيع
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setScreen("S14")}
          >
            التقارير وكشف الشريك
          </button>
          {isAdmin && (
            <button
              type="button"
              className="btn"
              onClick={() => setScreen("S05")}
            >
              + إضافة رأس مال
            </button>
          )}
        </div>
      </div>

      {dashboard?.alerts?.map((al: string, idx: number) => (
        <div key={idx} className="alert-warning" role="status">
          تنبيه: {al}
        </div>
      ))}

      {/* Urgent Tasks / Next-Step Strip at top of N01 */}
      {isDataReady && actionableTasks.length > 0 && (
        <section className="urgent-tasks-strip" aria-label="المهام العاجلة">
          <div className="urgent-tasks-strip-head">
            <strong>مهام عاجلة تحتاج إجراءً ({actionableTasks.length})</strong>
            <span style={{ fontSize: "0.78rem", color: "var(--color-on-surface-variant)" }}>
              اضغط على أي مهمة للانتقال مباشرة إلى شاشتها
            </span>
          </div>
          <div className="urgent-tasks-strip-items">
            {actionableTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                className="urgent-task-chip"
                onClick={() => (task.onAction ? task.onAction() : setScreen(task.targetScreen))}
              >
                <span className={`exec-pill is-${task.tagTone}`}>{task.tag}</span>
                <span>{task.title}</span>
                <span aria-hidden="true">←</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 4 Executive KPI Cards — Skeleton while loading (never show fake 0.00!) */}
      {!isDataReady ? (
        <div className="card-grid exec-kpi-grid" aria-live="polite" aria-busy="true">
          {[1, 2, 3, 4].map((idx) => (
            <div key={idx} className="card exec-kpi-card skeleton-card">
              <div className="skeleton-line skeleton-line-md" />
              <div className="skeleton-line skeleton-line-lg" />
              <div className="skeleton-line skeleton-line-md" />
            </div>
          ))}
        </div>
      ) : (
      <div className="card-grid exec-kpi-grid">
        <div className="card exec-kpi-card">
          <div className="exec-kpi-label">رأس المال المجمّع (الشركة الأم)</div>
          <div className="exec-kpi-value">
            <span>{formatNumber(poolNum)}</span> <small>د.ج</small>
          </div>
          <div className="exec-kpi-foot">
            <span className={`exec-pill ${unallocNum > 0 ? "is-warn" : "is-pos"}`}>
              {unallocNum > 0 ? "غير مخصّص جزئياً" : "متوازن"}
            </span>
            <span>
              {unallocNum > 0
                ? `غير مخصّص: ${formatDzd(unallocNum)}`
                : "مخصّص بالكامل 100%"}
            </span>
            <button
              type="button"
              className="exec-src-btn"
              onClick={() =>
                setActiveSource({
                  title: "رأس المال المجمّع (الشركة الأم)",
                  value: formatDzd(poolNum),
                  formula:
                    "مجموع حركات الإيداع المعتمدة مطروحاً منه السحوبات المعتمدة في صندوق الشركة الأم.",
                  tables: [
                    "سجل حركات رأس المال المعتمدة",
                    "سجل التخصيصات للفرعيات",
                  ],
                  note: "المخصّص للفرعيات + غير المخصّص في الأم يساوي دائماً رأس المال المجمّع بنسبة 100%.",
                })
              }
            >
              المصدر ↗
            </button>
          </div>
        </div>

        <div className="card exec-kpi-card">
          <div className="exec-kpi-label">
            النتيجة الصافية {globalFyLabel || ""}
          </div>
          <div className="exec-kpi-value">
            <bdi className="num-bidi">{formatNumber(totalNetResult)}</bdi> <small>د.ج</small>
          </div>
          <div className="exec-kpi-foot">
            <span className={`exec-pill ${companyResults.length > 0 ? (totalNetResult >= 0 ? "is-pos" : "is-neg") : "is-neutral"}`}>
              {companyResults.length > 0 ? "بعد المنح" : "قيد الإعداد"}
            </span>
            <span>
              {companyResults.length > 0
                ? `${companyResults.length} ميزانيات معتمدة`
                : `${subsidiaries.length} شركات فرعية`}
            </span>
            <button
              type="button"
              className="exec-src-btn"
              onClick={() =>
                setActiveSource({
                  title: "النتيجة الصافية للسنة",
                  value: formatDzd(totalNetResult),
                  formula:
                    "مجموع صافي النتائج المعتمدة للشركات الفرعية بعد خصم المنح المقررة.",
                  tables: [
                    "سجل الميزانيات المعتمدة للسنة",
                    "سجل المنح المقتطعة من الأرباح",
                  ],
                })
              }
            >
              المصدر ↗
            </button>
          </div>
        </div>

        <div className="card exec-kpi-card">
          <div className="exec-kpi-label">الاستحقاقات القائمة</div>
          <div className="exec-kpi-value">
            <span>{formatNumber(pendingEntNum)}</span> <small>د.ج</small>
          </div>
          <div className="exec-kpi-foot">
            <span className="exec-pill is-info">
              {pendingEntNum > 0 ? "غير مسحوب" : "مسوّى"}
            </span>
            <span>المدفوع: {formatNumber(totalPaidNum)} د.ج</span>
            {partnerDebtsNum > 0 && (
              <span className="exec-pill is-neg">
                ديون على الشركاء: {formatNumber(partnerDebtsNum)} د.ج
              </span>
            )}
            <button
              type="button"
              className="exec-src-btn"
              onClick={() =>
                setActiveSource({
                  title: "الاستحقاقات القائمة",
                  value: formatDzd(pendingEntNum),
                  formula:
                    `صافي المستحق (الموجب + السالب: ${formatDzd(totalEntNum)}) مطروحاً منه المدفوع (${formatDzd(totalPaidNum)}) والمُعاد ضخه (${formatDzd(totalReinvestedNum)})${partnerDebtsNum > 0 ? ` — مع ديون مستقلة على الشركاء بقيمة ${formatDzd(partnerDebtsNum)}` : ""}.`,
                  tables: [
                    "سجل الاستحقاقات السنوية المعتمدة (مقاصة داخل نفس الشريك والشركة والسنة)",
                    "سجل المدفوعات وإعادة الضخ",
                  ],
                })
              }
            >
              المصدر ↗
            </button>
          </div>
        </div>

        <div className="card exec-kpi-card">
          <div className="exec-kpi-label">المهام المنتظرة</div>
          <div className="exec-kpi-value">
            <span>{actionableTasks.length}</span>{" "}
            <small>{actionableTasks.length === 1 ? "مهمة" : "مهام"}</small>
          </div>
          <div className="exec-kpi-foot">
            <span className={`exec-pill ${actionableTasks.length > 0 ? "is-warn" : "is-pos"}`}>
              {actionableTasks.length > 0 ? "تحتاج إجراءً" : "لا مهام معلقة"}
            </span>
            <span>
              {dashboard?.cards?.companies_count ?? 0} شركات ·{" "}
              {dashboard?.cards?.participants_count ?? 0} مشاركين
            </span>
            <button
              type="button"
              className="exec-src-btn"
              onClick={() =>
                setActiveSource({
                  title: "المهام والكيانات النشطة",
                  value: `${actionableTasks.length} مهام · ${dashboard?.cards?.participants_count ?? 0} مشاركين`,
                  formula:
                    "تجميع المعاملات بانتظار الاعتماد ومتطلبات تهيئة السنة التجارية والميزانيات.",
                  tables: [
                    "سجل الشركات التابعة النشطة",
                    "سجل المشاركات الفعّالة",
                  ],
                })
              }
            >
              المصدر ↗
            </button>
          </div>
        </div>
      </div>
      )}
      {/* Main Executive 2-Column Asymmetric Layout: Subsidiary Performance + Allocation Bars & Consistency */}
      <div className="exec-grid-2-1">
        <div className="panel exec-panel-flush">
          <div className="exec-card-head">
            <div>
              <h3 style={{ margin: 0 }}>أداء الشركات الفرعية</h3>
              <span className="exec-card-sub">
                رأس المال المخصّص والنتيجة بعد المنح وحصة المال — انقر على اسم الشركة لفتح ميزانيتها
              </span>
            </div>
            <div className="exec-legend">
              <span><i className="dot-emerald" aria-hidden="true" /> حصة الجهد</span>
              <span><i className="dot-blue" aria-hidden="true" /> حصة المال</span>
            </div>
          </div>

          <DataTable
            caption="أداء الشركات الفرعية"
            colSpan={6}
            loading={loading}
            error={error}
            onRetry={onRetry}
            exportable={false}
            isEmpty={perfRows.length === 0}
            emptyMessage="لا توجد شركات فرعية مسجلة."
            head={
              <>
                <th>الشركة</th>
                <th>المخصّص</th>
                <th>الصافية</th>
                <th>حصة المال</th>
                <th>المردودية</th>
                <th>الحالة</th>
              </>
            }
          >
            {perfRows.map(({ sub, allocated, netAfterGrants, moneyShareAmt, roiPct, status }) => (
              <tr
                key={sub.id}
                className="exec-clickable-row"
                onClick={() => openSubsidiaryBudget(String(sub.id))}
              >
                <td>
                  <button
                    type="button"
                    className="row-select-btn"
                    onClick={(e) => {
                      e.stopPropagation();
                      openSubsidiaryBudget(String(sub.id));
                    }}
                  >
                    {sub.name}
                  </button>
                  <div className="exec-sub-meta">
                    جهد {formatRatioPercent(sub.effort_share || 0)} · مال{" "}
                    {formatRatioPercent(sub.money_share || 0)}
                  </div>
                </td>
                <td className="exec-num"><bdi className="num-bidi">{formatNumber(allocated)}</bdi></td>
                <td
                  className={`exec-num ${
                    netAfterGrants !== null && netAfterGrants < 0 ? "is-neg-text" : "is-strong-num"
                  }`}
                >
                  {netAfterGrants !== null ? (
                    <bdi className="num-bidi">{formatNumber(netAfterGrants)}</bdi>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="exec-num">
                  {moneyShareAmt !== null ? (
                    <bdi className="num-bidi">{formatNumber(moneyShareAmt)}</bdi>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="exec-num">
                  {roiPct !== null ? `${roiPct.toFixed(2)}%` : "—"}
                </td>
                <td>
                  <StatusBadge status={status} />
                </td>
              </tr>
            ))}
            {perfRows.length > 0 && (
              <tr className="exec-tfoot-row">
                <td><strong>المجموع</strong></td>
                <td className="exec-num"><strong>{formatNumber(totalSubAllocated)}</strong></td>
                <td className="exec-num">
                  <strong>{companyResults.length > 0 ? formatNumber(totalNetResult) : "—"}</strong>
                </td>
                <td className="exec-num">
                  <strong>{companyResults.length > 0 ? formatNumber(totalMoneyShare) : "—"}</strong>
                </td>
                <td className="exec-num">—</td>
                <td />
              </tr>
            )}
          </DataTable>
        </div>

        <div className="exec-side-stack">
          {/* Interactive SVG Capital Allocation Donut */}
          <div className="panel">
            <div className="exec-side-head">
              <h3 style={{ margin: 0 }}>توزيع رأس المال</h3>
              <button
                type="button"
                className="exec-src-btn"
                onClick={() => setScreen("S05")}
              >
                التفاصيل
              </button>
            </div>
            {!isDataReady ? (
              <div className="table-loading-stack" style={{ padding: "1.5rem 0" }} aria-live="polite">
                <span className="table-spinner" aria-hidden="true" />
                <span>جارٍ تحميل توزيع رأس المال…</span>
              </div>
            ) : (
              <>
                <CapitalDonutChart
                  slices={buildCapitalSlices(scopedSubsidiaries, isScopedSub ? 0 : unallocNum)}
                  total={isScopedSub ? totalSubAllocated : poolNum}
                  onSelectSlice={(subId) => openSubsidiaryBudget(subId)}
                />
                <div className={`exec-balance-banner ${unallocNum === 0 ? "is-ok" : "is-warn"}`} style={{ marginTop: "0.75rem" }}>
                  {unallocNum === 0
                    ? "✓ مجموع التخصيصات يساوي رأس المال المجمّع تماماً."
                    : `رصيد غير مخصّص في صندوق الأم: ${formatDzd(unallocNum)}`}
                </div>
              </>
            )}
          </div>

          {/* 6 Periodic Consistency Checks */}
          <div className="panel">
            <div className="exec-side-head">
              <h3 style={{ margin: 0 }}>حالة الاتساق</h3>
              {loading && checks.length === 0 ? (
                <span className="exec-pill is-neutral">جارٍ الفحص…</span>
              ) : checks.length === 0 ? (
                <span className="exec-pill is-neutral">بانتظار الفحص</span>
              ) : (
                <span
                  className={`badge ${
                    passedCount === checks.length ? "badge-approved" : "badge-incomplete"
                  }`}
                >
                  {passedCount}/{checks.length} سليمة
                </span>
              )}
            </div>
            <ul className="exec-checks-list">
              {checks.map((chk: any) => (
                <li key={chk.command} className="exec-check-row">
                  <span className={chk.passed ? "check-ok" : "check-fail"}>
                    {chk.passed ? "✓" : "✕"} {chk.title_ar}
                  </span>
                  <span className="exec-check-msg">{formatCheckSummary(chk)}</span>
                </li>
              ))}
            </ul>
            {checks.length > 0 && (
              <button
                type="button"
                className="exec-src-btn"
                style={{ marginTop: "0.5rem" }}
                aria-expanded={showConsistencyDetails}
                onClick={() => setShowConsistencyDetails((v) => !v)}
              >
                {showConsistencyDetails ? "إخفاء الجدول التفصيلي" : "عرض الجدول التفصيلي"}
              </button>
            )}
            {showConsistencyDetails && (
              <div style={{ marginTop: "0.75rem" }}>
                <DataTable
                  caption="تفاصيل فحوصات الاتساق"
                  colSpan={3}
                  exportable={false}
                  isEmpty={checks.length === 0}
                  head={
                    <>
                      <th>الفحص</th>
                      <th>الحالة</th>
                      <th>التفاصيل</th>
                    </>
                  }
                >
                  {checks.map((chk: any) => (
                    <tr key={chk.command}>
                      <td>{chk.title_ar}</td>
                      <td>
                        <StatusBadge status={chk.passed ? "approved" : "draft_incomplete"} />
                      </td>
                      <td>{formatCheckSummary(chk)}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom 2-Column Grid: Recent Capital Operations + Actionable Pending Tasks */}
      <div className="exec-grid-2">
        <div className="panel">
          <div className="exec-side-head">
            <h3 style={{ margin: 0 }}>أحدث الحركات الرأسمالية</h3>
            <button
              type="button"
              className="exec-src-btn"
              onClick={() => setScreen("S05")}
            >
              عرض الكل ←
            </button>
          </div>
          <DataTable
            caption="أحدث الحركات الرأسمالية"
            colSpan={4}
            loading={loading}
            exportable={false}
            isEmpty={(dashboard?.recent_capital_operations ?? []).length === 0}
            emptyMessage="لا توجد حركات رأسمالية بعد."
            head={
              <>
                <th>التاريخ</th>
                <th>النوع</th>
                <th>مرجع القرار</th>
                <th>البيان</th>
              </>
            }
          >
            {(dashboard?.recent_capital_operations ?? []).slice(0, 6).map((op: any) => (
              <tr key={op.id}>
                <td>{formatDate(op.effective_on)}</td>
                <td>{translateAction(op.kind)}</td>
                <td>{op.decision_ref || "—"}</td>
                <td>{op.note || "—"}</td>
              </tr>
            ))}
          </DataTable>
        </div>

        <div className="panel">
          <div className="exec-side-head">
            <h3 style={{ margin: 0 }}>المهام المنتظرة</h3>
            <span className="exec-pill is-neutral">{actionableTasks.length} مهمة</span>
          </div>
          {actionableTasks.length === 0 ? (
            <div className="exec-balance-banner is-ok">
              ✓ كافة المهام والاعتمادات مكتملة حالياً.
            </div>
          ) : (
            <div className="exec-tasks-list">
              {actionableTasks.map((task) => (
                <div key={task.id} className="exec-task-item">
                  <span className={`exec-pill is-${task.tagTone}`}>{task.tag}</span>
                  <div className="exec-task-body">
                    <strong>{task.title}</strong>
                    <span>{task.subtitle}</span>
                  </div>
                  <button
                    type="button"
                    className="exec-task-action"
                    onClick={() => (task.onAction ? task.onAction() : setScreen(task.targetScreen))}
                  >
                    معالجة
                  </button>
                </div>
              ))}
            </div>
          )}

          {(dashboard?.active_loans ?? []).length > 0 && (
            <div style={{ marginTop: "1rem" }}>
              <h4 style={{ margin: "0 0 0.5rem" }}>السلف النشطة بين الشركات</h4>
              <DataTable
                caption="ملخص السلف القائمة بين الشركات"
                colSpan={4}
                exportable={false}
                head={
                  <>
                    <th>الممولة</th>
                    <th>المستفيدة</th>
                    <th>المبلغ</th>
                    <th>القائم</th>
                  </>
                }
              >
                {(dashboard?.active_loans ?? []).map((ln: any) => (
                  <tr key={ln.id}>
                    <td>{ln.lender_name}</td>
                    <td>{ln.borrower_name}</td>
                    <td>{formatDzd(ln.amount)}</td>
                    <td>{formatDzd(ln.remaining)}</td>
                  </tr>
                ))}
              </DataTable>
            </div>
          )}
        </div>
      </div>

      {/* Group Capital Flow Map (collapsible) */}
      <div className="org-map-collapsible">
        <div className="org-map-toggle-row">
          <button
            type="button"
            className="btn btn-secondary"
            aria-expanded={orgMapOpen}
            onClick={() => setOrgMapOpen((v) => !v)}
          >
            {orgMapOpen ? "إخفاء خريطة تدفق رأس المال" : "عرض خريطة تدفق رأس المال"}
          </button>
        </div>
        {orgMapOpen && isDataReady && (
          <GroupOrgMap
            parentName={parentCompanyName}
            poolBalance={poolNum}
            unallocatedBalance={unallocNum}
            subsidiaries={scopedSubsidiaries}
            onSelectSubsidiary={(subId) => openSubsidiaryBudget(subId)}
          />
        )}
      </div>

      <SourceDrawer source={activeSource} onClose={() => setActiveSource(null)} />
      <ProfitSimulatorModal
        open={showSimulator}
        onClose={() => setShowSimulator(false)}
        subsidiaries={subsidiaries}
      />
    </div>
  );
};
