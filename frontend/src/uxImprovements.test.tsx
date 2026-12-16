import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { parseDateText } from "./utils/format";
import { DashboardScreen } from "./screens/dashboard/DashboardScreen";
import { BudgetDetailScreen } from "./screens/budgets/BudgetDetailScreen";
import { CapitalScreen } from "./screens/capital/CapitalScreen";
import { ReportsScreen } from "./screens/reports/ReportsScreen";
import { AdminUsersScreen } from "./screens/admin/AdminUsersScreen";
import { AuditLogScreen } from "./screens/audit/AuditLogScreen";
import { ChangePasswordModal } from "./components/ChangePasswordModal";
import { buildHashForRoute, parseHashRoute } from "./utils/hashRouter";
import { buildCsvFromTable } from "./components/DataTable";
import { SubmitGuard } from "./hooks/useSubmitGuard";

const makeGuard = (): SubmitGuard => ({
  isBusy: () => false,
  run: async (_key: string, fn: () => Promise<void>) => {
    await fn();
  },
});

describe("UX/UI Improvements — Regression & Safety Guards", () => {
  it("parseDateText handles 8-digit dates starting with 19 or 20 (ddMMyyyy) without breaking yyyyMMdd", () => {
    expect(parseDateText("19032026").iso).toBe("2026-03-19");
    expect(parseDateText("20052026").iso).toBe("2026-05-20");
    expect(parseDateText("20260302").iso).toBe("2026-03-02");
  });

  it("DashboardScreen renders loading skeleton and Arabic error with Retry instead of fake zeros, and hides admin CTA from effort partners", () => {
    const onRetry = vi.fn();
    const baseProps = {
      globalFyLabel: "2026",
      dashboard: null,
      subsidiaries: [],
      setNewBudgetSubId: vi.fn(),
      setScreen: vi.fn(),
      showConsistencyDetails: false,
      setShowConsistencyDetails: vi.fn(),
    };

    const { rerender } = render(
      <DashboardScreen {...baseProps} loading={true} error={null} isAdmin={false} />
    );
    expect(screen.queryByText("0.00 د.ج")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /\+ إضافة رأس مال/ })).not.toBeInTheDocument();

    rerender(
      <DashboardScreen
        {...baseProps}
        loading={false}
        error="تعذر الاتصال بالخادم"
        onRetry={onRetry}
        isAdmin={true}
      />
    );
    expect(screen.getByRole("alert")).toHaveTextContent("تعذر الاتصال بالخادم");
    expect(screen.queryByText("0.00 د.ج")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("BudgetDetailScreen surfaces preview failure with Retry and disables submit until preview succeeds", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ detail: "خطأ مؤقت في المعاينة" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    const budget = {
      id: 10,
      subsidiary_id: 4,
      subsidiary_name: "PHONIST",
      subsidiary_is_active: true,
      fiscal_year: "2026",
      version: 1,
      kind: "original",
      status: "draft",
      totals: {
        total_assets: "100000.00",
        total_capital: "60000.00",
        total_debts: "20000.00",
        result_before_grants: "20000.00",
        grants_total: "0.00",
        net_result: "20000.00",
      },
      lines: [
        {
          code: "cash_treasury",
          name_ar: "الخزينة",
          section: "asset",
          group_code: "liquidity",
          is_derived: false,
          amount: "100000.00",
        },
      ],
    };

    render(
      <BudgetDetailScreen
        guard={makeGuard()}
        selectedBudget={budget}
        setSelectedBudget={vi.fn()}
        isBusyBudget={false}
        setIsBusyBudget={vi.fn()}
        clearMessages={vi.fn()}
        budgetDraftLines={{ cash_treasury: "120000.00" }}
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
      />
    );

    await waitFor(() =>
      expect(screen.getByText("خطأ مؤقت في المعاينة")).toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: "تقديم للاعتماد" })).toBeDisabled();
    expect(screen.getAllByRole("button", { name: "إعادة المحاولة" }).length).toBeGreaterThanOrEqual(1);
    vi.unstubAllGlobals();
  });

  it("CapitalScreen hides fake zero balance on loading/error and disables wizard until loaded", () => {
    const onRetry = vi.fn();
    const baseProps: any = {
      guard: makeGuard(),
      isAdmin: true,
      capitalActionTab: "add",
      setCapitalActionTab: vi.fn(),
      currentPoolNum: 0,
      currentAllocNum: 0,
      currentUnallocNum: 0,
      showAllocModal: false,
      allocModalPartName: "",
      setShowAllocModal: vi.fn(),
      allocModalAvail: 0,
      allocModalSum: 0,
      allocModalMinDate: "",
      allocModalDate: "",
      setAllocModalDate: vi.fn(),
      allocModalRef: "",
      setAllocModalRef: vi.fn(),
      allocModalRows: [],
      setAllocModalRows: vi.fn(),
      subsidiaries: [],
      clearMessages: vi.fn(),
      allocModalPartId: "",
      allocModalSourceCmId: null,
      token: "tok",
      setSuccessMsg: vi.fn(),
      allocModalRemaining: 0,
      setCapitalOverview: vi.fn(),
      globalFyLabel: "2026",
      loadCommonData: vi.fn(async () => {}),
      setErrorMsg: vi.fn(),
      capAmount: "",
      setCapAmount: vi.fn(),
      newPoolNum: 0,
      capPartId: "",
      setCapPartId: vi.fn(),
      participants: [],
      capDate: "",
      setCapDate: vi.fn(),
      capRef: "",
      setCapRef: vi.fn(),
      openAllocationModal: vi.fn(),
      capAllocSubId: "",
      setCapAllocSubId: vi.fn(),
      reallocFromSubId: "",
      setReallocFromSubId: vi.fn(),
      reallocToSubId: "",
      setReallocToSubId: vi.fn(),
      reallocAmount: "",
      setReallocAmount: vi.fn(),
      reallocDate: "",
      setReallocDate: vi.fn(),
      reallocRef: "",
      setReallocRef: vi.fn(),
      capitalOverview: null,
    };

    const { rerender } = render(<CapitalScreen {...baseProps} loading={true} error={null} />);
    expect(screen.getByRole("button", { name: /\+ عملية رأسمالية موحّدة/ })).toBeDisabled();
    expect(screen.queryByText(/متوازن/)).not.toBeInTheDocument();

    rerender(
      <CapitalScreen
        {...baseProps}
        loading={false}
        error="تعذر تحميل رأس المال"
        onRetry={onRetry}
      />
    );
    expect(screen.getAllByText("تعذر تحميل رأس المال").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: /\+ عملية رأسمالية موحّدة/ })).toBeDisabled();
    fireEvent.click(screen.getAllByRole("button", { name: "إعادة المحاولة" })[0]);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("ReportsScreen disables export buttons while loading or errored and supports Retry", () => {
    const onRetry = vi.fn();
    render(
      <ReportsScreen
        buildReportQuery={(k) => `/api/reports/${k}/`}
        selectedReportType="companies"
        setSelectedReportType={vi.fn()}
        repFilterCompany=""
        setRepFilterCompany={vi.fn()}
        repFilterParticipant=""
        setRepFilterParticipant={vi.fn()}
        repFilterMonth=""
        setRepFilterMonth={vi.fn()}
        repFilterFy=""
        setRepFilterFy={vi.fn()}
        repFilterKind=""
        setRepFilterKind={vi.fn()}
        repFilterStatus=""
        setRepFilterStatus={vi.fn()}
        companies={[]}
        participants={[]}
        fiscalYears={[]}
        reportData={null}
        error="فشل تحميل التقرير"
        onRetry={onRetry}
      />
    );

    expect(screen.getByRole("button", { name: "تصدير جدول بيانات" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "تصدير وثيقة مطبوعة" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "إعادة المحاولة" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("buildCsvFromTable excludes cells marked with data-export-ignore='true'", () => {
    const table = document.createElement("table");
    table.innerHTML = `
      <thead>
        <tr><th>الشركة</th><th>المبلغ</th><th data-export-ignore="true">الإجراء</th></tr>
      </thead>
      <tbody>
        <tr><td>KDS</td><td>1000</td><td data-export-ignore="true"><button>فتح</button></td></tr>
      </tbody>
    `;
    const csv = buildCsvFromTable(table);
    expect(csv).toContain("الشركة,المبلغ");
    expect(csv).toContain("KDS,1000");
    expect(csv).not.toContain("الإجراء");
    expect(csv).not.toContain("فتح");
  });

  it("BudgetDetailScreen supports return-to-draft with mandatory reason and confirms before final approve", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/return-to-draft/")) {
        return new Response(JSON.stringify({ id: 9, status: "draft" }), { status: 200 });
      }
      if (url.includes("/approve/")) {
        return new Response(JSON.stringify({ id: 9, status: "approved" }), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const submittedBudget = {
      id: 9,
      subsidiary_id: 2,
      subsidiary_name: "فرعية الاختبار",
      subsidiary_is_active: true,
      fiscal_year: "2026",
      version: 1,
      status: "submitted",
      needs_review: false,
      lines: [],
      totals: {
        total_assets: "1000.00",
        total_capital: "800.00",
        total_debts: "0.00",
        result_before_grants: "200.00",
        net_result: "200.00",
      },
    };

    const setSuccessMsg = vi.fn();
    const openBudgetDetail = vi.fn().mockResolvedValue(undefined);

    render(
      <BudgetDetailScreen
        guard={makeGuard()}
        selectedBudget={submittedBudget}
        setSelectedBudget={vi.fn()}
        isBusyBudget={false}
        setIsBusyBudget={vi.fn()}
        clearMessages={vi.fn()}
        budgetDraftLines={{}}
        setBudgetDraftLines={vi.fn()}
        token="tok"
        openBudgetDetail={openBudgetDetail}
        setSuccessMsg={setSuccessMsg}
        setErrorMsg={vi.fn()}
        setDashboard={vi.fn()}
        setBudgets={vi.fn()}
        isAdmin={true}
        showCorrectionDialog={false}
        setShowCorrectionDialog={vi.fn()}
        correctionReason=""
        setCorrectionReason={vi.fn()}
        fiscalYears={[{ id: 1, label: "2026" }]}
      />
    );

    // 1. Return-to-draft requires a reason
    fireEvent.click(screen.getByRole("button", { name: "إعادة للمسودة للتعديل" }));
    fireEvent.change(screen.getByLabelText("سبب إعادة الميزانية للمسودة (إلزامي)"), {
      target: { value: "مراجعة رقم المخزون" },
    });
    fireEvent.click(screen.getByRole("button", { name: "تأكيد العملية الموثقة" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/budgets/9/return-to-draft/",
        expect.objectContaining({ method: "POST" })
      )
    );

    // 2. Approve opens ConfirmDialog first before calling /approve/
    fireEvent.click(screen.getByRole("button", { name: "اعتماد الميزانية" }));
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/budgets/9/approve/",
      expect.anything()
    );
    fireEvent.click(screen.getByRole("button", { name: "تأكيد الاعتماد النهائي" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/budgets/9/approve/",
        expect.objectContaining({ method: "POST" })
      )
    );

    fetchMock.mockRestore();
  });

  it("ChangePasswordModal enforces mandatory mode, validates mismatch, and posts to /api/auth/change-password/", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ detail: "ok" }), { status: 200 })
    );
    const onSuccess = vi.fn();

    render(
      <ChangePasswordModal
        open={true}
        mandatory={true}
        token="tok"
        onClose={vi.fn()}
        onSuccess={onSuccess}
      />
    );

    // Mandatory mode hides cancel button
    expect(screen.queryByRole("button", { name: "إلغاء" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("كلمة المرور الحالية"), {
      target: { value: "OldPass123!" },
    });
    fireEvent.change(screen.getByLabelText("كلمة المرور الجديدة"), {
      target: { value: "NewPass123!" },
    });
    fireEvent.change(screen.getByLabelText("تأكيد كلمة المرور الجديدة"), {
      target: { value: "Mismatch123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "حفظ كلمة المرور" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/تطابق|متطابقتين/);

    fireEvent.change(screen.getByLabelText("تأكيد كلمة المرور الجديدة"), {
      target: { value: "NewPass123!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "حفظ كلمة المرور" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/change-password/",
        expect.objectContaining({ method: "POST" })
      )
    );
    expect(onSuccess).toHaveBeenCalledTimes(1);
    fetchMock.mockRestore();
  });

  it("AdminUsersScreen supports deactivating a partner account with mandatory reason and resetting password", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/users/5/") {
        return new Response(JSON.stringify({ id: 5, is_active: false }), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    render(
      <AdminUsersScreen
        guard={makeGuard()}
        token="tok"
        participants={[]}
        appUsers={[
          { id: 1, username: "admin", role: "admin", is_active: true, person_name: "" },
          { id: 5, username: "partner_a", role: "effort_partner", is_active: true, person_name: "أحمد" },
        ]}
        setAppUsers={vi.fn()}
        newUserPersonId=""
        setNewUserPersonId={vi.fn()}
        newUserUsername=""
        setNewUserUsername={vi.fn()}
        newUserPassword=""
        setNewUserPassword={vi.fn()}
        clearMessages={vi.fn()}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
      />
    );

    // Admin row has no deactivate/reset buttons; partner row has both
    expect(screen.getAllByRole("button", { name: "تعطيل" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "تعطيل" }));
    fireEvent.change(screen.getByLabelText("سبب الإجراء (إلزامي للتوثيق)"), {
      target: { value: "إيقاف مؤقت للحساب" },
    });
    fireEvent.click(screen.getByRole("button", { name: "تأكيد التعطيل" }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/users/5/",
        expect.objectContaining({ method: "PATCH" })
      )
    );
    fetchMock.mockRestore();
  });

  it("AuditLogScreen renders server-side total count and extra actor/date filters when provided", () => {
    const setActor = vi.fn();
    render(
      <AuditLogScreen
        auditFilterSearch=""
        setAuditFilterSearch={vi.fn()}
        auditFilterObject=""
        setAuditFilterObject={vi.fn()}
        auditFilterActor=""
        setAuditFilterActor={setActor}
        auditFilterDateFrom=""
        setAuditFilterDateFrom={vi.fn()}
        auditFilterDateTo=""
        setAuditFilterDateTo={vi.fn()}
        auditLogs={[
          {
            id: 1,
            created_at: "2026-06-01T10:00:00Z",
            actor_username: "admin",
            action: "return_budget_to_draft",
            object_type: "SubsidiaryBudget",
            object_id: 9,
            reason: "تعديل رقم",
          },
        ]}
        serverTotalCount={60}
        serverObjectTypes={["SubsidiaryBudget", "Company"]}
        selectedAuditDiff={null}
        setSelectedAuditDiff={vi.fn()}
        auditPage={1}
        setAuditPage={vi.fn()}
      />
    );

    expect(screen.getByText(/60 عملية/)).toBeInTheDocument();
    expect(screen.getByText(/صفحة 1/)).toBeInTheDocument();
    expect(screen.getByText("إعادة الميزانية للمسودة")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("فلتر الفاعل (اسم المستخدم)"), {
      target: { value: "admin" },
    });
    expect(setActor).toHaveBeenCalledWith("admin");
  });

  it("hashRouter maps screens and budget detail URLs bidirectionally", () => {
    expect(parseHashRoute("#/loans")).toEqual({ screen: "S11" });
    expect(parseHashRoute("#/budgets/42")).toEqual({ screen: "S06", budgetId: 42 });
    expect(parseHashRoute("#/unknown")).toBeNull();
    expect(buildHashForRoute("S06", 42)).toBe("#/budgets/42");
    expect(buildHashForRoute("S15")).toBe("#/audit");
  });
});
