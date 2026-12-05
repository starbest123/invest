import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminSettingsScreen } from "./admin/AdminSettingsScreen";
import { SubmitGuard } from "../hooks/useSubmitGuard";

const dummyGuard: SubmitGuard = {
  isBusy: () => false,
  run: async (_k, fn) => {
    await fn();
  },
};

describe("Phase 6 — Admin Settings smart inputs & percentage conversion", () => {
  it("shows active rule value and converts percentage input 2.6 -> '0.026' without floating artifacts", async () => {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (init?.method === "POST" && String(input).includes("/api/settings/")) {
        bodies.push(JSON.parse(String(init.body)));
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const Harness: React.FC = () => {
      const [ruleKey, setRuleKey] = React.useState("zakat_rate");
      const [ruleVal, setRuleVal] = React.useState("");
      return (
        <AdminSettingsScreen
          guard={dummyGuard}
          token="tok"
          settingsList={[
            {
              id: 1,
              key: "zakat_rate",
              value: "0.026",
              version: 2,
              effective_from: "2026-01-01",
            },
          ]}
          setSettingsList={vi.fn()}
          ruleKey={ruleKey}
          setRuleKey={setRuleKey}
          ruleVal={ruleVal}
          setRuleVal={setRuleVal}
          ruleDate="2026-06-01"
          setRuleDate={vi.fn()}
          clearMessages={vi.fn()}
          setSuccessMsg={vi.fn()}
          setErrorMsg={vi.fn()}
        />
      );
    };

    render(<Harness />);
    expect(screen.getByText(/القيمة السارية حالياً/)).toBeInTheDocument();
    expect(screen.getAllByText("2.60%").length).toBeGreaterThanOrEqual(1);

    fireEvent.change(screen.getByLabelText("النسبة الجديدة (%)"), {
      target: { value: "2.6" },
    });
    fireEvent.click(screen.getByRole("button", { name: "إصدار جديد" }));

    await waitFor(() =>
      expect(bodies).toEqual([
        { key: "zakat_rate", value: "0.026", effective_from: "2026-06-01" },
      ])
    );

    // Month-day rule type
    fireEvent.change(screen.getByLabelText("الإعداد"), {
      target: { value: "withdraw_deadline" },
    });
    fireEvent.change(screen.getByLabelText("الشهر (1–12)"), { target: { value: "8" } });
    fireEvent.change(screen.getByLabelText("اليوم (1–31)"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "إصدار جديد" }));

    await waitFor(() =>
      expect(bodies[1]).toEqual({
        key: "withdraw_deadline",
        value: { month: 8, day: 15 },
        effective_from: "2026-06-01",
      })
    );
  });
});
