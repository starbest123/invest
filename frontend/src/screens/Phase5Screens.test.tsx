import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ReportsScreen } from "./reports/ReportsScreen";
import { AuditLogScreen } from "./audit/AuditLogScreen";
import { CompaniesScreen } from "./companies/CompaniesScreen";
import { ParticipantsScreen } from "./participants/ParticipantsScreen";
import { SubmitGuard } from "../hooks/useSubmitGuard";

const dummyGuard: SubmitGuard = {
  isBusy: () => false,
  run: async (_key, fn) => {
    await fn();
  },
};

describe("Phase 5 — Structure, Partners, Reports & Audit UX", () => {
  it("CompaniesScreen renders table first, opens Drawers, auto-links split 100%, and shows History Drawer to effort partner", () => {
    const setSplitEffort = vi.fn();
    const setSplitMoney = vi.fn();
    const subs = [
      {
        id: 2,
        name: "KDS",
        type: "subsidiary",
        sector: "تقنية",
        founded_on: "2026-01-01",
        effort_share: "0.40000000",
        money_share: "0.60000000",
        allocated_capital: "5000000.00",
        is_active: true,
        split_history: [
          {
            id: 1,
            effective_from: "2026-01-01",
            effective_to: null,
            effort_share: "0.40000000",
            money_share: "0.60000000",
            decision_ref: "DEC-1",
          },
        ],
      },
    ];

    const { rerender } = render(
      <CompaniesScreen
        guard={dummyGuard}
        parentCompany={{ name: "GROUP KDS", pool_balance: "5000000.00" }}
        participants={[]}
        isAdmin={true}
        compName=""
        setCompName={vi.fn()}
        compType="subsidiary"
        setCompType={vi.fn()}
        compSector=""
        setCompSector={vi.fn()}
        compFounded=""
        setCompFounded={vi.fn()}
        clearMessages={vi.fn()}
        setErrorMsg={vi.fn()}
        setSuccessMsg={vi.fn()}
        token="tok"
        loadCommonData={vi.fn()}
        subsidiaries={subs}
        splitSubId="2"
        setSplitSubId={vi.fn()}
        splitEffort="0.40000000"
        setSplitEffort={setSplitEffort}
        splitMoney="0.60000000"
        setSplitMoney={setSplitMoney}
        splitDate=""
        setSplitDate={vi.fn()}
        splitRef=""
        setSplitRef={vi.fn()}
        companies={subs}
      />
    );

    expect(screen.queryByLabelText("اسم الشركة")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+ إضافة شركة" }));
    expect(screen.getByLabelText("اسم الشركة")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إغلاق" }));

    fireEvent.click(screen.getByRole("button", { name: "تعديل التقسيم" }));
    const effortInput = screen.getByLabelText("حصة الجهد (%)");
    fireEvent.change(effortInput, { target: { value: "35" } });
    expect(setSplitEffort).toHaveBeenCalledWith("0.35000000");
    expect(setSplitMoney).toHaveBeenCalledWith("0.65000000");
    fireEvent.change(effortInput, { target: { value: "45" } });
    expect(setSplitEffort).toHaveBeenCalledWith("0.45000000");
    expect(setSplitMoney).toHaveBeenCalledWith("0.55000000");
    fireEvent.click(screen.getByRole("button", { name: "إغلاق" }));

    rerender(
      <CompaniesScreen
        guard={dummyGuard}
        parentCompany={{ name: "GROUP KDS", pool_balance: "5000000.00" }}
        participants={[]}
        isAdmin={true}
        compName=""
        setCompName={vi.fn()}
        compType="subsidiary"
        setCompType={vi.fn()}
        compSector=""
        setCompSector={vi.fn()}
        compFounded=""
        setCompFounded={vi.fn()}
        clearMessages={vi.fn()}
        setErrorMsg={vi.fn()}
        setSuccessMsg={vi.fn()}
        token="tok"
        loadCommonData={vi.fn()}
        subsidiaries={subs}
        splitSubId="2"
        setSplitSubId={vi.fn()}
        splitEffort="0.45000000"
        setSplitEffort={setSplitEffort}
        splitMoney="0.55000000"
        setSplitMoney={setSplitMoney}
        splitDate=""
        setSplitDate={vi.fn()}
        splitRef=""
        setSplitRef={vi.fn()}
        companies={subs}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "تعديل التقسيم" }));
    expect((screen.getByLabelText("حصة المال (%)") as HTMLInputElement).value).toBe("55");
    fireEvent.click(screen.getByRole("button", { name: "إغلاق" }));

    rerender(
      <CompaniesScreen
        guard={dummyGuard}
        parentCompany={{ name: "GROUP KDS", pool_balance: "5000000.00" }}
        participants={[]}
        isAdmin={false}
        compName=""
        setCompName={vi.fn()}
        compType="subsidiary"
        setCompType={vi.fn()}
        compSector=""
        setCompSector={vi.fn()}
        compFounded=""
        setCompFounded={vi.fn()}
        clearMessages={vi.fn()}
        setErrorMsg={vi.fn()}
        setSuccessMsg={vi.fn()}
        token="tok"
        loadCommonData={vi.fn()}
        subsidiaries={subs}
        splitSubId="2"
        setSplitSubId={vi.fn()}
        splitEffort="0.40000000"
        setSplitEffort={setSplitEffort}
        splitMoney="0.60000000"
        setSplitMoney={setSplitMoney}
        splitDate=""
        setSplitDate={vi.fn()}
        splitRef=""
        setSplitRef={vi.fn()}
        companies={subs}
      />
    );
    expect(screen.queryByRole("button", { name: "+ إضافة شركة" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "السجل التاريخي" }));
    expect(screen.getByText(/جهد 40\.00% \/ مال 60\.00%/)).toBeInTheDocument();
  });

  it("ParticipantsScreen pre-fills rebalance Drawer with current assignments and supports deleting a row", () => {
    const setRebalanceRows = vi.fn();
    render(
      <ParticipantsScreen
        guard={dummyGuard}
        subsidiaries={[{ id: 2, name: "KDS", effort_ratio_sum: 1, is_active: true }]}
        isAdmin={true}
        partName=""
        setPartName={vi.fn()}
        partKind="effort_only"
        setPartKind={vi.fn()}
        partStart=""
        setPartStart={vi.fn()}
        clearMessages={vi.fn()}
        setErrorMsg={vi.fn()}
        setSuccessMsg={vi.fn()}
        token="tok"
        loadCommonData={vi.fn()}
        isEffortSum100={true}
        effortSum={1}
        rebalanceSubId="2"
        setRebalanceSubId={vi.fn()}
        rebalanceDate=""
        setRebalanceDate={vi.fn()}
        rebalanceRef=""
        setRebalanceRef={vi.fn()}
        rebalanceRows={[
          { participation_id: "1", effort_ratio: "0.50000000" },
          { participation_id: "2", effort_ratio: "0.50000000" },
        ]}
        setRebalanceRows={setRebalanceRows}
        participants={[
          {
            id: 1,
            full_name: "شريك 1",
            kind: "effort_only",
            started_on: "2026-01-01",
            effort_assignments: [{ subsidiary_id: 2, subsidiary_name: "KDS", effort_ratio: "0.50000000" }],
          },
          {
            id: 2,
            full_name: "شريك 2",
            kind: "effort_only",
            started_on: "2026-01-01",
            effort_assignments: [{ subsidiary_id: 2, subsidiary_name: "KDS", effort_ratio: "0.50000000" }],
          },
        ]}
        stakeholderTab="capital"
        setStakeholderTab={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "موازنة" }));
    expect(setRebalanceRows).toHaveBeenCalledWith([
      { participation_id: "1", effort_ratio: "0.50000000" },
      { participation_id: "2", effort_ratio: "0.50000000" },
    ]);
    const deleteBtns = screen.getAllByRole("button", { name: "حذف" });
    expect(deleteBtns).toHaveLength(2);
    fireEvent.click(deleteBtns[0]);
    expect(setRebalanceRows).toHaveBeenCalledWith([
      { participation_id: "2", effort_ratio: "0.50000000" },
    ]);
  });

  it("ReportsScreen categorizes reports, shows only contextual filters, and renders single-print statement tab", () => {
    const setCompany = vi.fn();
    const { rerender } = render(
      <ReportsScreen
        buildReportQuery={(k, fmt) => `/api/reports/${k}/${fmt ? `?export=${fmt}` : ""}`}
        selectedReportType="annual"
        setSelectedReportType={vi.fn()}
        repFilterCompany="1"
        setRepFilterCompany={setCompany}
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
        companies={[{ id: 1, name: "KDS" }]}
        participants={[]}
        fiscalYears={[]}
        reportData={{
          title: "تقارير سنوية",
          columns: [{ key: "name", label: "البند" }],
          rows: [{ name: "إجمالي" }],
        }}
        activeTab="reports"
      />
    );

    expect(screen.queryByLabelText("اختر التقرير")).not.toBeInTheDocument();
    expect(screen.getByText("1. الهيكل والشركاء")).toBeInTheDocument();
    expect(screen.getByText("4. الختام والتدقيق")).toBeInTheDocument();
    // For "annual" report, only fiscal year filter is shown; company/month/kind/status are hidden
    expect(screen.getByLabelText("السنة التجارية")).toBeInTheDocument();
    expect(screen.queryByLabelText("الشركة")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("الشهر")).not.toBeInTheDocument();
    expect(screen.getByText("1 صف")).toBeInTheDocument();

    rerender(
      <ReportsScreen
        buildReportQuery={(k, fmt) => `/api/reports/${k}/${fmt ? `?export=${fmt}` : ""}`}
        selectedReportType="annual"
        setSelectedReportType={vi.fn()}
        repFilterCompany=""
        setRepFilterCompany={setCompany}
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
        activeTab="statement"
      />
    );
    expect(screen.getAllByRole("button", { name: "طباعة كشف الحساب" })).toHaveLength(1);
  });

  it("AuditLogScreen has a single search input and opens diff viewer in a closable dialog modal", () => {
    const setSelected = vi.fn();
    const log = {
      id: 42,
      at: "2026-04-01T10:00:00Z",
      actor: "admin",
      action: "create",
      object_type: "Company",
      object_id: 2,
      reason: "تأسيس",
      decision_ref: "DEC-1",
      effective_on: "2026-01-01",
      old_value: null,
      new_value: { name: "KDS" },
    };

    const { rerender } = render(
      <AuditLogScreen
        auditFilterSearch=""
        setAuditFilterSearch={vi.fn()}
        auditFilterObject=""
        setAuditFilterObject={vi.fn()}
        auditLogs={[log]}
        selectedAuditDiff={null}
        setSelectedAuditDiff={setSelected}
        auditPage={1}
        setAuditPage={vi.fn()}
      />
    );

    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.getByText("صفحة 1")).toBeInTheDocument();
    expect(screen.getByText(/1 عملية/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "مقارنة التغييرات" }));
    expect(setSelected).toHaveBeenCalledWith(log);

    rerender(
      <AuditLogScreen
        auditFilterSearch=""
        setAuditFilterSearch={vi.fn()}
        auditFilterObject=""
        setAuditFilterObject={vi.fn()}
        auditLogs={[log]}
        selectedAuditDiff={log}
        setSelectedAuditDiff={setSelected}
        auditPage={1}
        setAuditPage={vi.fn()}
      />
    );

    expect(screen.getByRole("dialog", { name: "عارض مقارنة التغييرات" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "إغلاق مقارنة التغييرات" }));
    expect(setSelected).toHaveBeenCalledWith(null);
  });
});
