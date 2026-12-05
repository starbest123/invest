import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { CapitalWizardModal } from "./CapitalWizardModal";

describe("CapitalWizardModal — atomic deposit & double-click guard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("sends allocations atomically in a single POST /api/capital/add/ and ignores double-clicks", async () => {
    let resolveFetch!: (value: any) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <CapitalWizardModal
        open={true}
        onClose={onClose}
        participants={[{ id: 1, full_name: "مصباح كمال", kind: "effort_and_money" }]}
        subsidiaries={[
          { id: 2, name: "KDS", allocated_capital: "1000000.00" },
          { id: 3, name: "5G", allocated_capital: "1000000.00" },
        ]}
        capitalOverview={{ pool_balance: "2000000.00", investor_balances: [] }}
        globalFyLabel="2026"
        token="tok"
        onCompleted={onCompleted}
      />,
    );

    // Step 1: enter amount and date
    fireEvent.change(screen.getByLabelText("مبلغ الإيداع (د.ج)"), { target: { value: "500000" } });
    const dateInput = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(dateInput, { target: { value: "02032026" } });
    fireEvent.blur(dateInput);

    fireEvent.click(screen.getByRole("button", { name: "التالي: التخصيص ←" }));

    // Step 2: split equally
    fireEvent.click(screen.getByRole("button", { name: "توزيع بالتساوي على الفرعيات" }));
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));

    // Step 3: double-click confirm rapidly
    const confirmBtn = screen.getByRole("button", { name: "تأكيد واعتماد الحركة" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(confirmBtn).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/capital/add/");
    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sentBody.allocations).toEqual([
      { subsidiary_id: 2, amount: "250000.00" },
      { subsidiary_id: 3, amount: "250000.00" },
    ]);

    resolveFetch({
      ok: true,
      status: 201,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ operation_id: 99 }),
    });

    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
