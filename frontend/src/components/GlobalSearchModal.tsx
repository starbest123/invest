import React from "react";
import { ADMIN_FOOTER_ITEM, NAV_GROUPS, ScreenKey } from "../types";
import { formatDzd } from "../utils/format";
import { applyTheme, resolveEffectiveTheme } from "../utils/theme";
import { useDialogA11y } from "../hooks/useDialogA11y";

export interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
  setScreen: (screen: ScreenKey) => void;
  isAdmin?: boolean;
  onOpenStatement?: (participantId?: number | string) => void;
  onOpenBudget?: (budgetId: number) => void;
  companies: any[];
  participants: any[];
  budgets: any[];
}

interface SearchResultItem {
  id: string;
  label: string;
  meta?: string;
  category: string;
  action: () => void;
}

export const GlobalSearchModal: React.FC<GlobalSearchModalProps> = ({
  open,
  onClose,
  setScreen,
  isAdmin = false,
  onOpenStatement,
  onOpenBudget,
  companies,
  participants,
  budgets,
}) => {
  const [query, setQuery] = React.useState("");
  const [activeIndex, setActiveIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const dialogRef = useDialogA11y(open, onClose);

  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setActiveIndex(0);
      return;
    }
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  const items: SearchResultItem[] = React.useMemo(() => {
    const list: SearchResultItem[] = [];
    if (isAdmin) {
      list.push({
        id: "act-capital",
        label: "إضافة أو تخصيص رأس مال",
        meta: "فتح شاشة رأس المال",
        category: "إجراء سريع",
        action: () => setScreen("S05"),
      });
    }
    list.push(
      {
        id: "act-statement",
        label: "إصدار كشف حساب شريك للطباعة",
        meta: "فتح كشف الحساب المطبوع",
        category: "إجراء سريع",
        action: () => {
          if (onOpenStatement) {
            onOpenStatement();
          } else {
            setScreen("S14");
          }
        },
      },
      {
        id: "act-theme",
        label: "تبديل المظهر (فاتح / داكن)",
        meta: "تغيير فوري للألوان",
        category: "إجراء سريع",
        action: () => {
          const cur = document.documentElement.dataset.theme || resolveEffectiveTheme("auto");
          applyTheme(cur === "dark" ? "light" : "dark", true);
        },
      }
    );

    for (const grp of NAV_GROUPS) {
      for (const item of grp.items) {
        if (item.adminOnly && !isAdmin) continue;
        list.push({
          id: `nav-${item.key}`,
          label: item.label,
          category: "شاشة",
          action: () => setScreen(item.key),
        });
      }
    }

    if (isAdmin) {
      list.push({
        id: `nav-${ADMIN_FOOTER_ITEM.key}`,
        label: ADMIN_FOOTER_ITEM.label,
        category: "إدارة",
        action: () => setScreen(ADMIN_FOOTER_ITEM.key),
      });
    }

    for (const c of companies) {
      list.push({
        id: `comp-${c.id}`,
        label: c.name || String(c.id),
        meta: c.allocated_capital ? formatDzd(c.allocated_capital) : undefined,
        category: "شركة",
        action: () => setScreen("S03"),
      });
    }

    for (const p of participants) {
      list.push({
        id: `part-${p.id}`,
        label: p.full_name || p.name || String(p.id),
        meta: p.total_capital ? formatDzd(p.total_capital) : undefined,
        category: "مشارك",
        action: () => setScreen("S04"),
      });
    }

    for (const b of budgets) {
      list.push({
        id: `budget-${b.id}`,
        label: `${b.subsidiary_name || "ميزانية"} — ${b.fiscal_year || b.fiscal_year_label || b.id}`,
        category: "ميزانية",
        action: () => {
          setScreen("S06");
          if (onOpenBudget && b.id) {
            onOpenBudget(Number(b.id));
          }
        },
      });
    }
    return list;
  }, [companies, participants, budgets, setScreen, isAdmin, onOpenStatement, onOpenBudget]);

  if (!open) return null;

  const q = query.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (it) =>
          it.label.toLowerCase().includes(q) ||
          it.category.toLowerCase().includes(q) ||
          (it.meta && it.meta.toLowerCase().includes(q))
      )
    : items.slice(0, 12);

  const visible = filtered.slice(0, 15);
  const clampedIdx = Math.min(activeIndex, Math.max(0, visible.length - 1));

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((prev) => (visible.length > 0 ? (prev + 1) % visible.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((prev) =>
        visible.length > 0 ? (prev - 1 + visible.length) % visible.length : 0
      );
    } else if (e.key === "Enter" && visible[clampedIdx]) {
      e.preventDefault();
      visible[clampedIdx].action();
      onClose();
    }
  };

  return (
    <div className="session-overlay" onClick={onClose}>
      <div
        ref={dialogRef}
        className="global-search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="البحث الشامل"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="global-search-head">
          <input
            ref={inputRef}
            type="search"
            className="global-search-input"
            placeholder="ابحث عن شاشة، شركة، مشارك، أو نفّذ إجراءً سريعاً..."
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            aria-label="كلمة البحث"
          />
          <button
            type="button"
            className="filters-close-btn"
            onClick={onClose}
            aria-label="إغلاق البحث"
          >
            ✕
          </button>
        </div>
        <div className="global-search-results">
          {visible.length === 0 ? (
            <div className="global-search-empty">لا توجد نتائج مطابقة.</div>
          ) : (
            visible.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`global-search-item ${idx === clampedIdx ? "is-active" : ""}`}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  item.action();
                  onClose();
                }}
              >
                <div style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  <span>{item.label}</span>
                  {item.meta && (
                    <span
                      style={{
                        fontSize: "0.72rem",
                        color: "var(--color-on-surface-variant)",
                      }}
                    >
                      {item.meta}
                    </span>
                  )}
                </div>
                <span className="badge badge-draft">{item.category}</span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
