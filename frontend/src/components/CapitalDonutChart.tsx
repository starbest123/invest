import React from "react";
import { formatDzd, formatNumber } from "../utils/format";

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  color: string;
}

export interface CapitalDonutChartProps {
  slices: DonutSlice[];
  total: number;
  onSelectSlice?: (id: string) => void;
}

const SLICE_COLORS = ["#1D4ED8", "#0D9488", "#7C3AED", "#0284C7", "#0F766E", "#475569"];

function formatCompactDzd(amount: number): string {
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(2)} مليون`;
  if (amount >= 1_000) return `${(amount / 1_000).toFixed(1)} ألف`;
  return `${formatNumber(amount)} د.ج`;
}

export function buildCapitalSlices(
  subsidiaries: any[],
  unallocated: number,
): DonutSlice[] {
  const list: DonutSlice[] = subsidiaries
    .filter((sub) => sub.is_active !== false || Number(sub.allocated_capital ?? 0) > 0)
    .map((sub, idx) => ({
      id: String(sub.id),
      label: sub.name,
      value: Math.max(0, Number(sub.allocated_capital ?? 0)),
      color: SLICE_COLORS[idx % SLICE_COLORS.length],
    }));
  if (unallocated > 0.005) {
    list.push({
      id: "unallocated",
      label: "غير مخصّص (الأم)",
      value: unallocated,
      color: "#D97706",
    });
  }
  return list;
}

export const CapitalDonutChart: React.FC<CapitalDonutChartProps> = ({
  slices,
  total,
  onSelectSlice,
}) => {
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const safeTotal = total > 0 ? total : slices.reduce((s, x) => s + x.value, 0);

  let cumulativePct = 0;
  const segments = slices.map((slice) => {
    const pct = safeTotal > 0 ? slice.value / safeTotal : 0;
    const dash = pct * circumference;
    const offset = -cumulativePct * circumference;
    cumulativePct += pct;
    return { ...slice, pct, dash, offset };
  });

  const activeSlice = segments.find((s) => s.id === hoveredId) ?? null;

  return (
    <div className="donut-layout">
      <div className="donut-svg-wrap">
        <svg
          width="148"
          height="148"
          viewBox="0 0 148 148"
          role="img"
          aria-label="مخطط توزيع رأس المال المجمّع"
        >
          <circle
            cx="74"
            cy="74"
            r={radius}
            fill="none"
            stroke="var(--color-outline-variant)"
            strokeWidth="18"
          />
          {segments.map((seg) => (
            <circle
              key={seg.id}
              cx="74"
              cy="74"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={hoveredId === seg.id ? 22 : 18}
              strokeDasharray={`${seg.dash} ${circumference}`}
              strokeDashoffset={seg.offset}
              transform="rotate(-90 74 74)"
              style={{
                cursor: onSelectSlice && seg.id !== "unallocated" ? "pointer" : "default",
                transition: "stroke-width 150ms ease, opacity 150ms ease",
                opacity: hoveredId && hoveredId !== seg.id ? 0.45 : 1,
              }}
              onMouseEnter={() => setHoveredId(seg.id)}
              onMouseLeave={() => setHoveredId(null)}
              onClick={() => {
                if (onSelectSlice && seg.id !== "unallocated") onSelectSlice(seg.id);
              }}
            />
          ))}
        </svg>
        <div className="donut-center" aria-live="polite">
          <span className="donut-center-label">
            {activeSlice ? activeSlice.label : "الإجمالي"}
          </span>
          <strong className="donut-center-val">
            {activeSlice
              ? `${(activeSlice.pct * 100).toFixed(1)}%`
              : formatCompactDzd(safeTotal)}
          </strong>
        </div>
      </div>

      <div className="donut-legend">
        {segments.map((seg) => {
          const clickable = Boolean(onSelectSlice && seg.id !== "unallocated");
          return (
            <button
              key={seg.id}
              type="button"
              disabled={!clickable}
              className={`donut-legend-row ${hoveredId === seg.id ? "is-hovered" : ""}`}
              onMouseEnter={() => setHoveredId(seg.id)}
              onMouseLeave={() => setHoveredId(null)}
              onFocus={() => setHoveredId(seg.id)}
              onBlur={() => setHoveredId(null)}
              onClick={() => {
                if (clickable && onSelectSlice) onSelectSlice(seg.id);
              }}
            >
              <span className="donut-swatch" style={{ background: seg.color }} />
              <span className="donut-legend-name">{seg.label}</span>
              <span className="donut-legend-pct">{(seg.pct * 100).toFixed(1)}%</span>
              <strong className="donut-legend-amt" title={formatDzd(seg.value)}>
                {formatNumber(seg.value)}
              </strong>
            </button>
          );
        })}
      </div>
    </div>
  );
};
