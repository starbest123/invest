import React from "react";
import { AuthUser } from "../../api";
import { ADMIN_FOOTER_ITEM, NAV_GROUPS, ScreenKey } from "../../types";
import { LtrBdi } from "../ui";

const renderGroupTitle = (title: string): React.ReactNode => {
  const m = /^(\d+\.)\s+(.*)$/.exec(title);
  if (!m) return title;
  return (
    <span className="sidebar-group-heading">
      <LtrBdi>{m[1]}</LtrBdi>
      <span>{m[2]}</span>
    </span>
  );
};

const renderNavIcon = (key: ScreenKey | "logout") => {
  const common = {
    className: "sidebar-nav-icon",
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (key) {
    case "S02":
      return (
        <svg {...common}>
          <rect x="3" y="3" width="7" height="9" rx="1.5" />
          <rect x="14" y="3" width="7" height="5" rx="1.5" />
          <rect x="14" y="12" width="7" height="9" rx="1.5" />
          <rect x="3" y="16" width="7" height="5" rx="1.5" />
        </svg>
      );
    case "S06":
      return (
        <svg {...common}>
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <polyline points="14 2 14 8 20 8" />
          <line x1="8" y1="13" x2="16" y2="13" />
          <line x1="8" y1="17" x2="13" y2="17" />
        </svg>
      );
    case "S05":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v10M9 10h6M9 14h6" />
        </svg>
      );
    case "S12":
      return (
        <svg {...common}>
          <rect x="2" y="7" width="20" height="14" rx="2" />
          <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
        </svg>
      );
    case "S13":
      return (
        <svg {...common}>
          <path d="M12 2L3 7v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V7l-9-5z" />
        </svg>
      );
    case "S03":
      return (
        <svg {...common}>
          <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      );
    case "S14":
      return (
        <svg {...common}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
      );
    case "S16":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
          <polyline points="16 17 21 12 16 7" />
          <line x1="21" y1="12" x2="9" y2="12" />
        </svg>
      );
  }
};

export interface SidebarProps {
  mobileMenuOpen: boolean;
  setMobileMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isAdmin: boolean;
  screen: ScreenKey;
  setScreen: React.Dispatch<React.SetStateAction<ScreenKey>>;
  clearMessages: () => void;
  setSelectedBudget: React.Dispatch<React.SetStateAction<any>>;
  setShowNotifPanel: React.Dispatch<React.SetStateAction<boolean>>;
  onLogout: () => void | Promise<void>;
  confirmNavigate?: () => boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  mobileMenuOpen,
  setMobileMenuOpen,
  isAdmin,
  screen,
  setScreen,
  clearMessages,
  setSelectedBudget,
  setShowNotifPanel,
  onLogout,
  confirmNavigate,
}) => {
  const [openGroups, setOpenGroups] = React.useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const grp of NAV_GROUPS) initial[grp.groupTitle] = true;
    return initial;
  });

  React.useEffect(() => {
    const activeGroup = NAV_GROUPS.find((grp) =>
      grp.items.some((it) => (it.matchKeys ?? [it.key]).includes(screen)),
    );
    if (activeGroup) {
      setOpenGroups((prev) =>
        prev[activeGroup.groupTitle]
          ? prev
          : { ...prev, [activeGroup.groupTitle]: true },
      );
    }
  }, [screen]);

  const toggleGroup = (title: string) => {
    setOpenGroups((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  return (
    <aside
      className={`sidebar ${mobileMenuOpen ? "mobile-open" : ""}`}
      aria-label="القائمة الرئيسية"
    >
      <div className="sidebar-brand">
        <div className="sidebar-brand-icon" aria-hidden="true">
          K
        </div>
        <div>
          <div className="sidebar-brand-title">
            مجموعة <LtrBdi>KDS</LtrBdi>
          </div>
          <div className="sidebar-brand-subtitle">النظام المالي المجمّع</div>
        </div>
        <button
          type="button"
          className="sidebar-close-btn"
          onClick={() => setMobileMenuOpen(false)}
          aria-label="إغلاق القائمة"
        >
          ✕
        </button>
      </div>

      <nav className="sidebar-nav">
        {NAV_GROUPS.map((grp) => {
          const visibleItems = grp.items.filter((it) => !it.adminOnly || isAdmin);
          if (visibleItems.length === 0) return null;
          const isOpen = openGroups[grp.groupTitle] ?? true;
          const hasActive = visibleItems.some((it) =>
            (it.matchKeys ?? [it.key]).includes(screen),
          );
          return (
            <div className="sidebar-group" key={grp.groupTitle}>
              <button
                type="button"
                className={`sidebar-group-toggle ${hasActive ? "has-active" : ""}`}
                aria-expanded={isOpen}
                onClick={() => toggleGroup(grp.groupTitle)}
              >
                <span className="sidebar-group-title">{renderGroupTitle(grp.groupTitle)}</span>
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`sidebar-group-chevron ${isOpen ? "is-open" : ""}`}
                  aria-hidden="true"
                >
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </button>
              {isOpen && (
                <div className="sidebar-group-items">
                  {visibleItems.map((item) => {
                    const isItemActive = (item.matchKeys ?? [item.key]).includes(screen);
                    return (
                    <button
                      key={item.key}
                      type="button"
                      aria-current={isItemActive ? "page" : undefined}
                      className={`nav-btn ${isItemActive ? "active" : ""}`}
                      onClick={() => {
                        if (confirmNavigate && !confirmNavigate()) return;
                        clearMessages();
                        setSelectedBudget(null);
                        setShowNotifPanel(false);
                        setMobileMenuOpen(false);
                        setScreen(item.key);
                      }}
                    >
                      {renderNavIcon(item.key)}
                      <span>{item.label}</span>
                    </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <div className="sidebar-footer">
        {isAdmin && (() => {
          const footerActive = (ADMIN_FOOTER_ITEM.matchKeys ?? [ADMIN_FOOTER_ITEM.key]).includes(screen);
          return (
            <button
              type="button"
              aria-current={footerActive ? "page" : undefined}
              className={`nav-btn ${footerActive ? "active" : ""}`}
              onClick={() => {
                if (confirmNavigate && !confirmNavigate()) return;
                clearMessages();
                setSelectedBudget(null);
                setShowNotifPanel(false);
                setMobileMenuOpen(false);
                setScreen(ADMIN_FOOTER_ITEM.key);
              }}
            >
              {renderNavIcon(ADMIN_FOOTER_ITEM.key)}
              <span>{ADMIN_FOOTER_ITEM.label}</span>
            </button>
          );
        })()}
        <button
          type="button"
          className="nav-btn nav-btn-logout"
          onClick={() => {
            void onLogout();
          }}
        >
          {renderNavIcon("logout")}
          <span>تسجيل الخروج</span>
        </button>
      </div>
    </aside>
  );
};
