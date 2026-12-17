import React from "react";
import { Amount, LtrBdi, Pct } from "./ui";

export interface GroupOrgMapProps {
  parentName?: string;
  poolBalance: number;
  unallocatedBalance?: number;
  subsidiaries: any[];
  onSelectSubsidiary: (subId: string) => void;
}

export const GroupOrgMap: React.FC<GroupOrgMapProps> = ({
  parentName = "الشركة الأم القابضة",
  poolBalance,
  unallocatedBalance = 0,
  subsidiaries,
  onSelectSubsidiary,
}) => {
  if (subsidiaries.length === 0) return null;
  const isFullyAllocated = unallocatedBalance <= 0.005;

  return (
    <div className="panel org-map-panel">
      <div className="exec-side-head">
        <div>
          <h3 style={{ margin: 0 }}>خريطة هيكل المجموعة وتدفق رأس المال</h3>
          <span className="exec-card-sub">
            توزيع رأس المال المجمّع من الشركة الأم إلى الشركات الفرعية التشغيلية
          </span>
        </div>
        <span className={`exec-pill ${isFullyAllocated ? "is-pos" : "is-warn"}`}>
          {isFullyAllocated ? (
            <>
              مخصّص <LtrBdi>100%</LtrBdi>
            </>
          ) : (
            <>
              غير مخصّص: <Amount value={unallocatedBalance} />
            </>
          )}
        </span>
      </div>

      <div className="org-tree">
        <div className="org-parent-node">
          <div className="org-node-kicker">الشركة الأم الحاضنة</div>
          <strong className="org-node-title">{parentName}</strong>
          <div className="org-node-amount">
            <Amount value={poolBalance} />
          </div>
        </div>

        <div className="org-connector-line" aria-hidden="true" />

        <div className="org-children-grid">
          {subsidiaries.map((sub) => {
            const alloc = Number(sub.allocated_capital ?? 0);
            const sharePct = poolBalance > 0 ? (alloc / poolBalance) * 100 : 0;
            const effortPct = Number(sub.effort_share ?? 0) * 100;
            const moneyPct = Number(sub.money_share ?? 0) * 100;
            return (
              <button
                key={sub.id}
                type="button"
                className="org-child-node"
                aria-label={`فتح ميزانية ${sub.name}`}
                onClick={() => onSelectSubsidiary(String(sub.id))}
              >
                <div className="org-child-head">
                  <strong>{sub.name}</strong>
                  <span className="exec-pill is-info">
                    <LtrBdi>{`${sharePct.toFixed(1)}%`}</LtrBdi>
                  </span>
                </div>
                <div className="org-child-amt">
                  <Amount value={alloc} />
                </div>
                <div className="org-split-bar" aria-hidden="true">
                  <span style={{ width: `${effortPct}%`, background: "var(--chart-effort)" }} />
                  <span style={{ width: `${moneyPct}%`, background: "var(--chart-money)" }} />
                </div>
                <div className="org-child-meta">
                  جهد <Pct fraction={sub.effort_share || 0} /> · مال{" "}
                  <Pct fraction={sub.money_share || 0} />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
