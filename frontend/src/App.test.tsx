/**
 * Phase 13 component tests: testing financial screens (success + rejection),
 * shared components, role-based button visibility, and Arabic-only RTL text.
 */
import React from "react";
import { cleanup, render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import App from "./App";
import { apiFetch } from "./api";
import { ScreenKey } from "./types";
import { currentFiscalYearLabel, yearFromDate } from "./utils/fiscalDefaults";
import {
  BalanceCheck,
  MoneyInput,
  ReasonDialog,
  StatusBadge,
} from "./components/SharedComponents";
import { AuditLogScreen } from "./screens/audit/AuditLogScreen";
import { AdminSettingsScreen } from "./screens/admin/AdminSettingsScreen";

const adminUser = {
  id: 1,
  username: "مدير",
  role: "admin",
  is_admin: true,
  subsidiary_ids: [1],
};

const partnerUser = {
  id: 2,
  username: "شريك",
  role: "effort_partner",
  is_admin: false,
  subsidiary_ids: [1],
};

beforeEach(() => {
  vi.restoreAllMocks();
});

const assetFetchMock = () =>
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init) => {
    const url = String(input);
    if (url.includes("/api/assets/") && init?.method === "POST") {
      return new Response(JSON.stringify({ id: 1 }), { status: 201 });
    }
    if (url.includes("/api/assets/")) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    if (url.includes("/api/fiscal-years/")) {
      return new Response(JSON.stringify([{ id: 1, label: "2026" }]), { status: 200 });
    }
    if (url.includes("/api/companies/")) {
      return new Response(
        JSON.stringify([
          {
            id: 1,
            name: "فرعية الأصول",
            type: "subsidiary",
            sector: "تقنية",
            founded_on: "2026-01-01",
            is_active: true,
          },
        ]),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify([]), { status: 200 });
  });

describe("SharedComponents", () => {
  it("MoneyInput rejects negative numbers when allowNegative is false", () => {
    const onChange = vi.fn();
    render(<MoneyInput id="m1" label="مبلغ الإضافة" value="100.00" onChange={onChange} />);
    const input = screen.getByLabelText("مبلغ الإضافة (د.ج)");
    fireEvent.change(input, { target: { value: "-50" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("لا يجوز إدخال مبلغ سالب في هذا الحقل.")).toBeInTheDocument();
  });

  it("BalanceCheck displays balanced and unbalanced states in Arabic", () => {
    const { rerender } = render(
      <BalanceCheck poolTotal={100000} allocatedTotal={100000} unallocatedTotal={0} />
    );
    expect(
      screen.getByText(/التوازن متحقق \(مجموع التخصيصات يساوي رأس المال المجمّع تماماً 100%\)/)
    ).toBeInTheDocument();

    rerender(<BalanceCheck poolTotal={100000} allocatedTotal={80000} unallocatedTotal={20000} />);
    expect(
      screen.getByText(/في صندوق الشركة الأم بانتظار التخصيص/)
    ).toBeInTheDocument();

    rerender(<BalanceCheck poolTotal={100000} allocatedTotal={120000} unallocatedTotal={-20000} />);
    expect(
      screen.getByText(/تحذير: معادلة توازن رأس المال غير متحققة — العملية مرفوضة/)
    ).toBeInTheDocument();
  });

  it("ReasonDialog disables confirm button until mandatory reason is entered", () => {
    const onConfirm = vi.fn();
    const { rerender } = render(
      <ReasonDialog
        title="إصدار نسخة تصحيحية"
        reason=""
        onChangeReason={() => {}}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />
    );
    const btn = screen.getByText("تأكيد العملية الموثقة");
    expect(btn).toBeDisabled();
    expect(
      document.getElementById(btn.getAttribute("aria-describedby") as string)?.textContent
    ).toMatch(/اكتب سبب العملية/);

    rerender(
      <ReasonDialog
        title="إصدار نسخة تصحيحية"
        reason="تصحيح خطأ محاسبي موثق"
        onChangeReason={() => {}}
        onConfirm={onConfirm}
        onCancel={() => {}}
      />
    );
    expect(btn).not.toBeDisabled();
  });

  it("StatusBadge renders Arabic status labels", () => {
    render(<StatusBadge status="draft_incomplete" />);
    expect(screen.getByText("مسودة غير مكتملة")).toBeInTheDocument();
  });
});

describe("Financial Screens (Success + Rejection + Role Visibility)", () => {
  it("S04 Effort Rebalance disables save when sum != 100% and succeeds when sum == 100%", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/companies/") && url.includes("/effort/")) {
        return new Response(JSON.stringify({ assignment_ids: [1] }), { status: 201 });
      }
      if (url.includes("/api/companies/")) {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              name: "فرعية الاختبار",
              type: "subsidiary",
              sector: "تقنية",
              founded_on: "2026-01-01",
              is_active: true,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/participants/")) {
        return new Response(
          JSON.stringify([
            {
              id: 10,
              person_id: 10,
              full_name: "أحمد شريك الجهد",
              kind: "effort_only",
              started_on: "2026-01-01",
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S04" />);
    await waitFor(() =>
      expect(screen.getAllByText("أحمد شريك الجهد").length).toBeGreaterThan(0)
    );

    const ratioInput = screen.getByLabelText("نسبة الشريك من الجهد (%)");
    // Change to 80% -> sum != 100% -> save button disabled (rejection state)
    fireEvent.change(ratioInput, { target: { value: "80" } });
    const saveBtn = screen.getByText("حفظ نسب الجهد (100%)");
    expect(saveBtn).toBeDisabled();
    fireEvent.change(document.getElementById("reb-date") as HTMLInputElement, {
      target: { value: "2026-06-15" },
    });

    // Change back to 100% -> enabled -> click succeeds
    fireEvent.change(ratioInput, { target: { value: "100" } });
    expect(saveBtn).not.toBeDisabled();
    fireEvent.click(saveBtn);
    await waitFor(() =>
      expect(screen.getByText("تم تحديث وموازنة نسب الجهد بنجاح.")).toBeInTheDocument()
    );
  });

  it("S05 Capital screen deposits into parent pool and opens allocation modal", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init) => {
      const url = String(input);
      if (url.includes("/api/capital/add/") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            operation_id: 1,
            capital_movement_id: 10,
            participation_id: 1,
            participant_name: "مستثمر أ",
            deposited_amount: "100000.00",
            unallocated_balance: "100000.00",
            effective_on: "2026-01-01",
          }),
          { status: 201 }
        );
      }
      if (url.includes("/api/capital/allocate/") && init?.method === "POST") {
        return new Response(
          JSON.stringify({ operation_id: 2, unallocated_balance: "0.00" }),
          { status: 201 }
        );
      }
    if (url.includes("/api/capital/")) {
        return new Response(
          JSON.stringify({
            pool_balance: "500000.00",
            allocated_balance: "500000.00",
            unallocated_balance: "0.00",
            subsidiary_allocations: [],
            investor_balances: [],
            movements: [],
            allocation_movements: [],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/companies/")) {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              name: "فرعية أ",
              type: "subsidiary",
              sector: "تجارة",
              founded_on: "2026-01-01",
              is_active: true,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/participants/")) {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              person_id: 1,
              full_name: "مستثمر أ",
              kind: "money_only",
              started_on: "2026-01-01",
            },
          ]),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    await waitFor(() =>
      expect(screen.getByText("إيداع رأس مال جديد في صندوق الشركة الأم")).toBeInTheDocument()
    );

    const execBtn = screen.getByText("حفظ الإيداع وفتح نافذة التخصيص");
    fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
      target: { value: "100000.00" },
    });
    fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
      target: { value: "2026-02-01" },
    });
    fireEvent.click(execBtn);
    await waitFor(() =>
      expect(
        screen.getByText(/تخصيص رأس المال من صندوق الشركة الأم — المستثمر: مستثمر أ/)
      ).toBeInTheDocument()
    );

    const allocInput = screen.getByLabelText("مبلغ التخصيص للفرعية (د.ج)");
    const confirmAllocBtn = screen.getByText("تأكيد وحفظ التخصيص");

    // Exceeding available unallocated balance (150,000 > 100,000) -> disabled
    fireEvent.change(allocInput, { target: { value: "150000.00" } });
    expect(confirmAllocBtn).toBeDisabled();

    // Valid allocation (100,000 <= 100,000) -> enabled -> click succeeds
    fireEvent.change(allocInput, { target: { value: "100000.00" } });
    expect(confirmAllocBtn).not.toBeDisabled();
    fireEvent.click(confirmAllocBtn);
    await waitFor(() =>
      expect(
        screen.getByText(/تم تخصيص مبلغ 100,000.00 د.ج من رصيد مستثمر أ بنجاح/)
      ).toBeInTheDocument()
    );
  });

  it("Hides sensitive admin buttons and navigation items from non-admin effort_partner", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App initialUser={partnerUser} initialToken="tok" initialScreen="S03" />);
    // Admin-only nav items (الإعدادات، الاستيراد والترحيل) are hidden
    expect(screen.queryByText("الإعدادات")).not.toBeInTheDocument();
    expect(screen.queryByText("الاستيراد والترحيل")).not.toBeInTheDocument();
    // Admin-only company creation form is hidden
    expect(screen.queryByText("إضافة شركة جديدة")).not.toBeInTheDocument();
  });

  it("S12 rejects invalid asset life before sending the asset", async () => {
    const fetchMock = assetFetchMock();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S12" />);
    fireEvent.click(await screen.findByRole("button", { name: "إدخال أصل جديد" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/مدة الاهتلاك/)).toBeInTheDocument()
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/تاريخ الشراء/)).toHaveValue("")
    );

    fireEvent.change(screen.getByLabelText(/اسم الأصل/), {
      target: { value: "أصل اختبار" },
    });
    fireEvent.change(screen.getByLabelText(/القيمة الأصلية/), {
      target: { value: "500000.00" },
    });
    fireEvent.change(screen.getByLabelText(/تاريخ الشراء/), {
      target: { value: "2026-01-01" },
    });
    fireEvent.change(screen.getByLabelText(/مدة الاهتلاك/), { target: { value: "-2.5" } });
    fireEvent.click(screen.getByRole("button", { name: /حفظ الأصل/ }));

    await waitFor(() =>
      expect(
        screen.getAllByText(/مدة الاهتلاك يجب أن تكون عدداً صحيحاً لا يقل عن سنة واحدة/).length
      ).toBeGreaterThan(0)
    );
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/assets/"),
      expect.objectContaining({ method: "POST" })
    );
  });

  it("S12 sends the validated 4-year life and previews 4 full years", async () => {
    const fetchMock = assetFetchMock();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S12" />);
    fireEvent.click(await screen.findByRole("button", { name: "إدخال أصل جديد" }));
    await waitFor(() =>
      expect(screen.getByLabelText(/مدة الاهتلاك/)).toBeInTheDocument()
    );
    await waitFor(() =>
      expect(screen.getByLabelText(/تاريخ الشراء/)).toHaveValue("")
    );
    fireEvent.change(screen.getByLabelText(/اسم الأصل/), {
      target: { value: "معدات تقنية" },
    });
    fireEvent.change(screen.getByLabelText(/تاريخ الشراء/), {
      target: { value: "2026-01-01" },
    });

    fireEvent.change(screen.getByLabelText(/مدة الاهتلاك/), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText(/القيمة الأصلية/), {
      target: { value: "500000.00" },
    });
    expect(screen.getByText(/1461 يوماً/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /حفظ الأصل/ }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("/api/assets/"),
        expect.objectContaining({
          method: "POST",
          body: expect.stringContaining('"useful_life_years":4'),
        })
      )
    );
  });

  it("S08 correction button disabled while saving", async () => {
    let finishCorrection: ((value: Response) => void) | undefined;
    const correctionRequest = new Promise<Response>((resolve) => {
      finishCorrection = resolve;
    });
    const budgetDetail = {
      id: 1,
      subsidiary_id: 1,
      subsidiary_name: "فرعية الاختبار",
      fiscal_year: "2026",
      version: 1,
      kind: "original",
      status: "approved",
      needs_review: false,
      prev_result: "0.00",
      diff_ratio: null,
      lines: [],
      totals: {
        total_assets: "0.00",
        total_capital: "0.00",
        total_debts: "0.00",
        result_before_grants: "0.00",
        net_result: "0.00",
      },
    };

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init) => {
      const url = String(input);
      if (url === "/api/budgets/" && init?.method === "POST") {
        return correctionRequest;
      }
      if (url === "/api/budgets/") {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              subsidiary_name: "فرعية الاختبار",
              fiscal_year: "2026",
              version: 1,
              kind: "original",
              status: "approved",
            },
          ]),
          { status: 200 }
        );
      }
      if (url === "/api/budgets/1/") {
        return new Response(JSON.stringify(budgetDetail), { status: 200 });
      }
      if (url === "/api/budgets/2/") {
        return new Response(
          JSON.stringify({ ...budgetDetail, id: 2, version: 2, status: "draft" }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S06" />);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "فتح الميزانية" })).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole("button", { name: "فتح الميزانية" }));

    const correctionBtn = await screen.findByRole("button", { name: /إصدار نسخة تصحيحية/ });
    await waitFor(() => expect(correctionBtn).not.toBeDisabled());
    fireEvent.click(correctionBtn);
    fireEvent.change(screen.getByLabelText("السبب الإلزامي للتصحيح أو العكس"), {
      target: { value: "تصحيح موثق" },
    });
    fireEvent.click(screen.getByRole("button", { name: "تأكيد العملية الموثقة" }));

    await waitFor(() => expect(correctionBtn).toBeDisabled());

    finishCorrection?.(new Response(JSON.stringify({ id: 2 }), { status: 201 }));
    await waitFor(() =>
      expect(screen.getByText("تم إنشاء مسودة النسخة التصحيحية.")).toBeInTheDocument()
    );
  });

  it("S09 hides approve after distribution is approved", async () => {
    let distributionApproved = false;
    let approveCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init) => {
      const url = String(input);
      if (url === "/api/distributions/preview/" && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            budget_id: 401,
            subsidiary_name: "فرعية التوزيع",
            fiscal_year: "2026",
            result_type: "profit",
            result_before_grants: "160000.00",
            total_grants: "10000.00",
            net_result: "150000.00",
            active_days: 365,
            lines: [],
          }),
          { status: 200 }
        );
      }
      if (url === "/api/distributions/approve/" && init?.method === "POST") {
        approveCalls += 1;
        distributionApproved = true;
        return new Response(
          JSON.stringify({ distribution_id: 501, status: "approved", entitlement_ids: [901] }),
          { status: 200 }
        );
      }
      if (url === "/api/distributions/") {
        return new Response(
          JSON.stringify(
            distributionApproved
              ? [
                  {
                    id: 501,
                    budget_id: 101,
                    subsidiary_name: "فرعية التوزيع",
                    fiscal_year: "2026",
                    result_before_grants: "150000.00",
                    grants_total: "0.00",
                    net_result: "150000.00",
                    status: "approved",
                    lines: [],
                  },
                ]
              : []
          ),
          { status: 200 }
        );
      }
      if (url === "/api/budgets/") {
        return new Response(
          JSON.stringify([
            {
              id: 101,
              subsidiary_id: 1,
              subsidiary_name: "فرعية التوزيع",
              fiscal_year: "2026",
              version: 1,
              kind: "original",
              status: "approved",
            },
          ]),
          { status: 200 }
        );
      }
      if (url === "/api/entitlements/") {
        return new Response(
          JSON.stringify(
            distributionApproved
              ? [{ id: 901, participant_name: "أمين شريك الجهد والمال", amount: "150000.00" }]
              : []
          ),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S09" />);
    const previewBtn = await screen.findByRole("button", {
      name: "معاينة واعتماد توزيع فرعية التوزيع (2026)",
    });
    fireEvent.click(previewBtn);

    const confirmBtn = await screen.findByRole("button", {
      name: "تأكيد واعتماد التوزيع",
    });
    fireEvent.click(confirmBtn);

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "معاينة واعتماد توزيع فرعية التوزيع (2026)" })
      ).not.toBeInTheDocument()
    );
    expect(approveCalls).toBe(1);
  });
});

describe("Task 21 — no prefilled financial defaults", () => {
  const companyFixture = [
    {
      id: 1,
      name: "فرعية الاختبار",
      type: "subsidiary",
      sector: "تقنية",
      founded_on: "2026-01-01",
      is_active: true,
    },
  ];
  const participantFixture = [
    {
      id: 1,
      person_id: 1,
      full_name: "مستثمر أ",
      kind: "effort_and_money",
      started_on: "2026-01-01",
    },
  ];
  const loanFixture = [
    {
      id: 1,
      lender_name: "فرعية الممول",
      borrower_name: "فرعية المستفيد",
      loan_date: "2026-03-01",
      amount: "100.00",
      remaining: "100.00",
      reason: "تشغيلي",
      status: "draft",
      payments: [],
    },
    {
      id: 2,
      lender_name: "فرعية الممول",
      borrower_name: "فرعية المستفيد",
      loan_date: "2026-03-01",
      amount: "100.00",
      remaining: "100.00",
      reason: "تشغيلي نشط",
      status: "active",
      payments: [],
    },
  ];

  const makeFixture = (budgetStatus: string) => (url: string): unknown => {
    if (url.includes("/api/companies/")) return companyFixture;
    if (url.includes("/api/participants/")) return participantFixture;
    if (url.includes("/api/fiscal-years/")) return [{ id: 1, label: "2026" }];
    if (url.includes("/api/loans/")) return loanFixture;
    if (url.includes("/api/assets/")) {
      return [
        {
          id: 1,
          name: "أصل اختبار",
          subsidiary_name: "فرعية الاختبار",
          category: "معدات النقل",
          original_value: "100.00",
          acquired_on: "2026-01-01",
          useful_life_years: 5,
          is_approved: false,
          schedule: [],
        },
      ];
    }
    if (url.includes("/api/entitlements/")) {
      return [
        {
          id: 1,
          participant_name: "شريك الجهد",
          fiscal_year: "2026",
          remaining: "100.00",
          payments: [
            { id: 7, amount: "10.00", paid_on: "2026-05-01", is_reversed: false },
          ],
        },
      ];
    }
    if (url === "/api/budgets/") {
      return [
        {
          id: 1,
          subsidiary_id: 1,
          subsidiary_name: "فرعية الاختبار",
          fiscal_year: "2026",
          version: 1,
          kind: "original",
          status: budgetStatus,
        },
      ];
    }
    if (/^\/api\/budgets\/\d+\/$/.test(url)) {
      return {
        id: 1,
        subsidiary_id: 1,
        subsidiary_name: "فرعية الاختبار",
        fiscal_year: "2026",
        version: 1,
        kind: "original",
        status: budgetStatus,
        needs_review: false,
        prev_result: "0.00",
        diff_ratio: null,
        lines: [
          {
            code: "cash",
            name_ar: "أصول نقدية",
            section: "asset",
            amount: "10.00",
            is_derived: false,
          },
        ],
        totals: {
          total_assets: "10.00",
          total_capital: "0.00",
          total_debts: "0.00",
          result_before_grants: "10.00",
          net_result: "10.00",
        },
      };
    }
    if (url === "/api/zakat/") {
      return [
        {
          id: 1,
          person_name: "شريك الجهد",
          fiscal_year: "2026",
          version: 1,
          status: "approved",
          own_funds: "100.00",
          non_zakat_share: "0.00",
          base: "100.00",
          due: "10.00",
          advances_share: "0.00",
          carried_in: "0.00",
          carried_out: "0.00",
          remaining: "10.00",
        },
      ];
    }
    if (url === "/api/distributions/preview/") {
      return {
        budget_id: 1,
        subsidiary_name: "فرعية الاختبار",
        fiscal_year: "2026",
        result_type: "profit",
        result_before_grants: "100.00",
        total_grants: "10.00",
        net_result: "90.00",
        active_days: 365,
        lines: [],
      };
    }
    if (url.includes("/api/capital/")) {
      return {
        pool_balance: "100.00",
        allocated_balance: "0.00",
        unallocated_balance: "100.00",
        subsidiary_allocations: [],
        investor_balances: [],
        movements: [],
        allocation_movements: [],
      };
    }
    return [];
  };

  const installFetch = (
    fixture: (url: string) => unknown,
    pending?: { url: RegExp; method: string; promise: Promise<Response> },
    bypassPending: RegExp[] = []
  ) => {
    const calls: { url: string; method: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push({ url, method });
        if (
          pending &&
          !bypassPending.some((pattern) => pattern.test(url)) &&
          pending.method === method &&
          pending.url.test(url)
        ) {
          return pending.promise;
        }
        return new Response(JSON.stringify(fixture(url) ?? []), { status: 200 });
      }
    );
    return calls;
  };

  const emptyCases: {
    screen: ScreenKey;
    label: RegExp | string;
    action?: string;
  }[] = [
    { screen: "S05", label: /مبلغ الإيداع في صندوق الشركة الأم/ },
    { screen: "S05", label: /مبلغ السحب/, action: "سحب رأسمالي" },
    { screen: "S05", label: /مبلغ إعادة التخصيص/, action: "إعادة تخصيص" },
    { screen: "S11", label: /مبلغ السلفة/ },
    { screen: "S12", label: /القيمة الأصلية/, action: "إدخال أصل جديد" },
    { screen: "S13", label: /مبلغ تسبيق الزكاة/ },
    { screen: "S16", label: "القيمة الجديدة" },
  ];

  it.each(emptyCases)(
    "clears ready amount on $screen ${action ?? 'default'}",
    async ({ screen: initialScreen, label, action }) => {
      installFetch(makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen={initialScreen} />);
      if (action) {
        fireEvent.click(screen.getByRole("button", { name: action }));
      }
      const input = (await screen.findByLabelText(label)) as HTMLInputElement;
      expect(input.value).toBe("");
      expect(
        screen.queryByDisplayValue(/100000\.00|50000\.00|5000\.00|25000\.00|600000\.00/)
      ).toBeNull();
    }
  );

  type GuardCase = {
    name: string;
    screen: ScreenKey | null;
    user?: typeof adminUser | null;
    button: string | RegExp;
    url: RegExp;
    method: "POST" | "PATCH";
    budgetStatus?: string;
    bypassPending?: RegExp[];
    setup?: (calls: { url: string; method: string }[]) => Promise<void> | void;
  };

  const openBudget = async () => {
    fireEvent.click(await screen.findByRole("button", { name: "فتح الميزانية" }));
  };

  const guardCases: GuardCase[] = [
    {
      name: "login POST /api/auth/login/",
      screen: null,
      user: null,
      button: "دخول إلى النظام",
      url: /^\/api\/auth\/login\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.change(screen.getByLabelText("اسم المستخدم"), {
          target: { value: "مدير" },
        });
        fireEvent.change(screen.getByLabelText("كلمة المرور"), {
          target: { value: "سر" },
        });
      },
    },
    {
      name: "S03 company create POST /api/companies/",
      screen: "S03",
      button: "حفظ الشركة",
      url: /^\/api\/companies\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.change(screen.getByLabelText("اسم الشركة"), {
          target: { value: "شركة جديدة" },
        });
      },
    },
    {
      name: "S03 split POST /api/companies/1/split/",
      screen: "S03",
      button: "حفظ تقسيم الحصص",
      url: /^\/api\/companies\/1\/split\/?$/,
      method: "POST",
    },
    {
      name: "S03 archive POST /api/companies/1/archive/",
      screen: "S03",
      button: "تأكيد العملية الموثقة",
      url: /^\/api\/companies\/1\/archive\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "أرشفة" }));
        fireEvent.change(await screen.findByLabelText(/السبب الإلزامي/), {
          target: { value: "سبب أرشفة موثق" },
        });
      },
    },
    {
      name: "S04 effort POST /api/companies/1/effort/",
      screen: "S04",
      button: "حفظ نسب الجهد (100%)",
      url: /^\/api\/companies\/1\/effort\/?$/,
      method: "POST",
    },
    {
      name: "S04 participant POST /api/participants/",
      screen: "S04",
      button: "تسجيل المشاركة",
      url: /^\/api\/participants\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.change(screen.getByLabelText("الاسم الكامل"), {
          target: { value: "مشارك جديد" },
        });
      },
    },
    {
      name: "S05 deposit POST /api/capital/add/",
      screen: "S05",
      button: "حفظ الإيداع وفتح نافذة التخصيص",
      url: /^\/api\/capital\/add\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
          target: { value: "100.00" },
        });
      },
    },
    {
      name: "S05 withdraw POST /api/capital/withdraw/",
      screen: "S05",
      button: "تنفيذ السحب المتوازن",
      url: /^\/api\/capital\/withdraw\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.click(screen.getByRole("button", { name: "سحب رأسمالي" }));
        fireEvent.change(screen.getByLabelText(/مبلغ السحب/), {
          target: { value: "10.00" },
        });
      },
    },
    {
      name: "S05 reallocate POST /api/capital/reallocate/",
      screen: "S05",
      button: "تنفيذ إعادة التخصيص",
      url: /^\/api\/capital\/reallocate\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.click(screen.getByRole("button", { name: "إعادة تخصيص" }));
        fireEvent.change(screen.getByLabelText(/مبلغ إعادة التخصيص/), {
          target: { value: "10.00" },
        });
      },
    },
    {
      name: "S05 allocation POST /api/capital/allocate/",
      screen: "S05",
      button: "تأكيد وحفظ التخصيص",
      url: /^\/api\/capital\/allocate\/?$/,
      method: "POST",
      bypassPending: [/^\/api\/capital\/add\/?$/],
      setup: async () => {
        fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
          target: { value: "100.00" },
        });
        fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
          target: { value: "2026-06-15" },
        });
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "حفظ الإيداع وفتح نافذة التخصيص" })
          ).toBeEnabled()
        );
        fireEvent.click(
          screen.getByRole("button", { name: "حفظ الإيداع وفتح نافذة التخصيص" })
        );
        const dialog = await screen.findByRole("dialog", {
          name: "نافذة تخصيص رأس المال للفرعيات",
        });
        const amount = dialog.querySelector(`input[id^="alloc-amt-"]`) as HTMLInputElement;
        fireEvent.change(amount, { target: { value: "100.00" } });
      },
    },
    {
      name: "S06 create POST /api/budgets/",
      screen: "S06",
      button: "ميزانية جديدة",
      url: /^\/api\/budgets\/?$/,
      method: "POST",
    },
    {
      name: "S08 draft PATCH /api/budgets/1/",
      screen: "S06",
      budgetStatus: "draft",
      button: "حفظ المسودة",
      url: /^\/api\/budgets\/1\/?$/,
      method: "PATCH",
      setup: async () => {
        await openBudget();
        fireEvent.change(await screen.findByLabelText("أصول نقدية"), {
          target: { value: "20.00" },
        });
      },
    },
    {
      name: "S08 submit PATCH /api/budgets/1/",
      screen: "S06",
      budgetStatus: "draft",
      button: "تقديم للاعتماد",
      url: /^\/api\/budgets\/1\/?$/,
      method: "PATCH",
      setup: async () => {
        await openBudget();
        fireEvent.change(await screen.findByLabelText("أصول نقدية"), {
          target: { value: "20.00" },
        });
      },
    },
    {
      name: "S08 submit POST /api/budgets/1/submit/",
      screen: "S06",
      budgetStatus: "draft",
      button: "تقديم للاعتماد",
      url: /^\/api\/budgets\/1\/submit\/?$/,
      method: "POST",
      setup: openBudget,
    },
    {
      name: "S08 approve POST /api/budgets/1/approve/",
      screen: "S06",
      budgetStatus: "submitted",
      button: "اعتماد الميزانية",
      url: /^\/api\/budgets\/1\/approve\/?$/,
      method: "POST",
      setup: openBudget,
    },
    {
      name: "S08 correction POST /api/budgets/",
      screen: "S06",
      budgetStatus: "approved",
      button: "تأكيد العملية الموثقة",
      url: /^\/api\/budgets\/?$/,
      method: "POST",
      setup: async () => {
        await openBudget();
        fireEvent.click(await screen.findByRole("button", { name: /إصدار نسخة تصحيحية/ }));
        fireEvent.change(await screen.findByLabelText("السبب الإلزامي للتصحيح أو العكس"), {
          target: { value: "تصحيح موثق" },
        });
      },
    },
    {
      name: "S09 distribution POST /api/distributions/approve/",
      screen: "S09",
      budgetStatus: "approved",
      button: "تأكيد واعتماد التوزيع",
      url: /^\/api\/distributions\/approve\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: /معاينة واعتماد توزيع فرعية الاختبار/ }));
        await screen.findByRole("button", { name: "تأكيد واعتماد التوزيع" });
      },
    },
    {
      name: "S10 choice POST /api/entitlements/1/choice/",
      screen: "S10",
      button: "تأكيد التوجيه",
      url: /^\/api\/entitlements\/1\/choice\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "توجيه" }));
      },
    },
    {
      name: "S10 payment POST /api/payments/",
      screen: "S10",
      button: "تأكيد الدفع",
      url: /^\/api\/payments\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "دفع" }));
      },
    },
    {
      name: "S10 reverse POST /api/payments/7/reverse/",
      screen: "S10",
      button: "تأكيد العملية الموثقة",
      url: /^\/api\/payments\/7\/reverse\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "عكس دفعة" }));
        fireEvent.change(await screen.findByLabelText("السبب الإلزامي للتصحيح أو العكس"), {
          target: { value: "عكس دفعة مسددة" },
        });
      },
    },
    {
      name: "S11 loan POST /api/loans/",
      screen: "S11",
      button: "حفظ السلفة",
      url: /^\/api\/loans\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.change(screen.getByLabelText(/مبلغ السلفة/), {
          target: { value: "10.00" },
        });
      },
    },
    {
      name: "S11 repay POST /api/loans/2/repay/",
      screen: "S11",
      button: "تأكيد التسديد",
      url: /^\/api\/loans\/2\/repay\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "تسديد" }));
      },
    },
    {
      name: "S11 loan approve POST /api/loans/1/approve/",
      screen: "S11",
      button: "اعتماد",
      url: /^\/api\/loans\/1\/approve\/?$/,
      method: "POST",
    },
    {
      name: "S12 asset POST /api/assets/",
      screen: "S12",
      button: "حفظ الأصل",
      url: /^\/api\/assets\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.click(await screen.findByRole("button", { name: "إدخال أصل جديد" }));
        fireEvent.change(screen.getByLabelText(/اسم الأصل/), {
          target: { value: "أصل اختبار" },
        });
        fireEvent.change(screen.getByLabelText(/القيمة الأصلية/), {
          target: { value: "100.00" },
        });
      },
    },
    {
      name: "S12 asset approve POST /api/assets/1/approve/",
      screen: "S12",
      button: "اعتماد",
      url: /^\/api\/assets\/1\/approve\/?$/,
      method: "POST",
    },
    {
      name: "S13 zakat POST /api/zakat/",
      screen: "S13",
      button: "حساب الزكاة",
      url: /^\/api\/zakat\/?$/,
      method: "POST",
    },
    {
      name: "S13 zakat approve POST /api/zakat/approve/",
      screen: "S13",
      button: "اعتماد الزكاة",
      url: /^\/api\/zakat\/approve\/?$/,
      method: "POST",
    },
    {
      name: "S13 advance POST /api/zakat/advances/",
      screen: "S13",
      button: "تسجيل تسبيق زكاة",
      url: /^\/api\/zakat\/advances\/?$/,
      method: "POST",
      setup: () => {
        fireEvent.change(screen.getByLabelText(/مبلغ تسبيق الزكاة/), {
          target: { value: "10.00" },
        });
      },
    },
    {
      name: "S16 settings POST /api/settings/",
      screen: "S16",
      button: "إصدار جديد",
      url: /^\/api\/settings\/?$/,
      method: "POST",
    },
    {
      name: "S17 fiscal year POST /api/fiscal-years/",
      screen: "S17",
      button: "فتح سنة تجارية",
      url: /^\/api\/fiscal-years\/?$/,
      method: "POST",
    },
    {
      name: "S17 import POST /api/imports/",
      screen: "S17",
      button: "تنفيذ الاستيراد المتوازن",
      url: /^\/api\/imports\/?$/,
      method: "POST",
      setup: async () => {
        fireEvent.change(await screen.findByLabelText(/بيانات دفعة الترحيل/), {
          target: { value: "{}" },
        });
      },
    },
    {
      name: "S17 user POST /api/users/",
      screen: "S17",
      button: "إنشاء الحساب",
      url: /^\/api\/users\/?$/,
      method: "POST",
      setup: async () => {
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "ب. السنوات التجارية والاستيراد" })
          ).toHaveClass("active")
        );
        fireEvent.click(
          screen.getByRole("button", { name: "ج. حسابات شركاء الجهد" })
        );
      },
    },
  ];

  it.each(guardCases)(
    "submit buttons ignore double clicks and recover after failure: $name",
    async (testCase) => {
      let finishRequest: (response: Response) => void = () => undefined;
      const pending = new Promise<Response>((resolve) => {
        finishRequest = resolve;
      });
      const calls = installFetch(
        makeFixture(testCase.budgetStatus ?? "draft"),
        {
          url: testCase.url,
          method: testCase.method,
          promise: pending,
        },
        testCase.bypassPending
      );

      render(
        <App
          initialUser={testCase.user === undefined ? adminUser : testCase.user}
          initialToken={testCase.user === null ? null : "tok"}
          initialScreen={testCase.screen ?? "S02"}
        />
      );
      if (testCase.setup) await testCase.setup(calls);
      const button = await screen.findByRole("button", { name: testCase.button });
      document.querySelectorAll<HTMLInputElement>("[data-date-field]").forEach((input) => {
        fireEvent.change(input, { target: { value: "2026-06-15" } });
      });

      expect(button).not.toBeDisabled();
      fireEvent.click(button);
      expect(button).toBeDisabled();
      fireEvent.click(button);

      const targetCalls = calls.filter(
        (call) => testCase.method === call.method && testCase.url.test(call.url)
      );
      expect(targetCalls).toHaveLength(1);

      finishRequest(new Response(JSON.stringify({ detail: "فشل تجريبي" }), { status: 400 }));
      await waitFor(() => expect(button).toBeEnabled());
      expect(
        calls.filter(
          (call) => testCase.method === call.method && testCase.url.test(call.url)
        )
      ).toHaveLength(1);
    }
  );

  describe("A5 — الدخول والجلسة", () => {
    it("login empty submit shows a message under each field and sends nothing", async () => {
      const calls = installFetch(makeFixture("draft"));
      render(<App initialUser={null} initialToken={null} />);
      fireEvent.click(await screen.findByRole("button", { name: "دخول إلى النظام" }));
      expect(screen.getByText("أدخل اسم المستخدم.")).toBeInTheDocument();
      expect(screen.getByText("أدخل كلمة المرور.")).toBeInTheDocument();
      expect(screen.getByLabelText("اسم المستخدم")).toHaveAttribute("aria-invalid", "true");
      expect(
        calls.filter((c) => c.method === "POST" && c.url.includes("/api/auth/login/"))
      ).toHaveLength(0);
    });

    it("typing clears the login field message", async () => {
      installFetch(makeFixture("draft"));
      render(<App initialUser={null} initialToken={null} />);
      fireEvent.click(await screen.findByRole("button", { name: "دخول إلى النظام" }));
      fireEvent.change(screen.getByLabelText("اسم المستخدم"), { target: { value: "مدير" } });
      expect(screen.queryByText("أدخل اسم المستخدم.")).toBeNull();
      expect(screen.getByText("أدخل كلمة المرور.")).toBeInTheDocument();
    });
  });

  describe("A5 — أسباب التعطيل", () => {
    const reasonFor = (button: HTMLElement) => {
      const id = button.getAttribute("aria-describedby");
      return id ? (document.getElementById(id)?.textContent ?? "") : "";
    };

    const cases: {
      screen: ScreenKey;
      button: string;
      reason: RegExp;
      setup?: () => void;
      fixture?: (url: string) => unknown;
    }[] = [
      { screen: "S03", button: "حفظ الشركة", reason: /تاريخ الإنشاء/ },
      { screen: "S03", button: "حفظ تقسيم الحصص", reason: /تاريخ السريان/ },
      { screen: "S04", button: "تسجيل المشاركة", reason: /تاريخ البداية/ },
      { screen: "S04", button: "حفظ نسب الجهد (100%)", reason: /تاريخ السريان/ },
      { screen: "S05", button: "حفظ الإيداع وفتح نافذة التخصيص", reason: /مبلغ إيداع/ },
      {
        screen: "S05",
        button: "تنفيذ السحب المتوازن",
        reason: /تاريخ السحب/,
        setup: () => fireEvent.click(screen.getByRole("button", { name: "سحب رأسمالي" })),
      },
      {
        screen: "S05",
        button: "تنفيذ إعادة التخصيص",
        reason: /تاريخ إعادة التخصيص/,
        setup: () => fireEvent.click(screen.getByRole("button", { name: "إعادة تخصيص" })),
      },
      {
        screen: "S06",
        button: "ميزانية جديدة",
        reason: /اختر الفرعية والسنة التجارية أولاً/,
        fixture: (url) =>
          /\/api\/(companies|fiscal-years)\//.test(url) ? [] : makeFixture("draft")(url),
      },
      { screen: "S11", button: "حفظ السلفة", reason: /تاريخ السلفة/ },
      {
        screen: "S11",
        button: "تأكيد التسديد",
        reason: /تاريخ التسديد/,
        setup: async () => fireEvent.click(await screen.findByRole("button", { name: "تسديد" })),
      },
      {
        screen: "S10",
        button: "تأكيد الدفع",
        reason: /تاريخ الدفع/,
        setup: async () => fireEvent.click(await screen.findByRole("button", { name: "دفع" })),
      },
      {
        screen: "S12",
        button: "حفظ الأصل",
        reason: /تاريخ الشراء/,
        setup: async () => fireEvent.click(await screen.findByRole("button", { name: "إدخال أصل جديد" })),
      },
      { screen: "S13", button: "تسجيل تسبيق زكاة", reason: /تاريخ الدفع/ },
      { screen: "S16", button: "إصدار جديد", reason: /تاريخ السريان/ },
    ];

    it.each(cases)("$screen $button explains why it is disabled", async (testCase) => {
      installFetch(testCase.fixture ?? makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen={testCase.screen} />);
      await testCase.setup?.();
      const el = await screen.findByRole("button", { name: testCase.button });
      expect(el).toBeDisabled();
      expect(reasonFor(el)).toMatch(testCase.reason);
    });

    it("S03 puts the empty company name message under its field", async () => {
      installFetch(makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen="S03" />);
      fireEvent.change(document.getElementById("comp-founded") as HTMLInputElement, {
        target: { value: "2026-06-15" },
      });
      fireEvent.click(screen.getByRole("button", { name: "حفظ الشركة" }));
      const input = screen.getByLabelText("اسم الشركة");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input.closest(".form-field")).toHaveTextContent(
        "اسم الشركة مطلوب ولا يمكن أن يكون فارغاً."
      );
    });

    it("S04 puts the empty participant name message under its field", async () => {
      installFetch(makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen="S04" />);
      fireEvent.change(document.getElementById("part-start") as HTMLInputElement, {
        target: { value: "2026-06-15" },
      });
      fireEvent.click(screen.getByRole("button", { name: "تسجيل المشاركة" }));
      const input = screen.getByLabelText("الاسم الكامل");
      expect(input).toHaveAttribute("aria-invalid", "true");
      expect(input.closest(".form-field")).toHaveTextContent(
        "الاسم الكامل للمشارك مطلوب ولا يمكن أن يكون فارغاً."
      );
    });

    it("S17 puts the JSON message under the textarea and sends nothing", async () => {
      const calls = installFetch(makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen="S17" />);
      const box = await screen.findByLabelText(/بيانات دفعة الترحيل/);
      fireEvent.click(screen.getByRole("button", { name: "تنفيذ الاستيراد المتوازن" }));
      expect(box).toHaveAttribute("aria-invalid", "true");
      expect(box.closest(".form-field")).toHaveTextContent(/صيغة ملف JSON غير صالحة/);
      expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
    });

    it("S12 puts the asset life message under its field", async () => {
      installFetch(makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen="S12" />);
      fireEvent.click(await screen.findByRole("button", { name: "إدخال أصل جديد" }));
      const life = await screen.findByLabelText(/مدة الاهتلاك/);
      fireEvent.change(life, { target: { value: "-2.5" } });
      expect(life).toHaveAttribute("aria-invalid", "true");
      expect(life.closest(".form-field")).toHaveTextContent(
        "مدة الاهتلاك يجب أن تكون عدداً صحيحاً لا يقل عن سنة واحدة."
      );
    });

    it("S04 explains the 100% rule when the effort sum is off", async () => {
      installFetch(makeFixture("draft"));
      render(<App initialUser={adminUser} initialToken="tok" initialScreen="S04" />);
      fireEvent.change(await screen.findByLabelText(/نسبة الشريك من الجهد/), {
        target: { value: "50" },
      });
      const save = screen.getByRole("button", { name: "حفظ نسب الجهد (100%)" });
      expect(save).toBeDisabled();
      expect(reasonFor(save)).toMatch(/مجموع نسب الجهد/);
    });
  });
});

describe("A5 — M-10 الزكاة", () => {
  const renderZakat = (fixture: (url: string) => unknown) => {
    const calls: { url: string; method: string }[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      return new Response(JSON.stringify(fixture(url) ?? []), { status: 200 });
    });
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S13" />);
    return calls;
  };
  const base = (url: string) => {
    if (url.includes("/api/fiscal-years/")) return [{ id: 1, label: "2026" }];
    if (url === "/api/zakat/") return [];
    return [];
  };

  const zakatRow = (overrides: Record<string, unknown>) => ({
    id: 1,
    person_name: "شريك الجهد",
    fiscal_year: "2026",
    version: 1,
    status: "approved",
    own_funds: "100.00",
    non_zakat_share: "0.00",
    base: "100.00",
    due: "10.00",
    advances_share: "0.00",
    carried_in: "0.00",
    carried_out: "0.00",
    remaining: "10.00",
    ...overrides,
  });

  it("with no fiscal year both buttons are disabled and say so", async () => {
    const calls = renderZakat(() => []);
    const calc = await screen.findByRole("button", { name: "حساب الزكاة" });
    const approve = screen.getByRole("button", { name: "اعتماد الزكاة" });
    expect(calc).toBeDisabled();
    expect(approve).toBeDisabled();
    expect(
      document.getElementById(calc.getAttribute("aria-describedby") as string)?.textContent
    ).toMatch(/لا توجد سنة تجارية/);
    fireEvent.click(calc);
    fireEvent.click(approve);
    expect(calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("with a fiscal year but no calculations, approve stays disabled", async () => {
    renderZakat(base);
    const calc = await screen.findByRole("button", { name: "حساب الزكاة" });
    await waitFor(() => expect(calc).toBeEnabled());
    const approve = screen.getByRole("button", { name: "اعتماد الزكاة" });
    expect(approve).toBeDisabled();
    expect(
      document.getElementById(approve.getAttribute("aria-describedby") as string)?.textContent
    ).toMatch(/لا توجد حسابات زكاة لهذه السنة/);
  });

  it("rows for another year do not enable approve", async () => {
    renderZakat((url) => {
      if (url.includes("/api/fiscal-years/")) return [{ id: 1, label: "2026" }];
      if (url === "/api/zakat/") return [zakatRow({ fiscal_year: "2027" })];
      return [];
    });
    const approve = await screen.findByRole("button", { name: "اعتماد الزكاة" });
    await waitFor(() => expect(approve).toBeDisabled());
    expect(
      document.getElementById(approve.getAttribute("aria-describedby") as string)?.textContent
    ).toMatch(/لا توجد حسابات زكاة لهذه السنة/);
  });

  it("an incomplete draft blocks approve even beside an approved row", async () => {
    renderZakat((url) => {
      if (url.includes("/api/fiscal-years/")) return [{ id: 1, label: "2026" }];
      if (url === "/api/zakat/")
        return [
          zakatRow({ id: 1, person_name: "شريك معتمد" }),
          zakatRow({ id: 2, person_name: "شريك ناقص", status: "draft_incomplete" }),
        ];
      return [];
    });
    const approve = await screen.findByRole("button", { name: "اعتماد الزكاة" });
    await waitFor(() => expect(approve).toBeDisabled());
    expect(
      document.getElementById(approve.getAttribute("aria-describedby") as string)?.textContent
    ).toMatch(/مسودة غير مكتملة/);
  });
});

describe("Task 3 — dashboard consistency badge", () => {
  it("S02 consistency badge counts passed field", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("/api/dashboard/")) {
        return new Response(
          JSON.stringify({
            consistency_checks: Array.from({ length: 6 }, (_, index) => ({
              command: `check-${index + 1}`,
              title_ar: `فحص ${index + 1}`,
              passed: index < 4,
              message: "",
            })),
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S02" />);
    expect(await screen.findByText("4/6 سليمة")).toBeInTheDocument();
  });
});

describe("Task 5 — budget list refresh", () => {
  it("S06 list refreshes after budget submit", async () => {
    let budgetStatus = "draft";
    const budgetRow = () => ({
      id: 1,
      subsidiary_id: 1,
      subsidiary_name: "فرعية الاختبار",
      fiscal_year: "2026",
      version: 1,
      kind: "original",
      status: budgetStatus,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/budgets/" && !init?.method) {
          return new Response(JSON.stringify([budgetRow()]), { status: 200 });
        }
        if (/^\/api\/budgets\/1\/$/.test(url)) {
          return new Response(
            JSON.stringify({
              ...budgetRow(),
              needs_review: false,
              prev_result: "0.00",
              diff_ratio: null,
              lines: [
                {
                  code: "cash",
                  name_ar: "أصول نقدية",
                  amount: "10.00",
                  is_derived: false,
                },
              ],
              totals: {
                total_assets: "10.00",
                total_capital: "0.00",
                total_debts: "0.00",
                result_before_grants: "10.00",
                net_result: "10.00",
              },
            }),
            { status: 200 }
          );
        }
        if (/\/api\/budgets\/1\/submit\/$/.test(url)) {
          budgetStatus = "submitted";
          return new Response(JSON.stringify({}), { status: 201 });
        }
        if (url.includes("/api/dashboard/")) {
          return new Response(JSON.stringify({}), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S06" />);
    fireEvent.click(await screen.findByRole("button", { name: "فتح الميزانية" }));
    fireEvent.click(await screen.findByRole("button", { name: "تقديم للاعتماد" }));
    expect(
      await screen.findByText("تم تقديم الميزانية للاعتماد.")
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "العودة إلى قائمة الميزانيات" })
    );
    const table = await screen.findByRole("table");
    expect(within(table).getByText("مقدَّمة")).toBeInTheDocument();
    expect(within(table).queryByText("مسودة")).toBeNull();
  });
});

describe("Task 7 — zakat advance refresh", () => {
  it("S13 refreshes after advance", async () => {
    let advancesShare = "0.00";
    const zakatRow = () => ({
      id: 1,
      person_name: "شريك الجهد",
      fiscal_year: "2026",
      status: "approved",
      own_funds: "100.00",
      non_zakat_share: "0.00",
      base: "100.00",
      due: "10.00",
      advances_share: advancesShare,
      carried_in: "0.00",
      carried_out: "0.00",
      remaining: "10.00",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/zakat/advances/") && init?.method === "POST") {
          advancesShare = "10000.00";
          return new Response(JSON.stringify({}), { status: 201 });
        }
        if (url === "/api/zakat/" && !init?.method) {
          return new Response(JSON.stringify([zakatRow()]), { status: 200 });
        }
        if (url.includes("/api/fiscal-years/")) {
          return new Response(JSON.stringify([{ id: 1, label: "2026" }]), { status: 200 });
        }
        if (url.includes("/api/companies/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                name: "فرعية الاختبار",
                type: "subsidiary",
                founded_on: "2026-01-01",
                is_active: true,
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S13" />);
    fireEvent.change(await screen.findByLabelText(/مبلغ تسبيق الزكاة/), {
      target: { value: "10000.00" },
    });
    fireEvent.change(document.getElementById("z-adv-date") as HTMLInputElement, {
      target: { value: "2026-06-15" },
    });
    fireEvent.click(screen.getByRole("button", { name: "تسجيل تسبيق زكاة" }));
    expect(
      await screen.findByText("تم تسجيل تسبيق الزكاة وتحديث بند تسبيقات الزكاة.")
    ).toBeInTheDocument();

    const advanceCard = screen
      .getByText(/يُخصم: نصيب الشريك من تسبيقات الزكاة/)
      .closest(".card") as HTMLElement;
    expect(advanceCard).toHaveTextContent("10,000.00 د.ج");
  });
});

describe("Task 9 — allocated capital refresh", () => {
  it.each([
    { screen: "S05" as const, tab: "إعادة تخصيص", button: "تنفيذ إعادة التخصيص" },
  ])("allocated capital refreshes after reallocation: $screen", async ({ screen: initialScreen, tab, button }) => {
    let companyCalls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.includes("/api/companies/") && method === "GET") {
          companyCalls += 1;
          return new Response(
            JSON.stringify([
              {
                id: 1,
                name: "فرعية الاختبار",
                type: "subsidiary",
                sector: "تقنية",
                founded_on: "2026-01-01",
                is_active: true,
                allocated_capital: "100.00",
              },
              {
                id: 2,
                name: "فرعية المستفيد",
                type: "subsidiary",
                sector: "تقنية",
                founded_on: "2026-01-01",
                is_active: true,
                allocated_capital: "0.00",
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/capital/reallocate/") && method === "POST") {
          return new Response(JSON.stringify({}), { status: 201 });
        }
        if (url.includes("/api/capital/") && method === "GET") {
          return new Response(
            JSON.stringify({
              pool_balance: "100.00",
              allocated_balance: "100.00",
              unallocated_balance: "0.00",
              subsidiary_allocations: [],
              investor_balances: [],
              movements: [],
              allocation_movements: [],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/fiscal-years/")) {
          return new Response(JSON.stringify([{ id: 1, label: "2026" }]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );

    render(<App initialUser={adminUser} initialToken="tok" initialScreen={initialScreen} />);
    fireEvent.click(await screen.findByRole("button", { name: tab }));
    fireEvent.change(
      document.getElementById(initialScreen === "S05" ? "re-date" : "ic-re-date") as HTMLInputElement,
      { target: { value: "2026-06-15" } }
    );
    const save = await screen.findByRole("button", { name: button });
    const before = companyCalls;
    fireEvent.click(save);

    await waitFor(() =>
      expect(companyCalls).toBeGreaterThan(before)
    );
  });
});

describe("Task 10 — first loan selection", () => {
  it("S11 selects first created loan for repayment", async () => {
    let loans: any[] = [];
    const postUrls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        if (url.includes("/repay/") && method === "POST") {
          postUrls.push(url);
          return new Response(JSON.stringify({}), { status: 201 });
        }
        if (url === "/api/loans/" && method === "POST") {
          postUrls.push(url);
          const created = {
            id: 7,
            lender_id: 1,
            borrower_id: 2,
            amount: "100.00",
            loan_date: "2026-03-01",
            reason: "تشغيلي",
            status: "active",
            remaining: "100.00",
          };
          loans = [created];
          return new Response(JSON.stringify(created), { status: 201 });
        }
        if (url.includes("/api/loans/") && method === "GET") {
          return new Response(JSON.stringify(loans), { status: 200 });
        }
        if (url.includes("/api/companies/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                name: "فرعية الممول",
                type: "subsidiary",
                founded_on: "2026-01-01",
                is_active: true,
              },
              {
                id: 2,
                name: "فرعية المستفيد",
                type: "subsidiary",
                founded_on: "2026-01-01",
                is_active: true,
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/fiscal-years/")) {
          return new Response(JSON.stringify([{ id: 1, label: "2026" }]), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S11" />);
    fireEvent.change(await screen.findByLabelText(/مبلغ السلفة/), {
      target: { value: "100.00" },
    });
    fireEvent.change(document.getElementById("loan-date") as HTMLInputElement, {
      target: { value: "2026-03-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "حفظ السلفة" }));
    expect(await screen.findByText("تم تسجيل السلفة بنجاح.")).toBeInTheDocument();

    fireEvent.click(await screen.findByRole("button", { name: "تسديد" }));
    fireEvent.change(await screen.findByLabelText(/مبلغ التسديد/), {
      target: { value: "10.00" },
    });
    fireEvent.change(document.getElementById("modal-repay-date") as HTMLInputElement, {
      target: { value: "2026-06-01" },
    });
    fireEvent.click(screen.getByRole("button", { name: "تأكيد التسديد" }));
    expect(await screen.findByText("تم تسجيل تسديد السلفة بنجاح.")).toBeInTheDocument();
    expect(postUrls).toContain("/api/loans/7/repay/");
  });
});

describe("Task 11 — audit pagination", () => {
  it("S15 next disabled after text search", async () => {
    const logs = Array.from({ length: 30 }, (_, index) => ({
      id: index + 1,
      at: "2026-03-01T10:00:00Z",
      actor: index === 0 ? "مدير" : `مستخدم-${index}`,
      action: "تحديث",
      object_type: "budget",
      object_id: index + 1,
      reason: index === 0 ? "سبب فريد للبحث" : `سبب ${index}`,
      decision_ref: "",
      effective_on: "2026-03-01",
    }));

    const AuditHarness: React.FC = () => {
      const [search, setSearch] = React.useState("");
      const [objectType, setObjectType] = React.useState("");
      const [page, setPage] = React.useState(1);
      return (
        <AuditLogScreen
          auditFilterSearch={search}
          setAuditFilterSearch={setSearch}
          auditFilterObject={objectType}
          setAuditFilterObject={setObjectType}
          auditLogs={logs}
          selectedAuditDiff={null}
          setSelectedAuditDiff={() => {}}
          auditPage={page}
          setAuditPage={setPage}
        />
      );
    };

    render(<AuditHarness />);
    expect(screen.getByRole("button", { name: "التالي" })).toBeEnabled();
    fireEvent.change(
      screen.getByLabelText("بحث في سجل التدقيق (الفاعل / العملية / السبب)"),
      { target: { value: "سبب فريد للبحث" } }
    );
    expect(screen.getByRole("button", { name: "التالي" })).toBeDisabled();
    expect(screen.getByText("صفحة 1")).toBeInTheDocument();
  });
});

describe("Task 14 — budget create ids", () => {
  it("S06 rejects zero ids before create", async () => {
    const postCalls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "POST") postCalls.push(url);
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );

    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S06" />);
    const create = await screen.findByRole("button", { name: "ميزانية جديدة" });
    expect(create).toBeDisabled();
    expect(
      screen.getByText("اختر الفرعية والسنة التجارية أولاً")
    ).toBeInTheDocument();
    fireEvent.click(create);
    expect(postCalls).toEqual([]);
  });
});

describe("Task 12 — session expiry listener", () => {
  it("auth expired handler runs once on a real 401", async () => {
    const storage = {
      getItem: vi.fn(() => "tok"),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    };
    vi.stubGlobal("localStorage", storage);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).includes("/api/reports/dashboard/")) {
        return new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const { unmount } = render(
      <App initialUser={adminUser} initialToken="tok" initialScreen="S02" />
    );

    const registrations = addSpy.mock.calls.filter(
      ([type]) => type === "kds-auth-expired"
    );
    expect(registrations).toHaveLength(1);

    await expect(
      apiFetch("/api/reports/dashboard/", {}, "tok")
    ).rejects.toThrow("انتهت صلاحية الجلسة، يرجى تسجيل الدخول مجدداً.");

    // D3: the page stays mounted and a sign-in dialog is shown above it.
    await screen.findByRole("heading", { name: "انتهت جلسة العمل" });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    // C1: no token is written to localStorage; the refresh token stays in an
    // httpOnly cookie, so expiry only clears the in-memory session.
    expect(storage.setItem).not.toHaveBeenCalled();
    expect(storage.removeItem).not.toHaveBeenCalled();

    unmount();
    expect(
      removeSpy.mock.calls.filter(([type]) => type === "kds-auth-expired")
    ).toHaveLength(1);
    vi.unstubAllGlobals();
  });
});

describe("Task 18 — technical keys are Arabic in S15 and S16", () => {
  const auditLogs = [
    {
      id: 1,
      at: "2026-03-01T10:00:00Z",
      actor: "مدير",
      action: "capital profit reinvest",
      object_type: "CapitalOperation",
      object_id: "7",
      reason: "إعادة ضخ ناتجة عن استحقاق",
      decision_ref: "قرار-1",
      effective_on: "2026-03-01",
    },
    {
      id: 2,
      at: "2026-03-02T10:00:00Z",
      actor: "شريك",
      action: "record_payment",
      object_type: "Payment",
      object_id: "9",
      reason: "تسديد مستحق",
      decision_ref: "",
      effective_on: "2026-03-02",
    },
  ];

  const AuditHarness: React.FC = () => {
    const [search, setSearch] = React.useState("");
    const [objectType, setObjectType] = React.useState("");
    const [page, setPage] = React.useState(1);
    return (
      <AuditLogScreen
        auditFilterSearch={search}
        setAuditFilterSearch={setSearch}
        auditFilterObject={objectType}
        setAuditFilterObject={setObjectType}
        auditLogs={auditLogs}
        selectedAuditDiff={null}
        setSelectedAuditDiff={() => {}}
        auditPage={page}
        setAuditPage={setPage}
      />
    );
  };

  it("S15 displays Arabic labels and searches both Arabic and raw keys", () => {
    render(<AuditHarness />);

    expect(screen.queryByText("capital profit reinvest")).not.toBeInTheDocument();
    expect(screen.getByText("إعادة ضخ أرباح رأس المال")).toBeInTheDocument();
    expect(screen.queryByText("CapitalOperation")).not.toBeInTheDocument();
    expect(screen.getAllByText(/عملية رأس المال/).length).toBeGreaterThan(0);

    const search = screen.getByLabelText(
      "بحث في سجل التدقيق (الفاعل / العملية / السبب)"
    );
    fireEvent.change(search, { target: { value: "أرباح" } });
    expect(screen.getByText("إعادة ضخ أرباح رأس المال")).toBeInTheDocument();
    expect(screen.queryByText("تسجيل دفعة")).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: "capital profit reinvest" } });
    expect(screen.getByText("إعادة ضخ أرباح رأس المال")).toBeInTheDocument();
    expect(screen.queryByText("capital profit reinvest")).not.toBeInTheDocument();
  });

  it("S15 object filter shows Arabic options but keeps raw values", () => {
    render(<AuditHarness />);
    const select = screen.getByLabelText("فلتر نوع الكائن");
    const option = screen.getByRole("option", { name: "عملية رأس المال" }) as HTMLOptionElement;
    expect(option.value).toBe("CapitalOperation");

    fireEvent.change(select, { target: { value: "CapitalOperation" } });
    expect(screen.getByText("إعادة ضخ أرباح رأس المال")).toBeInTheDocument();
    expect(screen.queryByText("تسجيل دفعة")).not.toBeInTheDocument();
  });

  const settings = [
    {
      id: 1,
      key: "zakat_rate",
      value: "0.025",
      version: 2,
      effective_from: "2026-01-01",
    },
    {
      id: 2,
      key: "withdraw_deadline",
      value: { month: 8, day: 1 },
      version: 1,
      effective_from: "2026-01-01",
    },
    {
      id: 3,
      key: "unknown_rule",
      value: "x",
      version: 1,
      effective_from: "2026-01-01",
    },
  ];
  const settingsSnapshot = JSON.parse(JSON.stringify(settings));
  const guard = {
    isBusy: () => false,
    run: async (_key: string, task: () => Promise<void>) => {
      await task();
    },
  };

  it("S16 displays Arabic rule keys and formatted values without mutating rows", () => {
    render(
      <AdminSettingsScreen
        guard={guard}
        token="tok"
        settingsList={settings}
        setSettingsList={() => {}}
        ruleKey="zakat_rate"
        setRuleKey={() => {}}
        ruleVal=""
        setRuleVal={() => {}}
        ruleDate="2026-01-01"
        setRuleDate={() => {}}
        clearMessages={() => {}}
        setSuccessMsg={() => {}}
        setErrorMsg={() => {}}
      />
    );

    expect(screen.queryByText("zakat_rate")).not.toBeInTheDocument();
    expect(screen.queryByText("withdraw_deadline")).not.toBeInTheDocument();
    expect(screen.getAllByText("نسبة الزكاة الشرعية").length).toBeGreaterThan(0);
    expect(screen.getByText("2.50%")).toBeInTheDocument();
    expect(screen.queryByText('{"month":8,"day":1}')).not.toBeInTheDocument();
    expect(screen.getByText("1 أوت")).toBeInTheDocument();
    expect(screen.getByText("إعداد غير معروف")).toBeInTheDocument();
    expect(settings).toEqual(settingsSnapshot);
  });

  it("S16 submits the raw rule key and the typed value", async () => {
    const bodies: any[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "POST" && url.includes("/api/settings/")) {
          bodies.push(JSON.parse(String(init.body)));
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );

    const SettingsHarness: React.FC = () => {
      const [ruleKey, setRuleKey] = React.useState("zakat_rate");
      const [ruleVal, setRuleVal] = React.useState("");
      return (
        <AdminSettingsScreen
          guard={guard}
          token="tok"
          settingsList={[]}
          setSettingsList={() => {}}
          ruleKey={ruleKey}
          setRuleKey={setRuleKey}
          ruleVal={ruleVal}
          setRuleVal={setRuleVal}
          ruleDate="2026-01-01"
          setRuleDate={() => {}}
          clearMessages={() => {}}
          setSuccessMsg={() => {}}
          setErrorMsg={() => {}}
        />
      );
    };

    render(<SettingsHarness />);
    const option = screen.getByRole("option", { name: "نصاب الزكاة للسنة" }) as HTMLOptionElement;
    expect(option.value).toBe("nisab");
    fireEvent.change(screen.getByLabelText("الإعداد"), { target: { value: "nisab" } });
    fireEvent.change(screen.getByLabelText("القيمة الجديدة"), {
      target: { value: "600000.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "إصدار جديد" }));

    await waitFor(() =>
      expect(bodies).toEqual([
        { key: "nisab", value: "600000.00", effective_from: "2026-01-01" },
      ])
    );
  });

  it("S15 maps persisted capital operation actions", () => {
    const capitalActions: Array<[string, string]> = [
      ["capital_initial", "رأس مال أصلي"],
      ["capital_addition", "إضافة رأسمالية"],
      ["capital_withdrawal", "سحب رأس مال"],
      ["capital_reduction", "تخفيض رأس مال"],
      ["capital_loss_reduction", "تخفيض رأس مال بسبب خسارة"],
      ["capital_profit_reinvest", "إعادة ضخ أرباح"],
      ["capital_allocation", "تخصيص رأس مال"],
      ["capital_reallocation", "إعادة تخصيص رأس مال"],
      ["capital_opening_balance", "رصيد افتتاحي"],
    ];
    const logs = capitalActions.map(([action], index) => ({
      id: index + 1,
      at: "2026-03-01T10:00:00Z",
      actor: "مدير",
      action,
      object_type: "CapitalOperation",
      object_id: String(index + 1),
      reason: "حركة رأسمالية",
      decision_ref: "",
      effective_on: "2026-03-01",
    }));
    logs.push({
      id: 99,
      at: "2026-03-01T10:00:00Z",
      actor: "مدير",
      action: "update_budget_line",
      object_type: "BudgetLineEdit",
      object_id: "99",
      reason: "تعديل بند ميزانية",
      decision_ref: "",
      effective_on: "2026-03-01",
    });

    const CapitalHarness: React.FC = () => {
      const [search, setSearch] = React.useState("");
      const [objectType, setObjectType] = React.useState("");
      const [page, setPage] = React.useState(1);
      return (
        <AuditLogScreen
          auditFilterSearch={search}
          setAuditFilterSearch={setSearch}
          auditFilterObject={objectType}
          setAuditFilterObject={setObjectType}
          auditLogs={logs}
          selectedAuditDiff={null}
          setSelectedAuditDiff={() => {}}
          auditPage={page}
          setAuditPage={setPage}
        />
      );
    };

    render(<CapitalHarness />);
    for (const [, label] of capitalActions) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByText("تعديل بند ميزانية").length).toBeGreaterThan(0);
    expect(screen.getAllByText("سجل تعديل بند ميزانية").length).toBeGreaterThan(0);
    expect(screen.queryByText("عملية غير معرفة")).not.toBeInTheDocument();
    expect(screen.queryByText("كائن غير معروف")).not.toBeInTheDocument();
  });

  it("S16 maps documented rule keys", () => {
    const documentedSettings = [
      {
        id: 11,
        key: "asset_categories",
        value: ["تجارة"],
        version: 1,
        effective_from: "2026-01-01",
      },
      {
        id: 12,
        key: "reconciliation_threshold",
        value: "0.5",
        version: 1,
        effective_from: "2026-01-01",
      },
    ];

    render(
      <AdminSettingsScreen
        guard={guard}
        token="tok"
        settingsList={documentedSettings}
        setSettingsList={() => {}}
        ruleKey="nisab"
        setRuleKey={() => {}}
        ruleVal=""
        setRuleVal={() => {}}
        ruleDate="2026-01-01"
        setRuleDate={() => {}}
        clearMessages={() => {}}
        setSuccessMsg={() => {}}
        setErrorMsg={() => {}}
      />
    );

    expect(screen.getAllByText("تصنيفات الأصول").length).toBeGreaterThan(0);
    expect(screen.getAllByText("حد تنبيه مطابقة النتيجة").length).toBeGreaterThan(0);
    expect(screen.queryByText("إعداد غير معروف")).not.toBeInTheDocument();
  });
});

describe("Task 20 — login username is LTR", () => {
  it("login username is LTR", () => {
    render(<App />);
    expect(screen.getByLabelText("اسم المستخدم")).toHaveAttribute("dir", "ltr");
    expect(screen.getByLabelText("كلمة المرور")).not.toHaveAttribute("dir", "ltr");
  });
});

describe("Task 13 — form dates and decision refs follow the selected fiscal year", () => {
  const fiscalYears = [
    { id: 1, label: "2026" },
    { id: 2, label: "2027" },
    { id: 3, label: "2028" },
  ];

  const installFiscalFetch = () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/fiscal-years/")) {
        return new Response(JSON.stringify(fiscalYears), { status: 200 });
      }
      if (url.includes("/api/companies/")) {
        return new Response(
          JSON.stringify([
            {
              id: 1,
              name: "فرعية الاختبار",
              type: "subsidiary",
              sector: "تقنية",
              founded_on: "2026-01-01",
              is_active: true,
            },
          ]),
          { status: 200 }
        );
      }
    if (url.includes("/api/capital/")) {
        return new Response(
          JSON.stringify({
            pool_balance: "100.00",
            allocated_balance: "0.00",
            unallocated_balance: "100.00",
            subsidiary_allocations: [],
            investor_balances: [],
            movements: [],
            allocation_movements: [],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
  };

  const selectYear = (year: string) => {
    fireEvent.change(screen.getByLabelText("السنة التجارية:"), { target: { value: year } });
  };

  it("capital date stays empty while its ref follows the selected fiscal year", async () => {
    installFiscalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);

    const capDate = await screen.findByLabelText("تاريخ الإيداع في الأم");
    const capRef = () => document.getElementById("cap-ref") as HTMLInputElement;
    await waitFor(() => {
      expect(capDate).toHaveValue("");
      expect(capRef().value).toBe("قرار-رأس-مال-2026");
    });

    selectYear("2027");
    await waitFor(() => expect(capRef().value).toBe("قرار-رأس-مال-2027"));
    expect(capDate).toHaveValue("");
  });

  it("keeps manually written amount, date, and ref when the fiscal year changes", async () => {
    installFiscalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);

    const amount = await screen.findByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/);
    const capDate = screen.getByLabelText("تاريخ الإيداع في الأم");
    const capRef = () => document.getElementById("cap-ref") as HTMLInputElement;
    await waitFor(() => expect(capDate).toHaveValue(""));

    selectYear("2027");
    await waitFor(() =>
      expect((document.getElementById("cap-ref") as HTMLInputElement).value).toBe(
        "قرار-رأس-مال-2027"
      )
    );
    fireEvent.change(amount, { target: { value: "123456.78" } });
    fireEvent.change(capDate, { target: { value: "2027-05-09" } });
    fireEvent.change(capRef(), { target: { value: "قرار-يدوي-special" } });

    selectYear("2028");
    await waitFor(() =>
      expect(screen.getByLabelText("السنة التجارية:")).toHaveValue("2028")
    );
    expect((amount as HTMLInputElement).value).toBe("123456.78");
    expect(capDate).toHaveValue("2027/05/09");
    expect(capRef().value).toBe("قرار-يدوي-special");
  });

  it("company split date stays empty while its ref follows the selected fiscal year", async () => {
    installFiscalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S03" />);

    const splitDate = await screen.findByLabelText("تاريخ السريان");
    const splitRef = () => document.getElementById("split-ref") as HTMLInputElement;
    await waitFor(() => {
      expect(splitDate).toHaveValue("");
      expect(splitRef().value).toBe("قرار-تقسيم-2026");
    });

    selectYear("2027");
    await waitFor(() => expect(splitRef().value).toBe("قرار-تقسيم-2027"));
    expect(splitDate).toHaveValue("");
  });
});

describe("Item B — switching capital operation resets only the active form", () => {
  const installCapitalFetch = () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/fiscal-years/")) {
          return new Response(JSON.stringify([{ id: 1, label: "2026" }]), { status: 200 });
        }
        if (url.includes("/api/participants/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                person_id: 1,
                full_name: "مستثمر أ",
                kind: "money_only",
                started_on: "2026-01-01",
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/companies/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                name: "فرعية الاختبار",
                type: "subsidiary",
                sector: "تقنية",
                founded_on: "2026-01-01",
                is_active: true,
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/capital/add/") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              participation_id: 1,
              participant_name: "مستثمر أ",
              unallocated_balance: "100.00",
              capital_movement_id: 10,
            }),
            { status: 201 }
          );
        }
    if (url.includes("/api/capital/")) {
          return new Response(
            JSON.stringify({
              pool_balance: "100.00",
              allocated_balance: "0.00",
              unallocated_balance: "100.00",
              subsidiary_allocations: [],
              investor_balances: [],
              movements: [],
              allocation_movements: [],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );
  };

  it("clears the amount and restores date and ref defaults on each operation switch", async () => {
    installCapitalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);

    const amount = (await screen.findByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/)) as HTMLInputElement;
    const capDate = screen.getByLabelText("تاريخ الإيداع في الأم");
    const capRef = () => document.getElementById("cap-ref") as HTMLInputElement;
    await waitFor(() => expect(capDate).toHaveValue(""));

    fireEvent.change(amount, { target: { value: "150.75" } });
    fireEvent.change(capDate, { target: { value: "2026-05-05" } });
    fireEvent.change(capRef(), { target: { value: "قرار-يدوي" } });

    fireEvent.click(screen.getByRole("button", { name: "سحب رأسمالي" }));
    expect((screen.getByLabelText(/مبلغ السحب/) as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText("تاريخ السريان (يوم السحب لا يُحسب)")).toHaveValue(
      ""
    );
    expect(
      (document.getElementById("w-ref") as HTMLInputElement).value
    ).toBe("قرار-رأس-مال-2026");

    fireEvent.click(screen.getByRole("button", { name: "إضافة رأس مال" }));
    fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
      target: { value: "250.00" },
    });
    fireEvent.click(screen.getByRole("button", { name: "إعادة تخصيص" }));
    expect((screen.getByLabelText(/مبلغ إعادة التخصيص/) as HTMLInputElement).value).toBe("");
    expect(screen.getByLabelText("تاريخ السريان")).toHaveValue("");
    expect((document.getElementById("re-ref") as HTMLInputElement).value).toBe(
      "قرار-تخصيص-2026"
    );
  });

  it("keeps typed values when navigating away from the capital screen and back", async () => {
    installCapitalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);

    const amount = (await screen.findByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/)) as HTMLInputElement;
    const capDate = screen.getByLabelText("تاريخ الإيداع في الأم");
    await waitFor(() => expect(capDate).toHaveValue(""));
    fireEvent.change(amount, { target: { value: "321.00" } });
    fireEvent.change(capDate, { target: { value: "2026-09-09" } });

    fireEvent.click(screen.getByRole("button", { name: "الهيكل والشركاء" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "الشركات" })).toBeInTheDocument()
    );
    fireEvent.click(screen.getByRole("button", { name: "رأس المال" }));
    await waitFor(() =>
      expect(
        screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/)
      ).toBeInTheDocument()
    );

    expect((screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/) as HTMLInputElement).value).toBe(
      "321.00"
    );
    expect(screen.getByLabelText("تاريخ الإيداع في الأم")).toHaveValue("2026/09/09");
  });

  it("does not alter the allocation modal when switching the operation", async () => {
    installCapitalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);

    await waitFor(() => expect(screen.getByLabelText("تاريخ الإيداع في الأم")).toHaveValue(""));
    fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
      target: { value: "100.00" },
    });
    fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
      target: { value: "2026-02-02" },
    });
    fireEvent.click(screen.getByRole("button", { name: "حفظ الإيداع وفتح نافذة التخصيص" }));
    const modalDate = await screen.findByLabelText(/تاريخ التخصيص/);
    const modalRef = () => document.getElementById("alloc-modal-ref") as HTMLInputElement;
    fireEvent.change(modalDate, { target: { value: "2026-07-07" } });
    fireEvent.change(modalRef(), { target: { value: "قرار-خاص" } });

    fireEvent.click(screen.getByRole("button", { name: "سحب رأسمالي" }));

    expect(modalDate).toHaveValue("2026/07/07");
    expect(modalRef().value).toBe("قرار-خاص");
  });

  it("sends the ISO date to the API although the field shows day/month/year", async () => {
    installCapitalFetch();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);

    await waitFor(() => expect(screen.getByLabelText("تاريخ الإيداع في الأم")).toHaveValue(""));
    fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
      target: { value: "100.00" },
    });
    const dateInput = document.getElementById("cap-date") as HTMLInputElement;
    fireEvent.change(dateInput, { target: { value: "02/03/2026" } });
    expect(dateInput.value).toBe("2026/03/02");

    const save = screen.getByRole("button", { name: "حفظ الإيداع وفتح نافذة التخصيص" });
    await waitFor(() => expect(save).toBeEnabled());
    fireEvent.click(save);

    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        "/api/capital/add/",
        expect.objectContaining({
          body: expect.stringContaining('"effective_on":"2026-03-02"'),
        })
      )
    );
  });
});

describe("Task 22 — empty dates, current fiscal year, and date-driven refs", () => {
  const fiscalYears = [
    { id: 1, label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
    { id: 2, label: "2027", start_date: "2027-01-01", end_date: "2027-12-31" },
    { id: 3, label: "2028", start_date: "2028-01-01", end_date: "2028-12-31" },
  ];

  const companies = [
    { id: 1, name: "فرعية أولى", type: "subsidiary", founded_on: "2026-01-01", is_active: true },
    { id: 2, name: "فرعية ثانية", type: "subsidiary", founded_on: "2026-01-01", is_active: true },
  ];
  const participants = [
    {
      id: 1,
      person_id: 1,
      full_name: "مستثمر أ",
      kind: "effort_and_money",
      started_on: "2026-01-01",
    },
  ];

  const install = (years: unknown[] = fiscalYears) => {
    const posts: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (init?.method === "POST") posts.push(url);
        if (url.includes("/api/fiscal-years/")) return new Response(JSON.stringify(years), { status: 200 });
        if (url.includes("/api/companies/")) return new Response(JSON.stringify(companies), { status: 200 });
        if (url.includes("/api/participants/")) return new Response(JSON.stringify(participants), { status: 200 });
        if (url.includes("/api/loans/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                lender_name: "فرعية أولى",
                borrower_name: "فرعية ثانية",
                loan_date: "2026-03-01",
                amount: "100.00",
                remaining: "100.00",
                reason: "تشغيلي",
                status: "active",
                payments: [],
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/entitlements/")) {
          return new Response(
            JSON.stringify([
              {
                id: 1,
                participant_name: "مستثمر أ",
                fiscal_year: "2026",
                remaining: "100.00",
                payments: [],
              },
            ]),
            { status: 200 }
          );
        }
        if (url.includes("/api/capital/add/") && init?.method === "POST") {
          return new Response(
            JSON.stringify({
              participation_id: 1,
              participant_name: "مستثمر أ",
              unallocated_balance: "100.00",
              capital_movement_id: 10,
            }),
            { status: 201 }
          );
        }
    if (url.includes("/api/capital/")) {
          return new Response(
            JSON.stringify({
              pool_balance: "100.00",
              allocated_balance: "0.00",
              unallocated_balance: "100.00",
              subsidiary_allocations: [],
              investor_balances: [],
              movements: [],
              allocation_movements: [],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }
    );
    return posts;
  };

  const selectYear = (year: string) => {
    fireEvent.change(screen.getByLabelText("السنة التجارية:"), { target: { value: year } });
  };

  const inputValue = (id: string) => (document.getElementById(id) as HTMLInputElement).value;

  it("selects the fiscal year containing today", () => {
    expect(
      currentFiscalYearLabel(
        [
          { label: "2025", start_date: "2025-01-01", end_date: "2025-12-31" },
          { label: "2026", start_date: "2026-01-01", end_date: "2026-12-31" },
        ],
        "2026-11-29"
      )
    ).toBe("2026");
  });

  it("leaves the year unselected when today's fiscal year is absent", () => {
    expect(
      currentFiscalYearLabel(
        [
          { label: "2025", start_date: "2025-01-01", end_date: "2025-12-31" },
          { label: "2027", start_date: "2027-01-01", end_date: "2027-12-31" },
        ],
        "2026-11-29"
      )
    ).toBe("");
  });

  it("reads the decision-ref year from the typed date", () => {
    expect(yearFromDate("2027-05-06")).toBe("2027");
    expect(yearFromDate("")).toBe("");
  });

  const emptyDateCases: {
    screen: ScreenKey;
    ids: string[];
    tab?: string;
  }[] = [
    { screen: "S03", ids: ["comp-founded", "split-date"] },
    { screen: "S04", ids: ["part-start", "reb-date"] },
    { screen: "S05", ids: ["cap-date"] },
    { screen: "S05", ids: ["w-date"], tab: "سحب رأسمالي" },
    { screen: "S05", ids: ["re-date"], tab: "إعادة تخصيص" },
    { screen: "S11", ids: ["loan-date"] },
    { screen: "S11", ids: ["modal-repay-date"], tab: "تسديد" },
    { screen: "S12", ids: ["asset-date"], tab: "إدخال أصل جديد" },
    { screen: "S13", ids: ["z-adv-date"] },
    { screen: "S16", ids: ["rule-date"] },
  ];

  it.each(emptyDateCases)("$screen $tab date fields start empty", async ({ screen: initialScreen, ids, tab }) => {
    install();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen={initialScreen} />);
    if (tab) fireEvent.click(await screen.findByRole("button", { name: tab }));
    await waitFor(() => expect(document.getElementById(ids[0])).not.toBeNull());
    ids.forEach((id) => expect(inputValue(id)).toBe(""));
  });

  it("makes the decision ref follow the typed date year unless edited by hand", async () => {
    install();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    await waitFor(() => expect(inputValue("cap-date")).toBe(""));

    fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
      target: { value: "2027-05-06" },
    });
    expect(inputValue("cap-ref")).toBe("قرار-رأس-مال-2027");

    fireEvent.change(document.getElementById("cap-ref") as HTMLInputElement, {
      target: { value: "قرار-يدوي" },
    });
    fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
      target: { value: "2028-01-01" },
    });
    expect(inputValue("cap-ref")).toBe("قرار-يدوي");
  });

  it("keeps typed date and ref when the fiscal year changes, and follows the new year while the date is empty", async () => {
    install();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    await waitFor(() => expect(screen.getByLabelText("السنة التجارية:")).toHaveValue("2026"));
    await waitFor(() => expect(inputValue("cap-ref")).toBe("قرار-رأس-مال-2026"));

    selectYear("2027");
    expect(inputValue("cap-ref")).toBe("قرار-رأس-مال-2027");

    fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
      target: { value: "2026-03-03" },
    });
    expect(inputValue("cap-ref")).toBe("قرار-رأس-مال-2026");

    selectYear("2028");
    expect(inputValue("cap-date")).toBe("2026/03/03");
    expect(inputValue("cap-ref")).toBe("قرار-رأس-مال-2026");
  });

  it("opens with no selected year and creates none when no fiscal year exists", async () => {
    const posts = install([]);
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    await waitFor(() =>
      expect(screen.getByLabelText("السنة التجارية:")).toHaveValue("")
    );
    expect(screen.getByText("لا توجد سنة تجارية")).toBeInTheDocument();
    expect(posts.filter((url) => url.includes("/api/fiscal-years/"))).toHaveLength(0);
    expect(inputValue("cap-date")).toBe("");
  });

  it("opens with no selected year when the current year is absent", async () => {
    install([
      { id: 1, label: "2025", start_date: "2025-01-01", end_date: "2025-12-31" },
      { id: 2, label: "2027", start_date: "2027-01-01", end_date: "2027-12-31" },
    ]);
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    await waitFor(() => expect(screen.getByLabelText("السنة التجارية:")).toHaveValue(""));
    expect(
      screen.getByRole("option", { name: "2027", hidden: true })
    ).toBeInTheDocument();
    expect(inputValue("cap-date")).toBe("");
  });

  const gatedCases: {
    screen: ScreenKey;
    button: string;
    dateId: string;
    tab?: string;
    setup?: () => void;
  }[] = [
    { screen: "S03", button: "حفظ الشركة", dateId: "comp-founded", setup: () => {
      fireEvent.change(screen.getByLabelText("اسم الشركة"), { target: { value: "شركة جديدة" } });
    } },
    { screen: "S03", button: "حفظ تقسيم الحصص", dateId: "split-date" },
    { screen: "S04", button: "تسجيل المشاركة", dateId: "part-start", setup: () => {
      fireEvent.change(screen.getByLabelText("الاسم الكامل"), { target: { value: "مشارك جديد" } });
    } },
    { screen: "S04", button: "حفظ نسب الجهد (100%)", dateId: "reb-date" },
    { screen: "S05", button: "حفظ الإيداع وفتح نافذة التخصيص", dateId: "cap-date", setup: () => {
      fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
        target: { value: "100.00" },
      });
    } },
    { screen: "S05", button: "تنفيذ السحب المتوازن", dateId: "w-date", tab: "سحب رأسمالي", setup: () => {
      fireEvent.change(screen.getByLabelText(/مبلغ السحب/), { target: { value: "10.00" } });
    } },
    { screen: "S05", button: "تنفيذ إعادة التخصيص", dateId: "re-date", tab: "إعادة تخصيص", setup: () => {
      fireEvent.change(screen.getByLabelText(/مبلغ إعادة التخصيص/), { target: { value: "10.00" } });
    } },
    { screen: "S10", button: "تأكيد الدفع", dateId: "modal-pay-date", tab: "دفع" },
    { screen: "S11", button: "حفظ السلفة", dateId: "loan-date", setup: () => {
      fireEvent.change(screen.getByLabelText(/مبلغ السلفة/), { target: { value: "10.00" } });
    } },
    { screen: "S11", button: "تأكيد التسديد", dateId: "modal-repay-date", tab: "تسديد" },
    { screen: "S12", button: "حفظ الأصل", dateId: "asset-date", tab: "إدخال أصل جديد", setup: () => {
      fireEvent.change(screen.getByLabelText(/اسم الأصل/), { target: { value: "أصل اختبار" } });
      fireEvent.change(screen.getByLabelText(/القيمة الأصلية/), { target: { value: "100.00" } });
    } },
    { screen: "S13", button: "تسجيل تسبيق زكاة", dateId: "z-adv-date", setup: () => {
      fireEvent.change(screen.getByLabelText(/مبلغ تسبيق الزكاة/), { target: { value: "10.00" } });
    } },
    { screen: "S16", button: "إصدار جديد", dateId: "rule-date" },
  ];

  it.each(gatedCases)("$screen blocks $button until $dateId is written", async ({ screen: initialScreen, button, dateId, tab, setup }) => {
    install();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen={initialScreen} />);
    if (tab) fireEvent.click(await screen.findByRole("button", { name: tab }));
    const save = await screen.findByRole("button", { name: button });
    setup?.();
    expect(save).toBeDisabled();
    fireEvent.change(document.getElementById(dateId) as HTMLInputElement, {
      target: { value: "2026-06-15" },
    });
    expect(save).toBeEnabled();
  });

  it("carries the written capital date into the allocation modal and blocks confirmation without a date", async () => {
    install();
    render(<App initialUser={adminUser} initialToken="tok" initialScreen="S05" />);
    fireEvent.change(document.getElementById("cap-date") as HTMLInputElement, {
      target: { value: "2027-04-04" },
    });
    fireEvent.change(screen.getByLabelText(/مبلغ الإيداع في صندوق الشركة الأم/), {
      target: { value: "100.00" },
    });
    const saveDeposit = screen.getByRole("button", {
      name: "حفظ الإيداع وفتح نافذة التخصيص",
    });
    await waitFor(() => expect(saveDeposit).toBeEnabled());
    fireEvent.click(saveDeposit);

    const modalDate = await screen.findByLabelText(/تاريخ التخصيص/);
    expect(modalDate).toHaveValue("2027/04/04");
    expect(inputValue("alloc-modal-ref")).toBe("قرار-تخصيص-أم-2027");

    fireEvent.change(modalDate, { target: { value: "" } });
    expect(screen.getByRole("button", { name: "تأكيد وحفظ التخصيص" })).toBeDisabled();
    const confirmId = screen
      .getByRole("button", { name: "تأكيد وحفظ التخصيص" })
      .getAttribute("aria-describedby");
    expect(document.getElementById(confirmId ?? "")?.textContent).toMatch(/تاريخ/);
  });
});
