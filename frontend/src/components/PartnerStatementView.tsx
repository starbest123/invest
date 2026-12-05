import React from "react";
import { apiFetch } from "../api";
import { formatDate, formatMoney, formatNumber } from "../utils/format";

export interface PartnerStatementViewProps {
  participants: any[];
  selectedParticipantId: string;
  onSelectParticipant: (id: string) => void;
  fiscalYearLabel: string;
  token?: string | null;
  capitalOverview?: any | null;
  entitlements?: any[];
}

export const PartnerStatementView: React.FC<PartnerStatementViewProps> = ({
  participants,
  selectedParticipantId,
  onSelectParticipant,
  fiscalYearLabel,
  token = null,
  capitalOverview = null,
  entitlements = [],
}) => {
  const [liveCap, setLiveCap] = React.useState<any | null>(capitalOverview);
  const [liveEnts, setLiveEnts] = React.useState<any[]>(entitlements);

  React.useEffect(() => {
    if (capitalOverview) setLiveCap(capitalOverview);
  }, [capitalOverview]);

  React.useEffect(() => {
    if (entitlements && entitlements.length > 0) setLiveEnts(entitlements);
  }, [entitlements]);

  React.useEffect(() => {
    if (!token) return;
    let cancelled = false;
    const fyQuery = fiscalYearLabel ? `?fiscal_year=${encodeURIComponent(fiscalYearLabel)}` : "";
    void (async () => {
      try {
        const [capRes, entRes] = await Promise.all([
          apiFetch(`/api/capital/${fyQuery}`, {}, token),
          apiFetch("/api/entitlements/", {}, token),
        ]);
        if (!cancelled) {
          setLiveCap(capRes);
          if (Array.isArray(entRes)) setLiveEnts(entRes);
        }
      } catch {
        // fallback to already-loaded props
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token, fiscalYearLabel]);

  const participant =
    participants.find((p) => String(p.id) === String(selectedParticipantId)) ??
    participants[0] ??
    null;

  if (!participant) return null;

  const partName = participant.full_name || participant.name || "";
  const invRecord = (liveCap?.investor_balances ?? []).find(
    (ib: any) =>
      String(ib.participation_id) === String(participant.id) ||
      ib.participant_name === partName,
  );

  const poolTotal = Number(liveCap?.pool_balance ?? 0);
  const currentCapital = Number(
    invRecord?.total_capital ?? participant.total_capital ?? participant.capital_balance ?? 0,
  );
  const sharePct = poolTotal > 0 ? (currentCapital / poolTotal) * 100 : 0;

  const statementNo = `ST-${fiscalYearLabel || "2026"}-${String(participant.id).padStart(4, "0")}`;
  const issuedOn = formatDate(new Date().toISOString().slice(0, 10));
  const sinceDate = invRecord?.min_deposit_date || participant.started_on || "";

  const kindRaw = participant.kind || participant.role_type;
  const roleLabel =
    kindRaw === "effort_and_money"
      ? "شريك جهد ومال"
      : kindRaw === "money_only"
        ? "مستثمر بالمال فقط"
        : kindRaw === "effort_only"
          ? "شريك جهد فقط"
          : "شريك";

  const pMovements = (liveCap?.movements ?? []).filter(
    (m: any) =>
      String(m.participant_id) === String(invRecord?.participation_id ?? participant.id) ||
      m.participant_name === partName,
  );

  const pEntitlements = liveEnts.filter(
    (e: any) =>
      String(e.participant_id ?? e.participation_id ?? e.participant) === String(participant.id) ||
      e.participant_name === partName,
  );

  const totalEntitled = pEntitlements.reduce(
    (sum, e) => sum + Number(e.amount ?? e.total_amount ?? 0),
    0,
  );
  const totalPaid = pEntitlements.reduce(
    (sum, e) =>
      sum +
      Number(e.paid ?? e.paid_amount ?? 0) +
      Number(e.reinvested ?? 0),
    0,
  );
  const remaining = pEntitlements.reduce(
    (sum, e) =>
      sum +
      (e.remaining !== undefined
        ? Number(e.remaining)
        : Math.max(
            0,
            Number(e.amount ?? e.total_amount ?? 0) -
              Number(e.paid ?? e.paid_amount ?? 0) -
              Number(e.reinvested ?? 0),
          )),
    0,
  );
  const subBalances: any[] = invRecord?.subsidiary_balances ?? [];

  return (
    <div className="statement-wrapper">
      {/* Action Toolbar (Hidden in Print) */}
      <div className="statement-toolbar">
        <div className="statement-toolbar-field">
          <label htmlFor="stmt-partner-select">الشريك:</label>
          <select
            id="stmt-partner-select"
            value={String(participant.id)}
            onChange={(e) => onSelectParticipant(e.target.value)}
          >
            {participants.map((p) => (
              <option key={p.id} value={String(p.id)}>
                {p.full_name || p.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <section className="panel statement-a4" aria-label="كشف حساب الشريك للطباعة">
        {/* 1. الترويسة المؤسسية */}
        <header className="statement-header">
          <div>
            <div className="statement-org-kicker">مجموعة KDS — الشركة الأم</div>
            <h3 className="statement-main-title">كشف حساب: {partName}</h3>
            <div className="statement-meta">
              <span>الفترة: {fiscalYearLabel ? `سنة ${fiscalYearLabel}` : "كافة السنوات"}</span>
              <span>· {roleLabel}</span>
              {sinceDate && <span>· منذ {formatDate(sinceDate)}</span>}
            </div>
          </div>
          <div className="statement-doc-id">
            <div>رقم الكشف</div>
            <code>{statementNo}</code>
            <div style={{ marginTop: "4px" }}>أُنشئ في {issuedOn}</div>
          </div>
        </header>

        {/* 2. المؤشرات الأربعة */}
        <div className="statement-metrics-grid">
          <div className="statement-metric">
            <span className="statement-metric-label">رأس المال الحالي</span>
            <strong className="statement-metric-value">{formatMoney(currentCapital)}</strong>
          </div>
          <div className="statement-metric">
            <span className="statement-metric-label">النسبة من المجمّع</span>
            <strong className="statement-metric-value">{sharePct.toFixed(2)}%</strong>
          </div>
          <div className="statement-metric">
            <span className="statement-metric-label">
              استحقاق {fiscalYearLabel || "الفترة"}
            </span>
            <strong className="statement-metric-value">{formatMoney(totalEntitled)}</strong>
          </div>
          <div className="statement-metric">
            <span className="statement-metric-label">المتبقي غير المسحوب</span>
            <strong className="statement-metric-value is-brass">{formatMoney(remaining)}</strong>
          </div>
        </div>

        {subBalances.length > 0 && (
          <div className="statement-sub-strip">
            {subBalances.map((sb: any) => (
              <div key={sb.subsidiary_id} className="statement-sub-chip">
                <span>{sb.subsidiary_name}</span>
                <strong>{formatNumber(sb.allocated)} د.ج</strong>
              </div>
            ))}
          </div>
        )}

        {/* 3. حركات رأس المال */}
        <div className="statement-section">
          <h4>1. حركات رأس المال والوزن الزمني</h4>
          {pMovements.length === 0 ? (
            <p className="statement-empty">
              لا توجد حركات رأس مال مسجلة لهذا الشريك في الفترة المحددة.
            </p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>التاريخ</th>
                    <th>نوع الحركة</th>
                    <th>المبلغ</th>
                    <th>أيام السريان</th>
                    <th>الوزن الزمني</th>
                    <th>مرجع القرار</th>
                  </tr>
                </thead>
                <tbody>
                  {pMovements.map((m: any, idx: number) => (
                    <tr key={m.id ?? idx}>
                      <td>{formatDate(m.effective_on)}</td>
                      <td>{m.kind_display || (m.kind === "withdrawal" ? "سحب" : "إيداع")}</td>
                      <td className="exec-num">{formatMoney(m.amount)}</td>
                      <td className="exec-num">{m.days_active ?? "—"}</td>
                      <td className="exec-num">
                        {m.weight_percent !== undefined ? `${m.weight_percent}%` : "—"}
                      </td>
                      <td>{m.decision_ref || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 4. الاستحقاقات والمدفوعات */}
        <div className="statement-section">
          <h4>2. الاستحقاقات والمدفوعات</h4>
          {pEntitlements.length === 0 ? (
            <p className="statement-empty">
              لا توجد استحقاقات مسجلة لهذا الشريك في الفترة المحددة.
            </p>
          ) : (
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>السنة</th>
                    <th>المصدر</th>
                    <th>المستحق</th>
                    <th>المدفوع</th>
                    <th>المتبقي</th>
                  </tr>
                </thead>
                <tbody>
                  {pEntitlements.map((e: any, idx: number) => {
                    const amt = Number(e.amount ?? e.total_amount ?? 0);
                    const paid =
                      Number(e.paid ?? e.paid_amount ?? 0) +
                      Number(e.reinvested ?? 0);
                    const rem =
                      e.remaining !== undefined
                        ? Number(e.remaining)
                        : Math.max(0, amt - paid);
                    return (
                      <tr key={e.id ?? idx}>
                        <td>{e.fiscal_year || e.fiscal_year_label || fiscalYearLabel || "—"}</td>
                        <td>{e.kind_display || e.subsidiary_name || e.source || "—"}</td>
                        <td className="exec-num">{formatMoney(amt)}</td>
                        <td className="exec-num">{formatMoney(paid)}</td>
                        <td className="exec-num">{formatMoney(rem)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* 5. الزكاة والتتبع */}
        <footer className="statement-footer">
          <div className="alert-info" style={{ marginBottom: "0.5rem" }}>
            تنبيه شرعي: الزكاة يخرجها الشريك بنفسه خارج النظام؛ الأرقام المعروضة للعلم فقط.
          </div>
          <div className="statement-trace">
            آخر تحديث للبيانات: {issuedOn} · المرجع: {statementNo} · جميع الأرقام مستخرجة مباشرة من السجلات الإلحاقية.
          </div>
        </footer>
      </section>
    </div>
  );
};
