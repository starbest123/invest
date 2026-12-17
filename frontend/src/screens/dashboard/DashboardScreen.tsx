import React from "react";
import {
  formatDzd,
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
import { Amount, LtrBdi, Pct, StatusIcon } from "../../components/ui";

/**
 * Isolates signed numbers, percentages, ISO dates, and Latin tokens inside
 * `<bdi dir="ltr">` inside dynamic Arabic sentences without changing text content.
 */
function renderWithBdi(text: string): React.ReactNode {
  const parts = text.split(/([+-]?\d{4}-\d{2}-\d{2}|[+-]?\d[\d,]*(?:\.\d+)?%?|[A-Za-z][A-Za-z0-9_-]{1,})/g);
  return parts.map((part, idx) => {
    if (!part) return null;
    if (/^([+-]?\d{4}-\d{2}-\d{2}|[+-]?\d[\d,]*(?:\.\d+)?%?|[A-Za-z][A-Za-z0-9_-]{1,})$/.test(part)) {
      return (
        <LtrBdi key={idx}>
          {part}
        </LtrBdi>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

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
            <h1>الرئيسية والمهام</h1>
            <p className="page-subtitle">تعذر تحميل بيانات لوحة المتابعة من الخادم.</p>
          </div>
        </div>
        <div className="panel screen-error-panel" role="alert">
          <div className="screen-error-head">
            <StatusIcon tone="error" size={20} />
            <h2>تعذر تحميل لوحة المتابعة</h2>
          </div>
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
      status: res
        ? netAfterGrants !== null && netAfterGrants < 0
          ? "loss"
          : "approved"
        : sub.latest_budget_status || "draft",
    };
  });

  const totalSubAllocated = perfRows.reduce((s, r) => s + r.allocated, 0);
  const totalMoneyShare = perfRows.reduce((s, r) => s + (r.moneyShareAmt ?? 0), 0);

  // Unified actionable tasks list (single source of truth — zero dropped tasks/links)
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
          <h1>الرئيسية والمهام</h1>
          <p className="page-subtitle">
            صورة تنفيذية للسنة التجارية{" "}
            {globalFyLabel ? <LtrBdi>{globalFyLabel}</LtrBdi> : "الحالية"} · النطاق:{" "}
            {selectedSub ? selectedSub.name : "المجموعة كاملة"} — كل رقم قابل للتتبع إلى سجله الأصلي.
          </p>
        </div>
        <div className="ds-header-actions exec-page-actions">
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

      {/* System Alerts — all alerts preserved with warning icon + BiDi-safe numbers/dates */}
      {(dashboard?.alerts ?? []).length > 0 && (
        <div className="exec-alerts-stack" aria-label="تنبيهات النظام">
          {(dashboard?.alerts ?? []).map((al: string, idx: number) => (
            <div key={idx} className="alert-warning alert-with-icon exec-alert-item" role="status">
              <StatusIcon tone="warning" size={18} />
              <div className="alert-with-icon-body">
                <strong>تنبيه: </strong>
                {renderWithBdi(al)}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Unified Urgent & Pending Tasks Section (single source — no duplicate bottom list) */}
      {isDataReady && (
        <section className="urgent-tasks-strip" aria-label="المهام المنتظرة والعاجلة">
          <div className="urgent-tasks-strip-head">
            <div className="exec-tasks-head-title">
              <StatusIcon
                tone={actionableTasks.length > 0 ? "warning" : "success"}
                size={18}
              />
              <strong>
                المهام المنتظرة (<LtrBdi>{actionableTasks.length}</LtrBdi>)
              </strong>
            </div>
            <span className="exec-tasks-head-hint">
              {actionableTasks.length > 0
                ? "اضغط على أي مهمة للانتقال مباشرة إلى شاشتها"
                : "كافة المهام والاعتمادات مكتملة حالياً"}
            </span>
          </div>
          {actionableTasks.length > 0 && (
            <div className="exec-tasks-unified-grid">
              {actionableTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  className="exec-task-btn"
                  onClick={() => (task.onAction ? task.onAction() : setScreen(task.targetScreen))}
                >
                  <span className={`exec-pill is-${task.tagTone}`}>{task.tag}</span>
                  <span className="exec-task-btn-body">
                    <strong>{renderWithBdi(task.title)}</strong>
                    <span>{renderWithBdi(task.subtitle)}</span>
                  </span>
                  <span className="exec-task-btn-cta" aria-hidden="true">
                    معالجة ←
                  </span>
                </button>
              ))}
            </div>
          )}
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
              <LtrBdi>{formatNumber(poolNum)}</LtrBdi> <small>د.ج</small>
            </div>
            <div className="exec-kpi-foot">
              <span className={`exec-pill ${unallocNum > 0 ? "is-warn" : "is-pos"}`}>
                {unallocNum > 0 ? "غير مخصّص جزئياً" : "متوازن"}
              </span>
              <span>
                {unallocNum > 0 ? (
                  <>
                    غير مخصّص: <Amount value={unallocNum} />
                  </>
                ) : (
                  <>
                    مخصّص بالكامل <LtrBdi>100%</LtrBdi>
                  </>
                )}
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
              النتيجة الصافية {globalFyLabel ? <LtrBdi>{globalFyLabel}</LtrBdi> : ""}
            </div>
            <div className="exec-kpi-value">
              <LtrBdi>{formatNumber(totalNetResult)}</LtrBdi> <small>د.ج</small>
            </div>
            <div className="exec-kpi-foot">
              <span
                className={`exec-pill ${
                  companyResults.length > 0
                    ? totalNetResult >= 0
                      ? "is-pos"
                      : "is-neg"
                    : "is-neutral"
                }`}
              >
                {companyResults.length > 0 ? "بعد المنح" : "قيد الإعداد"}
              </span>
              <span>
                {companyResults.length > 0 ? (
                  <>
                    <LtrBdi>{companyResults.length}</LtrBdi> ميزانيات معتمدة
                  </>
                ) : (
                  <>
                    <LtrBdi>{subsidiaries.length}</LtrBdi> شركات فرعية
                  </>
                )}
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
              <LtrBdi>{formatNumber(pendingEntNum)}</LtrBdi> <small>د.ج</small>
            </div>
            <div className="exec-kpi-foot">
              <span className="exec-pill is-info">
                {pendingEntNum > 0 ? "غير مسحوب" : "مسوّى"}
              </span>
              <span>
                المدفوع: <Amount value={totalPaidNum} />
              </span>
              {partnerDebtsNum > 0 && (
                <span className="exec-pill is-neg">
                  ديون على الشركاء: <Amount value={partnerDebtsNum} />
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
              <LtrBdi>{actionableTasks.length}</LtrBdi>{" "}
              <small>{actionableTasks.length === 1 ? "مهمة" : "مهام"}</small>
            </div>
            <div className="exec-kpi-foot">
              <span className={`exec-pill ${actionableTasks.length > 0 ? "is-warn" : "is-pos"}`}>
                {actionableTasks.length > 0 ? "تحتاج إجراءً" : "لا مهام"}
              </span>
              <span>
                <LtrBdi>{dashboard?.cards?.companies_count ?? 0}</LtrBdi> شركات ·{" "}
                <LtrBdi>{dashboard?.cards?.participants_count ?? 0}</LtrBdi> مشاركين
              </span>
              <button
                type="button"
                className="exec-src-btn"
                onClick={() =>
                  setActiveSource({
                    title: "المهام المنتظرة والاعتمادات",
                    value: `${actionableTasks.length} مهمة`,
                    formula:
                      "مجموع المعاملات المقدّمة بانتظار الاعتماد (الميزانيات، التوزيعات، السلف، الأصول) مضافاً إليها التنبيهات التنظيمية.",
                    tables: [
                      "جدول الميزانيات الختامية",
                      "جدول التوزيعات والاستحقاقات",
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

      {/* Main Executive 2-Column Asymmetric Layout: Subsidiary Performance + Allocation & Consistency */}
      <div className="exec-grid-2-1">
        <div className="panel exec-panel-flush exec-perf-panel mobile-cards-panel">
          <div className="exec-card-head">
            <div>
              <h2 className="exec-panel-title">أداء الشركات الفرعية</h2>
              <span className="exec-card-sub">
                رأس المال المخصّص والنتيجة بعد المنح وحصة المال — انقر على اسم الشركة لفتح ميزانيتها
              </span>
            </div>
            <div className="exec-legend">
              <span>
                <i className="dot-emerald" aria-hidden="true" /> حصة الجهد
              </span>
              <span>
                <i className="dot-blue" aria-hidden="true" /> حصة المال
              </span>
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
                <td data-label="الشركة">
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
                    جهد <Pct fraction={sub.effort_share || 0} /> · مال{" "}
                    <Pct fraction={sub.money_share || 0} />
                  </div>
                </td>
                <td data-label="المخصّص" className="exec-num">
                  <LtrBdi>{formatNumber(allocated)}</LtrBdi>
                </td>
                <td
                  data-label="الصافية"
                  className={`exec-num ${
                    netAfterGrants !== null && netAfterGrants < 0 ? "is-neg-text" : "is-strong-num"
                  }`}
                >
                  {netAfterGrants !== null ? (
                    <LtrBdi>{formatNumber(netAfterGrants)}</LtrBdi>
                  ) : (
                    "—"
                  )}
                </td>
                <td data-label="حصة المال" className="exec-num">
                  {moneyShareAmt !== null ? (
                    <LtrBdi>{formatNumber(moneyShareAmt)}</LtrBdi>
                  ) : (
                    "—"
                  )}
                </td>
                <td data-label="المردودية" className="exec-num">
                  {roiPct !== null ? <LtrBdi>{`${roiPct.toFixed(2)}%`}</LtrBdi> : "—"}
                </td>
                <td data-label="الحالة">
                  <StatusBadge status={status} />
                </td>
              </tr>
            ))}
            {perfRows.length > 0 && (
              <tr className="exec-tfoot-row">
                <td data-label="المجموع">
                  <strong>المجموع</strong>
                </td>
                <td data-label="المخصّص" className="exec-num">
                  <strong>
                    <LtrBdi>{formatNumber(totalSubAllocated)}</LtrBdi>
                  </strong>
                </td>
                <td data-label="الصافية" className="exec-num">
                  <strong>
                    {companyResults.length > 0 ? <LtrBdi>{formatNumber(totalNetResult)}</LtrBdi> : "—"}
                  </strong>
                </td>
                <td data-label="حصة المال" className="exec-num">
                  <strong>
                    {companyResults.length > 0 ? <LtrBdi>{formatNumber(totalMoneyShare)}</LtrBdi> : "—"}
                  </strong>
                </td>
                <td data-label="المردودية" className="exec-num">—</td>
                <td data-label="الحالة" />
              </tr>
            )}
          </DataTable>
        </div>

        <div className="exec-side-stack">
          {/* Interactive SVG Capital Allocation Donut */}
          <div className="panel">
            <div className="exec-side-head">
              <h2 className="exec-panel-title">توزيع رأس المال</h2>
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
                <div
                  className={`exec-balance-banner alert-with-icon ${
                    unallocNum === 0 ? "is-ok" : "is-warn"
                  }`}
                >
                  <StatusIcon tone={unallocNum === 0 ? "success" : "warning"} size={16} />
                  <div className="alert-with-icon-body">
                    {unallocNum === 0 ? (
                      "مجموع التخصيصات يساوي رأس المال المجمّع تماماً."
                    ) : (
                      <>
                        رصيد غير مخصّص في صندوق الأم: <Amount value={unallocNum} />
                      </>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* 6 Periodic Consistency Checks */}
          <div className="panel">
            <div className="exec-side-head">
              <h2 className="exec-panel-title">حالة الاتساق</h2>
              {loading && checks.length === 0 ? (
                <span className="exec-pill is-neutral">جارٍ الفحص…</span>
              ) : checks.length === 0 ? (
                <span className="exec-pill is-neutral">بانتظار الفحص</span>
              ) : (
                <span
                  className={`badge num-tabular ${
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
                  <span className={`exec-check-label ${chk.passed ? "check-ok" : "check-fail"}`}>
                    <StatusIcon tone={chk.passed ? "success" : "error"} size={15} />
                    <span>{renderWithBdi(String(chk.title_ar ?? ""))}</span>
                  </span>
                  <span className="exec-check-msg">{renderWithBdi(formatCheckSummary(chk))}</span>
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
                      <td>{renderWithBdi(String(chk.title_ar ?? ""))}</td>
                      <td>
                        <StatusBadge status={chk.passed ? "approved" : "draft_incomplete"} />
                      </td>
                      <td>{renderWithBdi(formatCheckSummary(chk))}</td>
                    </tr>
                  ))}
                </DataTable>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom 2-Column Grid: Recent Capital Operations + Active Intercompany Loans */}
      <div className="exec-grid-2">
        <div className="panel mobile-cards-panel">
          <div className="exec-side-head">
            <h2 className="exec-panel-title">أحدث الحركات الرأسمالية</h2>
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
                <td data-label="التاريخ">
                  <LtrBdi>{formatDate(op.effective_on)}</LtrBdi>
                </td>
                <td data-label="النوع">{translateAction(op.kind)}</td>
                <td data-label="مرجع القرار">
                  {op.decision_ref ? <LtrBdi mono>{op.decision_ref}</LtrBdi> : "—"}
                </td>
                <td data-label="البيان">{op.note || "—"}</td>
              </tr>
            ))}
          </DataTable>
        </div>

        <div className="panel mobile-cards-panel">
          <div className="exec-side-head">
            <h2 className="exec-panel-title">السلف النشطة بين الشركات</h2>
            <button
              type="button"
              className="exec-src-btn"
              onClick={() => setScreen("S11")}
            >
              عرض الكل ←
            </button>
          </div>
          <DataTable
            caption="ملخص السلف القائمة بين الشركات"
            colSpan={4}
            loading={loading}
            exportable={false}
            isEmpty={(dashboard?.active_loans ?? []).length === 0}
            emptyMessage="لا توجد سلف قائمة بين الشركات حالياً."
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
                <td data-label="الممولة">{ln.lender_name}</td>
                <td data-label="المستفيدة">{ln.borrower_name}</td>
                <td data-label="المبلغ">
                  <Amount value={ln.amount} />
                </td>
                <td data-label="القائم">
                  <Amount value={ln.remaining} />
                </td>
              </tr>
            ))}
          </DataTable>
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
