import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DashboardScreen } from "./DashboardScreen";

describe("DashboardScreen — urgent task opens exact budget record", () => {
  it("opens the matching budget record when clicking a pending budget urgent task", () => {
    const openBudgetDetail = vi.fn();
    const setScreen = vi.fn();
    const setNewBudgetSubId = vi.fn();

    render(
      <DashboardScreen
        globalFyLabel="2026"
        globalSubId="all"
        dashboard={{
          cards: {
            pool_balance: "18590000.00",
            allocated_balance: "18590000.00",
            unallocated_balance: "0.00",
            pending_entitlements: "0.00",
            total_entitled: "0.00",
            total_paid: "0.00",
            companies_count: 5,
            participants_count: 10,
          },
          company_results: [],
          pending_approvals: [
            {
              kind: "budget",
              title: "مراجعة الميزانية الختامية — PHONIST",
              subtitle: "الميزانيات الختامية · 2026",
              screen: "S06",
            },
          ],
          consistency_checks: [],
          recent_capital_operations: [],
          active_loans: [],
          alerts: [],
        }}
        subsidiaries={[
          { id: 4, name: "PHONIST", allocated_capital: "5320000.00", effort_share: "0.6", money_share: "0.4" },
        ]}
        budgets={[
          { id: 77, subsidiary_id: 4, subsidiary_name: "PHONIST", fiscal_year: "2026", version: 1, status: "submitted" },
        ]}
        openBudgetDetail={openBudgetDetail}
        setNewBudgetSubId={setNewBudgetSubId}
        setScreen={setScreen}
        showConsistencyDetails={false}
        setShowConsistencyDetails={() => undefined}
      />
    );

    const urgentChip = screen.getByRole("button", { name: /مراجعة الميزانية الختامية — PHONIST/ });
    fireEvent.click(urgentChip);

    expect(setScreen).toHaveBeenCalledWith("S06");
    expect(openBudgetDetail).toHaveBeenCalledWith(77);
  });
});
