import React from "react";
import { ScreenKey } from "../../types";

export interface NotificationsPopoverProps {
  showNotifPanel: boolean;
  setShowNotifPanel: React.Dispatch<React.SetStateAction<boolean>>;
  pendingCount: number;
  pendingApprovals: any[];
  setScreen: React.Dispatch<React.SetStateAction<ScreenKey>>;
  onSelectApproval?: (item: any) => void;
}

export const NotificationsPopover: React.FC<NotificationsPopoverProps> = ({
  showNotifPanel,
  setShowNotifPanel,
  pendingCount,
  pendingApprovals,
  setScreen,
  onSelectApproval,
}) => {
  const panelRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!showNotifPanel) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowNotifPanel(false);
    };
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest(".notif-trigger-btn")) return;
      setShowNotifPanel(false);
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [showNotifPanel, setShowNotifPanel]);

  if (!showNotifPanel) return null;

  return (
    <div
      ref={panelRef}
      className="notif-popover"
      role="dialog"
      aria-label="معاملات بانتظار الاعتماد"
    >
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
          className="btn btn-secondary btn-small"
          onClick={() => setShowNotifPanel(false)}
        >
          إغلاق
        </button>
      </div>
      {pendingApprovals.length === 0 ? (
        <div
          style={{
            fontSize: "0.82rem",
            color: "var(--color-on-surface-variant)",
            padding: "0.5rem 0",
          }}
        >
          لا توجد معاملات معلقة بانتظار الاعتماد حالياً.
        </div>
      ) : (
        pendingApprovals.map((item, idx) => (
          <button
            key={item.id ?? idx}
            type="button"
            className="notif-item-btn"
            onClick={() => {
              setShowNotifPanel(false);
              if (onSelectApproval) {
                onSelectApproval(item);
              } else {
                setScreen((item.screen as ScreenKey) || "S06");
              }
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
