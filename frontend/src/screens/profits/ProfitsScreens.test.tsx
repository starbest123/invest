import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DistributionsScreen } from "./DistributionsScreen";
import { EntitlementsScreen } from "./EntitlementsScreen";
import { SubmitGuard } from "../../hooks/useSubmitGuard";

const makeGuard = (): SubmitGuard => ({
  isBusy: () => false,
  run: async (_key: string, fn: () => Promise<void>) => {
    await fn();
  },
});

describe("Phase 3 Batch 2 — Distributions & Entitlements UX", () => {
  it("DistributionsScreen links an approved distribution to its entitlements", () => {
    const onOpenEnt = vi.fn();
    render(
      <DistributionsScreen
        guard={makeGuard()}
        pnlTab="all"
        setPnlTab={vi.fn()}
        isAdmin={true}
        budgets={[]}
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setDistributions={vi.fn()}
        setEntitlements={vi.fn()}
        setPayEntId={vi.fn()}
        setChoiceEntId={vi.fn()}
        setErrorMsg={vi.fn()}
        distributions={[
          {
            id: 42,
            budget_id: 7,
            subsidiary_name: "PHONIST",
            fiscal_year: "2026",
            result_before_grants: "100000.00",
            grants_total: "2000.00",
            net_result: "98000.00",
            status: "approved",
            lines: [
              { id: 1, participation_id: 1, participant_name: "شريك 1", component: "effort", share_amount: "49000.00" },
              { id: 2, participation_id: 2, participant_name: "شريك 2", component: "money", share_amount: "49000.00" },
            ],
          },
        ]}
        onOpenEntitlements={onOpenEnt}
      />
    );

    const btn = screen.getByRole("button", { name: "عرض استحقاقات هذا التوزيع" });
    fireEvent.click(btn);
    expect(onOpenEnt).toHaveBeenCalledWith(42);
  });

  it("EntitlementsScreen shows component badges, pre-fills remaining on inline choice/pay, and blocks exceeding remaining or 0+0", () => {
    const ents = [
      {
        id: 101,
        participation_id: 1,
        participant_name: "أحمد جهد",
        fiscal_year: "2026",
        kind: "normal",
        kind_display: "عادي",
        distribution_id: 42,
        component: "effort",
        subsidiary_id: 4,
        subsidiary_name: "PHONIST",
        subsidiary_is_active: true,
        amount: "50000.00",
        paid: "0.00",
        reinvested: "0.00",
        remaining: "50000.00",
        deadline: "2027-08-01",
        payments: [],
      },
      {
        id: 102,
        participation_id: 2,
        participant_name: "سالم مال",
        fiscal_year: "2026",
        kind: "normal",
        kind_display: "عادي",
        distribution_id: 99,
        component: "money",
        subsidiary_id: 2,
        subsidiary_name: "KDS",
        subsidiary_is_active: false,
        amount: "30000.00",
        paid: "0.00",
        reinvested: "0.00",
        remaining: "30000.00",
        deadline: "2027-08-01",
        payments: [],
      },
    ];
    const onClearFilter = vi.fn();

    render(
      <EntitlementsScreen
        guard={makeGuard()}
        isAdmin={true}
        entitlements={ents}
        filterDistributionId="42"
        onClearDistributionFilter={onClearFilter}
        choiceEntId="101"
        setChoiceEntId={vi.fn()}
        choiceWithdraw=""
        setChoiceWithdraw={vi.fn()}
        choiceReinvest=""
        setChoiceReinvest={vi.fn()}
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setEntitlements={vi.fn()}
        setErrorMsg={vi.fn()}
        payAmount=""
        setPayAmount={vi.fn()}
        payDate="2027-02-01"
        setPayDate={vi.fn()}
        payEntId="101"
        setPayEntId={vi.fn()}
        reversePaymentTarget={null}
        setReversePaymentTarget={vi.fn()}
        reversePaymentReason=""
        setReversePaymentReason={vi.fn()}
      />
    );

    // Filtered to dist 42 only
    expect(screen.getByText(/عرض استحقاقات التوزيع المحدد فقط \(1 استحقاق\)/)).toBeInTheDocument();
    expect(screen.getByText("أحمد جهد")).toBeInTheDocument();
    expect(screen.queryByText("سالم مال")).not.toBeInTheDocument();
    expect(screen.getByText("جهد")).toBeInTheDocument();

    // Open inline "توجيه" modal
    fireEvent.click(screen.getByRole("button", { name: "توجيه" }));
    const choiceDialog = screen.getByRole("dialog", { name: "توجيه الاستحقاق" });
    const wInput = within(choiceDialog).getByLabelText("سحب نقدي") as HTMLInputElement;
    expect(wInput.value).toBe("50,000.00");

    // Exceeding remaining disables confirm
    fireEvent.change(wInput, { target: { value: "60000" } });
    expect(within(choiceDialog).getByText(/مجموع السحب وإعادة الضخ يتجاوز المتبقي/)).toBeInTheDocument();
    expect(within(choiceDialog).getByRole("button", { name: "تأكيد التوجيه" })).toBeDisabled();

    // 0 + 0 disables confirm
    fireEvent.change(wInput, { target: { value: "0" } });
    expect(within(choiceDialog).getByText(/أدخل مبلغاً أكبر من الصفر/)).toBeInTheDocument();
    expect(within(choiceDialog).getByRole("button", { name: "تأكيد التوجيه" })).toBeDisabled();

    // Close and open inline "دفع" modal
    fireEvent.click(within(choiceDialog).getByRole("button", { name: "إلغاء" }));
    fireEvent.click(screen.getByRole("button", { name: "دفع" }));
    const payDialog = screen.getByRole("dialog", { name: "دفع استحقاق" });
    const pInput = within(payDialog).getByLabelText("مبلغ الدفعة في النافذة") as HTMLInputElement;
    expect(pInput.value).toBe("50,000.00");
    fireEvent.change(pInput, { target: { value: "55000" } });
    expect(within(payDialog).getByText(/مبلغ الدفعة يتجاوز المتبقي/)).toBeInTheDocument();
    expect(within(payDialog).getByRole("button", { name: "تأكيد الدفع" })).toBeDisabled();
  });

  it("EntitlementsScreen shows subsidiary name, netted summary totals (pos+neg), and independent partner debt badge", () => {
    const ents = [
      {
        id: 201,
        participation_id: 1,
        participant_name: "مصباح ياسين",
        fiscal_year: "2025",
        kind: "correction_diff",
        kind_display: "فرق نسخة تصحيحية",
        distribution_id: 1,
        component: "money",
        subsidiary_id: 4,
        subsidiary_name: "5G",
        subsidiary_is_active: true,
        amount: "100000.00",
        paid: "0.00",
        reinvested: "0.00",
        remaining: "80000.00",
        partner_debt: "0.00",
        deadline: "2027-01-12",
        payments: [],
      },
      {
        id: 202,
        participation_id: 1,
        participant_name: "مصباح ياسين",
        fiscal_year: "2025",
        kind: "correction_diff",
        kind_display: "فرق نسخة تصحيحية",
        distribution_id: 6,
        component: "money",
        subsidiary_id: 4,
        subsidiary_name: "5G",
        subsidiary_is_active: true,
        amount: "-20000.00",
        paid: "0.00",
        reinvested: "0.00",
        remaining: "0.00",
        partner_debt: "0.00",
        deadline: "2027-01-12",
        payments: [],
      },
      {
        id: 203,
        participation_id: 2,
        participant_name: "شريك مدين",
        fiscal_year: "2025",
        kind: "zakat_advance_settlement",
        kind_display: "تسوية تسبيق زكاة",
        distribution_id: null,
        component: "",
        subsidiary_id: 2,
        subsidiary_name: "KDS",
        subsidiary_is_active: true,
        amount: "-5000.00",
        paid: "0.00",
        reinvested: "0.00",
        remaining: "0.00",
        partner_debt: "5000.00",
        deadline: "2027-01-13",
        payments: [],
      },
    ];

    render(
      <EntitlementsScreen
        guard={makeGuard()}
        isAdmin={true}
        entitlements={ents}
        choiceEntId=""
        setChoiceEntId={vi.fn()}
        choiceWithdraw=""
        setChoiceWithdraw={vi.fn()}
        choiceReinvest=""
        setChoiceReinvest={vi.fn()}
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setEntitlements={vi.fn()}
        setErrorMsg={vi.fn()}
        payAmount=""
        setPayAmount={vi.fn()}
        payDate="2026-12-16"
        setPayDate={vi.fn()}
        payEntId=""
        setPayEntId={vi.fn()}
        reversePaymentTarget={null}
        setReversePaymentTarget={vi.fn()}
        reversePaymentReason=""
        setReversePaymentReason={vi.fn()}
      />
    );

    // Summary badges: total_entitled = 100k - 20k - 5k = 75k; remaining = 80k; debt = 5k
    expect(screen.getByText(/إجمالي المستحق:/)).toHaveTextContent("75,000.00");
    expect(screen.getByText(/المتبقي القابل للسحب:/)).toHaveTextContent("80,000.00");
    expect(screen.getByText(/ديون على الشركاء:/)).toHaveTextContent("5,000.00");
    expect(screen.getByText("KDS")).toBeInTheDocument();
    expect(screen.getByText("مُقاصّ")).toBeInTheDocument();
    expect(screen.getByText("دين على الشريك")).toBeInTheDocument();
  });
});
