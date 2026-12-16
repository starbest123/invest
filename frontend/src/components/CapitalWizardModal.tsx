import React from "react";
import { apiFetch } from "../api";
import { DateField } from "./DateField";
import { DecisionRef, formatDzd, MoneyInput } from "./SharedComponents";
import { formatDate, formatNumber } from "../utils/format";
import { useDialogA11y } from "../hooks/useDialogA11y";

export type CapitalWizardKind = "add" | "allocate" | "withdraw" | "reallocate" | "return_to_parent";

export interface CapitalWizardModalProps {
  open: boolean;
  onClose: () => void;
  participants: any[];
  subsidiaries: any[];
  activeSubsidiaries?: any[];
  budgets?: any[];
  fiscalYears?: any[];
  capitalOverview: any | null;
  globalFyLabel: string;
  token: string | null;
  onCompleted: (msg: string) => Promise<void> | void;
  initialKind?: CapitalWizardKind;
  initialParticipationId?: string;
}

export const CapitalWizardModal: React.FC<CapitalWizardModalProps> = ({
  open,
  onClose,
  participants,
  subsidiaries,
  activeSubsidiaries,
  budgets = [],
  fiscalYears = [],
  capitalOverview,
  globalFyLabel,
  token,
  onCompleted,
  initialKind = "add",
  initialParticipationId = "",
}) => {
  const moneyParticipants = React.useMemo(
    () => participants.filter((p) => p.kind !== "effort_only"),
    [participants],
  );

  const targetSubsidiaries = React.useMemo(
    () => activeSubsidiaries ?? subsidiaries.filter((s) => s.is_active !== false),
    [activeSubsidiaries, subsidiaries],
  );

  const [kind, setKind] = React.useState<CapitalWizardKind>(initialKind);
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [partId, setPartId] = React.useState<string>("");
  const [amount, setAmount] = React.useState<string>("");
  const [effDate, setEffDate] = React.useState<string>("");
  const [decRef, setDecRef] = React.useState<string>("");
  const [withdrawSrc, setWithdrawSrc] = React.useState<string>("unallocated");
  const [fromSubId, setFromSubId] = React.useState<string>("");
  const [toSubId, setToSubId] = React.useState<string>("");
  const [allocMap, setAllocMap] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState("");
  const submittingRef = React.useRef(false);

  const defaultRefForKind = React.useCallback(
    (k: CapitalWizardKind) => {
      const yr = globalFyLabel || new Date().getFullYear();
      if (k === "allocate") return `قرار-تخصيص-أم-${yr}`;
      if (k === "withdraw") return `قرار-سحب-${yr}`;
      if (k === "reallocate") return `قرار-إعادة-تخصيص-${yr}`;
      if (k === "return_to_parent") return `قرار-إرجاع-إلى-الأم-${yr}`;
      return `قرار-رأس-مال-${yr}`;
    },
    [globalFyLabel],
  );

  React.useEffect(() => {
    if (!open) return;
    submittingRef.current = false;
    setKind(initialKind);
    setStep(1);
    const defaultPart =
      initialParticipationId ||
      (initialKind === "allocate"
        ? String(
            (capitalOverview?.investor_balances ?? []).find(
              (ib: any) => Number(ib.unallocated_capital ?? ib.unallocated_balance ?? 0) > 0,
            )?.participation_id ??
              moneyParticipants[0]?.id ??
              "",
          )
        : String(moneyParticipants[0]?.id ?? ""));
    setPartId(defaultPart);
    setAmount("");
    setEffDate("");
    setDecRef(defaultRefForKind(initialKind));
    setWithdrawSrc("unallocated");
    const defaultFromId = String(subsidiaries[0]?.id ?? "");
    const defaultToSub =
      targetSubsidiaries.find((s) => String(s.id) !== defaultFromId) ??
      targetSubsidiaries[0];
    setFromSubId(defaultFromId);
    setToSubId(String(defaultToSub?.id ?? ""));
    const initMap: Record<string, string> = {};
    for (const s of targetSubsidiaries) initMap[String(s.id)] = "0";
    setAllocMap(initMap);
    setBusy(false);
    setErr("");
  }, [open, initialKind, initialParticipationId, moneyParticipants, subsidiaries, targetSubsidiaries, capitalOverview, defaultRefForKind]);

  const dialogRef = useDialogA11y(open, onClose, busy || submittingRef.current);

  if (!open) return null;

  const selectedPart = moneyParticipants.find((p) => String(p.id) === String(partId));
  const invBal = (capitalOverview?.investor_balances ?? []).find(
    (ib: any) =>
      String(ib.participation_id) === String(partId) ||
      ib.participant_name === selectedPart?.full_name,
  );
  const invUnalloc = Number(invBal?.unallocated_capital ?? invBal?.unallocated_balance ?? 0);
  const amtNum = Number(amount || 0);
  const selectedFromSub = subsidiaries.find((s) => String(s.id) === String(fromSubId));
  const selectedToSub = targetSubsidiaries.find((s) => String(s.id) === String(toSubId));
  const getSubAlloc = (subId: string) => {
    const subObj = subsidiaries.find((s) => String(s.id) === String(subId));
    return Number(
      (capitalOverview?.subsidiary_allocations ?? []).find(
        (sa: any) => String(sa.subsidiary_id) === String(subId),
      )?.allocated ??
        subObj?.allocated_capital ??
        0,
    );
  };
  const selectedFromSubAlloc = getSubAlloc(fromSubId);
  const selectedToSubAlloc = getSubAlloc(toSubId);

  const withdrawSourceLimit: number | null = (() => {
    if (kind !== "withdraw") return null;
    if (withdrawSrc === "unallocated") {
      return invBal ? invUnalloc : null;
    }
    const invSubEntry = (invBal?.subsidiary_balances ?? []).find(
      (sb: any) => String(sb.subsidiary_id) === String(withdrawSrc),
    );
    if (invSubEntry !== undefined) {
      return Number(invSubEntry.allocated ?? 0);
    }
    return getSubAlloc(withdrawSrc);
  })();
  const withdrawExceedsLimit =
    kind === "withdraw" &&
    withdrawSourceLimit !== null &&
    amtNum > withdrawSourceLimit + 0.005;
  const reallocExceedsLimit =
    kind === "reallocate" &&
    selectedFromSub &&
    amtNum > selectedFromSubAlloc + 0.005;

  const approvedBudgetBlockReason = (() => {
    if (!effDate) return "";
    const matchingFy = fiscalYears.find((fy) => {
      if (fy.start_date && fy.end_date) {
        return fy.start_date <= effDate && effDate <= fy.end_date;
      }
      return String(fy.label) === effDate.slice(0, 4);
    });
    if (!matchingFy) return "";
    const blockingBudgets = budgets.filter(
      (b) =>
        (String(b.fiscal_year) === String(matchingFy.label) ||
          b.fiscal_year === matchingFy.id ||
          String(b.fiscal_year_label) === String(matchingFy.label)) &&
        (b.status === "approved" || b.status === "superseded"),
    );
    if (blockingBudgets.length === 0) return "";
    const names = Array.from(
      new Set(blockingBudgets.map((b) => b.subsidiary_name).filter(Boolean)),
    ).join("، ");
    return `لا يمكن تسجيل حركة رأسمالية أو تخصيص بتاريخ (${effDate}) لأنه يقع داخل السنة التجارية المعتمدة (${matchingFy.label}) لوجود ميزانية معتمدة${names ? ` (${names})` : ""}.`;
  })();

  const step1Valid =
    !approvedBudgetBlockReason &&
    !withdrawExceedsLimit &&
    !reallocExceedsLimit &&
    (kind === "allocate"
      ? Boolean(partId) && Boolean(effDate) && Boolean(decRef.trim())
      : kind === "reallocate"
        ? Boolean(fromSubId) &&
          Boolean(toSubId) &&
          fromSubId !== toSubId &&
          amtNum > 0 &&
          Boolean(effDate) &&
          Boolean(decRef.trim())
        : kind === "return_to_parent"
          ? Boolean(fromSubId) &&
            selectedFromSubAlloc > 0 &&
            Boolean(effDate) &&
            Boolean(decRef.trim())
          : Boolean(partId) && amtNum > 0 && Boolean(effDate) && Boolean(decRef.trim()));

  const step1Reason =
    approvedBudgetBlockReason
      ? approvedBudgetBlockReason
      : kind === "reallocate" && fromSubId === toSubId
        ? "اختر شركتين فرعيتين مختلفتين."
        : reallocExceedsLimit
          ? `المبلغ يتجاوز المخصّص المتاح في ${selectedFromSub?.name} (${formatDzd(selectedFromSubAlloc)}).`
          : withdrawExceedsLimit
            ? `مبلغ السحب يتجاوز الرصيد المتاح (${formatDzd(withdrawSourceLimit ?? 0)}).`
            : kind === "return_to_parent" && !fromSubId
              ? "اختر الشركة الفرعية."
              : kind === "return_to_parent" && selectedFromSubAlloc <= 0
                ? "لا يوجد رأس مال مخصّص في هذه الفرعية لإرجاعه إلى الأم."
                : kind !== "allocate" && kind !== "return_to_parent" && !amtNum
                  ? "أدخل مبلغاً أكبر من الصفر."
                  : !effDate
                    ? "أدخل تاريخ السريان."
                    : !decRef.trim()
                      ? "أدخل مرجع القرار."
                      : "";

  const allocBudget = kind === "allocate" ? invUnalloc : amtNum;
  const allocSum = targetSubsidiaries.reduce(
    (sum, s) => sum + Math.max(0, Number(allocMap[String(s.id)] || 0)),
    0,
  );
  const remainingInPool = Number((allocBudget - allocSum).toFixed(2));
  const step2Valid =
    kind === "allocate"
      ? allocSum > 0 && remainingInPool >= -0.005
      : remainingInPool >= -0.005;
  const step2Reason =
    kind === "allocate" && allocSum <= 0
      ? "أدخل مبلغ تخصيص أكبر من الصفر لفرعية واحدة على الأقل."
      : remainingInPool < -0.005
        ? `مجموع التخصيص (${formatDzd(allocSum)}) يتجاوز المتاح (${formatDzd(allocBudget)}).`
        : "";

  const distributeEqually = () => {
    if (targetSubsidiaries.length === 0 || allocBudget <= 0) return;
    const base = Math.floor((allocBudget / targetSubsidiaries.length) * 100) / 100;
    const next: Record<string, string> = {};
    let running = 0;
    targetSubsidiaries.forEach((s, idx) => {
      if (idx === targetSubsidiaries.length - 1) {
        next[String(s.id)] = (allocBudget - running).toFixed(2);
      } else {
        next[String(s.id)] = base.toFixed(2);
        running += base;
      }
    });
    setAllocMap(next);
  };

  const clearAllocations = () => {
    const next: Record<string, string> = {};
    for (const s of targetSubsidiaries) next[String(s.id)] = "0";
    setAllocMap(next);
  };

  const currentPool = Number(capitalOverview?.pool_balance ?? 0);
  const currentAlloc = Number(capitalOverview?.allocated_balance ?? 0);
  const currentUnalloc = Number(capitalOverview?.unallocated_balance ?? 0);

  const nextPool =
    kind === "add"
      ? currentPool + amtNum
      : kind === "withdraw"
        ? currentPool - amtNum
        : currentPool;
  const nextAlloc =
    kind === "add" || kind === "allocate"
      ? currentAlloc + allocSum
      : kind === "withdraw" && withdrawSrc !== "unallocated"
        ? currentAlloc - amtNum
        : kind === "return_to_parent"
          ? currentAlloc - selectedFromSubAlloc
          : currentAlloc;
  const nextUnalloc =
    kind === "add"
      ? currentUnalloc + (amtNum - allocSum)
      : kind === "allocate"
        ? currentUnalloc - allocSum
        : kind === "withdraw" && withdrawSrc === "unallocated"
          ? currentUnalloc - amtNum
          : kind === "return_to_parent"
            ? currentUnalloc + selectedFromSubAlloc
            : currentUnalloc;

  const oldPartCap = Number(invBal?.total_capital ?? 0);
  const newPartCap =
    kind === "add" ? oldPartCap + amtNum : kind === "withdraw" ? oldPartCap - amtNum : oldPartCap;
  const oldPct = currentPool > 0 ? (oldPartCap / currentPool) * 100 : 0;
  const newPct = nextPool > 0 ? (newPartCap / nextPool) * 100 : 0;

  const handleConfirm = async () => {
    if (submittingRef.current || busy) return;
    submittingRef.current = true;
    setBusy(true);
    setErr("");
    try {
      const allocRows = targetSubsidiaries
        .map((s) => ({
          subsidiary_id: Number(s.id),
          amount: Number(allocMap[String(s.id)] || 0),
        }))
        .filter((r) => r.amount > 0);

      if (kind === "add") {
        await apiFetch(
          "/api/capital/add/",
          {
            method: "POST",
            body: JSON.stringify({
              participation_id: Number(partId),
              amount: amtNum.toFixed(2),
              effective_on: effDate,
              decision_ref: decRef.trim(),
              allocations: allocRows.map((r) => ({
                subsidiary_id: r.subsidiary_id,
                amount: r.amount.toFixed(2),
              })),
            }),
          },
          token,
        );
        await onCompleted(
          allocRows.length > 0
            ? "تم تسجيل إيداع رأس المال وتخصيصه بنجاح."
            : "تم تسجيل الإيداع في صندوق الشركة الأم (غير مخصّص) بنجاح.",
        );
      } else if (kind === "allocate") {
        await apiFetch(
          "/api/capital/allocate/",
          {
            method: "POST",
            body: JSON.stringify({
              participation_id: Number(partId),
              effective_on: effDate,
              decision_ref: decRef.trim(),
              allocations: allocRows.map((r) => ({
                subsidiary_id: r.subsidiary_id,
                amount: r.amount.toFixed(2),
              })),
            }),
          },
          token,
        );
        await onCompleted("تم تخصيص رأس المال من صندوق الأم بنجاح.");
      } else if (kind === "withdraw") {
        await apiFetch(
          "/api/capital/withdraw/",
          {
            method: "POST",
            body: JSON.stringify({
              participation_id: Number(partId),
              amount: amtNum.toFixed(2),
              from_subsidiary_id: withdrawSrc === "unallocated" ? null : Number(withdrawSrc),
              effective_on: effDate,
              decision_ref: decRef.trim(),
            }),
          },
          token,
        );
        await onCompleted("تم تنفيذ السحب الرأسمالي بنجاح.");
      } else if (kind === "return_to_parent") {
        await apiFetch(
          "/api/capital/return-to-parent/",
          {
            method: "POST",
            body: JSON.stringify({
              subsidiary_id: Number(fromSubId),
              effective_on: effDate,
              decision_ref: decRef.trim(),
            }),
          },
          token,
        );
        await onCompleted("تم إرجاع كامل رأس مال الفرعية إلى صندوق الأم بنجاح.");
      } else {
        await apiFetch(
          "/api/capital/reallocate/",
          {
            method: "POST",
            body: JSON.stringify({
              from_subsidiary_id: Number(fromSubId),
              to_subsidiary_id: Number(toSubId),
              amount: amtNum.toFixed(2),
              effective_on: effDate,
              decision_ref: decRef.trim(),
            }),
          },
          token,
        );
        await onCompleted("تمت إعادة التخصيص بين الفرعيتين بنجاح.");
      }
      onClose();
    } catch (e: any) {
      setErr(e?.message || "تعذر إتمام العملية.");
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const titleByKind: Record<CapitalWizardKind, string> = {
    add: "إضافة رأس مال",
    allocate: "تخصيص من صندوق الأم",
    withdraw: "سحب رأسمالي",
    reallocate: "إعادة تخصيص بين فرعيتين",
    return_to_parent: "إرجاع رأس مال إلى الأم",
  };
  const needsStep2 = kind === "add" || kind === "allocate";
  const totalSteps = needsStep2 ? 3 : 2;
  const displayStep = needsStep2 ? step : step === 3 ? 2 : 1;

  return (
    <div
      className="detail-modal-overlay"
      onClick={() => {
        if (!busy && !submittingRef.current) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="detail-modal-card wizard-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={`${titleByKind[kind]} — خطوة ${displayStep} من ${totalSteps}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wizard-modal-head">
          <h3 style={{ margin: 0 }}>
            {titleByKind[kind]} — خطوة {displayStep} من {totalSteps}
          </h3>
          <button
            type="button"
            className="filters-close-btn"
            disabled={busy}
            onClick={onClose}
            aria-label="إغلاق المعالج"
          >
            ✕
          </button>
        </div>

        <div className="wizard-stepper-pills">
          <div className={`wiz-pill ${step === 1 ? "is-current" : "is-done"}`}>
            <span className="wiz-n">{step > 1 ? "✓" : "1"}</span>
            <span>بيانات الحركة</span>
          </div>
          {needsStep2 && (
            <div className={`wiz-pill ${step === 2 ? "is-current" : step > 2 ? "is-done" : ""}`}>
              <span className="wiz-n">{step > 2 ? "✓" : "2"}</span>
              <span>التخصيص على الفرعيات</span>
            </div>
          )}
          <div className={`wiz-pill ${step === 3 ? "is-current" : ""}`}>
            <span className="wiz-n">{needsStep2 ? "3" : "2"}</span>
            <span>المراجعة والتأكيد</span>
          </div>
        </div>

        {err && (
          <div className="alert-error" role="alert" style={{ marginBottom: "0.75rem" }}>
            {err}
          </div>
        )}

        {step === 1 && (
          <div className="wizard-step-body">
            <div className="tabs-bar" style={{ marginBottom: "0.75rem" }}>
              {(
                [
                  ["add", "إيداع وتخصيص"],
                  ["allocate", "تخصيص من صندوق الأم"],
                  ["withdraw", "سحب رأسمالي"],
                  ["reallocate", "إعادة تخصيص"],
                  ["return_to_parent", "إرجاع إلى الأم"],
                ] as [CapitalWizardKind, string][]
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  className={`btn btn-small ${kind === k ? "" : "btn-secondary"}`}
                  onClick={() => {
                    setKind(k);
                    setAmount("");
                    const resetMap: Record<string, string> = {};
                    for (const s of targetSubsidiaries) resetMap[String(s.id)] = "0";
                    setAllocMap(resetMap);
                    setDecRef(defaultRefForKind(k));
                    setErr("");
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {kind === "return_to_parent" ? (
              <>
                <div className="alert-warning" role="note" style={{ marginBottom: "0.75rem" }}>
                  تنبيه: يجب تنفيذ «الإرجاع إلى الأم» بالتاريخ الفعلي لتوقف الفرعية{" "}
                  <strong>قبل اعتماد أي ميزانية في تلك السنة</strong>. إذا كانت السنة مقفلة
                  باعتماد سابق، يبقى الخروج متاحاً بتاريخ بداية السنة التجارية التالية.
                </div>
                <div className="form-row">
                  <div className="form-field">
                    <label htmlFor="wiz-return-sub">الشركة الفرعية المتوقفة</label>
                    <select
                      id="wiz-return-sub"
                      value={fromSubId}
                      onChange={(e) => setFromSubId(e.target.value)}
                    >
                      {subsidiaries.map((s) => {
                        const subBal =
                          (capitalOverview?.subsidiary_allocations ?? []).find(
                            (sa: any) => String(sa.subsidiary_id) === String(s.id),
                          )?.allocated ??
                          s.allocated_capital ??
                          0;
                        return (
                          <option key={s.id} value={String(s.id)}>
                            {s.name}
                            {s.is_active === false ? " (مؤرشفة)" : ""} (المخصّص:{" "}
                            {formatDzd(subBal)})
                          </option>
                        );
                      })}
                    </select>
                  </div>
                  <div className="form-field">
                    <label>المبلغ المُرجَع إلى صندوق الأم</label>
                    <div
                      className={`exec-balance-banner ${selectedFromSubAlloc > 0 ? "is-ok" : "is-warn"}`}
                      style={{ margin: 0 }}
                    >
                      <strong>{formatDzd(selectedFromSubAlloc)}</strong>
                    </div>
                  </div>
                </div>
              </>
            ) : kind === "reallocate" ? (
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="wiz-from-sub">من الشركة الفرعية</label>
                  <select
                    id="wiz-from-sub"
                    value={fromSubId}
                    onChange={(e) => setFromSubId(e.target.value)}
                  >
                    {subsidiaries.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}{s.is_active === false ? " (مؤرشفة)" : ""} (المتاح: {formatDzd(s.allocated_capital ?? 0)})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-field">
                  <label htmlFor="wiz-to-sub">إلى الشركة الفرعية</label>
                  <select
                    id="wiz-to-sub"
                    value={toSubId}
                    onChange={(e) => setToSubId(e.target.value)}
                  >
                    {targetSubsidiaries.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <MoneyInput
                  id="wiz-amount"
                  label="مبلغ إعادة التخصيص"
                  value={amount}
                  onChange={setAmount}
                />
              </div>
            ) : (
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="wiz-part">المشارك (صاحب المال)</label>
                  <select
                    id="wiz-part"
                    value={partId}
                    onChange={(e) => setPartId(e.target.value)}
                  >
                    {moneyParticipants.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.full_name}
                      </option>
                    ))}
                  </select>
                </div>
                {kind === "allocate" ? (
                  <div className="form-field">
                    <label>الرصيد غير المخصّص في صندوق الأم</label>
                    <div className="exec-balance-banner is-ok" style={{ margin: 0 }}>
                      <strong>{formatDzd(invUnalloc)}</strong>
                    </div>
                  </div>
                ) : (
                  <MoneyInput
                    id="wiz-amount"
                    label={kind === "withdraw" ? "مبلغ السحب" : "مبلغ الإيداع"}
                    value={amount}
                    onChange={setAmount}
                  />
                )}
              </div>
            )}

            {kind === "withdraw" && (
              <div className="form-row">
                <div className="form-field">
                  <label htmlFor="wiz-withdraw-src">مصدر السحب</label>
                  <select
                    id="wiz-withdraw-src"
                    value={withdrawSrc}
                    onChange={(e) => setWithdrawSrc(e.target.value)}
                  >
                    <option value="unallocated">صندوق الأم (غير المخصّص)</option>
                    {subsidiaries.map((s) => (
                      <option key={s.id} value={String(s.id)}>
                        فرعية: {s.name}{s.is_active === false ? " (مؤرشفة)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div className="form-row">
              <DateField
                id="wiz-date"
                label="تاريخ السريان"
                value={effDate}
                onChange={setEffDate}
              />
              <DecisionRef id="wiz-ref" value={decRef} onChange={setDecRef} />
            </div>
            {approvedBudgetBlockReason && (
              <div className="alert-error" role="alert" style={{ marginTop: "0.5rem" }}>
                {approvedBudgetBlockReason}
              </div>
            )}
            {step1Reason && !approvedBudgetBlockReason && (
              <div className="submit-reason">{step1Reason}</div>
            )}
            <div className="wizard-modal-foot">
              <button type="button" className="btn btn-secondary" onClick={onClose}>
                إلغاء
              </button>
              <button
                type="button"
                className="btn"
                disabled={!step1Valid}
                onClick={() => setStep(needsStep2 ? 2 : 3)}
              >
                {needsStep2 ? "التالي: التخصيص ←" : "التالي: المراجعة والتأكيد ←"}
              </button>
            </div>
          </div>
        )}

        {step === 2 && needsStep2 && (
          <div className="wizard-step-body">
            <div style={{ display: "flex", gap: "0.5rem", marginBottom: "0.75rem", flexWrap: "wrap" }}>
              <button type="button" className="btn btn-secondary btn-small" onClick={distributeEqually}>
                توزيع بالتساوي على الفرعيات
              </button>
              {kind === "add" && (
                <button type="button" className="btn btn-secondary btn-small" onClick={clearAllocations}>
                  إبقاء المبلغ غير مخصّص في الأم
                </button>
              )}
            </div>

            <div className="wizard-alloc-grid">
              {targetSubsidiaries.map((sub) => (
                <div key={sub.id} className="wizard-alloc-row">
                  <strong>{sub.name}</strong>
                  <input
                    type="number"
                    dir="ltr"
                    min="0"
                    step="0.01"
                    value={allocMap[String(sub.id)] ?? "0"}
                    onChange={(e) =>
                      setAllocMap((prev) => ({
                        ...prev,
                        [String(sub.id)]: e.target.value,
                      }))
                    }
                    aria-label={`تخصيص ${sub.name}`}
                  />
                </div>
              ))}
            </div>

            <div className={`exec-balance-banner ${step2Valid ? "is-ok" : "is-warn"}`} style={{ marginTop: "0.75rem" }}>
              {kind === "allocate" ? "المتاح في صندوق الأم:" : "مبلغ الإيداع:"}{" "}
              <strong>{formatDzd(allocBudget)}</strong> · المخصّص للفرعيات:{" "}
              <strong>{formatDzd(allocSum)}</strong> · المتبقي في صندوق الأم:{" "}
              <strong>{formatDzd(Math.max(0, remainingInPool))}</strong>
            </div>
            {step2Reason && <div className="submit-reason">{step2Reason}</div>}

            <div className="wizard-modal-foot">
              <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>
                السابق
              </button>
              <button
                type="button"
                className="btn"
                disabled={!step2Valid}
                onClick={() => setStep(3)}
              >
                التالي: المراجعة والتأكيد ←
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="wizard-step-body">
            <div className="wizard-impact-card">
              <h4>ملخص الأثر قبل التأكيد</h4>
              <div className="wizard-impact-row">
                <span>رأس المال المجمّع</span>
                <strong>
                  من {formatNumber(currentPool)} إلى {formatNumber(nextPool)} د.ج
                </strong>
              </div>
              <div className="wizard-impact-row">
                <span>إجمالي المخصّص للفرعيات</span>
                <strong>
                  من {formatNumber(currentAlloc)} إلى {formatNumber(nextAlloc)} د.ج
                </strong>
              </div>
              <div className="wizard-impact-row">
                <span>غير المخصّص في صندوق الأم</span>
                <strong>
                  من {formatNumber(currentUnalloc)} إلى {formatNumber(nextUnalloc)} د.ج
                </strong>
              </div>
              {needsStep2 &&
                targetSubsidiaries
                  .filter((s) => Number(allocMap[String(s.id)] || 0) > 0)
                  .map((s) => {
                    const subOld = Number(
                      (capitalOverview?.subsidiary_allocations ?? []).find(
                        (sa: any) => String(sa.subsidiary_id) === String(s.id),
                      )?.allocated ??
                        s.allocated_capital ??
                        0,
                    );
                    const addVal = Number(allocMap[String(s.id)] || 0);
                    return (
                      <div key={s.id} className="wizard-impact-row">
                        <span>تخصيص {s.name}</span>
                        <strong>
                          من {formatNumber(subOld)} إلى {formatNumber(subOld + addVal)} د.ج
                        </strong>
                      </div>
                    );
                  })}
              {kind === "return_to_parent" && selectedFromSub && (
                <div className="wizard-impact-row">
                  <span>تخصيص {selectedFromSub.name}</span>
                  <strong>
                    من {formatNumber(selectedFromSubAlloc)} إلى {formatNumber(0)} د.ج
                  </strong>
                </div>
              )}
              {kind === "reallocate" && selectedFromSub && selectedToSub && (
                <>
                  <div className="wizard-impact-row">
                    <span>تخصيص {selectedFromSub.name} (المصدر)</span>
                    <strong>
                      من {formatNumber(selectedFromSubAlloc)} إلى {formatNumber(Math.max(0, selectedFromSubAlloc - amtNum))} د.ج
                    </strong>
                  </div>
                  <div className="wizard-impact-row">
                    <span>تخصيص {selectedToSub.name} (الوجهة)</span>
                    <strong>
                      من {formatNumber(selectedToSubAlloc)} إلى {formatNumber(selectedToSubAlloc + amtNum)} د.ج
                    </strong>
                  </div>
                </>
              )}
              {kind === "withdraw" && withdrawSrc !== "unallocated" && (
                <div className="wizard-impact-row">
                  <span>
                    تخصيص {subsidiaries.find((s) => String(s.id) === withdrawSrc)?.name ?? "الفرعية"}
                  </span>
                  <strong>
                    من {formatNumber(getSubAlloc(withdrawSrc))} إلى {formatNumber(Math.max(0, getSubAlloc(withdrawSrc) - amtNum))} د.ج
                  </strong>
                </div>
              )}
              {kind !== "reallocate" && kind !== "return_to_parent" && selectedPart && (
                <div className="wizard-impact-row">
                  <span>نسبة {selectedPart.full_name} من المجمّع</span>
                  <strong>
                    من {oldPct.toFixed(2)}% إلى {newPct.toFixed(2)}%
                  </strong>
                </div>
              )}
              <div className="wizard-impact-row">
                <span>تاريخ السريان</span>
                <strong>{formatDate(effDate)}</strong>
              </div>
              <div className="wizard-impact-row">
                <span>مرجع القرار</span>
                <strong>{decRef}</strong>
              </div>
            </div>

            <div className="wizard-modal-foot">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setStep(needsStep2 ? 2 : 1)}
              >
                السابق
              </button>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => void handleConfirm()}
              >
                {busy ? "جارٍ الاعتماد…" : "تأكيد واعتماد الحركة"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
