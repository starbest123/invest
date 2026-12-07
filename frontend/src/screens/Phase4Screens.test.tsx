import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AssetsScreen } from "./assets/AssetsScreen";
import { LoansScreen } from "./loans/LoansScreen";
import { ZakatScreen } from "./zakat/ZakatScreen";
import { SubmitGuard } from "../hooks/useSubmitGuard";

const makeGuard = (): SubmitGuard => ({
  isBusy: () => false,
  run: async (_key: string, fn: () => Promise<void>) => {
    await fn();
  },
});

describe("Phase 4 — Assets, Loans, and Zakat UX", () => {
  it("AssetsScreen opens add form in Drawer and opens schedule in immediate modal", () => {
    const setSelectedSchedule = vi.fn();
    const assetRow = {
      id: 1,
      subsidiary_id: 4,
      subsidiary_name: "PHONIST",
      subsidiary_is_active: true,
      category: "العتاد والتجهيزات",
      name: "حاسوب خادم",
      original_value: "120000.00",
      acquired_on: "2026-01-01",
      useful_life_years: 4,
      is_approved: true,
      year_depreciation: "30000.00",
      net_value: "90000.00",
      schedule: [
        { year: 2026, days_counted: 365, amount: "30000.00", accumulated_after: "30000.00", net_after: "90000.00" },
      ],
    };

    const { rerender } = render(
      <AssetsScreen
        guard={makeGuard()}
        assets={[assetRow]}
        setAssets={vi.fn()}
        assetSubId="4"
        setAssetSubId={vi.fn()}
        assetCat="العتاد والتجهيزات"
        setAssetCat={vi.fn()}
        assetName=""
        setAssetName={vi.fn()}
        assetValue=""
        setAssetValue={vi.fn()}
        assetDate=""
        setAssetDate={vi.fn()}
        assetLife="4"
        setAssetLife={vi.fn()}
        subsidiaries={[{ id: 4, name: "PHONIST" }]}
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        selectedAssetSchedule={null}
        setSelectedAssetSchedule={setSelectedSchedule}
        isAdmin={true}
      />
    );

    // Add drawer is initially closed
    expect(screen.queryByRole("dialog", { name: "إدخال أصل جديد" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إدخال أصل جديد" }));
    expect(screen.getByRole("dialog", { name: "إدخال أصل جديد" })).toBeInTheDocument();

    // Schedule modal opens on click
    fireEvent.click(screen.getByRole("button", { name: "عرض الجدول" }));
    expect(setSelectedSchedule).toHaveBeenCalledWith(assetRow);

    rerender(
      <AssetsScreen
        guard={makeGuard()}
        assets={[assetRow]}
        setAssets={vi.fn()}
        assetSubId="4"
        setAssetSubId={vi.fn()}
        assetCat="العتاد والتجهيزات"
        setAssetCat={vi.fn()}
        assetName=""
        setAssetName={vi.fn()}
        assetValue=""
        setAssetValue={vi.fn()}
        assetDate=""
        setAssetDate={vi.fn()}
        assetLife="4"
        setAssetLife={vi.fn()}
        subsidiaries={[{ id: 4, name: "PHONIST" }]}
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        selectedAssetSchedule={assetRow}
        setSelectedAssetSchedule={setSelectedSchedule}
        isAdmin={true}
      />
    );
    expect(screen.getByRole("dialog", { name: "جدول الاهتلاك السنوي" })).toBeInTheDocument();
  });

  it("LoansScreen excludes lender from borrower dropdown, shows repay only on active loans, and blocks exceeding remaining", () => {
    const subs = [
      { id: 4, name: "PHONIST" },
      { id: 5, name: "TIRGET" },
    ];
    render(
      <LoansScreen
        guard={makeGuard()}
        isAdmin={true}
        loanLenderId="4"
        setLoanLenderId={vi.fn()}
        subsidiaries={subs}
        loanBorrowerId=""
        setLoanBorrowerId={vi.fn()}
        loanAmount=""
        setLoanAmount={vi.fn()}
        loanReason=""
        setLoanReason={vi.fn()}
        loanDate=""
        setLoanDate={vi.fn()}
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setLoans={vi.fn()}
        setErrorMsg={vi.fn()}
        loadCommonData={vi.fn(async () => {})}
        loans={[
          {
            id: 1,
            lender_name: "PHONIST",
            borrower_name: "TIRGET",
            loan_date: "2026-03-01",
            amount: "50000.00",
            remaining: "50000.00",
            reason: "مسودة",
            status: "draft",
          },
          {
            id: 2,
            lender_name: "PHONIST",
            borrower_name: "TIRGET",
            loan_date: "2026-03-01",
            amount: "80000.00",
            remaining: "30000.00",
            reason: "نشطة",
            status: "active",
          },
        ]}
        repayDate="2026-06-01"
      />
    );

    // Duplicated reallocation tab is removed
    expect(screen.queryByRole("button", { name: /إعادة تخصيص رأس المال/ })).not.toBeInTheDocument();

    // Lender PHONIST is excluded from borrower dropdown
    const borrowerSelect = screen.getByLabelText("الشركة المستفيدة") as HTMLSelectElement;
    const optionTexts = Array.from(borrowerSelect.options).map((o) => o.textContent);
    expect(optionTexts).toContain("TIRGET");
    expect(optionTexts).not.toContain("PHONIST");

    // Only ONE "تسديد" button (for the active loan, NOT the draft loan)
    const repayButtons = screen.getAllByRole("button", { name: "تسديد" });
    expect(repayButtons).toHaveLength(1);
    fireEvent.click(repayButtons[0]);

    const dialog = screen.getByRole("dialog", { name: "تسديد سلفة" });
    const amtInput = within(dialog).getByLabelText("مبلغ التسديد") as HTMLInputElement;
    expect(amtInput.value).toBe("30,000.00");

    fireEvent.change(amtInput, { target: { value: "40000" } });
    expect(within(dialog).getByText(/مبلغ التسديد يتجاوز المتبقي/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "تأكيد التسديد" })).toBeDisabled();
  });

  it("ZakatScreen shows readiness bar, Shariah alert, and advances log", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/zakat/advances/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                fiscal_year_id: 1,
                fiscal_year: "2026",
                payer_subsidiary_id: 4,
                payer_subsidiary_name: "PHONIST",
                amount: "25000.00",
                paid_on: "2026-05-01",
              },
            ]),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("[]", { status: 200 });
      })
    );

    render(
      <ZakatScreen
        guard={makeGuard()}
        isAdmin={true}
        token="tok"
        fiscalYears={[{ id: 1, label: "2026" }]}
        subsidiaries={[{ id: 4, name: "PHONIST", is_active: true }]}
        budgets={[{ id: 1, fiscal_year: "2026", status: "approved" }]}
        zakatFyId="1"
        setZakatFyId={vi.fn()}
        zakatAdvSubId="4"
        setZakatAdvSubId={vi.fn()}
        zakatAdvAmount=""
        setZakatAdvAmount={vi.fn()}
        zakatAdvDate=""
        setZakatAdvDate={vi.fn()}
        clearMessages={vi.fn()}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        zakatList={[]}
        setZakatList={vi.fn()}
        selectedZakatCard={null}
        setSelectedZakatCard={vi.fn()}
      />
    );

    expect(screen.getByRole("region", { name: "شريط جاهزية الزكاة" })).toHaveTextContent(
      "الميزانيات المعتمدة: 1 / 1"
    );
    expect(screen.getByRole("note")).toHaveTextContent("تنبيه شرعي:");
    await waitFor(() => expect(screen.getByText("25,000.00 د.ج")).toBeInTheDocument());
    vi.unstubAllGlobals();
  });
});
