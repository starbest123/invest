import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ReportsScreen } from "./reports/ReportsScreen";
import { AuditLogScreen } from "./audit/AuditLogScreen";

describe("Phase 5 — Reports & Audit UX", () => {
  it("ReportsScreen shows row count, reset filters button, and mobile card labels", () => {
    const setCompany = vi.fn();
    const setParticipant = vi.fn();
    const setFy = vi.fn();
    const setMonth = vi.fn();
    const setKind = vi.fn();
    const setStatus = vi.fn();

    render(
      <ReportsScreen
        buildReportQuery={(k, fmt) => `/api/reports/${k}/${fmt ? `?export=${fmt}` : ""}`}
        selectedReportType="companies"
        setSelectedReportType={vi.fn()}
        repFilterCompany="1"
        setRepFilterCompany={setCompany}
        repFilterParticipant=""
        setRepFilterParticipant={setParticipant}
        repFilterMonth=""
        setRepFilterMonth={setMonth}
        repFilterFy=""
        setRepFilterFy={setFy}
        repFilterKind=""
        setRepFilterKind={setKind}
        repFilterStatus=""
        setRepFilterStatus={setStatus}
        companies={[{ id: 1, name: "KDS" }]}
        participants={[]}
        fiscalYears={[]}
        reportData={{
          title: "تقرير الشركات",
          columns: [
            { key: "name", label: "الشركة" },
            { key: "capital", label: "رأس المال" },
          ],
          rows: [{ name: "KDS", capital: "5,000,000.00" }],
        }}
      />
    );

    expect(screen.getByText("1 صف")).toBeInTheDocument();
    const cell = screen.getByText("5,000,000.00").closest("td");
    expect(cell).toHaveAttribute("data-label", "رأس المال");

    fireEvent.click(screen.getByRole("button", { name: "إعادة ضبط الفلاتر" }));
    expect(setCompany).toHaveBeenCalledWith("");
    expect(setParticipant).toHaveBeenCalledWith("");
    expect(setFy).toHaveBeenCalledWith("");
    expect(setMonth).toHaveBeenCalledWith("");
    expect(setKind).toHaveBeenCalledWith("");
    expect(setStatus).toHaveBeenCalledWith("");
  });

  it("AuditLogScreen opens diff viewer in a closable dialog modal and shows total count", () => {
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
