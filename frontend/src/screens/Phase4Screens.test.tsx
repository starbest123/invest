import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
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
    await waitFor(() =>
      expect(
        screen.getByText(
          (_content, el) =>
            el?.tagName === "SPAN" &&
            el.classList.contains("num-amount") &&
            el.textContent?.replace(/\s+/g, " ").trim() === "25,000.00 د.ج"
        )
      ).toBeInTheDocument()
    );
    vi.unstubAllGlobals();
  });

  it("AssetsScreen supports market_value creation, editing years/method, and yearly market valuation", async () => {
    const fetchMock = vi.fn(async (url: string, opts?: RequestInit) => {
      if (opts?.method === "POST" && url.includes("/api/assets/")) {
        return new Response(JSON.stringify({ id: 99 }), { status: 201 });
      }
      if (opts?.method === "PATCH" && url.includes("/api/assets/1/")) {
        return new Response(
          JSON.stringify({ id: 1, valuation_method: "depreciation", useful_life_years: 7 }),
          { status: 200 }
        );
      }
      if (opts?.method === "PUT" && url.includes("/api/assets/2/valuations/10/")) {
        return new Response(
          JSON.stringify({
            id: 5,
            asset_id: 2,
            fiscal_year_id: 10,
            fiscal_year_label: "2026",
            market_value: "0.00",
            note: "سعر السوق",
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const depRow = {
      id: 1,
      subsidiary_id: 4,
      subsidiary_name: "KDS",
      subsidiary_is_active: true,
      category: "العتاد والتجهيزات",
      name: "Mixeur",
      original_value: "27000.00",
      acquired_on: "2024-06-01",
      valuation_method: "depreciation",
      useful_life_years: 10,
      is_approved: true,
      fiscal_year_id: 10,
      fiscal_year_label: "2026",
      needs_valuation: false,
      year_depreciation: "2700.00",
      net_value: "20021.31",
      schedule: [],
      valuations: [],
    };
    const mktRow = {
      id: 2,
      subsidiary_id: 4,
      subsidiary_name: "KDS",
      subsidiary_is_active: true,
      category: "العتاد والتجهيزات",
      name: "CNC جديد",
      original_value: "1320000.00",
      acquired_on: "2022-01-01",
      valuation_method: "market_value",
      useful_life_years: null,
      is_approved: true,
      fiscal_year_id: 10,
      fiscal_year_label: "2026",
      needs_valuation: true,
      year_depreciation: "0.00",
      net_value: "1320000.00",
      schedule: [],
      valuations: [],
    };

    render(
      <AssetsScreen
        guard={makeGuard()}
        assets={[depRow, mktRow]}
        setAssets={vi.fn()}
        assetSubId="4"
        setAssetSubId={vi.fn()}
        assetCat="العتاد والتجهيزات"
        setAssetCat={vi.fn()}
        assetName="آلة جديدة"
        setAssetName={vi.fn()}
        assetValue="500000.00"
        setAssetValue={vi.fn()}
        assetDate="2026-01-01"
        setAssetDate={vi.fn()}
        assetLife=""
        setAssetLife={vi.fn()}
        subsidiaries={[{ id: 4, name: "KDS" }]}
        fiscalYears={[{ id: 10, label: "2026" }]}
        globalFyLabel="2026"
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        selectedAssetSchedule={null}
        setSelectedAssetSchedule={vi.fn()}
        isAdmin={true}
      />
    );

    // 1. Market value badge + needs valuation warning appear
    expect(screen.getByText("لم يُقيَّم لـ 2026")).toBeInTheDocument();

    // 2. Add drawer allows selecting market_value and submits without useful_life_years
    fireEvent.click(screen.getByRole("button", { name: "إدخال أصل جديد" }));
    const addDialog = screen.getByRole("dialog", { name: "إدخال أصل جديد" });
    fireEvent.change(within(addDialog).getByLabelText("طريقة التقييم"), {
      target: { value: "market_value" },
    });
    expect(within(addDialog).queryByLabelText(/مدة الاهتلاك/)).not.toBeInTheDocument();
    fireEvent.click(within(addDialog).getByRole("button", { name: "حفظ الأصل" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/assets/"),
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"valuation_method":"market_value"'),
        })
      )
    );

    // 3. Edit drawer modifies useful_life_years and PATCHes /api/assets/1/
    const editButtons = screen.getAllByRole("button", { name: "تعديل" });
    fireEvent.click(editButtons[0]);
    const editDialog = screen.getByRole("dialog", { name: "تعديل خصائص الأصل" });
    fireEvent.change(within(editDialog).getByLabelText(/مدة الاهتلاك/), {
      target: { value: "7" },
    });
    fireEvent.click(within(editDialog).getByRole("button", { name: "حفظ التعديلات" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/assets/1/"),
        expect.objectContaining({
          method: "PATCH",
          body: expect.stringContaining('"useful_life_years":7'),
        })
      )
    );

    // 4. Market valuation modal accepts 0.00 and PUTs /api/assets/2/valuations/10/
    fireEvent.click(screen.getByRole("button", { name: "تقييم السنة" }));
    const valDialog = screen.getByRole("dialog", { name: "التقييم السوقي السنوي" });
    fireEvent.change(within(valDialog).getByLabelText(/القيمة السوقية/), {
      target: { value: "0.00" },
    });
    fireEvent.change(within(valDialog).getByLabelText(/ملاحظة/), {
      target: { value: "سعر السوق" },
    });
    fireEvent.click(within(valDialog).getByRole("button", { name: "حفظ التقييم" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/assets/2/valuations/10/"),
        expect.objectContaining({
          method: "PUT",
          body: expect.stringContaining('"market_value":"0.00"'),
        })
      )
    );
    vi.unstubAllGlobals();
  });

  it("AssetsScreen surfaces server errors inside Edit Drawer and hides needs_valuation on locked years", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "لا يمكن تقليص مدة الاهتلاك." }), { status: 400 })
    );
    vi.stubGlobal("fetch", fetchMock);

    const lockedMktRow = {
      id: 3,
      subsidiary_id: 4,
      subsidiary_name: "KDS",
      subsidiary_is_active: true,
      category: "العتاد والتجهيزات",
      name: "آلة مقفلة",
      original_value: "500000.00",
      acquired_on: "2024-01-01",
      valuation_method: "market_value",
      useful_life_years: null,
      is_approved: true,
      fiscal_year_id: 10,
      fiscal_year_label: "2026",
      is_year_locked: true,
      needs_valuation: true,
      year_depreciation: "30000.00",
      net_value: "470000.00",
      schedule: [],
      valuations: [],
    };

    render(
      <AssetsScreen
        guard={makeGuard()}
        assets={[lockedMktRow]}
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
        subsidiaries={[{ id: 4, name: "KDS" }]}
        fiscalYears={[{ id: 10, label: "2026" }]}
        globalFyLabel="2026"
        clearMessages={vi.fn()}
        token="tok"
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        selectedAssetSchedule={null}
        setSelectedAssetSchedule={vi.fn()}
        isAdmin={true}
      />
    );

    // Locked year must NOT display unvalued warning and MUST show historical depreciation if > 0
    expect(screen.queryByText("لم يُقيَّم لـ 2026")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        (_content, el) =>
          el?.tagName === "SPAN" &&
          el.classList.contains("num-amount") &&
          el.textContent?.replace(/\s+/g, " ").trim() === "30,000.00 د.ج"
      )
    ).toBeInTheDocument();

    // Server error inside Edit Drawer renders visibly inside the dialog
    fireEvent.click(screen.getByRole("button", { name: "تعديل" }));
    const editDialog = screen.getByRole("dialog", { name: "تعديل خصائص الأصل" });
    fireEvent.click(within(editDialog).getByRole("button", { name: "حفظ التعديلات" }));
    await waitFor(() =>
      expect(within(editDialog).getByRole("alert")).toHaveTextContent(
        "لا يمكن تقليص مدة الاهتلاك."
      )
    );
    vi.unstubAllGlobals();
  });

  it("ZakatScreen shows dynamic zakat rate, per-subsidiary readiness, and saves Nisab inline", async () => {
    const onOpenBudgets = vi.fn();
    let savedSettingsPayload: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        if (url.includes("/api/zakat/readiness/")) {
          return new Response(
            JSON.stringify({
              fiscal_year: { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
              nisab: {
                is_set: false,
                value: null,
                effective_from: null,
                version: null,
                suggested_effective_from: "2026-01-01",
              },
              zakat_rate: { value: "0.026", percent: "2.6%", version: 1 },
              subsidiaries: [{ id: 4, name: "PHONIST", budget_id: 10, budget_status: "draft" }],
              approved_budgets_count: 0,
              required_budgets_count: 1,
              all_budgets_approved: false,
              latest_status: "not_calculated",
              can_approve: false,
              missing_requirements: [
                "نصاب الزكاة لسنة 2026 غير مُدخل بعد.",
                "ميزانية الشركة «PHONIST» غير معتمدة بعد.",
              ],
              group_summary: {
                total_own_funds: "0.00",
                group_investments: "0.00",
                group_rent_advances: "0.00",
                group_non_zakat_total: "0.00",
                group_zakat_base: "0.00",
                zakatable_ratio_pct: "0.00",
                total_due: "0.00",
                total_advances: "0.00",
                total_remaining: "0.00",
                total_carried_out: "0.00",
                eligible_partners_count: 0,
                total_partners_count: 0,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (opts?.method === "POST" && url.includes("/api/settings/")) {
          savedSettingsPayload = JSON.parse(String(opts.body));
          return new Response(JSON.stringify({ id: 5 }), { status: 201 });
        }
        return new Response("[]", { status: 200 });
      })
    );

    render(
      <ZakatScreen
        guard={makeGuard()}
        isAdmin={true}
        token="tok"
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        subsidiaries={[{ id: 4, name: "PHONIST", is_active: true }]}
        budgets={[]}
        onOpenBudgets={onOpenBudgets}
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

    await waitFor(() => expect(screen.getByRole("note")).toHaveTextContent("2.6%"));
    expect(screen.getByRole("note")).not.toHaveTextContent("2.5%");

    fireEvent.click(screen.getByRole("button", { name: "الانتقال إلى الميزانيات" }));
    expect(onOpenBudgets).toHaveBeenCalledTimes(1);

    const nisabInput = document.getElementById("zakat-nisab-input") as HTMLInputElement;
    expect(nisabInput).not.toBeNull();
    fireEvent.change(nisabInput, { target: { value: "600000" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ النصاب" }));

    await waitFor(() => expect(savedSettingsPayload).not.toBeNull());
    expect(savedSettingsPayload.key).toBe("nisab");
    expect(savedSettingsPayload.value).toBe("600000");
    expect(savedSettingsPayload.effective_from).toBe("2026-01-01");
    vi.unstubAllGlobals();
  });

  it("ZakatScreen enables approval from latest version despite stale draft_incomplete and shows group ratio", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/zakat/readiness/")) {
          return new Response(
            JSON.stringify({
              fiscal_year: { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
              nisab: {
                is_set: true,
                value: "600000.00",
                effective_from: "2026-01-01",
                version: 1,
                suggested_effective_from: "2026-01-01",
              },
              zakat_rate: { value: "0.026", percent: "2.6%", version: 1 },
              subsidiaries: [{ id: 4, name: "PHONIST", budget_id: 10, budget_status: "approved" }],
              approved_budgets_count: 1,
              required_budgets_count: 1,
              all_budgets_approved: true,
              latest_status: "draft",
              can_approve: true,
              missing_requirements: [],
              group_summary: {
                total_own_funds: "2000000.00",
                group_investments: "600000.00",
                group_rent_advances: "100000.00",
                group_non_zakat_total: "700000.00",
                group_zakat_base: "1300000.00",
                zakatable_ratio_pct: "65.00",
                total_due: "20280.00",
                total_advances: "10000.00",
                total_remaining: "10280.00",
                total_carried_out: "0.00",
                eligible_partners_count: 1,
                total_partners_count: 2,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("[]", { status: 200 });
      })
    );

    const legacyV1 = {
      id: 1,
      person_id: 7,
      person_name: "الشريك أ",
      fiscal_year: "2026",
      version: 1,
      status: "draft_incomplete",
      own_funds: "1200000.00",
      non_zakat_share: "0.00",
      base: "1200000.00",
      nisab: null,
      due: "0.00",
      advances_share: "0.00",
      carried_in: "0.00",
      remaining: "0.00",
      carried_out: "0.00",
    };
    const latestV2 = {
      ...legacyV1,
      id: 2,
      version: 2,
      status: "draft",
      non_zakat_share: "420000.00",
      base: "780000.00",
      nisab: "600000.00",
      due: "20280.00",
      advances_share: "10000.00",
      remaining: "10280.00",
      capital_end_of_year: "1000000.00",
      result_share: "200000.00",
    };

    render(
      <ZakatScreen
        guard={makeGuard()}
        isAdmin={true}
        token="tok"
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        subsidiaries={[{ id: 4, name: "PHONIST", is_active: true }]}
        budgets={[{ id: 10, fiscal_year: "2026", status: "approved" }]}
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
        zakatList={[latestV2, legacyV1]}
        setZakatList={vi.fn()}
        selectedZakatCard={latestV2}
        setSelectedZakatCard={vi.fn()}
      />
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "اعتماد الزكاة" })).toBeEnabled()
    );
    expect(screen.getAllByText(/65(\.00)?%/).length).toBeGreaterThan(0);
    expect(screen.getByText(/ملخص الأثر قبل التأكيد/)).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("ZakatScreen disables approval when selected fiscal year is already approved", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/api/zakat/readiness/")) {
          return new Response(
            JSON.stringify({
              fiscal_year: { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
              nisab: {
                is_set: true,
                value: "600000.00",
                effective_from: "2026-01-01",
                version: 1,
                suggested_effective_from: "2026-01-01",
              },
              zakat_rate: { value: "0.026", percent: "2.6%", version: 1 },
              subsidiaries: [{ id: 4, name: "PHONIST", budget_id: 10, budget_status: "approved" }],
              approved_budgets_count: 1,
              required_budgets_count: 1,
              all_budgets_approved: true,
              latest_status: "approved",
              can_approve: false,
              missing_requirements: [],
              group_summary: {
                total_own_funds: "2000000.00",
                group_investments: "600000.00",
                group_rent_advances: "100000.00",
                group_non_zakat_total: "700000.00",
                group_zakat_base: "1300000.00",
                zakatable_ratio_pct: "65.00",
                total_due: "20280.00",
                total_advances: "10000.00",
                total_remaining: "10280.00",
                total_carried_out: "0.00",
                eligible_partners_count: 1,
                total_partners_count: 2,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response("[]", { status: 200 });
      })
    );

    const approvedRow = {
      id: 2,
      person_id: 7,
      person_name: "الشريك أ",
      fiscal_year: "2026",
      version: 2,
      status: "approved",
      own_funds: "1200000.00",
      non_zakat_share: "420000.00",
      base: "780000.00",
      nisab: "600000.00",
      due: "20280.00",
      advances_share: "10000.00",
      carried_in: "0.00",
      remaining: "10280.00",
      carried_out: "0.00",
    };

    render(
      <ZakatScreen
        guard={makeGuard()}
        isAdmin={true}
        token="tok"
        fiscalYears={[{ id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" }]}
        subsidiaries={[{ id: 4, name: "PHONIST", is_active: true }]}
        budgets={[{ id: 10, fiscal_year: "2026", status: "approved" }]}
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
        zakatList={[approvedRow]}
        setZakatList={vi.fn()}
        selectedZakatCard={approvedRow}
        setSelectedZakatCard={vi.fn()}
      />
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "اعتماد الزكاة" })).toBeDisabled()
    );
    expect(screen.getByRole("button", { name: "حساب الزكاة" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "حفظ النصاب" })).toBeDisabled();
    expect(screen.getAllByText(/زكاة هذه السنة معتمدة بالفعل/).length).toBeGreaterThanOrEqual(3);
    vi.unstubAllGlobals();
  });

  it("ZakatScreen ignores stale out-of-order readiness on fiscal-year switch and allows inspecting all-years rows", async () => {
    let resolve2026!: (res: Response) => void;
    let savedSettingsPayload: any = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: RequestInit) => {
        if (url.includes("/api/zakat/readiness/?fiscal_year_id=1")) {
          return new Promise<Response>((resolve) => {
            resolve2026 = resolve;
          });
        }
        if (url.includes("/api/zakat/readiness/?fiscal_year_id=2")) {
          return new Response(
            JSON.stringify({
              fiscal_year: { id: 2, label: "2027", start_date: "2027-01-01", end_date: "2027-12-31" },
              nisab: {
                is_set: false,
                value: null,
                effective_from: null,
                version: null,
                suggested_effective_from: "2027-01-01",
              },
              zakat_rate: { value: "0.025", percent: "2.5%", version: 2 },
              subsidiaries: [],
              approved_budgets_count: 0,
              required_budgets_count: 0,
              all_budgets_approved: false,
              latest_status: "not_calculated",
              can_approve: false,
              missing_requirements: [],
              group_summary: {
                total_own_funds: "0.00",
                group_investments: "0.00",
                group_rent_advances: "0.00",
                group_non_zakat_total: "0.00",
                group_zakat_base: "0.00",
                zakatable_ratio_pct: "0.00",
                total_due: "0.00",
                total_advances: "0.00",
                total_remaining: "0.00",
                total_carried_out: "0.00",
                eligible_partners_count: 0,
                total_partners_count: 0,
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (opts?.method === "POST" && url.includes("/api/settings/")) {
          savedSettingsPayload = JSON.parse(String(opts.body));
          return new Response(JSON.stringify({ id: 9 }), { status: 201 });
        }
        return new Response("[]", { status: 200 });
      })
    );

    const row2026 = {
      id: 101,
      person_id: 7,
      person_name: "الشريك 2026",
      fiscal_year: "2026",
      version: 1,
      status: "approved",
      own_funds: "1000000.00",
      non_zakat_share: "0.00",
      base: "1000000.00",
      nisab: "600000.00",
      due: "26000.00",
      advances_share: "0.00",
      carried_in: "0.00",
      remaining: "26000.00",
      carried_out: "0.00",
    };
    const row2027 = {
      ...row2026,
      id: 102,
      person_name: "الشريك 2027",
      fiscal_year: "2027",
      status: "draft",
    };

    const Harness: React.FC = () => {
      const [fyId, setFyId] = React.useState("1");
      const [card, setCard] = React.useState<any | null>(row2026);
      return (
        <ZakatScreen
          guard={makeGuard()}
          isAdmin={true}
          token="tok"
          fiscalYears={[
            { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
            { id: 2, label: "2027", start_date: "2027-01-01", end_date: "2027-12-31" },
          ]}
          subsidiaries={[]}
          budgets={[]}
          zakatFyId={fyId}
          setZakatFyId={setFyId}
          zakatAdvSubId=""
          setZakatAdvSubId={vi.fn()}
          zakatAdvAmount=""
          setZakatAdvAmount={vi.fn()}
          zakatAdvDate=""
          setZakatAdvDate={vi.fn()}
          clearMessages={vi.fn()}
          setSuccessMsg={vi.fn()}
          setErrorMsg={vi.fn()}
          zakatList={[row2026, row2027]}
          setZakatList={vi.fn()}
          selectedZakatCard={card}
          setSelectedZakatCard={setCard}
        />
      );
    };

    render(<Harness />);
    // While 2026 readiness is still pending, Shariah alert must NOT show hardcoded 2.6%
    expect(screen.getByRole("note")).not.toHaveTextContent("2.6%");

    // Switch to 2027 immediately
    fireEvent.change(document.getElementById("zakat-fy") as HTMLSelectElement, {
      target: { value: "2" },
    });
    await waitFor(() => expect(screen.getByRole("note")).toHaveTextContent("2.5%"));

    // Resolve stale 2026 readiness AFTER 2027 has already loaded -> must be ignored!
    resolve2026(
      new Response(
        JSON.stringify({
          fiscal_year: { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
          nisab: {
            is_set: true,
            value: "999999.00",
            effective_from: "2026-01-01",
            version: 1,
            suggested_effective_from: "2026-01-01",
          },
          zakat_rate: { value: "0.026", percent: "2.6%", version: 1 },
          subsidiaries: [],
          approved_budgets_count: 0,
          required_budgets_count: 0,
          all_budgets_approved: false,
          latest_status: "approved",
          can_approve: false,
          missing_requirements: [],
          group_summary: {
            total_own_funds: "0.00",
            group_investments: "0.00",
            group_rent_advances: "0.00",
            group_non_zakat_total: "0.00",
            group_zakat_base: "0.00",
            zakatable_ratio_pct: "0.00",
            total_due: "0.00",
            total_advances: "0.00",
            total_remaining: "0.00",
            total_carried_out: "0.00",
            eligible_partners_count: 0,
            total_partners_count: 0,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    // Wait a tick and verify 2027 rate (2.5%) and empty nisab stayed intact (stale 2026 ignored)
    await waitFor(() => expect(screen.getByRole("note")).toHaveTextContent("2.5%"));
    const nisabInput = document.getElementById("zakat-nisab-input") as HTMLInputElement;
    expect(nisabInput.value).toBe("");
    fireEvent.change(nisabInput, { target: { value: "700000" } });
    fireEvent.click(screen.getByRole("button", { name: "حفظ النصاب" }));
    await waitFor(() => expect(savedSettingsPayload).not.toBeNull());
    expect(savedSettingsPayload.effective_from).toBe("2027-01-01");

    // Toggle "عرض كل السنوات" and click the 2026 row -> breakdown card must stay on 2026!
    fireEvent.click(screen.getByRole("button", { name: "عرض كل السنوات" }));
    fireEvent.click(screen.getByText("الشريك 2026"));
    expect(
      screen.getByText(/بطاقة حساب الزكاة السنوية — الشريك: الشريك 2026/)
    ).toBeInTheDocument();
    vi.unstubAllGlobals();
  });
});
