import React from "react";
import { formatDzd, formatNumber } from "../utils/format";
import { useDialogA11y } from "../hooks/useDialogA11y";

export interface ProfitSimulatorModalProps {
  open: boolean;
  onClose: () => void;
  subsidiaries: any[];
}

export const ProfitSimulatorModal: React.FC<ProfitSimulatorModalProps> = ({
  open,
  onClose,
  subsidiaries,
}) => {
  const [resultsMap, setResultsMap] = React.useState<Record<string, string>>({});
  const [grantPct, setGrantPct] = React.useState<number>(0);

  React.useEffect(() => {
    if (!open) return;
    const init: Record<string, string> = {};
    subsidiaries.forEach((s, idx) => {
      const defaults = ["1800000", "1400000", "900000", "650000"];
      init[String(s.id)] = defaults[idx] ?? "500000";
    });
    setResultsMap(init);
  }, [open, subsidiaries]);

  const dialogRef = useDialogA11y(open, onClose);

  if (!open) return null;

  const applyPreset = (mode: "optimistic" | "conservative" | "loss") => {
    const next: Record<string, string> = {};
    const lossTargetIdx = Math.min(2, Math.max(0, subsidiaries.length - 1));
    subsidiaries.forEach((s, idx) => {
      if (mode === "optimistic") {
        next[String(s.id)] = String(Math.round(Number(s.allocated_capital ?? 1000000) * 0.35));
      } else if (mode === "conservative") {
        next[String(s.id)] = String(Math.round(Number(s.allocated_capital ?? 1000000) * 0.14));
      } else {
        next[String(s.id)] =
          idx === lossTargetIdx
            ? "-450000"
            : String(Math.round(Number(s.allocated_capital ?? 1000000) * 0.2));
      }
    });
    setResultsMap(next);
  };

  const rows = subsidiaries.map((sub) => {
    const gross = Number(resultsMap[String(sub.id)] || 0);
    const grants = gross > 0 ? gross * (grantPct / 100) : 0;
    const net = gross - grants;
    const effortRatio = Number(sub.effort_share ?? 0.6);
    const moneyRatio = Number(sub.money_share ?? 0.4);
    const effortAmt = net > 0 ? net * effortRatio : 0;
    const moneyAmt = net > 0 ? net * moneyRatio : net;
    const cap = Number(sub.allocated_capital ?? 0);
    const roi = cap > 0 && net > 0 ? (moneyAmt / cap) * 100 : 0;
    return { sub, gross, grants, net, effortAmt, moneyAmt, cap, roi };
  });

  const totalGross = rows.reduce((s, r) => s + r.gross, 0);
  const totalGrants = rows.reduce((s, r) => s + r.grants, 0);
  const totalNet = rows.reduce((s, r) => s + r.net, 0);
  const totalEffort = rows.reduce((s, r) => s + r.effortAmt, 0);
  const totalMoney = rows.reduce((s, r) => s + r.moneyAmt, 0);

  return (
    <div className="detail-modal-overlay" onClick={onClose}>
      <div
        ref={dialogRef}
        className="detail-modal-card simulator-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label="محاكي الأرباح والتوزيع التفاعلي"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="wizard-modal-head">
          <div>
            <h3 style={{ margin: 0 }}>محاكي الأرباح والتوزيع التفاعلي (تقديري)</h3>
            <span className="exec-card-sub">
              محاكاة فورية لتوزيع النتائج بناءً على حصص الجهد والمال الفعلية لكل فرعية — لا يكتب في القاعدة
            </span>
          </div>
          <button
            type="button"
            className="filters-close-btn"
            onClick={onClose}
            aria-label="إغلاق المحاكي"
          >
            ✕
          </button>
        </div>

        <div className="sim-toolbar">
          <div className="sim-presets">
            <button type="button" className="btn btn-secondary btn-small" onClick={() => applyPreset("optimistic")}>
              سيناريو متفائل (35%)
            </button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => applyPreset("conservative")}>
              سيناريو متحفظ (14%)
            </button>
            <button type="button" className="btn btn-secondary btn-small" onClick={() => applyPreset("loss")}>
              سيناريو خسارة فرعية
            </button>
          </div>
          <div className="sim-grant-ctrl">
            <label htmlFor="sim-grant-pct">نسبة المنح التقديرية (%):</label>
            <input
              id="sim-grant-pct"
              type="number"
              dir="ltr"
              min="0"
              max="30"
              step="0.5"
              value={grantPct}
              onChange={(e) => setGrantPct(Math.max(0, Math.min(30, Number(e.target.value) || 0)))}
            />
          </div>
        </div>

        <div className="sim-summary-strip">
          <div className="statement-metric">
            <span className="statement-metric-label">النتيجة الإجمالية</span>
            <strong className="statement-metric-value">{formatDzd(totalGross)}</strong>
          </div>
          <div className="statement-metric">
            <span className="statement-metric-label">صافي بعد المنح</span>
            <strong className="statement-metric-value">{formatDzd(totalNet)}</strong>
          </div>
          <div className="statement-metric">
            <span className="statement-metric-label">إجمالي حصة الجهد</span>
            <strong className="statement-metric-value is-brass">{formatDzd(totalEffort)}</strong>
          </div>
          <div className="statement-metric">
            <span className="statement-metric-label">إجمالي حصة المال</span>
            <strong className="statement-metric-value" style={{ color: "var(--color-primary)" }}>
              {formatDzd(totalMoney)}
            </strong>
          </div>
        </div>

        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>الشركة</th>
                <th>النتيجة المتوقعة (د.ج)</th>
                <th>المنح ({grantPct}%)</th>
                <th>حصة الجهد</th>
                <th>حصة المال</th>
                <th>عائد المال %</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ sub, grants, effortAmt, moneyAmt, roi }) => (
                <tr key={sub.id}>
                  <td><strong>{sub.name}</strong></td>
                  <td>
                    <input
                      type="number"
                      dir="ltr"
                      step="10000"
                      className="sim-num-input"
                      value={resultsMap[String(sub.id)] ?? "0"}
                      onChange={(e) =>
                        setResultsMap((prev) => ({
                          ...prev,
                          [String(sub.id)]: e.target.value,
                        }))
                      }
                      aria-label={`النتيجة المتوقعة لـ ${sub.name}`}
                    />
                  </td>
                  <td className="exec-num">{formatNumber(grants)}</td>
                  <td className="exec-num">{formatNumber(effortAmt)}</td>
                  <td className={`exec-num ${moneyAmt < 0 ? "is-neg-text" : "is-strong-num"}`}>
                    {formatNumber(moneyAmt)}
                  </td>
                  <td className="exec-num">{roi.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
