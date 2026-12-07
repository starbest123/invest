import React from "react";
import { ScreenKey } from "../../types";

export interface NotificationsPopoverProps {
  showNotifPanel: boolean;
  setShowNotifPanel: React.Dispatch<React.SetStateAction<boolean>>;
  pendingCount: number;
  pendingApprovals: any[];
  setScreen: React.Dispatch<React.SetStateAction<ScreenKey>>;
}

export const NotificationsPopover: React.FC<NotificationsPopoverProps> = ({
  showNotifPanel,
  setShowNotifPanel,
  pendingCount,
  pendingApprovals,
  setScreen,
}) => {
  React.useEffect(() => {
    if (!showNotifPanel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowNotifPanel(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showNotifPanel, setShowNotifPanel]);

  if (!showNotifPanel) return null;

  return (
    <div className="notif-popover" role="dialog" aria-label="معاملات بانتظار الاعتماد">
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          borderBottom: "1px solid var(--color-outline-variant)",
          paddingBottom: "0.45rem",
        }}
      >
        <strong style={{ color: "var(--color-primary)", fontSize: "0.86rem" }}>
          معاملات بانتظار الاعتماد ({pendingCount})
        </strong>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ padding: "0.15rem 0.45rem", fontSize: "0.75rem" }}
          onClick={() => setShowNotifPanel(false)}
        >
          إغلاق
        </button>
      </div>
      {pendingApprovals.length === 0 ? (
        <div style={{ fontSize: "0.82rem", color: "var(--color-on-surface-variant)", padding: "0.5rem 0" }}>
          لا توجد معاملات معلقة بانتظار الاعتماد حالياً.
        </div>
      ) : (
        pendingApprovals.map((item, idx) => (
          <button
            key={idx}
            type="button"
            className="notif-item-btn"
            onClick={() => {
              setShowNotifPanel(false);
              setScreen((item.screen as ScreenKey) || "S06");
            }}
          >
            <strong style={{ color: "var(--color-primary)", fontSize: "0.84rem" }}>
              {item.title}
            </strong>
            <span style={{ color: "var(--color-on-surface-variant)", fontSize: "0.76rem" }}>
              {item.subtitle}
            </span>
          </button>
        ))
      )}
    </div>
  );
};
