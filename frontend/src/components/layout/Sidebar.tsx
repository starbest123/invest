import React from "react";
import { AuthUser } from "../../api";
import { ADMIN_FOOTER_ITEM, NAV_GROUPS, ScreenKey } from "../../types";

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
          <div className="sidebar-brand-title">مجموعة KDS</div>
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
                <span className="sidebar-group-title">{grp.groupTitle}</span>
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
                      <span className="nav-dot" aria-hidden="true" />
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
              <span className="nav-dot" aria-hidden="true" />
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
          تسجيل الخروج
        </button>
      </div>
    </aside>
  );
};
