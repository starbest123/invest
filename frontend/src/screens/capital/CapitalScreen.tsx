import React from "react";
import { apiFetch } from "../../api";
import { SubmitGuard } from "../../hooks/useSubmitGuard";
import {
  BalanceCheck,
  DecisionRef,
  formatDzd,
  ImpactSummary,
  MoneyInput,
  SubmitReason,
} from "../../components/SharedComponents";
import { DateField } from "../../components/DateField";
import { formatDate } from "../../utils/format";
import { AllocationModal } from "./AllocationModal";
import { DataTable } from "../../components/DataTable";
import { CapitalWizardKind, CapitalWizardModal } from "../../components/CapitalWizardModal";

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
}

export const CapitalScreen: React.FC<CapitalScreenProps> = ({
  guard,
  isAdmin,
  capitalActionTab,
  setCapitalActionTab,
  currentPoolNum,
  currentAllocNum,
  currentUnallocNum,
  showAllocModal,
  allocModalPartName,
  setShowAllocModal,
  allocModalAvail,
  allocModalSum,
  allocModalMinDate,
  allocModalDate,
  setAllocModalDate,
  allocModalRef,
  setAllocModalRef,
  allocModalRows,
  setAllocModalRows,
  subsidiaries,
  activeSubsidiaries,
  clearMessages,
  allocModalPartId,
  allocModalSourceCmId,
  token,
  setSuccessMsg,
  allocModalRemaining,
  setCapitalOverview,
  globalFyLabel,
  loadCommonData,
  setErrorMsg,
  capAmount,
  setCapAmount,
  newPoolNum,
  capPartId,
  setCapPartId,
  participants,
  capDate,
  setCapDate,
  capRef,
  setCapRef,
  openAllocationModal,
  capAllocSubId,
  setCapAllocSubId,
  reallocFromSubId,
  setReallocFromSubId,
  reallocToSubId,
  setReallocToSubId,
  reallocAmount,
  setReallocAmount,
  reallocDate,
  setReallocDate,
  reallocRef,
  setReallocRef,
  capitalOverview,
}) => {
  const depositReasons = [
    ...(Number(capAmount || 0) > 0 ? [] : ["أدخل مبلغ إيداع أكبر من صفر."]),
    ...(capPartId ? [] : ["اختر المشارك."]),
    ...(capDate ? [] : ["أدخل تاريخ الإيداع في الأم."]),
  ];
  const withdrawReasons = capDate ? [] : ["أدخل تاريخ السحب."];
  const capitalReallocReasons = reallocDate ? [] : ["أدخل تاريخ إعادة التخصيص."];
  const [showWizard, setShowWizard] = React.useState(false);
  const [wizardKind, setWizardKind] = React.useState<CapitalWizardKind>("add");
  const [wizardPartId, setWizardPartId] = React.useState<string>("");
  const [tableTab, setTableTab] = React.useState<"balances" | "movements" | "allocations">("balances");

  return (
    <div className="ds-capital-page">
      <div className="page-header">
        <div>
          <h2>رأس المال والحركات الرأسمالية</h2>
          <p className="page-subtitle">
            دفتر الأستاذ لحركات رأس المال وتخصيصاته للفرعيات مع حساب الوزن الزمني بالأيام
          </p>
        </div>
        {isAdmin && (
          <div className="ds-header-actions">
            <button
              type="button"
              className="btn ds-btn-wizard"
              onClick={() => {
                setWizardKind("add");
                setWizardPartId("");
                setShowWizard(true);
              }}
            >
              + عملية رأسمالية موحّدة (3 خطوات)
            </button>
            <button
              type="button"
              className={`btn ${capitalActionTab === "add" ? "" : "btn-secondary"}`}
              onClick={() => setCapitalActionTab("add")}
            >
              إضافة رأس مال
            </button>
            <button
              type="button"
              className={`btn ${capitalActionTab === "withdraw" ? "" : "btn-secondary"}`}
              onClick={() => setCapitalActionTab("withdraw")}
            >
              سحب رأسمالي
            </button>
            <button
              type="button"
              className={`btn ${
                capitalActionTab === "reallocate" ? "" : "btn-secondary"
              }`}
              onClick={() => setCapitalActionTab("reallocate")}
            >
              إعادة تخصيص
            </button>
          </div>
        )}
      </div>

      <BalanceCheck
        poolTotal={currentPoolNum}
        allocatedTotal={currentAllocNum}
        unallocatedTotal={currentUnallocNum}
      />

      <CapitalWizardModal
        open={showWizard}
        onClose={() => setShowWizard(false)}
        initialKind={wizardKind}
        initialParticipationId={wizardPartId}
        participants={participants}
        subsidiaries={subsidiaries}
        activeSubsidiaries={activeSubsidiaries}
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

      {/* Immediate / Deferred Allocation Modal */}
      <AllocationModal
        guard={guard}
        showAllocModal={showAllocModal}
        isAdmin={isAdmin}
        allocModalPartName={allocModalPartName}
        setShowAllocModal={setShowAllocModal}
        allocModalAvail={allocModalAvail}
        allocModalSum={allocModalSum}
        allocModalMinDate={allocModalMinDate}
        allocModalDate={allocModalDate}
        setAllocModalDate={setAllocModalDate}
        allocModalRef={allocModalRef}
        setAllocModalRef={setAllocModalRef}
        allocModalRows={allocModalRows}
        setAllocModalRows={setAllocModalRows}
        subsidiaries={subsidiaries}
        clearMessages={clearMessages}
        allocModalPartId={allocModalPartId}
        allocModalSourceCmId={allocModalSourceCmId}
        token={token}
        setSuccessMsg={setSuccessMsg}
        allocModalRemaining={allocModalRemaining}
        setCapitalOverview={setCapitalOverview}
        globalFyLabel={globalFyLabel}
        loadCommonData={loadCommonData}
        setErrorMsg={setErrorMsg}
      />

      {isAdmin && capitalActionTab === "add" && (
        <div className="panel">
          <h3>إيداع رأس مال جديد في صندوق الشركة الأم</h3>
          <div className="capital-wizard-steps" aria-label="خطوات إيداع وتخصيص رأس المال">
            <span className={`wizard-step ${!showAllocModal ? "is-active" : "is-done"}`}>
              1. بيانات الحركة
            </span>
            <span className={`wizard-step ${showAllocModal && allocModalRemaining !== 0 ? "is-active" : showAllocModal && allocModalRemaining === 0 ? "is-done" : ""}`}>
              2. التخصيص على الفرعيات
            </span>
            <span className={`wizard-step ${showAllocModal && allocModalRemaining === 0 ? "is-active" : ""}`}>
              3. ملخص الأثر والتأكيد
            </span>
          </div>
          <ImpactSummary
            summaryText={`سيُودع مبلغ ${formatDzd(
              capAmount
            )} مباشرة في صندوق الشركة الأم (ليرتفع إجمالي رأس المال من ${formatDzd(
              currentPoolNum
            )} إلى ${formatDzd(
              newPoolNum
            )})، ثم تفتح نافذة التخصيص لتوزيعه كلياً أو جزئياً على الفرعيات أو إبقائه في صندوق الأم.`}
          />
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="cap-part">المشارك (صاحب المال)</label>
              <select
                id="cap-part"
                value={capPartId}
                onChange={(e) => setCapPartId(e.target.value)}
              >
                {participants
                  .filter((p) => p.kind !== "effort_only")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name}
                    </option>
                  ))}
              </select>
            </div>
            <MoneyInput
              id="cap-amount"
              label="مبلغ الإيداع في صندوق الشركة الأم"
              value={capAmount}
              onChange={setCapAmount}
            />
            <DateField
              id="cap-date"
              label="تاريخ الإيداع في الأم"
              value={capDate}
              onChange={setCapDate}
            />
            <DecisionRef id="cap-ref" value={capRef} onChange={setCapRef} />
            <button
              type="button"
              className="btn"
              disabled={
                Number(capAmount || 0) <= 0 ||
                !capPartId ||
                !capDate ||
                guard.isBusy("capital-add")
              }
              aria-describedby="capital-deposit-reason"
              onClick={() =>
                guard.run("capital-add", async () => {
                clearMessages();
                try {
                  const depRes = await apiFetch<any>(
                    "/api/capital/add/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        participation_id: Number(capPartId),
                        amount: capAmount,
                        effective_on: capDate,
                        decision_ref: capRef,
                        allocations: [],
                      }),
                    },
                    token
                  );
                  setSuccessMsg(
                    `تم إيداع ${formatDzd(
                      capAmount
                    )} في صندوق الشركة الأم بنجاح. يمكنك الآن تخصيصه على الفرعيات أو إغلاق النافذة لتخصيصه لاحقاً.`
                  );
                  const refreshed = await apiFetch<any>(
                    `/api/capital/${globalFyLabel ? `?fiscal_year=${encodeURIComponent(globalFyLabel)}` : ""}`,
                    {},
                    token
                  );
                  setCapitalOverview(refreshed);
                  await loadCommonData(token);
                  const pObj = participants.find(
                    (p) => String(p.id) === String(capPartId)
                  );
                  openAllocationModal({
                    participationId: depRes?.participation_id ?? Number(capPartId),
                    participantName:
                      depRes?.participant_name || pObj?.full_name || "المستثمر",
                    availableAmount: depRes?.unallocated_balance ?? capAmount,
                    defaultDate: capDate,
                    minDate: capDate,
                    sourceCmId: depRes?.capital_movement_id ?? null,
                  });
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              حفظ الإيداع وفتح نافذة التخصيص
            </button>
          </div>
          <SubmitReason id="capital-deposit-reason" reasons={depositReasons} />
        </div>
      )}

      {isAdmin && capitalActionTab === "withdraw" && (
        <div className="panel">
          <h3>سحب رأسمالي (من الرصيد غير المخصّص في الأم أو من شركة فرعية محددة)</h3>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="w-part">المشارك</label>
              <select
                id="w-part"
                value={capPartId}
                onChange={(e) => setCapPartId(e.target.value)}
              >
                {participants
                  .filter((p) => p.kind !== "effort_only")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name}
                    </option>
                  ))}
              </select>
            </div>
            <MoneyInput
              id="w-amount"
              label="مبلغ السحب"
              value={capAmount}
              onChange={setCapAmount}
            />
            <div className="form-field">
              <label htmlFor="w-sub">مصدر السحب (صندوق الأم غير المخصص أو فرعية)</label>
              <select
                id="w-sub"
                value={capAllocSubId}
                onChange={(e) => setCapAllocSubId(e.target.value)}
              >
                <option value="unallocated">
                  صندوق الشركة الأم (الرصيد غير المخصّص)
                </option>
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    فرعية: {s.name}
                  </option>
                ))}
              </select>
            </div>
            <DateField
              id="w-date"
              label="تاريخ السريان (يوم السحب لا يُحسب)"
              value={capDate}
              onChange={setCapDate}
            />
            <DecisionRef id="w-ref" value={capRef} onChange={setCapRef} />
            <button
              type="button"
              className="btn btn-warning"
              disabled={!capDate || guard.isBusy("capital-withdraw")}
              aria-describedby="capital-withdraw-reason"
              onClick={() =>
                guard.run("capital-withdraw", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    "/api/capital/withdraw/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        participation_id: Number(capPartId),
                        amount: capAmount,
                        from_subsidiary_id:
                          capAllocSubId === "unallocated" || !capAllocSubId
                            ? null
                            : Number(capAllocSubId),
                        effective_on: capDate,
                        decision_ref: capRef,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تسجيل السحب الرأسمالي بنجاح.");
                  setCapitalOverview(
                    await apiFetch(
                      `/api/capital/${globalFyLabel ? `?fiscal_year=${encodeURIComponent(globalFyLabel)}` : ""}`,
                      {},
                      token
                    )
                  );
                  await loadCommonData(token);
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              تنفيذ السحب المتوازن
            </button>
          </div>
          <SubmitReason id="capital-withdraw-reason" reasons={withdrawReasons} />
        </div>
      )}

      {isAdmin && capitalActionTab === "reallocate" && (
        <div className="panel">
          <h3>إعادة تخصيص رأس المال بين فرعيتين (بلا تغيير لنسب المستثمرين في الأم)</h3>
          <div className="form-row">
            <div className="form-field">
              <label htmlFor="re-from">الشركة المصدرة (تخفيض)</label>
              <select
                id="re-from"
                value={reallocFromSubId}
                onChange={(e) => setReallocFromSubId(e.target.value)}
              >
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label htmlFor="re-to">الشركة المستقبلة (زيادة)</label>
              <select
                id="re-to"
                value={reallocToSubId}
                onChange={(e) => setReallocToSubId(e.target.value)}
              >
                {subsidiaries.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <MoneyInput
              id="re-amt"
              label="مبلغ إعادة التخصيص"
              value={reallocAmount}
              onChange={setReallocAmount}
            />
            <DateField
              id="re-date"
              label="تاريخ السريان"
              value={reallocDate}
              onChange={setReallocDate}
            />
            <DecisionRef id="re-ref" value={reallocRef} onChange={setReallocRef} />
            <button
              type="button"
              className="btn"
              disabled={!reallocDate || guard.isBusy("capital-reallocate")}
              aria-describedby="capital-realloc-reason"
              onClick={() =>
                guard.run("capital-reallocate", async () => {
                clearMessages();
                try {
                  await apiFetch(
                    "/api/capital/reallocate/",
                    {
                      method: "POST",
                      body: JSON.stringify({
                        from_subsidiary_id: Number(reallocFromSubId),
                        to_subsidiary_id: Number(reallocToSubId),
                        amount: reallocAmount,
                        effective_on: reallocDate,
                        decision_ref: reallocRef,
                      }),
                    },
                    token
                  );
                  setSuccessMsg("تم تنفيذ إعادة تخصيص رأس المال بين الفرعيتين بنجاح.");
                  await loadCommonData(token);
                  setCapitalOverview(
                    await apiFetch(
                      `/api/capital/${globalFyLabel ? `?fiscal_year=${encodeURIComponent(globalFyLabel)}` : ""}`,
                      {},
                      token
                    )
                  );
                } catch (err: any) {
                  setErrorMsg(err.message);
                }
              })
            }
            >
              تنفيذ إعادة التخصيص
            </button>
          </div>
          <SubmitReason id="capital-realloc-reason" reasons={capitalReallocReasons} />
        </div>
      )}

      {/* Subsidiary Allocations Summary Cards */}
      {(capitalOverview?.subsidiary_allocations ?? []).length > 0 && (
        <div className="card-grid">
          <div className="card ds-card-unallocated">
            <div className="card-title">صندوق الشركة الأم (غير مخصّص)</div>
            <div className="card-value">
              {formatDzd(capitalOverview?.unallocated_balance ?? "0.00")}
            </div>
          </div>
          {(capitalOverview?.subsidiary_allocations ?? []).map((sa: any) => (
            <div className="card card-derived" key={sa.subsidiary_id}>
              <div className="card-title">تخصيص {sa.subsidiary_name}</div>
              <div className="card-value">{formatDzd(sa.allocated)}</div>
            </div>
          ))}
        </div>
      )}

      {/* Capital Ledger Tables organized in 3 clean tabs */}
      <div className="tabs-bar" role="tablist" aria-label="جداول رأس المال">
        <button
          type="button"
          role="tab"
          aria-selected={tableTab === "balances"}
          className={`btn ${tableTab === "balances" ? "" : "btn-secondary"}`}
          onClick={() => setTableTab("balances")}
        >
          أرصدة المستثمرين ({(capitalOverview?.investor_balances ?? []).filter((ib: any) => Number(ib.total_capital || 0) > 0 || Number(ib.unallocated_capital || 0) > 0).length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tableTab === "movements"}
          className={`btn ${tableTab === "movements" ? "" : "btn-secondary"}`}
          onClick={() => setTableTab("movements")}
        >
          حركات صندوق الأم ({(capitalOverview?.movements ?? []).length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tableTab === "allocations"}
          className={`btn ${tableTab === "allocations" ? "" : "btn-secondary"}`}
          onClick={() => setTableTab("allocations")}
        >
          سجل التخصيصات للفرعيات ({(capitalOverview?.allocation_movements ?? []).length})
        </button>
      </div>

      {/* Investor Balances (Total = Allocated + Unallocated) & Action Button */}
      {tableTab === "balances" && (
      <div className="panel">
        <h3>أرصدة المستثمرين في الشركة الأم والأرصدة غير المخصّصة</h3>
        <DataTable caption="أرصدة المستثمرين في الشركة الأم" head={<>
              <th>المستثمر</th>
              <th>إجمالي رأس المال في الأم</th>
              <th>المخصّص للفرعيات</th>
              <th>الرصيد غير المخصّص (صندوق الأم)</th>
              <th>تفصيل التخصيص على الفرعيات</th>
              {isAdmin && <th>إجراء التخصيص</th>}

          </>} colSpan={6}>
            {(capitalOverview?.investor_balances ?? [])
              .filter(
                (ib: any) =>
                  Number(ib.total_capital || 0) > 0 ||
                  Number(ib.unallocated_capital || 0) > 0
              )
              .map((ib: any) => {
                const unallocVal = Number(ib.unallocated_capital || 0);
                const activeSubs = (ib.subsidiary_balances ?? []).filter(
                  (sb: any) => Number(sb.allocated || 0) !== 0
                );
                return (
                  <tr key={ib.participation_id}>
                    <td>
                      <strong>{ib.participant_name}</strong>
                    </td>
                    <td>{formatDzd(ib.total_capital)}</td>
                    <td>{formatDzd(ib.allocated_capital)}</td>
                    <td>
                      <strong
                        style={{
                          color: unallocVal > 0 ? "var(--color-warning)" : "var(--color-success)",
                        }}
                      >
                        {formatDzd(ib.unallocated_capital)}
                      </strong>
                    </td>
                    <td>
                      {activeSubs.length === 0
                        ? "لا يوجد تخصيص للفرعيات بعد"
                        : activeSubs
                            .map(
                              (sb: any) =>
                                `${sb.subsidiary_name}: ${formatDzd(sb.allocated)}`
                            )
                            .join(" | ")}
                    </td>
                    {isAdmin && (
                      <td>
                        {unallocVal > 0 ? (
                          <button
                            type="button"
                            className="btn"
                            style={{ padding: "0.25rem 0.7rem", fontSize: "0.8rem" }}
                            onClick={() =>
                              openAllocationModal({
                                participationId: ib.participation_id,
                                participantName: ib.participant_name,
                                availableAmount: ib.unallocated_capital,
                                defaultDate:
                                  ib.latest_deposit_date || ib.min_deposit_date || "",
                                minDate: ib.min_deposit_date,
                                sourceCmId: ib.latest_capital_movement_id,
                              })
                            }
                          >
                            تخصيص
                          </button>
                        ) : (
                          <span className="badge badge-approved">مخصّص بالكامل</span>
                        )}
                      </td>
                    )}
                  </tr>
                );
              })}

        </DataTable>
      </div>
      )}

      {tableTab === "movements" && (
      <div className="panel">
        <h3>سجل حركات صندوق الشركة الأم (الإيداع والسحب وإعادة الضخ والخسائر)</h3>
        <DataTable caption="حركات صندوق الشركة الأم" head={<>
              <th>المشارك</th>
              <th>نوع الحركة</th>
              <th>المبلغ</th>
              <th>تاريخ السريان</th>
              <th>أيام السنة</th>
              <th>الوزن الزمني</th>
              <th>تاريخ الإدخال الفعلي</th>
              <th>مرجع القرار</th>

          </>} colSpan={8}>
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
                <td>
                  <strong>{m.participant_name}</strong>
                </td>
                <td>
                  <span className="badge badge-draft">{m.kind_display}</span>
                </td>
                <td>{formatDzd(m.amount)}</td>
                <td>{formatDate(m.effective_on)}</td>
                <td>{m.days_active != null ? `${m.days_active} يوم` : "365 يوم"}</td>
                <td>
                  {isPartialAlloc ? (
                    <span>
                      {m.weight_percent ?? "0.00"}% (على المخصّص فقط: {formatDzd(linkedAllocAmt)}؛ غير المخصّص {formatDzd(unallocPartAmt)} = 0%)
                    </span>
                  ) : (
                    <span>{m.weight_percent ? `${m.weight_percent}%` : "100.00%"}</span>
                  )}
                </td>
                <td>{formatDate(m.entered_at)}</td>
                <td>{m.decision_ref}</td>
              </tr>
              );
            })}

        </DataTable>
      </div>
      )}

      {tableTab === "allocations" && (
      <div className="panel">
        <h3>
          سجل حركات التخصيص للفرعيات والمقاصة الداخلية (تاريخ بداية الوزن الزمني الفعلي)
        </h3>
        <DataTable caption="حركات التخصيص للفرعيات والمقاصة" head={<>
              <th>المستثمر</th>
              <th>الشركة الفرعية</th>
              <th>بيان حركة التخصيص / المقاصة</th>
              <th>المبلغ</th>
              <th>تاريخ التخصيص (السريان)</th>
              <th>{globalFyLabel ? `أيام السنة (${globalFyLabel})` : "أيام السنة"}</th>
              <th>{globalFyLabel ? `الوزن الزمني (${globalFyLabel})` : "الوزن الزمني"}</th>
              <th>مرجع القرار</th>

          </>} colSpan={8}>
            {(capitalOverview?.allocation_movements ?? []).map((am: any) => (
              <tr key={am.id}>
                <td>
                  <strong>{am.participant_name}</strong>
                </td>
                <td>{am.subsidiary_name}</td>
                <td>
                  <span className="badge badge-draft">{am.kind_display}</span>
                </td>
                <td>{formatDzd(am.amount)}</td>
                <td>{formatDate(am.effective_on)}</td>
                <td>{am.days_active != null ? `${am.days_active} يوم` : "0 يوم"}</td>
                <td>{am.weight_percent ? `${am.weight_percent}%` : "0.00%"}</td>
                <td>{am.decision_ref}</td>
              </tr>
            ))}

        </DataTable>
      </div>
      )}
    </div>
  );
};
