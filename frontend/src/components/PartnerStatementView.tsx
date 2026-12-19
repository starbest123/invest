import React from "react";
import { apiFetch } from "../api";
import { currentFiscalYearLabel, FiscalYearOption } from "../utils/fiscalDefaults";
import { formatDate } from "../utils/format";
import { Amount, LtrBdi, Pct } from "./ui/Bdi";
import { StatusIcon } from "./ui/AlertIcon";

export interface PartnerStatementPayment {
  id: number | string;
  entitlement_id?: number | string;
  paid_on: string;
  amount: string;
  method: string;
  note?: string;
  subsidiary_name?: string;
  reverses_id?: number | null;
  is_reversed?: boolean;
}

export interface PartnerStatementZakat {
  id?: number;
  status?: string;
  status_display?: string;
  own_funds: string;
  non_zakat_share: string;
  base: string;
  nisab: string | null;
  rate: string;
  due: string;
  advances_share: string;
  carried_in: string;
  remaining: string;
  carried_out: string;
}

export interface PartnerStatementData {
  statement_number: string;
  issued_on: string;
  fiscal_year: {
    id: number | null;
    label: string;
    start_date: string;
    end_date: string;
    days_count: number;
  };
  participant: {
    id: number | string;
    person_id?: number | string;
    full_name: string;
    kind: string;
    kind_display: string;
    has_effort: boolean;
    has_money: boolean;
    started_on?: string;
  };
  capital: {
    opening_capital: string;
    midyear_additions: string;
    midyear_withdrawals: string;
    invested_capital: string;
    weighted_capital: string;
    has_midyear_movements: boolean;
    unallocated_capital?: string;
  };
  profits: {
    money_profit: string;
    money_profit_gross?: string;
    loss_share?: string;
    financial_return_pct: string;
    financial_return_ratio?: string;
    effort_profit: string;
    total_result: string;
  };
  grand_total: string;
  zakat: PartnerStatementZakat | null;
  new_capital: string;
  payments_summary: {
    total_entitled: string;
    total_programmed_payments?: string;
    total_payments: string;
    remaining_programmed_payments?: string;
    total_reinvested: string;
    remaining_entitlement: string;
    partner_debt?: string;
    subsidiary_debts?: {
      subsidiary_id: number | null;
      subsidiary_name: string;
      amount: string;
    }[];
  };
  payments: PartnerStatementPayment[];
}

export interface PartnerStatementViewProps {
  participants: any[];
  selectedParticipantId: string;
  onSelectParticipant: (id: string) => void;
  fiscalYears?: FiscalYearOption[];
  selectedFiscalYearId?: string;
  onSelectFiscalYear?: (id: string) => void;
  fiscalYearLabel?: string;
  token?: string | null;
  capitalOverview?: any | null;
  entitlements?: any[];
  initialStatement?: PartnerStatementData | null;
  onReadyChange?: (ready: boolean) => void;
}

const KIND_LABELS: Record<string, string> = {
  effort_and_money: "شريك جهد ومال",
  money_only: "شريك بالمال",
  effort_only: "شريك بالجهد",
};

function buildFallbackStatement(
  participant: any,
  fyLabel: string,
  capitalOverview: any | null,
  entitlements: any[],
): PartnerStatementData {
  const partName = participant.full_name || participant.name || "";
  const kindRaw = participant.kind || participant.role_type || "money_only";
  const hasEffort = kindRaw === "effort_only" || kindRaw === "effort_and_money";
  const hasMoney = kindRaw === "money_only" || kindRaw === "effort_and_money";

  const invRecord = (capitalOverview?.investor_balances ?? []).find(
    (ib: any) =>
      String(ib.participation_id) === String(participant.id) ||
      ib.participant_name === partName,
  );
  const currentCap = Number(
    invRecord?.allocated_capital ??
      invRecord?.total_capital ??
      participant.total_capital ??
      participant.capital_balance ??
      0,
  );

  const pEnts = (entitlements ?? []).filter(
    (e: any) =>
      (String(e.participant_id ?? e.participation_id ?? e.participant) === String(participant.id) ||
        e.participant_name === partName) &&
      (!fyLabel || !e.fiscal_year || String(e.fiscal_year) === String(fyLabel)),
  );

  const moneyProfit = pEnts
    .filter((e: any) => e.component === "money" || e.component === "loss")
    .reduce((s: number, e: any) => s + Number(e.amount ?? 0), 0);
  const effortProfit = pEnts
    .filter((e: any) => e.component === "effort")
    .reduce((s: number, e: any) => s + Number(e.amount ?? 0), 0);
  const totalResult = moneyProfit + effortProfit;
  const roiPct = currentCap > 0 ? (moneyProfit / currentCap) * 100 : 0;

  const payments: PartnerStatementPayment[] = [];
  let totalPaid = 0;
  let totalReinv = 0;
  let totalEntNet = 0;
  const bucketMap = new Map<
    string,
    { subId: number | null; subName: string; net: number; paid: number; reinv: number }
  >();
  for (const e of pEnts) {
    const amt = Number(e.amount ?? 0);
    const reinv = Number(e.reinvested ?? 0);
    totalEntNet += amt;
    totalReinv += reinv;
    let entPaid = 0;
    for (const p of e.payments ?? []) {
      const pAmt = Number(p.amount ?? 0);
      entPaid += pAmt;
      totalPaid += pAmt;
      payments.push({
        id: p.id,
        entitlement_id: e.id,
        paid_on: p.paid_on,
        amount: String(p.amount),
        method: p.method || "—",
        note: p.note || "",
        subsidiary_name: e.subsidiary_name || "",
        reverses_id: p.reverses_id ?? null,
        is_reversed: Boolean(p.is_reversed),
      });
    }
    const subKey = `${e.subsidiary_id ?? e.subsidiary_name ?? ""}::${e.fiscal_year ?? ""}`;
    const existing = bucketMap.get(subKey) ?? {
      subId: e.subsidiary_id ?? null,
      subName: e.subsidiary_name || "",
      net: 0,
      paid: 0,
      reinv: 0,
    };
    existing.net += amt;
    existing.paid += entPaid;
    existing.reinv += reinv;
    bucketMap.set(subKey, existing);
  }
  let remainingEntTotal = 0;
  let partnerDebtTotal = 0;
  const subsidiaryDebts: { subsidiary_id: number | null; subsidiary_name: string; amount: string }[] = [];
  for (const b of bucketMap.values()) {
    const netRem = b.net - b.paid - b.reinv;
    if (netRem > 0) {
      remainingEntTotal += netRem;
    } else if (netRem < 0) {
      const d = Math.abs(netRem);
      partnerDebtTotal += d;
      subsidiaryDebts.push({
        subsidiary_id: b.subId,
        subsidiary_name: b.subName,
        amount: d.toFixed(2),
      });
    }
  }

  const grandTotal = currentCap + totalResult;
  const newCapital = grandTotal - totalPaid;
  const effectiveYear = fyLabel || String(new Date().getFullYear());

  return {
    statement_number: `ST-${effectiveYear}-${String(participant.id).padStart(4, "0")}`,
    issued_on: new Date().toISOString().slice(0, 10),
    fiscal_year: {
      id: null,
      label: effectiveYear,
      start_date: `${effectiveYear}-01-01`,
      end_date: `${effectiveYear}-12-31`,
      days_count: 365,
    },
    participant: {
      id: participant.id,
      full_name: partName,
      kind: kindRaw,
      kind_display: KIND_LABELS[kindRaw] ?? "شريك",
      has_effort: hasEffort,
      has_money: hasMoney,
      started_on: participant.started_on,
    },
    capital: {
      opening_capital: currentCap.toFixed(2),
      midyear_additions: "0.00",
      midyear_withdrawals: "0.00",
      invested_capital: currentCap.toFixed(2),
      weighted_capital: currentCap.toFixed(2),
      has_midyear_movements: false,
      unallocated_capital: "0.00",
    },
    profits: {
      money_profit: moneyProfit.toFixed(2),
      financial_return_pct: roiPct.toFixed(2),
      effort_profit: effortProfit.toFixed(2),
      total_result: totalResult.toFixed(2),
    },
    grand_total: grandTotal.toFixed(2),
    zakat: null,
    new_capital: newCapital.toFixed(2),
    payments_summary: {
      total_entitled: totalEntNet.toFixed(2),
      total_programmed_payments: totalPaid.toFixed(2),
      total_payments: totalPaid.toFixed(2),
      remaining_programmed_payments: "0.00",
      total_reinvested: totalReinv.toFixed(2),
      remaining_entitlement: remainingEntTotal.toFixed(2),
      partner_debt: partnerDebtTotal.toFixed(2),
      subsidiary_debts: subsidiaryDebts,
    },
    payments,
  };
}

export const PartnerStatementView: React.FC<PartnerStatementViewProps> = ({
  participants,
  selectedParticipantId,
  onSelectParticipant,
  fiscalYears = [],
  selectedFiscalYearId = "",
  onSelectFiscalYear,
  fiscalYearLabel = "",
  token = null,
  capitalOverview = null,
  entitlements = [],
  initialStatement = null,
  onReadyChange,
}) => {
  const [liveStatement, setLiveStatement] = React.useState<PartnerStatementData | null>(
    initialStatement,
  );
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [retryKey, setRetryKey] = React.useState(0);

  void buildFallbackStatement;
  void capitalOverview;
  void entitlements;

  React.useEffect(() => {
    if (initialStatement) setLiveStatement(initialStatement);
  }, [initialStatement]);

  const participant =
    participants.find((p) => String(p.id) === String(selectedParticipantId)) ??
    participants[0] ??
    null;

  const resolvedFy = React.useMemo(() => {
    if (selectedFiscalYearId) {
      const byIdOrLabel = fiscalYears.find(
        (fy) =>
          String(fy.id) === String(selectedFiscalYearId) ||
          String(fy.label) === String(selectedFiscalYearId),
      );
      if (byIdOrLabel) return byIdOrLabel;
    }
    if (fiscalYearLabel) {
      const byLabel = fiscalYears.find((fy) => String(fy.label) === String(fiscalYearLabel));
      if (byLabel) return byLabel;
    }
    const currentLabel = currentFiscalYearLabel(fiscalYears);
    if (currentLabel) {
      const cur = fiscalYears.find((fy) => String(fy.label) === currentLabel);
      if (cur) return cur;
    }
    return fiscalYears[0] ?? null;
  }, [fiscalYears, selectedFiscalYearId, fiscalYearLabel]);

  const activeFyId = resolvedFy?.id !== undefined ? String(resolvedFy.id) : "";
  const activeFyLabel =
    (resolvedFy?.label !== undefined ? String(resolvedFy.label) : "") ||
    fiscalYearLabel ||
    String(new Date().getFullYear());

  React.useEffect(() => {
    if (!token || !participant) return;
    let cancelled = false;
    setLiveStatement(null);
    setLoading(true);
    setError("");
    const params = new URLSearchParams();
    params.set("participation_id", String(participant.id));
    if (activeFyId) {
      params.set("fiscal_year_id", activeFyId);
    } else if (activeFyLabel) {
      params.set("fiscal_year", activeFyLabel);
    }

    void (async () => {
      try {
        const res = await apiFetch(`/api/partner-statement/?${params.toString()}`, {}, token);
        if (!cancelled) {
          setLiveStatement(res as PartnerStatementData);
        }
      } catch (err: any) {
        if (!cancelled) {
          setLiveStatement(null);
          setError(err?.message || "تعذر تحميل بيانات كشف الحساب.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [token, participant?.id, activeFyId, activeFyLabel, retryKey]);

  const isStatementReady = Boolean(liveStatement && !loading && !error);

  React.useEffect(() => {
    onReadyChange?.(isStatementReady);
  }, [isStatementReady, onReadyChange]);

  if (!participant && !liveStatement) {
    return (
      <div className="panel">
        <p className="statement-empty" style={{ margin: 0 }}>
          لا يوجد شركاء مسجلون لاستخراج كشف الحساب.
        </p>
      </div>
    );
  }

  const toolbar = (
    <div className="statement-toolbar">
      {participants.length > 0 && (
        <div className="statement-toolbar-field">
          <label htmlFor="stmt-partner-select">الشريك:</label>
          <select
            id="stmt-partner-select"
            value={String(participant?.id ?? liveStatement?.participant.id ?? "")}
            onChange={(e) => onSelectParticipant(e.target.value)}
          >
            {participants.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.full_name || p.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {fiscalYears.length > 0 && onSelectFiscalYear && (
        <div className="statement-toolbar-field">
          <label htmlFor="stmt-fy-select">السنة التجارية:</label>
          <select
            id="stmt-fy-select"
            value={activeFyId}
            onChange={(e) => onSelectFiscalYear(e.target.value)}
          >
            {fiscalYears.map((fy) => (
              <option key={String(fy.id ?? fy.label)} value={String(fy.id ?? fy.label)}>
                {fy.label}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );

  if (loading) {
    return (
      <div className="statement-wrapper">
        {toolbar}
        <div className="panel" role="status" aria-live="polite">
          جارٍ تحميل كشف حساب الشريك...
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="statement-wrapper">
        {toolbar}
        <div className="panel">
          <div className="banner banner-error reports-alert-flex" role="alert">
            <StatusIcon tone="error" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setRetryKey((k) => k + 1)}
          >
            إعادة المحاولة
          </button>
        </div>
      </div>
    );
  }

  if (!liveStatement) {
    return (
      <div className="statement-wrapper">
        {toolbar}
        <div className="panel">
          <p className="statement-empty" style={{ margin: 0 }}>
            تعذر تحميل بيانات كشف الحساب.
          </p>
        </div>
      </div>
    );
  }

  const stmt: PartnerStatementData = liveStatement;

  const moneyProfitNum = Number(stmt.profits.money_profit);
  const totalResultNum = Number(stmt.profits.total_result);
  const totalPaymentsNum = Number(stmt.payments_summary.total_payments);
  const totalProgrammedNum = Number(
    stmt.payments_summary.total_programmed_payments ?? stmt.payments_summary.total_payments,
  );
  const remainingProgrammedNum = Number(
    stmt.payments_summary.remaining_programmed_payments ??
      Math.max(0, totalProgrammedNum - totalPaymentsNum),
  );
  const remainingProfitNum = Number(stmt.payments_summary.remaining_entitlement);
  const partnerDebtNum = Number(stmt.payments_summary.partner_debt ?? 0);
  const subsidiaryDebtsList = stmt.payments_summary.subsidiary_debts ?? [];
  const unallocatedNum = Number(stmt.capital.unallocated_capital ?? 0);
  const hasEffort = stmt.participant.has_effort;
  const hasMidyear = stmt.capital.has_midyear_movements;
  const roiFormatted = `${Number(stmt.profits.financial_return_pct).toFixed(2)}%`;

  return (
    <div className="statement-wrapper">
      {/* شريط التحكم — مخفي تلقائياً عند الطباعة */}
      {toolbar}

      {/* وثيقة كشف الحساب A4 — التصميم المصرفي التنفيذي */}
      <section className="panel statement-a4 statement-pb" aria-label="كشف حساب الشريك للطباعة">
        <div className="stmt-pb-ribbon" aria-hidden="true" />

        {/* 1. البسملة والصلاة على الرسول */}
        <div className="stmt-pb-invocation">
          <div className="stmt-pb-basmala">بسم الله الرحمن الرحيم</div>
          <div className="stmt-pb-salawat">والصلاة والسلام على رسول الله ﷺ</div>
        </div>

        {/* 2. الترويسة الرسمية */}
        <header className="stmt-pb-header">
          <div className="stmt-pb-title-block">
            <div className="stmt-pb-partner-line">
              <span className="stmt-pb-partner-prefix">كشف حساب الشريك:</span>
              <h3 className="stmt-pb-partner-name">{stmt.participant.full_name}</h3>
            </div>
            <p className="stmt-pb-group-line">
              كشف حساب في <strong>شركات Group KDS</strong> للسنة التجارية{" "}
              <strong><LtrBdi>{stmt.fiscal_year.label}</LtrBdi></strong>
            </p>
          </div>
          <div className="stmt-pb-doc-meta">
            <div className="stmt-pb-brand-mark"><LtrBdi>Group KDS</LtrBdi></div>
            <div>
              رقم الكشف: <strong><LtrBdi mono>{stmt.statement_number}</LtrBdi></strong>
            </div>
            <div>
              تاريخ الاستخراج: <strong><LtrBdi>{formatDate(stmt.issued_on)}</LtrBdi></strong>
            </div>
          </div>
        </header>

        {/* 3. بطاقتان متجاورتان: حركة رأس المال + الأرباح والمردودية */}
        <div className="stmt-pb-two-col">
          {/* بطاقة حركة رأس المال */}
          <article className="stmt-pb-card" aria-label="حركة رأس المال">
            <div className="stmt-pb-card-head">
              <h4>حركة رأس المال</h4>
              <span>السنة التجارية <LtrBdi>{stmt.fiscal_year.label}</LtrBdi></span>
            </div>
            <div className="stmt-pb-card-body">
              <div className="stmt-pb-line">
                <span className="stmt-pb-label">رأس المال الافتتاحي في بداية السنة</span>
                <span className="stmt-pb-val"><Amount value={stmt.capital.opening_capital} /></span>
              </div>
              <div className="stmt-pb-line">
                <span className="stmt-pb-label">مداخيل رأس المال وسط السنة</span>
                <span className="stmt-pb-val"><Amount value={stmt.capital.midyear_additions} /></span>
              </div>
              <div className="stmt-pb-line">
                <span className="stmt-pb-label">مجموع السحوبات وسط السنة</span>
                <span className="stmt-pb-val">
                  <Amount value={stmt.capital.midyear_withdrawals} />
                </span>
              </div>
              <div className="stmt-pb-line is-total">
                <span className="stmt-pb-label">
                  مجموع رأس المال المستثمر
                  {unallocatedNum > 0 && (
                    <span className="stmt-pb-sub">
                      رصيد غير مخصص في صندوق الأم: <Amount value={unallocatedNum} />
                    </span>
                  )}
                </span>
                <span className="stmt-pb-val"><Amount value={stmt.capital.invested_capital} /></span>
              </div>
              {hasMidyear && (
                <div className="stmt-pb-line is-weighted">
                  <span className="stmt-pb-label">
                    رأس المال الموزون
                    <span className="stmt-pb-sub">موزون بأيام السريان خلال السنة</span>
                  </span>
                  <span className="stmt-pb-val"><Amount value={stmt.capital.weighted_capital} /></span>
                </div>
              )}
            </div>
          </article>

          {/* بطاقة الأرباح والمردودية */}
          <article className="stmt-pb-card" aria-label="الأرباح والمردودية">
            <div className="stmt-pb-card-head">
              <h4>الأرباح والمردودية</h4>
              <span>نتائج السنة</span>
            </div>
            <div className="stmt-pb-card-body">
              <div className="stmt-pb-line">
                <span className="stmt-pb-label">الأرباح مقابل المال</span>
                <span className={`stmt-pb-val ${moneyProfitNum < 0 ? "stmt-val-negative" : ""}`}>
                  <Amount value={stmt.profits.money_profit} />
                </span>
              </div>
              <div className="stmt-pb-line">
                <span className="stmt-pb-label">المردودية المالية</span>
                <span
                  className={`stmt-pb-roi-pill ${moneyProfitNum < 0 ? "is-negative" : ""}`}
                >
                  <Pct text={roiFormatted} />
                </span>
              </div>
              {hasEffort && (
                <div className="stmt-pb-line">
                  <span className="stmt-pb-label">الأرباح مقابل الجهد</span>
                  <span className="stmt-pb-val"><Amount value={stmt.profits.effort_profit} /></span>
                </div>
              )}
              <div className="stmt-pb-line is-total">
                <span className="stmt-pb-label">
                  {hasEffort ? "مجموع الأرباح (أرباح المال والجهد)" : "مجموع الأرباح"}
                </span>
                <span className={`stmt-pb-val ${totalResultNum < 0 ? "stmt-val-negative" : ""}`}>
                  <Amount value={stmt.profits.total_result} />
                </span>
              </div>
            </div>
          </article>
        </div>

        {/* 4. كتلة الخلاصة: المجموع + الزكاة + رأس المال الجديد */}
        <div className="stmt-pb-summary-stack">
          <div className="stmt-pb-grand-row">
            <div>
              <div className="stmt-pb-box-title">المجموع</div>
              <div className="stmt-pb-box-hint">
                رأس المال المستثمر (<Amount value={stmt.capital.invested_capital} />) + مجموع النتيجة (
                <Amount value={stmt.profits.total_result} />)
              </div>
            </div>
            <div className="stmt-pb-grand-amount"><Amount value={stmt.grand_total} /></div>
          </div>

          <div className="stmt-pb-zakat-box">
            <div>
              <div className="stmt-pb-box-title">الزكاة</div>
              <div className="stmt-pb-box-hint">
                {stmt.zakat ? (
                  <>
                    الوعاء الزكوي: <Amount value={stmt.zakat.base} />
                    {Number(stmt.zakat.advances_share) > 0 && (
                      <>
                        {" · "}تسبيقات: <Amount value={stmt.zakat.advances_share} />
                        {" · "}المتبقي: <Amount value={stmt.zakat.remaining} />
                      </>
                    )}
                    {" — يُخرجها الشريك بنفسه خارج النظام ولا تُخصم من الرصيد"}
                  </>
                ) : (
                  "يُخرجها الشريك بنفسه خارج النظام ولا تُخصم من الرصيد"
                )}
              </div>
            </div>
            <div className="stmt-pb-zakat-amount">
              {stmt.zakat ? <Amount value={stmt.zakat.due} /> : "لم تُحسب بعد"}
            </div>
          </div>

          <div className="stmt-pb-new-cap-banner">
            <div>
              <div className="stmt-pb-box-title">رأس المال الجديد</div>
              {totalProgrammedNum > 0 && (
                <div className="stmt-pb-box-hint">
                  بعد طرح مجموع الدفعات المبرمجة (<Amount value={totalProgrammedNum} />
                  {totalPaymentsNum > 0 && totalPaymentsNum !== totalProgrammedNum ? (
                    <>
                      {" — المسدد منها حتى الآن: "}
                      <Amount value={totalPaymentsNum} />
                    </>
                  ) : null}
                  )
                </div>
              )}
            </div>
            <div className="stmt-pb-new-cap-amount"><Amount value={stmt.new_capital} /></div>
          </div>
        </div>

        {/* 5. جدول الدفعات */}
        <div className="statement-section statement-payments-section">
          <div className="statement-payments-head">
            <h4>جدول الدفعات</h4>
            <div className="stmt-pb-pay-chips">
              {totalProgrammedNum > 0 && (
                <span className="statement-remaining-chip">
                  مجموع الدفعات المبرمجة: <strong><Amount value={totalProgrammedNum} /></strong>
                </span>
              )}
              {remainingProgrammedNum > 0 ? (
                <span className="statement-remaining-chip">
                  المتبقي للتسديد من المبرمجة: <strong><Amount value={remainingProgrammedNum} /></strong>
                </span>
              ) : remainingProfitNum > 0 ? (
                <span className="statement-remaining-chip">
                  المتبقي من أرباح السنة: <strong><Amount value={remainingProfitNum} /></strong>
                </span>
              ) : null}
              {partnerDebtNum > 0 && (
                <span className="statement-remaining-chip stmt-debt-chip">
                  <StatusIcon tone="error" />
                  {" "}دين مستحق على الشريك: <strong><Amount value={partnerDebtNum} /></strong>
                  {subsidiaryDebtsList.length > 0 && (
                    <>
                      {" ("}
                      {subsidiaryDebtsList.map((d, idx) => (
                        <React.Fragment key={`${d.subsidiary_id ?? d.subsidiary_name}-${idx}`}>
                          {idx > 0 ? " · " : ""}
                          {d.subsidiary_name || "فرعية"}: <Amount value={d.amount} />
                        </React.Fragment>
                      ))}
                      {")"}
                    </>
                  )}
                </span>
              )}
            </div>
          </div>

          {stmt.payments.length === 0 ? (
            <p className="statement-empty">
              {totalProgrammedNum > 0
                ? "لم تُسجَّل دفعات فعلية بعد ضمن الدفعات المبرمجة لهذه السنة التجارية."
                : "لا توجد دفعات مسجلة لهذه السنة التجارية."}
            </p>
          ) : (
            <div className="table-scroll statement-payments-wrap">
              <table className="data-table statement-payments-table">
                <thead>
                  <tr>
                    <th className="stmt-col-idx">#</th>
                    <th>تاريخ الدفعة</th>
                    <th>المبلغ</th>
                    <th>طريقة الدفع</th>
                    <th>ملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {stmt.payments.map((pmt, idx) => (
                    <tr
                      key={pmt.id ?? idx}
                      className={pmt.is_reversed ? "stmt-payment-reversed" : undefined}
                    >
                      <td data-label="#">
                        <LtrBdi>{idx + 1}</LtrBdi>
                      </td>
                      <td data-label="تاريخ الدفعة">
                        <LtrBdi>{formatDate(pmt.paid_on)}</LtrBdi>
                      </td>
                      <td data-label="المبلغ">
                        <Amount value={pmt.amount} />
                      </td>
                      <td data-label="طريقة الدفع">{pmt.method || "—"}</td>
                      <td data-label="ملاحظة">
                        {pmt.note || "—"}
                        {pmt.reverses_id ? " (قيد عكسي)" : pmt.is_reversed ? " (ملغاة)" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="exec-tfoot-row">
                    <td colSpan={2}>
                      <strong>إجمالي الدفعات المسددة</strong>
                    </td>
                    <td data-label="إجمالي الدفعات المسددة">
                      <strong><Amount value={stmt.payments_summary.total_payments} /></strong>
                    </td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* 6. التذييل وخانة التوقيع */}
        <footer className="stmt-pb-signatures">
          <div className="statement-trace">
            شركات Group KDS — وثيقة مستخرجة من السجلات الرسمية · المرجع:{" "}
            <LtrBdi mono>{stmt.statement_number}</LtrBdi>
          </div>
          <div className="stmt-pb-sig-box">
            <div className="stmt-pb-sig-line" />
            <div>توقيع الإدارة والختم</div>
          </div>
        </footer>
      </section>
    </div>
  );
};
