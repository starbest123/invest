import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConfirmDialog, Drawer, Toast } from "./index";

describe("Unified UI primitives (Drawer, ConfirmDialog, Toast)", () => {
  it("Drawer renders content and closes on Escape and backdrop click", () => {
    const onClose = vi.fn();
    render(
      <Drawer open={true} onClose={onClose} title="إضافة شركة">
        <p>محتوى الدرج</p>
      </Drawer>
    );
    expect(screen.getByRole("dialog", { name: "إضافة شركة" })).toBeInTheDocument();
    expect(screen.getByText("محتوى الدرج")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "إغلاق" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("ConfirmDialog disables confirm until mandatory reason is entered", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(
      <ConfirmDialog
        open={true}
        title="تأكيد العملية"
        requireReason={true}
        reason=""
        onReasonChange={() => undefined}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );
    const confirmBtn = screen.getByRole("button", { name: "تأكيد" });
    expect(confirmBtn).toBeDisabled();

    rerender(
      <ConfirmDialog
        open={true}
        title="تأكيد العملية"
        requireReason={true}
        reason="سبب موثق"
        onReasonChange={() => undefined}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("Toast displays message and dismisses on button click", () => {
    const onDismiss = vi.fn();
    render(<Toast message="تم الحفظ بنجاح" tone="success" onDismiss={onDismiss} />);
    expect(screen.getByRole("status")).toHaveTextContent("تم الحفظ بنجاح");
    fireEvent.click(screen.getByRole("button", { name: "إغلاق التنبيه" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
