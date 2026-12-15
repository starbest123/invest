import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { AdminSettingsScreen } from "./AdminSettingsScreen";
import * as apiModule from "../../api";

const mockGuard = {
  isBusy: () => false,
  run: async (_key: string, fn: () => Promise<void>) => {
    await fn();
  },
} as any;

describe("AdminSettingsScreen Danger Zone", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // Mock URL.createObjectURL / revokeObjectURL for downloadJsonFile
    globalThis.URL.createObjectURL = vi.fn(() => "blob:mock");
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  it("loads reset preview, downloads backup, and executes reset on confirmation", async () => {
    const apiSpy = vi.spyOn(apiModule, "apiFetch").mockImplementation(async (path: string) => {
      if (path.startsWith("/api/admin/reset/preview/")) {
        return {
          mode: "operational",
          allowed: true,
          confirmation_text: "إعادة ضبط النظام",
          will_delete: { capital_operations: 3, budgets: 2 },
          will_preserve: { parent_company: 1, admin_users: 1 },
          total_records_to_delete: 5,
        };
      }
      if (path === "/api/admin/reset/backup/") {
        return { format_version: 1, tables: {} };
      }
      if (path === "/api/admin/reset/") {
        return { mode: "operational", deleted_counts: { capital_operations: 3 }, audit_log_id: 1 };
      }
      if (path === "/api/settings/") {
        return [];
      }
      return [];
    });

    const setSuccessMsg = vi.fn();
    const setErrorMsg = vi.fn();
    const setSettingsList = vi.fn();
    const onSystemReset = vi.fn();

    render(
      <AdminSettingsScreen
        guard={mockGuard}
        token="test-token"
        settingsList={[]}
        setSettingsList={setSettingsList}
        ruleKey="nisab"
        setRuleKey={vi.fn()}
        ruleVal=""
        setRuleVal={vi.fn()}
        ruleDate="2026-01-01"
        setRuleDate={vi.fn()}
        clearMessages={vi.fn()}
        setSuccessMsg={setSuccessMsg}
        setErrorMsg={setErrorMsg}
        onSystemReset={onSystemReset}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/سيتم حذفه \(5 سجل\)/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "بدء إعادة الضبط" }));

    fireEvent.change(screen.getByLabelText(/سبب إعادة الضبط/), {
      target: { value: "تصفير بيانات الاختبار" },
    });
    fireEvent.change(screen.getByLabelText(/كلمة مرور المدير/), {
      target: { value: "password123" },
    });
    fireEvent.change(screen.getByLabelText(/اكتب عبارة التأكيد/), {
      target: { value: "إعادة ضبط النظام" },
    });

    fireEvent.click(screen.getByRole("button", { name: "تأكيد وتنفيذ إعادة الضبط" }));

    await waitFor(() => {
      expect(apiSpy).toHaveBeenCalledWith("/api/admin/reset/backup/", {}, "test-token");
      expect(apiSpy).toHaveBeenCalledWith(
        "/api/admin/reset/",
        expect.objectContaining({
          method: "POST",
        }),
        "test-token"
      );
      expect(onSystemReset).toHaveBeenCalledTimes(1);
      expect(setSuccessMsg).toHaveBeenCalledWith(
        "تم تصفير العمليات المالية بنجاح مع الإبقاء على الشركات والشركاء."
      );
    });
  });

  it("blocks reset button when ALLOW_SYSTEM_RESET is disabled", async () => {
    vi.spyOn(apiModule, "apiFetch").mockResolvedValue({
      mode: "operational",
      allowed: false,
      confirmation_text: "إعادة ضبط النظام",
      will_delete: {},
      will_preserve: {},
      total_records_to_delete: 0,
    });

    render(
      <AdminSettingsScreen
        guard={mockGuard}
        token="test-token"
        settingsList={[]}
        setSettingsList={vi.fn()}
        ruleKey="nisab"
        setRuleKey={vi.fn()}
        ruleVal=""
        setRuleVal={vi.fn()}
        ruleDate="2026-01-01"
        setRuleDate={vi.fn()}
        clearMessages={vi.fn()}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/ALLOW_SYSTEM_RESET=false/)).toBeTruthy();
    });
    expect(
      (screen.getByRole("button", { name: "بدء إعادة الضبط" }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it("submits reconciliation_threshold key and converts percentage input cleanly", async () => {
    const postBodies: any[] = [];
    vi.spyOn(apiModule, "apiFetch").mockImplementation(async (path: string, opts?: RequestInit) => {
      if (path.startsWith("/api/admin/reset/preview/")) {
        return {
          mode: "operational",
          allowed: false,
          confirmation_text: "إعادة ضبط النظام",
          will_delete: {},
          will_preserve: {},
          total_records_to_delete: 0,
        };
      }
      if (path === "/api/settings/" && opts?.method === "POST") {
        postBodies.push(JSON.parse(String(opts.body)));
        return { id: 10, key: "reconciliation_threshold", version: 2 };
      }
      return [];
    });

    const Harness: React.FC = () => {
      const [ruleKey, setRuleKey] = React.useState("nisab");
      const [ruleVal, setRuleVal] = React.useState("");
      return (
        <AdminSettingsScreen
          guard={mockGuard}
          token="test-token"
          settingsList={[
            {
              id: 4,
              key: "reconciliation_threshold",
              value: "0.5",
              version: 1,
              effective_from: "1970-01-01",
            },
          ]}
          setSettingsList={vi.fn()}
          ruleKey={ruleKey}
          setRuleKey={setRuleKey}
          ruleVal={ruleVal}
          setRuleVal={setRuleVal}
          ruleDate="2026-01-01"
          setRuleDate={vi.fn()}
          clearMessages={vi.fn()}
          setSuccessMsg={vi.fn()}
          setErrorMsg={vi.fn()}
        />
      );
    };

    render(<Harness />);

    const select = screen.getByLabelText("الإعداد") as HTMLSelectElement;
    const option = Array.from(select.options).find((o) =>
      o.textContent?.includes("حد تنبيه مطابقة النتيجة")
    );
    expect(option).toBeTruthy();
    expect(option?.value).toBe("reconciliation_threshold");

    fireEvent.change(select, { target: { value: "reconciliation_threshold" } });
    fireEvent.change(screen.getByLabelText("النسبة الجديدة (%)"), { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "إصدار جديد" }));

    await waitFor(() => {
      expect(postBodies).toEqual([
        {
          key: "reconciliation_threshold",
          value: "0.3",
          effective_from: "2026-01-01",
        },
      ]);
    });
  });
});
