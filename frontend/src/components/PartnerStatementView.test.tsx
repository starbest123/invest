import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  PartnerStatementData,
  PartnerStatementView,
} from "./PartnerStatementView";
import { ReportsScreen } from "../screens/reports/ReportsScreen";

vi.mock("../api", () => ({
  apiFetch: vi.fn(),
}));

import { apiFetch } from "../api";

const EFFORT_AND_MONEY_STATEMENT: PartnerStatementData = {
  statement_number: "ST-2026-0001",
  issued_on: "2026-12-15",
  fiscal_year: {
    id: 1,
    label: "2026",
    start_date: "2026-01-01",
    end_date: "2026-12-31",
    days_count: 365,
  },
  participant: {
    id: 1,
    person_id: 10,
    full_name: "أحمد بن علي",
    kind: "effort_and_money",
    kind_display: "شريك جهد ومال",
    has_effort: true,
    has_money: true,
    started_on: "2026-01-01",
  },
  capital: {
    opening_capital: "1000000.00",
    midyear_additions: "200000.00",
    midyear_withdrawals: "50000.00",
    invested_capital: "1150000.00",
    weighted_capital: "1088219.18",
    has_midyear_movements: true,
    unallocated_capital: "0.00",
  },
  profits: {
    money_profit: "108821.92",
    financial_return_pct: "10.00",
    effort_profit: "84000.00",
    total_result: "192821.92",
  },
  grand_total: "1342821.92",
  zakat: {
    own_funds: "1342821.92",
    non_zakat_share: "342821.92",
    base: "1000000.00",
    nisab: "600000.00",
    rate: "0.02600000",
    due: "26000.00",
    advances_share: "0.00",
    carried_in: "0.00",
    remaining: "26000.00",
    carried_out: "0.00",
  },
  new_capital: "1222821.92",
  payments_summary: {
    total_entitled: "192821.92",
    total_programmed_payments: "120000.00",
    total_payments: "60000.00",
    remaining_programmed_payments: "60000.00",
    total_reinvested: "0.00",
    remaining_entitlement: "132821.92",
  },
  payments: [
    {
      id: 101,
      paid_on: "2027-02-05",
      amount: "60000.00",
      method: "تحويل بنكي",
      note: "دفعة أولى",
      is_reversed: false,
    },
  ],
};

describe("PartnerStatementView", () => {
  it("renders Proposal 1 Private Banking layout with Group KDS, no role pill, effort profits, programmed payments, and signature block", () => {
    render(
      <PartnerStatementView
        participants={[{ id: 1, full_name: "أحمد بن علي", kind: "effort_and_money" }]}
        selectedParticipantId="1"
        onSelectParticipant={vi.fn()}
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        selectedFiscalYearId="1"
        onSelectFiscalYear={vi.fn()}
        initialStatement={EFFORT_AND_MONEY_STATEMENT}
      />
    );

    expect(screen.getByText("بسم الله الرحمن الرحيم")).toBeInTheDocument();
    expect(screen.getByText("والصلاة والسلام على رسول الله ﷺ")).toBeInTheDocument();
    expect(screen.getByText("كشف حساب الشريك:")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "أحمد بن علي" })).toBeInTheDocument();

    // Role badge removed per owner review
    expect(screen.queryByText("شريك جهد ومال")).not.toBeInTheDocument();

    // Group KDS branding
    expect(screen.getByText("شركات Group KDS")).toBeInTheDocument();

    // Capital card items
    expect(screen.getByText("رأس المال الافتتاحي في بداية السنة")).toBeInTheDocument();
    expect(screen.getByText("مداخيل رأس المال وسط السنة")).toBeInTheDocument();
    expect(screen.getByText("مجموع السحوبات وسط السنة")).toBeInTheDocument();
    expect(screen.getByText("مجموع رأس المال المستثمر")).toBeInTheDocument();
    expect(screen.getByText("رأس المال الموزون")).toBeInTheDocument();

    // Profits card items (effort partner sees both effort row and combined label)
    expect(screen.getByText("الأرباح مقابل المال")).toBeInTheDocument();
    expect(screen.getByText("المردودية المالية")).toBeInTheDocument();
    expect(screen.getByText("10.00%")).toBeInTheDocument();
    expect(screen.getByText("الأرباح مقابل الجهد")).toBeInTheDocument();
    expect(screen.getByText("مجموع الأرباح (أرباح المال والجهد)")).toBeInTheDocument();

    const expectAmount = (expected: string) =>
      expect(
        screen.getByText(
          (_content, el) =>
            el?.tagName === "SPAN" &&
            el.classList.contains("num-amount") &&
            el.textContent?.replace(/\s+/g, " ").trim() === expected
        )
      ).toBeInTheDocument();

    // Summary stack: Grand total, Zakat, New capital deducting programmed payments
    expectAmount("1,342,821.92 د.ج");
    expectAmount("26,000.00 د.ج");
    expectAmount("1,222,821.92 د.ج");
    expect(screen.getByText(/بعد طرح مجموع الدفعات المبرمجة/)).toBeInTheDocument();

    // Payments table & signature block
    expect(screen.getByRole("heading", { name: "جدول الدفعات" })).toBeInTheDocument();
    expect(screen.getByText("تحويل بنكي")).toBeInTheDocument();
    expect(screen.getByText("دفعة أولى")).toBeInTheDocument();
    expect(screen.getByText("إجمالي الدفعات المسددة")).toBeInTheDocument();
    expect(screen.getByText("توقيع الإدارة والختم")).toBeInTheDocument();
  });

  it("hides weighted capital when no midyear movements and hides effort profit & effort label for money-only partner", () => {
    const moneyOnlyNoMidyear: PartnerStatementData = {
      ...EFFORT_AND_MONEY_STATEMENT,
      participant: {
        ...EFFORT_AND_MONEY_STATEMENT.participant,
        id: 2,
        full_name: "خالد منصور",
        kind: "money_only",
        kind_display: "شريك بالمال",
        has_effort: false,
      },
      capital: {
        opening_capital: "500000.00",
        midyear_additions: "0.00",
        midyear_withdrawals: "0.00",
        invested_capital: "500000.00",
        weighted_capital: "500000.00",
        has_midyear_movements: false,
      },
      profits: {
        money_profit: "50000.00",
        financial_return_pct: "10.00",
        effort_profit: "0.00",
        total_result: "50000.00",
      },
      grand_total: "550000.00",
      zakat: null,
      new_capital: "550000.00",
      payments_summary: {
        total_entitled: "50000.00",
        total_programmed_payments: "0.00",
        total_payments: "0.00",
        remaining_programmed_payments: "0.00",
        total_reinvested: "0.00",
        remaining_entitlement: "50000.00",
      },
      payments: [],
    };

    render(
      <PartnerStatementView
        participants={[{ id: 2, full_name: "خالد منصور", kind: "money_only" }]}
        selectedParticipantId="2"
        onSelectParticipant={vi.fn()}
        initialStatement={moneyOnlyNoMidyear}
      />
    );

    expect(screen.queryByText("شريك بالمال")).not.toBeInTheDocument();
    expect(screen.queryByText("رأس المال الموزون")).not.toBeInTheDocument();
    expect(screen.queryByText("الأرباح مقابل الجهد")).not.toBeInTheDocument();
    expect(screen.queryByText(/والجهد/)).not.toBeInTheDocument();
    expect(screen.getByText("مجموع الأرباح")).toBeInTheDocument();
    expect(screen.getByText("لم تُحسب بعد")).toBeInTheDocument();
    expect(screen.getByText("لا توجد دفعات مسجلة لهذه السنة التجارية.")).toBeInTheDocument();
  });

  it("fetches live partner statement from API when token is provided and triggers fiscal year selection", async () => {
    const mockedFetch = vi.mocked(apiFetch);
    mockedFetch.mockResolvedValueOnce(EFFORT_AND_MONEY_STATEMENT);
    const onSelectFy = vi.fn();

    render(
      <PartnerStatementView
        participants={[{ id: 1, full_name: "أحمد بن علي", kind: "effort_and_money" }]}
        selectedParticipantId="1"
        onSelectParticipant={vi.fn()}
        fiscalYears={[
          { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
          { id: 2, label: "2027", start_date: "2027-01-01", end_date: "2027-12-31" },
        ]}
        selectedFiscalYearId="1"
        onSelectFiscalYear={onSelectFy}
        token="test-token"
      />
    );

    await waitFor(() => {
      expect(mockedFetch).toHaveBeenCalledWith(
        "/api/partner-statement/?participation_id=1&fiscal_year_id=1",
        {},
        "test-token"
      );
    });

    fireEvent.change(screen.getByLabelText("السنة التجارية:"), { target: { value: "2" } });
    expect(onSelectFy).toHaveBeenCalledWith("2");
  });

  it("shows loading state without rendering fallback numbers or printable statement while fetching", () => {
    const mockedFetch = vi.mocked(apiFetch);
    mockedFetch.mockReturnValueOnce(new Promise(() => {}));
    const onReadyChange = vi.fn();

    render(
      <PartnerStatementView
        participants={[
          {
            id: 1,
            full_name: "أحمد بن علي",
            kind: "effort_and_money",
            current_capital: "500000.00",
          },
        ]}
        selectedParticipantId="1"
        onSelectParticipant={vi.fn()}
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        selectedFiscalYearId="1"
        token="test-token"
        onReadyChange={onReadyChange}
      />
    );

    expect(screen.getByRole("status")).toHaveTextContent(/جارٍ تحميل كشف/);
    expect(screen.queryByLabelText("كشف حساب الشريك للطباعة")).not.toBeInTheDocument();
    expect(screen.queryByText(/500,000\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText(/د\.ج/)).not.toBeInTheDocument();
    expect(onReadyChange).toHaveBeenCalledWith(false);
  });

  it("shows Arabic error banner with Retry button without fallback numbers on server error, and recovers on retry", async () => {
    const mockedFetch = vi.mocked(apiFetch);
    mockedFetch
      .mockRejectedValueOnce(new Error("تعذر الاتصال بالخادم"))
      .mockResolvedValueOnce(EFFORT_AND_MONEY_STATEMENT);
    const onReadyChange = vi.fn();

    render(
      <PartnerStatementView
        participants={[
          {
            id: 1,
            full_name: "أحمد بن علي",
            kind: "effort_and_money",
            current_capital: "500000.00",
          },
        ]}
        selectedParticipantId="1"
        onSelectParticipant={vi.fn()}
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        selectedFiscalYearId="1"
        token="test-token"
        onReadyChange={onReadyChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("تعذر الاتصال بالخادم");
    });

    expect(screen.queryByLabelText("كشف حساب الشريك للطباعة")).not.toBeInTheDocument();
    expect(screen.queryByText(/500,000\.00/)).not.toBeInTheDocument();
    expect(screen.queryByText(/د\.ج/)).not.toBeInTheDocument();
    expect(onReadyChange).toHaveBeenLastCalledWith(false);

    const retryBtn = screen.getByRole("button", { name: "إعادة المحاولة" });
    fireEvent.click(retryBtn);

    await waitFor(() => {
      expect(screen.getByLabelText("كشف حساب الشريك للطباعة")).toBeInTheDocument();
      expect(onReadyChange).toHaveBeenLastCalledWith(true);
    });
    expect(
      screen.getByText(
        (_content, el) =>
          el?.tagName === "SPAN" &&
          el.classList.contains("num-amount") &&
          el.textContent?.replace(/\s+/g, " ").trim() === "1,342,821.92 د.ج"
      )
    ).toBeInTheDocument();
  });

  it("disables the print button in ReportsScreen on error/loading and enables printing once live statement loads", async () => {
    const mockedFetch = vi.mocked(apiFetch);
    mockedFetch
      .mockRejectedValueOnce(new Error("خطأ مؤقت"))
      .mockResolvedValueOnce(EFFORT_AND_MONEY_STATEMENT);
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    render(
      <ReportsScreen
        buildReportQuery={(k) => `/api/reports/${k}/`}
        selectedReportType="companies"
        setSelectedReportType={vi.fn()}
        repFilterCompany=""
        setRepFilterCompany={vi.fn()}
        repFilterParticipant="1"
        setRepFilterParticipant={vi.fn()}
        repFilterMonth=""
        setRepFilterMonth={vi.fn()}
        repFilterFy="1"
        setRepFilterFy={vi.fn()}
        repFilterKind=""
        setRepFilterKind={vi.fn()}
        repFilterStatus=""
        setRepFilterStatus={vi.fn()}
        companies={[]}
        participants={[{ id: 1, full_name: "أحمد بن علي", kind: "effort_and_money" }]}
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        reportData={null}
        token="test-token"
        activeTab="statement"
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("خطأ مؤقت");
    });
    const printBtn = screen.getByRole("button", { name: "طباعة كشف الحساب" });
    expect(printBtn).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    await waitFor(() => {
      expect(printBtn).not.toBeDisabled();
    });
    fireEvent.click(printBtn);
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });

  it("displays independent partner debt chip with subsidiary breakdown when partner_debt > 0", () => {
    const withDebt: PartnerStatementData = {
      ...EFFORT_AND_MONEY_STATEMENT,
      payments_summary: {
        ...EFFORT_AND_MONEY_STATEMENT.payments_summary,
        partner_debt: "20000.00",
        subsidiary_debts: [
          { subsidiary_id: 2, subsidiary_name: "SUB_ONE", amount: "20000.00" },
        ],
      },
    };

    render(
      <PartnerStatementView
        participants={[{ id: 1, full_name: "أحمد بن علي", kind: "effort_and_money" }]}
        selectedParticipantId="1"
        onSelectParticipant={vi.fn()}
        initialStatement={withDebt}
      />
    );

    const debtChip = screen.getByText(/دين مستحق على الشريك:/);
    expect(debtChip).toHaveTextContent("20,000.00");
    expect(debtChip).toHaveTextContent("SUB_ONE");
  });
});
