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

  it("supports allocate from parent pool, withdraw, and reallocate endpoints", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ operation_id: 101 }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const baseProps = {
      open: true,
      onClose,
      participants: [{ id: 1, full_name: "مصباح كمال", kind: "effort_and_money" }],
      subsidiaries: [
        { id: 2, name: "KDS", allocated_capital: "1000000.00" },
        { id: 3, name: "5G", allocated_capital: "1000000.00" },
      ],
      capitalOverview: {
        pool_balance: "2300000.00",
        allocated_balance: "2000000.00",
        unallocated_balance: "300000.00",
        investor_balances: [
          { participation_id: 1, participant_name: "مصباح كمال", total_capital: "1300000.00", unallocated_balance: "300000.00" },
        ],
      },
      globalFyLabel: "2026",
      token: "tok",
      onCompleted,
    };

    // 1) Allocate from parent pool
    const { unmount } = render(<CapitalWizardModal {...baseProps} initialKind="allocate" />);
    const d1 = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(d1, { target: { value: "02042026" } });
    fireEvent.blur(d1);
    fireEvent.click(screen.getByRole("button", { name: "التالي: التخصيص ←" }));
    fireEvent.change(screen.getByLabelText("تخصيص KDS"), { target: { value: "150000" } });
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));
    fireEvent.click(screen.getByRole("button", { name: "تأكيد واعتماد الحركة" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toContain("/api/capital/allocate/");
    unmount();

    // 2) Withdraw
    const { unmount: unmount2 } = render(<CapitalWizardModal {...baseProps} initialKind="withdraw" />);
    fireEvent.change(screen.getByLabelText("مبلغ السحب (د.ج)"), { target: { value: "50000" } });
    const d2 = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(d2, { target: { value: "03042026" } });
    fireEvent.blur(d2);
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));
    fireEvent.click(screen.getByRole("button", { name: "تأكيد واعتماد الحركة" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(fetchMock.mock.calls[1][0]).toContain("/api/capital/withdraw/");
    unmount2();

    // 3) Reallocate
    render(<CapitalWizardModal {...baseProps} initialKind="reallocate" />);
    fireEvent.change(screen.getByLabelText("مبلغ إعادة التخصيص (د.ج)"), { target: { value: "100000" } });
    const d3 = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(d3, { target: { value: "04042026" } });
    fireEvent.blur(d3);
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));
    fireEvent.click(screen.getByRole("button", { name: "تأكيد واعتماد الحركة" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2][0]).toContain("/api/capital/reallocate/");
  });

  it("starts with empty amount & date, blocks progression until valid, and guards double-clicks + recovers on failure for allocate, withdraw, and reallocate", async () => {
    const baseProps = {
      open: true,
      onClose: vi.fn(),
      participants: [{ id: 1, full_name: "مصباح كمال", kind: "effort_and_money" }],
      subsidiaries: [
        { id: 2, name: "KDS", allocated_capital: "1000000.00" },
        { id: 3, name: "5G", allocated_capital: "1000000.00" },
      ],
      capitalOverview: {
        pool_balance: "2300000.00",
        allocated_balance: "2000000.00",
        unallocated_balance: "300000.00",
        investor_balances: [
          { participation_id: 1, participant_name: "مصباح كمال", total_capital: "1300000.00", unallocated_balance: "300000.00" },
        ],
      },
      globalFyLabel: "2026",
      token: "tok",
      onCompleted: vi.fn().mockResolvedValue(undefined),
    };

    // 1) add: empty amount & date -> disabled with reason
    const { unmount: u1 } = render(<CapitalWizardModal {...baseProps} initialKind="add" />);
    expect((screen.getByLabelText("مبلغ الإيداع (د.ج)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("تاريخ السريان") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "التالي: التخصيص ←" })).toBeDisabled();
    u1();

    // 2) allocate: empty date -> disabled; double-click + failure recovery -> succeeds on retry
    let rejectOnce = true;
    let resolvePending!: (v: any) => void;
    const allocFetch = vi.fn().mockImplementation(() => {
      if (rejectOnce) {
        rejectOnce = false;
        return Promise.resolve({
          ok: false,
          status: 400,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ detail: "خطأ مؤقت" }),
        });
      }
      return new Promise((res) => {
        resolvePending = res;
      });
    });
    vi.stubGlobal("fetch", allocFetch);

    const { unmount: u2 } = render(<CapitalWizardModal {...baseProps} initialKind="allocate" />);
    const dAlloc = screen.getByLabelText("تاريخ السريان") as HTMLInputElement;
    expect(dAlloc.value).toBe("");
    expect(screen.getByRole("button", { name: "التالي: التخصيص ←" })).toBeDisabled();
    fireEvent.change(dAlloc, { target: { value: "02042026" } });
    fireEvent.blur(dAlloc);
    fireEvent.click(screen.getByRole("button", { name: "التالي: التخصيص ←" }));
    fireEvent.change(screen.getByLabelText("تخصيص KDS"), { target: { value: "100000" } });
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));
    const confirmAlloc = screen.getByRole("button", { name: "تأكيد واعتماد الحركة" });
    fireEvent.click(confirmAlloc);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("خطأ مؤقت"));
    expect(confirmAlloc).toBeEnabled();
    fireEvent.click(confirmAlloc);
    fireEvent.click(confirmAlloc);
    expect(allocFetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(allocFetch.mock.calls[1][1].body).effective_on).toBe("2026-04-02");
    resolvePending({ ok: true, status: 201, headers: new Headers({ "content-type": "application/json" }), json: async () => ({}) });
    await waitFor(() => expect(baseProps.onCompleted).toHaveBeenCalledTimes(1));
    u2();

    // 3) withdraw: empty amount & date -> disabled; double-click guard
    let resolveWithdraw!: (v: any) => void;
    const withdrawFetch = vi.fn().mockImplementation(() => new Promise((r) => { resolveWithdraw = r; }));
    vi.stubGlobal("fetch", withdrawFetch);
    const { unmount: u3 } = render(<CapitalWizardModal {...baseProps} initialKind="withdraw" />);
    expect((screen.getByLabelText("مبلغ السحب (د.ج)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("تاريخ السريان") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("مبلغ السحب (د.ج)"), { target: { value: "50000" } });
    const dW = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(dW, { target: { value: "03042026" } });
    fireEvent.blur(dW);
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));
    const confirmW = screen.getByRole("button", { name: "تأكيد واعتماد الحركة" });
    fireEvent.click(confirmW);
    fireEvent.click(confirmW);
    expect(withdrawFetch).toHaveBeenCalledTimes(1);
    expect(confirmW).toBeDisabled();
    resolveWithdraw({ ok: true, status: 201, headers: new Headers({ "content-type": "application/json" }), json: async () => ({}) });
    await waitFor(() => expect(baseProps.onCompleted).toHaveBeenCalledTimes(2));
    u3();

    // 4) reallocate: empty amount & date -> disabled; double-click guard
    let resolveRealloc!: (v: any) => void;
    const reallocFetch = vi.fn().mockImplementation(() => new Promise((r) => { resolveRealloc = r; }));
    vi.stubGlobal("fetch", reallocFetch);
    render(<CapitalWizardModal {...baseProps} initialKind="reallocate" />);
    expect((screen.getByLabelText("مبلغ إعادة التخصيص (د.ج)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("تاريخ السريان") as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("مبلغ إعادة التخصيص (د.ج)"), { target: { value: "50000" } });
    const dR = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(dR, { target: { value: "04042026" } });
    fireEvent.blur(dR);
    fireEvent.click(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" }));
    const confirmR = screen.getByRole("button", { name: "تأكيد واعتماد الحركة" });
    fireEvent.click(confirmR);
    fireEvent.click(confirmR);
    expect(reallocFetch).toHaveBeenCalledTimes(1);
    expect(confirmR).toBeDisabled();
    resolveRealloc({ ok: true, status: 201, headers: new Headers({ "content-type": "application/json" }), json: async () => ({}) });
    await waitFor(() => expect(baseProps.onCompleted).toHaveBeenCalledTimes(3));
  });

  it("supports return_to_parent with impact summary, double-click guard, and blocks approved fiscal year", async () => {
    let resolveReturn!: (v: any) => void;
    const returnFetch = vi.fn().mockImplementation(
      () =>
        new Promise((r) => {
          resolveReturn = r;
        }),
    );
    vi.stubGlobal("fetch", returnFetch);

    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    const baseProps = {
      open: true,
      onClose,
      participants: [{ id: 1, full_name: "مصباح كمال", kind: "effort_and_money" }],
      subsidiaries: [
        { id: 2, name: "KDS", allocated_capital: "600000.00" },
        { id: 3, name: "5G", allocated_capital: "400000.00" },
      ],
      fiscalYears: [{ id: 10, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }],
      budgets: [{ id: 50, fiscal_year: "2026", status: "approved", subsidiary_name: "5G" }],
      capitalOverview: {
        pool_balance: "1000000.00",
        allocated_balance: "1000000.00",
        unallocated_balance: "0.00",
        subsidiary_allocations: [
          { subsidiary_id: 2, allocated: "600000.00" },
          { subsidiary_id: 3, allocated: "400000.00" },
        ],
        investor_balances: [
          {
            participation_id: 1,
            participant_name: "مصباح كمال",
            total_capital: "1000000.00",
            unallocated_balance: "0.00",
          },
        ],
      },
      globalFyLabel: "2026",
      token: "tok",
      onCompleted,
    };

    render(<CapitalWizardModal {...baseProps} initialKind="return_to_parent" />);

    expect(screen.getByRole("note")).toHaveTextContent("قبل اعتماد أي ميزانية في تلك السنة");

    // 1) Date inside approved fiscal year 2026 -> blocked pre-submit
    const dInput = screen.getByLabelText("تاريخ السريان");
    fireEvent.change(dInput, { target: { value: "30062026" } });
    fireEvent.blur(dInput);
    expect(screen.getByRole("alert")).toHaveTextContent("السنة التجارية المعتمدة (2026)");
    expect(screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" })).toBeDisabled();

    // 2) Date outside approved fiscal year (2027-01-01) -> allowed, shows impact summary, double-click guarded
    fireEvent.change(dInput, { target: { value: "01012027" } });
    fireEvent.blur(dInput);
    const nextBtn = screen.getByRole("button", { name: "التالي: المراجعة والتأكيد ←" });
    expect(nextBtn).toBeEnabled();
    fireEvent.click(nextBtn);

    expect(screen.getByText("ملخص الأثر قبل التأكيد")).toBeInTheDocument();
    expect(screen.getByText("تخصيص KDS")).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: "تأكيد واعتماد الحركة" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(confirmBtn).toBeDisabled();
    expect(returnFetch).toHaveBeenCalledTimes(1);
    expect(returnFetch.mock.calls[0][0]).toContain("/api/capital/return-to-parent/");
    expect(JSON.parse(returnFetch.mock.calls[0][1].body)).toEqual({
      subsidiary_id: 2,
      effective_on: "2027-01-01",
      decision_ref: "قرار-إرجاع-إلى-الأم-2026",
    });

    resolveReturn({
      ok: true,
      status: 201,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ operation_id: 202 }),
    });

    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("clears amount and date when switching operations and confirms close when dirty via button or Esc", () => {
    const onClose = vi.fn();
    render(
      <CapitalWizardModal
        open={true}
        onClose={onClose}
        participants={[{ id: 1, full_name: "مصباح كمال", kind: "effort_and_money" }]}
        subsidiaries={[
          { id: 2, name: "KDS", allocated_capital: "600000.00", is_active: true },
          { id: 3, name: "5G", allocated_capital: "400000.00", is_active: false },
        ]}
        capitalOverview={{ pool_balance: "1000000.00", investor_balances: [] }}
        globalFyLabel="2026"
        token="tok"
        onCompleted={vi.fn()}
      />,
    );

    // Untouched modal closes immediately
    fireEvent.click(screen.getByRole("button", { name: "إلغاء" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();

    // Enter deposit amount and date
    fireEvent.change(screen.getByLabelText("مبلغ الإيداع (د.ج)"), { target: { value: "250000" } });
    const dInput = screen.getByLabelText("تاريخ السريان") as HTMLInputElement;
    fireEvent.change(dInput, { target: { value: "05032026" } });
    fireEvent.blur(dInput);
    expect(dInput.value).toBe("2026/03/05");

    // Attempting to close via X shows deposit-specific confirmation and does not close yet
    fireEvent.click(screen.getByRole("button", { name: "إغلاق المعالج" }));
    expect(screen.getByText("لم يُسجَّل الإيداع بعد، هل تريد الإلغاء؟")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Choosing continue keeps entered values intact
    fireEvent.click(screen.getByRole("button", { name: "متابعة الإدخال" }));
    expect(screen.queryByText("لم يُسجَّل الإيداع بعد، هل تريد الإلغاء؟")).not.toBeInTheDocument();
    expect((screen.getByLabelText("تاريخ السريان") as HTMLInputElement).value).toBe("2026/03/05");

    // Switching operation clears amount AND date and resets decision_ref
    fireEvent.click(screen.getByRole("button", { name: "سحب رأسمالي" }));
    expect((screen.getByLabelText("مبلغ السحب (د.ج)") as HTMLInputElement).value).toBe("");
    expect((screen.getByLabelText("تاريخ السريان") as HTMLInputElement).value).toBe("");

    // Entering withdraw amount then pressing Esc shows withdraw-specific confirmation
    fireEvent.change(screen.getByLabelText("مبلغ السحب (د.ج)"), { target: { value: "50000" } });
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByText("لم يُسجَّل السحب بعد، هل تريد الإلغاء؟")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Confirming cancel closes modal
    fireEvent.click(screen.getByRole("button", { name: "نعم، إلغاء العملية" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
