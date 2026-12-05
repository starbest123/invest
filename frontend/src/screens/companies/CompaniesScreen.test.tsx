import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CompaniesScreen } from "./CompaniesScreen";

const exactBackendCompanies = [
  {
    id: 1,
    name: "GROUP KDS",
    type: "parent",
    sector: "",
    founded_on: "2020-01-01",
    is_active: true,
    allocated_capital: "18590000.00",
    effort_share: "0.00",
    money_share: "1.00",
    split_history: [],
    effort_ratio_sum: "0.00",
    latest_budget_status: "draft",
    latest_net_result: "0.00",
  },
  {
    id: 2,
    name: "KDS",
    type: "subsidiary",
    sector: "النجارة",
    founded_on: "2020-03-20",
    is_active: false,
    allocated_capital: "4750000.00",
    effort_share: "0.60000000",
    money_share: "0.40000000",
    split_history: [],
    effort_ratio_sum: "1.00000000",
    latest_budget_status: "draft",
    latest_net_result: "0.00",
  },
  {
    id: 4,
    name: "PHONIST",
    type: "subsidiary",
    sector: "تجارة الهواتف",
    founded_on: "2023-03-10",
    is_active: true,
    allocated_capital: "5320000.00",
    effort_share: "0.60000000",
    money_share: "0.40000000",
    split_history: [],
    effort_ratio_sum: "1.00000000",
    latest_budget_status: "draft",
    latest_net_result: "0.00",
  },
  {
    id: 6,
    name: "شركة تجربة الأرشفة",
    type: "subsidiary",
    sector: "تجاري",
    founded_on: "2026-01-01",
    is_active: true,
    allocated_capital: "0.00",
    effort_share: "0.00",
    money_share: "1.00",
    split_history: [],
    effort_ratio_sum: "0.00",
    latest_budget_status: "draft",
    latest_net_result: "0.00",
  },
];

describe("CompaniesScreen — archive button & ReasonDialog with exact backend payload", () => {
  it("renders archive button only for active subsidiaries and requires reason before POST", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: 6, is_active: false }), { status: 200 })
    );
    const loadCommonData = vi.fn().mockResolvedValue(undefined);
    const guard = {
      isBusy: () => false,
      run: async (_key: string, fn: () => Promise<void>) => fn(),
    };

    render(
      <CompaniesScreen
        guard={guard}
        parentCompany={exactBackendCompanies[0]}
        participants={[]}
        isAdmin={true}
        compName=""
        setCompName={() => undefined}
        compType="subsidiary"
        setCompType={() => undefined}
        compSector=""
        setCompSector={() => undefined}
        compFounded=""
        setCompFounded={() => undefined}
        clearMessages={() => undefined}
        setErrorMsg={() => undefined}
        setSuccessMsg={() => undefined}
        token="tok"
        loadCommonData={loadCommonData}
        subsidiaries={exactBackendCompanies.filter((c) => c.type === "subsidiary")}
        splitSubId="4"
        setSplitSubId={() => undefined}
        splitEffort="0.6"
        setSplitEffort={() => undefined}
        splitMoney="0.4"
        setSplitMoney={() => undefined}
        splitDate=""
        setSplitDate={() => undefined}
        splitRef=""
        setSplitRef={() => undefined}
        companies={exactBackendCompanies}
      />
    );

    const archiveButtons = screen.getAllByRole("button", { name: "أرشفة" });
    // Only PHONIST (id=4) and شركة تجربة الأرشفة (id=6) are active subsidiaries
    expect(archiveButtons).toHaveLength(2);

    fireEvent.click(archiveButtons[1]);
    expect(
      screen.getByText("تأكيد أرشفة الشركة: شركة تجربة الأرشفة")
    ).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: "تأكيد العملية الموثقة" });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/السبب الإلزامي/), {
      target: { value: "أرشفة شركة بدون رأس مال" },
    });
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/companies/6/archive/"),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ reason: "أرشفة شركة بدون رأس مال" }),
      })
    );
    fetchSpy.mockRestore();
  });
});
