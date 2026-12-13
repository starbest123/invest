import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BudgetDetailScreen } from "./BudgetDetailScreen";
import { SubmitGuard } from "../../hooks/useSubmitGuard";

const makeGuard = (): SubmitGuard => ({
  isBusy: () => false,
  run: async (_key: string, fn: () => Promise<void>) => {
    await fn();
  },
});

const baseBudget = {
  id: 10,
  subsidiary_id: 4,
  subsidiary_name: "PHONIST",
  subsidiary_is_active: true,
  fiscal_year: "2026",
  version: 1,
  kind: "original",
  status: "draft",
  prev_result: null,
  diff_ratio: null,
  needs_review: false,
  totals: {
    total_assets: "0.00",
    total_capital: "0.00",
    total_debts: "0.00",
    result_before_grants: "0.00",
    grants_total: "0.00",
    net_result: "0.00",
  },
  lines: [
    { code: "inv_shop_fitout", name_ar: "تهيئة المحلات", section: "asset", group_code: "investments", is_derived: true, amount: "0.00" },
    { code: "stock_raw_goods", name_ar: "المواد الأولية والسلع", section: "asset", group_code: "inventories", is_derived: false, amount: "0.00" },
    { code: "cash_treasury", name_ar: "الخزينة", section: "asset", group_code: "liquidity", is_derived: false, amount: "0.00" },
    { code: "partners_capital", name_ar: "رؤوس أموال الشركاء", section: "liability", group_code: "capital", is_derived: true, amount: "0.00" },
    { code: "debts_suppliers", name_ar: "ديون الموردين", section: "liability", group_code: "debts", is_derived: false, amount: "0.00" },
    { code: "result_before_grants", name_ar: "النتيجة قبل خصم المنح", section: "liability", group_code: "result_before_grants", is_derived: true, amount: "0.00" },
    { code: "grant_staff", name_ar: "منح الموظفين", section: "liability", group_code: "grants", is_derived: true, amount: "0.00" },
    { code: "net_result", name_ar: "النتيجة الصافية للدورة", section: "liability", group_code: "net_result", is_derived: true, amount: "0.00" },
  ],
};

describe("BudgetDetailScreen — grouped editor, live preview, unsaved guard, distribution link", () => {
  it("renders grouped sections, triggers live preview on edit, and preserves focus/values", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith("/preview/")) {
        return new Response(
          JSON.stringify({
            totals: {
              total_assets: "150000.00",
              total_capital: "0.00",
              total_debts: "0.00",
              result_before_grants: "150000.00",
              grants_total: "0.00",
              net_result: "150000.00",
              result_type: "profit",
            },
            derived_lines: {
              result_before_grants: "150000.00",
              net_result: "150000.00",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("{}", { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const setDraftLines = vi.fn();
    render(
      <BudgetDetailScreen
        guard={makeGuard()}
        selectedBudget={baseBudget}
        setSelectedBudget={vi.fn()}
        isBusyBudget={false}
        setIsBusyBudget={vi.fn()}
        clearMessages={vi.fn()}
        budgetDraftLines={{ cash_treasury: "150000.00" }}
        setBudgetDraftLines={setDraftLines}
        token="tok"
        openBudgetDetail={vi.fn(async () => {})}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        setDashboard={vi.fn()}
        setBudgets={vi.fn()}
        isAdmin={true}
        showCorrectionDialog={false}
        setShowCorrectionDialog={vi.fn()}
        correctionReason=""
        setCorrectionReason={vi.fn()}
        fiscalYears={[]}
        hasUnsavedChanges={true}
      />
    );

    expect(screen.getByText("1. الاستثمارات (الأصول الثابتة الصافية)")).toBeInTheDocument();
    expect(screen.getByText("4. السيولة النقدية والبنكية")).toBeInTheDocument();
    expect(screen.getByText("2. الديون والالتزامات")).toBeInTheDocument();
    expect(screen.getByText(/تغييرات غير محفوظة/)).toBeInTheDocument();

    const cashInput = screen.getByLabelText("الخزينة") as HTMLInputElement;
    expect(cashInput.value).toBe("150,000.00");

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/budgets/10/preview/"),
        expect.anything()
      );
    });
    expect(screen.getByTestId("budget-net-result")).toHaveTextContent("150");
    vi.unstubAllGlobals();
  });

  it("blocks leaving when confirmLeaveUnsaved returns false and shows distribution button when approved", () => {
    const setSelectedBudget = vi.fn();
    const confirmLeave = vi.fn(() => false);
    const onGoToDist = vi.fn();

    const { rerender } = render(
      <BudgetDetailScreen
        guard={makeGuard()}
        selectedBudget={baseBudget}
        setSelectedBudget={setSelectedBudget}
        isBusyBudget={false}
        setIsBusyBudget={vi.fn()}
        clearMessages={vi.fn()}
        budgetDraftLines={{}}
        setBudgetDraftLines={vi.fn()}
        token="tok"
        openBudgetDetail={vi.fn(async () => {})}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        setDashboard={vi.fn()}
        setBudgets={vi.fn()}
        isAdmin={true}
        showCorrectionDialog={false}
        setShowCorrectionDialog={vi.fn()}
        correctionReason=""
        setCorrectionReason={vi.fn()}
        fiscalYears={[]}
        hasUnsavedChanges={true}
        confirmLeaveUnsaved={confirmLeave}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "العودة إلى قائمة الميزانيات" }));
    expect(confirmLeave).toHaveBeenCalled();
    expect(setSelectedBudget).not.toHaveBeenCalled();

    rerender(
      <BudgetDetailScreen
        guard={makeGuard()}
        selectedBudget={{ ...baseBudget, status: "approved" }}
        setSelectedBudget={setSelectedBudget}
        isBusyBudget={false}
        setIsBusyBudget={vi.fn()}
        clearMessages={vi.fn()}
        budgetDraftLines={{}}
        setBudgetDraftLines={vi.fn()}
        token="tok"
        openBudgetDetail={vi.fn(async () => {})}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        setDashboard={vi.fn()}
        setBudgets={vi.fn()}
        isAdmin={true}
        showCorrectionDialog={false}
        setShowCorrectionDialog={vi.fn()}
        correctionReason=""
        setCorrectionReason={vi.fn()}
        fiscalYears={[]}
        onGoToDistributionPreview={onGoToDist}
      />
    );

    const distBtn = screen.getByRole("button", { name: "الانتقال إلى معاينة التوزيع" });
    fireEvent.click(distBtn);
    expect(onGoToDist).toHaveBeenCalled();
  });

  it("displays live group subtotals next to main budget group headings without altering section headers", () => {
    const budgetWithSubtotals = {
      ...baseBudget,
      totals: {
        total_assets: "3262232.56",
        total_capital: "2000000.00",
        total_debts: "500000.00",
        result_before_grants: "762232.56",
        grants_total: "0.00",
        net_result: "762232.56",
      },
      lines: [
        { code: "inv_shop_fitout", name_ar: "تهيئة المحلات", section: "asset", group_code: "investments", is_derived: true, amount: "100000.00" },
        { code: "inv_machinery_equip", name_ar: "العتاد والتجهيزات", section: "asset", group_code: "investments", is_derived: true, amount: "3112232.56" },
        { code: "stock_raw_goods", name_ar: "المواد الأولية والسلع", section: "asset", group_code: "inventories", is_derived: false, amount: "20000.00" },
        { code: "stock_wip", name_ar: "المخزونات نصف المصنعة", section: "asset", group_code: "inventories", is_derived: false, amount: "30000.00" },
        { code: "partners_capital", name_ar: "رؤوس أموال الشركاء", section: "liability", group_code: "capital", is_derived: true, amount: "2000000.00" },
        { code: "debts_suppliers", name_ar: "ديون الموردين", section: "liability", group_code: "debts", is_derived: false, amount: "500000.00" },
      ],
    };

    render(
      <BudgetDetailScreen
        guard={makeGuard()}
        selectedBudget={budgetWithSubtotals}
        setSelectedBudget={vi.fn()}
        isBusyBudget={false}
        setIsBusyBudget={vi.fn()}
        clearMessages={vi.fn()}
        budgetDraftLines={{ stock_raw_goods: "45000.00" }}
        setBudgetDraftLines={vi.fn()}
        token="tok"
        openBudgetDetail={vi.fn(async () => {})}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        setDashboard={vi.fn()}
        setBudgets={vi.fn()}
        isAdmin={true}
        showCorrectionDialog={false}
        setShowCorrectionDialog={vi.fn()}
        correctionReason=""
        setCorrectionReason={vi.fn()}
        fiscalYears={[]}
      />
    );

    expect(screen.queryByTestId("budget-section-assets-total")).not.toBeInTheDocument();
    expect(screen.queryByTestId("budget-section-liabilities-total")).not.toBeInTheDocument();
    expect(screen.getByTestId("budget-group-total-investments")).toHaveTextContent("3,212,232.56 د.ج");
    // Draft override (45,000 + 30,000 = 75,000) reflects immediately in group subtotal
    expect(screen.getByTestId("budget-group-total-inventories")).toHaveTextContent("75,000.00 د.ج");
    expect(screen.getByTestId("budget-group-total-debts")).toHaveTextContent("500,000.00 د.ج");
  });
});
