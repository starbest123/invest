import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AdminSettingsScreen } from "./admin/AdminSettingsScreen";
import { AdminImportScreen } from "./admin/AdminImportScreen";
import { AdminUsersScreen } from "./admin/AdminUsersScreen";
import { CapitalWizardModal } from "../components/CapitalWizardModal";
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

  it("AdminImportScreen (years mode) blocks duplicate fiscal year and requires ConfirmDialog before POST", async () => {
    const postCalls: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (init?.method === "POST" && String(input).includes("/api/fiscal-years/")) {
        postCalls.push(JSON.parse(String(init.body)));
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const YearsHarness: React.FC = () => {
      const [newFyYear, setNewFyYear] = React.useState("2026");
      return (
        <AdminImportScreen
          mode="years"
          guard={dummyGuard}
          token="tok"
          fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31", days_count: 365 }]}
          newFyYear={newFyYear}
          setNewFyYear={setNewFyYear}
          importJsonText=""
          setImportJsonText={vi.fn()}
          clearMessages={vi.fn()}
          setSuccessMsg={vi.fn()}
          setErrorMsg={vi.fn()}
          loadCommonData={vi.fn(async () => undefined)}
        />
      );
    };

    render(<YearsHarness />);
    fireEvent.click(screen.getByRole("button", { name: "فتح سنة تجارية" }));
    expect(screen.getByText("السنة التجارية 2026 مسجلة مسبقاً.")).toBeInTheDocument();
    expect(postCalls).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("سنة تجارية جديدة"), { target: { value: "2027" } });
    fireEvent.click(screen.getByRole("button", { name: "فتح سنة تجارية" }));
    expect(screen.getByText("تأكيد فتح سنة تجارية جديدة")).toBeInTheDocument();
    expect(postCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "تأكيد فتح السنة" }));
    await waitFor(() => expect(postCalls).toEqual([{ year: 2027 }]));
  });

  it("AdminImportScreen (import mode) previews JSON and requires ConfirmDialog before POST /api/imports/", async () => {
    const importPosts: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      if (init?.method === "POST" && String(input).includes("/api/imports/")) {
        importPosts.push(JSON.parse(String(init.body)));
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const ImportHarness: React.FC = () => {
      const [text, setText] = React.useState('{"subsidiaries":[{"name":"شركة أ"}],"participants":[]}');
      return (
        <AdminImportScreen
          mode="import"
          guard={dummyGuard}
          token="tok"
          fiscalYears={[]}
          newFyYear="2026"
          setNewFyYear={vi.fn()}
          importJsonText={text}
          setImportJsonText={setText}
          clearMessages={vi.fn()}
          setSuccessMsg={vi.fn()}
          setErrorMsg={vi.fn()}
          loadCommonData={vi.fn(async () => undefined)}
        />
      );
    };

    render(<ImportHarness />);
    expect(screen.getByText(/معاينة الدفعة: ملف JSON صالح/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "تنفيذ الاستيراد المتوازن" }));
    expect(screen.getByText("تأكيد تنفيذ الاستيراد المتوازن")).toBeInTheDocument();
    expect(importPosts).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "تأكيد الاستيراد" }));
    await waitFor(() => expect(importPosts).toHaveLength(1));
  });

  it("AdminUsersScreen filters dropdown to unlinked effort partners only", () => {
    render(
      <AdminUsersScreen
        guard={dummyGuard}
        token="tok"
        participants={[
          { id: 1, person_id: 10, full_name: "مستثمر مال فقط", kind: "money_only" },
          { id: 2, person_id: 20, full_name: "شريك جهد مرتبط", kind: "effort_only" },
          { id: 3, person_id: 30, full_name: "شريك جهد غير مرتبط", kind: "effort_and_money" },
          { id: 4, person_id: 30, full_name: "شريك جهد غير مرتبط", kind: "effort_only" },
        ]}
        appUsers={[
          { id: 1, username: "linked_effort", role: "effort_partner", person_id: 20, person_name: "شريك جهد مرتبط", is_active: true },
        ]}
        setAppUsers={vi.fn()}
        newUserPersonId=""
        setNewUserPersonId={vi.fn()}
        newUserUsername=""
        setNewUserUsername={vi.fn()}
        newUserPassword=""
        setNewUserPassword={vi.fn()}
        clearMessages={vi.fn()}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
      />
    );

    const select = screen.getByLabelText("الشخص (شريك الجهد)");
    const options = Array.from(select.querySelectorAll("option")).map((o) => o.textContent);
    expect(options).toEqual(["اختر شريك الجهد...", "شريك جهد غير مرتبط"]);
  });

  it("CapitalWizardModal blocks allocation pre-submit when effective_on falls in a fiscal year with an approved budget", () => {
    render(
      <CapitalWizardModal
        open={true}
        onClose={vi.fn()}
        participants={[{ id: 1, person_id: 1, full_name: "مستثمر أ", kind: "effort_and_money" }]}
        subsidiaries={[{ id: 1, name: "فرعية ألف", is_active: true, allocated_capital: "1000.00" }]}
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        budgets={[{ id: 10, fiscal_year: 1, fiscal_year_label: "2026", subsidiary_name: "فرعية ألف", status: "approved" }]}
        capitalOverview={{ pool_balance: "1000.00", allocated_balance: "0.00", unallocated_balance: "1000.00", investor_balances: [{ participation_id: 1, unallocated_capital: "1000.00" }] }}
        globalFyLabel="2026"
        token="tok"
        onCompleted={vi.fn()}
        initialKind="allocate"
        initialParticipationId="1"
      />
    );

    fireEvent.change(document.getElementById("wiz-date") as HTMLInputElement, {
      target: { value: "2026-05-10" },
    });
    expect(screen.getByRole("alert")).toHaveTextContent(
      /السنة التجارية المعتمدة \(2026\) لوجود ميزانية معتمدة \(فرعية ألف\)/
    );
    expect(screen.getByRole("button", { name: /التالي: التخصيص/ })).toBeDisabled();
  });
});
