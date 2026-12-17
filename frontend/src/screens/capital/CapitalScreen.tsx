import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import { BalanceCheck } from "../../components/SharedComponents";
import { formatDate } from "../../utils/format";
import { DataTable } from "../../components/DataTable";
import { CapitalWizardKind, CapitalWizardModal } from "../../components/CapitalWizardModal";
import { Amount, LtrBdi } from "../../components/ui/Bdi";
import { StatusIcon } from "../../components/ui/AlertIcon";

export interface CapitalScreenProps {
  guard: SubmitGuard;
  isAdmin: boolean;
  capitalActionTab: "add" | "withdraw" | "reallocate";
  setCapitalActionTab: (tab: "add" | "withdraw" | "reallocate") => void;
  currentPoolNum: number;
  currentAllocNum: number;
  currentUnallocNum: number;
  showAllocModal: boolean;
  allocModalPartName: string;
  setShowAllocModal: React.Dispatch<React.SetStateAction<boolean>>;
  allocModalAvail: number;
  allocModalSum: number;
  allocModalMinDate: string;
  allocModalDate: string;
  setAllocModalDate: React.Dispatch<React.SetStateAction<string>>;
  allocModalRef: string;
  setAllocModalRef: React.Dispatch<React.SetStateAction<string>>;
  allocModalRows: { subsidiary_id: string; amount: string }[];
  setAllocModalRows: React.Dispatch<
    React.SetStateAction<{ subsidiary_id: string; amount: string }[]>
  >;
  subsidiaries: any[];
  activeSubsidiaries?: any[];
  budgets?: any[];
  fiscalYears?: any[];
  clearMessages: () => void;
  allocModalPartId: string;
  allocModalSourceCmId: number | null;
  token: string | null;
  setSuccessMsg: React.Dispatch<React.SetStateAction<string>>;
  allocModalRemaining: number;
  setCapitalOverview: React.Dispatch<React.SetStateAction<any>>;
  globalFyLabel: string;
  loadCommonData: (activeToken: string | null) => Promise<void>;
  setErrorMsg: React.Dispatch<React.SetStateAction<string>>;
  capAmount: string;
  setCapAmount: React.Dispatch<React.SetStateAction<string>>;
  newPoolNum: number;
  capPartId: string;
  setCapPartId: React.Dispatch<React.SetStateAction<string>>;
  participants: any[];
  capDate: string;
  setCapDate: React.Dispatch<React.SetStateAction<string>>;
  capRef: string;
  setCapRef: React.Dispatch<React.SetStateAction<string>>;
  openAllocationModal: (opts: {
    participationId: number | string;
    participantName: string;
    availableAmount: number | string;
    defaultDate: string;
    minDate?: string | null;
    sourceCmId?: number | null;
  }) => void;
  capAllocSubId: string;
  setCapAllocSubId: React.Dispatch<React.SetStateAction<string>>;
  reallocFromSubId: string;
  setReallocFromSubId: React.Dispatch<React.SetStateAction<string>>;
  reallocToSubId: string;
  setReallocToSubId: React.Dispatch<React.SetStateAction<string>>;
  reallocAmount: string;
  setReallocAmount: React.Dispatch<React.SetStateAction<string>>;
  reallocDate: string;
  setReallocDate: React.Dispatch<React.SetStateAction<string>>;
  reallocRef: string;
  setReallocRef: React.Dispatch<React.SetStateAction<string>>;
  capitalOverview: any;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export const CapitalScreen: React.FC<CapitalScreenProps> = ({
  guard: _guard,
  isAdmin,
  capitalActionTab: _capitalActionTab,
  setCapitalActionTab: _setCapitalActionTab,
  currentPoolNum,
  currentAllocNum,
  currentUnallocNum,
  showAllocModal: _showAllocModal,
  allocModalPartName: _allocModalPartName,
  setShowAllocModal: _setShowAllocModal,
  allocModalAvail: _allocModalAvail,
  allocModalSum: _allocModalSum,
  allocModalMinDate: _allocModalMinDate,
  allocModalDate: _allocModalDate,
  setAllocModalDate: _setAllocModalDate,
  allocModalRef: _allocModalRef,
  setAllocModalRef: _setAllocModalRef,
  allocModalRows: _allocModalRows,
  setAllocModalRows: _setAllocModalRows,
  subsidiaries,
  activeSubsidiaries,
  budgets = [],
  fiscalYears = [],
  clearMessages: _clearMessages,
  allocModalPartId: _allocModalPartId,
  allocModalSourceCmId: _allocModalSourceCmId,
  token,
  setSuccessMsg,
  allocModalRemaining: _allocModalRemaining,
  setCapitalOverview,
  globalFyLabel,
  loadCommonData,
  setErrorMsg: _setErrorMsg,
  capAmount: _capAmount,
  setCapAmount: _setCapAmount,
  newPoolNum: _newPoolNum,
  capPartId: _capPartId,
  setCapPartId: _setCapPartId,
  participants,
  capDate: _capDate,
  setCapDate: _setCapDate,
  capRef: _capRef,
  setCapRef: _setCapRef,
  openAllocationModal: _openAllocationModal,
  capAllocSubId: _capAllocSubId,
  setCapAllocSubId: _setCapAllocSubId,
  reallocFromSubId: _reallocFromSubId,
  setReallocFromSubId: _setReallocFromSubId,
  reallocToSubId: _reallocToSubId,
  setReallocToSubId: _setReallocToSubId,
  reallocAmount: _reallocAmount,
  setReallocAmount: _setReallocAmount,
  reallocDate: _reallocDate,
  setReallocDate: _setReallocDate,
  reallocRef: _reallocRef,
  setReallocRef: _setReallocRef,
  capitalOverview,
  loading = false,
  error = null,
  onRetry,
}) => {
  const [showWizard, setShowWizard] = React.useState(false);
  const [wizardKind, setWizardKind] = React.useState<CapitalWizardKind>("add");
  const [wizardPartId, setWizardPartId] = React.useState<string>("");
  const [tableTab, setTableTab] = React.useState<"balances" | "movements" | "allocations">("balances");

  const hasData = Boolean(capitalOverview);

  const visibleInvestorBalances = (capitalOverview?.investor_balances ?? []).filter(
    (ib: any) =>
      Number(ib.total_capital || 0) > 0 || Number(ib.unallocated_capital || 0) > 0
  );

  return (
    <div className="screen-stack ds-capital-page">
      <div className="page-header">
        <div>
          <h1>رأس المال والحركات الرأسمالية</h1>
          <p className="page-subtitle">
            دفتر الأستاذ لحركات رأس المال وتخصيصاته للفرعيات مع حساب الوزن الزمني بالأيام
          </p>
        </div>
        {isAdmin && (
          <div className="ds-header-actions">
            <button
              type="button"
              className="btn ds-btn-wizard"
              disabled={loading || (Boolean(error) && !hasData)}
              onClick={() => {
                setWizardKind("add");
                setWizardPartId("");
                setShowWizard(true);
              }}
            >
              + عملية رأسمالية موحّدة (3 خطوات)
            </button>
          </div>
        )}
      </div>

      {error && !hasData ? (
        <div className="screen-error-panel" role="alert">
          <div className="screen-error-title">
            <StatusIcon tone="error" size={18} />
            <span>تعذر تحميل بيانات رأس المال</span>
          </div>
          <p className="screen-error-desc">{error}</p>
          {onRetry && (
            <button type="button" className="btn btn-secondary" onClick={onRetry}>
              إعادة المحاولة
            </button>
          )}
        </div>
      ) : loading && !hasData ? (
        <div className="card-grid" aria-busy="true" aria-label="جارٍ تحميل أرصدة رأس المال">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card skeleton-card">
              <div className="skeleton-line skeleton-line-sm" />
              <div className="skeleton-line skeleton-line-lg" />
            </div>
          ))}
        </div>
      ) : (
        <BalanceCheck
          poolTotal={currentPoolNum}
          allocatedTotal={currentAllocNum}
          unallocatedTotal={currentUnallocNum}
        />
      )}

      <CapitalWizardModal
        open={showWizard}
        onClose={() => setShowWizard(false)}
        initialKind={wizardKind}
        initialParticipationId={wizardPartId}
        participants={participants}
        subsidiaries={subsidiaries}
        activeSubsidiaries={activeSubsidiaries}
        budgets={budgets}
        fiscalYears={fiscalYears}
        capitalOverview={capitalOverview}
        globalFyLabel={globalFyLabel}
        token={token}
        onCompleted={async (msg) => {
          setSuccessMsg(msg);
          const fyQ = globalFyLabel ? `?fiscal_year=${encodeURIComponent(globalFyLabel)}` : "";
          setCapitalOverview(await apiFetch(`/api/capital/${fyQ}`, {}, token));
          await loadCommonData(token);
        }}
      />

      {/* Subsidiary Allocations Summary Cards */}
      {(capitalOverview?.subsidiary_allocations ?? []).length > 0 && (
        <div className="capital-summary-grid">
          <div className="card ds-card-unallocated capital-summary-card">
            <div className="card-title">صندوق الشركة الأم (غير مخصّص)</div>
            <div className="card-value cell-nowrap">
              <Amount value={capitalOverview?.unallocated_balance ?? "0.00"} />
            </div>
          </div>
          {(capitalOverview?.subsidiary_allocations ?? []).map((sa: any) => (
            <div className="card card-derived capital-summary-card" key={sa.subsidiary_id}>
              <div className="card-title">تخصيص {sa.subsidiary_name}</div>
              <div className="card-value cell-nowrap">
                <Amount value={sa.allocated} />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Capital Ledger Tables organized in 3 clean tabs */}
      <section className="panel capital-table-panel">
        <div className="tabs-bar capital-tabs-bar" role="tablist" aria-label="جداول رأس المال">
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === "balances"}
            className={`tab-btn ${tableTab === "balances" ? "active" : ""}`}
            onClick={() => setTableTab("balances")}
          >
            أرصدة المستثمرين (<LtrBdi>{visibleInvestorBalances.length}</LtrBdi>)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === "movements"}
            className={`tab-btn ${tableTab === "movements" ? "active" : ""}`}
            onClick={() => setTableTab("movements")}
          >
            حركات صندوق الأم (<LtrBdi>{(capitalOverview?.movements ?? []).length}</LtrBdi>)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tableTab === "allocations"}
            className={`tab-btn ${tableTab === "allocations" ? "active" : ""}`}
            onClick={() => setTableTab("allocations")}
          >
            سجل التخصيصات للفرعيات (
            <LtrBdi>{(capitalOverview?.allocation_movements ?? []).length}</LtrBdi>)
          </button>
        </div>

        {/* Investor Balances (Total = Allocated + Unallocated) & Action Button */}
        {tableTab === "balances" && (
          <div className="capital-tab-section">
            <div className="screen-panel-head">
              <h2>أرصدة المستثمرين في الشركة الأم والأرصدة غير المخصّصة</h2>
            </div>
            <div className="mobile-cards-panel capital-balances-table">
              <DataTable
                caption="أرصدة المستثمرين في الشركة الأم"
                loading={loading}
                error={error}
                onRetry={onRetry}
                head={
                  <>
                    <th>المستثمر</th>
                    <th>إجمالي رأس المال في الأم</th>
                    <th>المخصّص للفرعيات</th>
                    <th>الرصيد غير المخصّص (صندوق الأم)</th>
                    <th>تفصيل التخصيص على الفرعيات</th>
                    {isAdmin && <th data-export-ignore="true">إجراء التخصيص</th>}
                  </>
                }
                colSpan={isAdmin ? 6 : 5}
              >
                {visibleInvestorBalances.map((ib: any) => {
                  const unallocVal = Number(ib.unallocated_capital || 0);
                  const activeSubs = (ib.subsidiary_balances ?? []).filter(
                    (sb: any) => Number(sb.allocated || 0) !== 0
                  );
                  return (
                    <tr key={ib.participation_id}>
                      <td data-label="المستثمر">
                        <strong>{ib.participant_name}</strong>
                      </td>
                      <td data-label="إجمالي رأس المال في الأم" className="cell-nowrap">
                        <Amount value={ib.total_capital} />
                      </td>
                      <td data-label="المخصّص للفرعيات" className="cell-nowrap">
                        <Amount value={ib.allocated_capital} />
                      </td>
                      <td data-label="الرصيد غير المخصّص (صندوق الأم)" className="cell-nowrap">
                        <strong
                          className={
                            unallocVal > 0 ? "capital-unalloc-warn" : "capital-unalloc-ok"
                          }
                        >
                          <Amount value={ib.unallocated_capital} />
                        </strong>
                      </td>
                      <td data-label="تفصيل التخصيص على الفرعيات">
                        {activeSubs.length === 0 ? (
                          <span className="cell-muted">لا يوجد تخصيص للفرعيات بعد</span>
                        ) : (
                          <div className="effort-chips-list">
                            {activeSubs.map((sb: any, idx: number) => (
                              <span
                                key={`${ib.participation_id}-${sb.subsidiary_id ?? idx}`}
                                className="capital-alloc-chip"
                              >
                                <span>{sb.subsidiary_name}:</span>
                                <Amount value={sb.allocated} className="capital-alloc-chip-val" />
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      {isAdmin && (
                        <td data-label="إجراء التخصيص" data-export-ignore="true">
                          {unallocVal > 0 ? (
                            <button
                              type="button"
                              className="btn btn-small capital-action-btn"
                              onClick={() => {
                                setWizardKind("allocate");
                                setWizardPartId(String(ib.participation_id));
                                setShowWizard(true);
                              }}
                            >
                              تخصيص الآن
                            </button>
                          ) : (
                            <span className="badge badge-approved effort-status-badge">
                              <StatusIcon tone="success" size={14} />
                              <span>مخصّص بالكامل</span>
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </DataTable>
            </div>
          </div>
        )}

        {tableTab === "movements" && (
          <div className="capital-tab-section">
            <div className="screen-panel-head">
              <h2>سجل حركات صندوق الشركة الأم (الإيداع والسحب وإعادة الضخ والخسائر)</h2>
            </div>
            <div className="mobile-cards-panel">
              <DataTable
                caption="حركات صندوق الشركة الأم"
                loading={loading}
                error={error}
                onRetry={onRetry}
                head={
                  <>
                    <th>المشارك</th>
                    <th>نوع الحركة</th>
                    <th>المبلغ</th>
                    <th>تاريخ السريان</th>
                    <th>أيام السنة</th>
                    <th>الوزن الزمني</th>
                    <th>تاريخ الإدخال الفعلي</th>
                    <th>مرجع القرار</th>
                  </>
                }
                colSpan={8}
              >
                {(capitalOverview?.movements ?? []).map((m: any) => {
                  const mAmt = Number(m.amount || 0);
                  const linkedAllocAmt =
                    mAmt > 0
                      ? (capitalOverview?.allocation_movements ?? [])
                          .filter(
                            (am: any) =>
                              Number(am.amount || 0) > 0 &&
                              (am.source_capital_movement_id === m.id ||
                                (am.decision_ref === m.decision_ref &&
                                  am.effective_on === m.effective_on &&
                                  am.participant_name === m.participant_name))
                          )
                          .reduce((s: number, am: any) => s + Number(am.amount || 0), 0)
                      : 0;
                  const isPartialAlloc = mAmt > 0 && linkedAllocAmt > 0 && linkedAllocAmt < mAmt;
                  const unallocPartAmt = Math.max(0, mAmt - linkedAllocAmt);
                  return (
                    <tr key={m.id}>
                      <td data-label="المشارك">
                        <strong>{m.participant_name}</strong>
                      </td>
                      <td data-label="نوع الحركة">
                        <span className="badge badge-draft">{m.kind_display}</span>
                      </td>
                      <td data-label="المبلغ" className="cell-nowrap">
                        <Amount value={m.amount} />
                      </td>
                      <td data-label="تاريخ السريان" className="cell-nowrap">
                        <LtrBdi>{formatDate(m.effective_on)}</LtrBdi>
                      </td>
                      <td data-label="أيام السنة" className="cell-nowrap">
                        {m.days_active != null ? (
                          <>
                            <LtrBdi>{m.days_active}</LtrBdi> يوم
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td data-label="الوزن الزمني">
                        {isPartialAlloc ? (
                          <span className="capital-partial-note">
                            <LtrBdi>{m.weight_percent ?? "0.00"}%</LtrBdi> (على المخصّص فقط:{" "}
                            <Amount value={linkedAllocAmt} />؛ غير المخصّص{" "}
                            <Amount value={unallocPartAmt} /> = <LtrBdi>0%</LtrBdi>)
                          </span>
                        ) : m.weight_percent != null && m.weight_percent !== "" ? (
                          <LtrBdi>{m.weight_percent}%</LtrBdi>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td data-label="تاريخ الإدخال الفعلي" className="cell-nowrap">
                        <LtrBdi>{formatDate(m.entered_at)}</LtrBdi>
                      </td>
                      <td data-label="مرجع القرار" className="num-tabular">
                        {m.decision_ref}
                      </td>
                    </tr>
                  );
                })}
              </DataTable>
            </div>
          </div>
        )}

        {tableTab === "allocations" && (
          <div className="capital-tab-section">
            <div className="screen-panel-head">
              <h2>
                سجل حركات التخصيص للفرعيات والمقاصة الداخلية (تاريخ بداية الوزن الزمني الفعلي)
              </h2>
            </div>
            <div className="mobile-cards-panel">
              <DataTable
                caption="حركات التخصيص للفرعيات والمقاصة"
                loading={loading}
                error={error}
                onRetry={onRetry}
                head={
                  <>
                    <th>المستثمر</th>
                    <th>الشركة الفرعية</th>
                    <th>بيان حركة التخصيص / المقاصة</th>
                    <th>المبلغ</th>
                    <th>تاريخ التخصيص (السريان)</th>
                    <th>{globalFyLabel ? `أيام السنة (${globalFyLabel})` : "أيام السنة"}</th>
                    <th>{globalFyLabel ? `الوزن الزمني (${globalFyLabel})` : "الوزن الزمني"}</th>
                    <th>مرجع القرار</th>
                  </>
                }
                colSpan={8}
              >
                {(capitalOverview?.allocation_movements ?? []).map((am: any) => (
                  <tr key={am.id}>
                    <td data-label="المستثمر">
                      <strong>{am.participant_name}</strong>
                    </td>
                    <td data-label="الشركة الفرعية">{am.subsidiary_name}</td>
                    <td data-label="بيان حركة التخصيص / المقاصة">
                      <span className="badge badge-draft">{am.kind_display}</span>
                    </td>
                    <td data-label="المبلغ" className="cell-nowrap">
                      <Amount value={am.amount} />
                    </td>
                    <td data-label="تاريخ التخصيص (السريان)" className="cell-nowrap">
                      <LtrBdi>{formatDate(am.effective_on)}</LtrBdi>
                    </td>
                    <td data-label="أيام السنة" className="cell-nowrap">
                      {am.days_active != null ? (
                        <>
                          <LtrBdi>{am.days_active}</LtrBdi> يوم
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="الوزن الزمني" className="cell-nowrap">
                      {am.weight_percent != null && am.weight_percent !== "" ? (
                        <LtrBdi>{am.weight_percent}%</LtrBdi>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td data-label="مرجع القرار" className="num-tabular">
                      {am.decision_ref}
                    </td>
                  </tr>
                ))}
              </DataTable>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
