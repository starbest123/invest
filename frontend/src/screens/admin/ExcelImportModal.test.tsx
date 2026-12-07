import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { AdminImportScreen } from "./AdminImportScreen";
import { ExcelImportModal, ExcelParseResponse } from "./ExcelImportModal";

const SAMPLE_PARSE_DATA: ExcelParseResponse = {
  file_name: "external.xlsx",
  sheets: ["ورقة1", "المشاركون"],
  selected_sheet: "ورقة1",
  target_type: "companies",
  target_fields: [
    { key: "name", label: "اسم الشركة", required: true },
    { key: "company_type", label: "النوع (أم/فرعية)", required: true },
    { key: "founded_on", label: "تاريخ التأسيس", required: true },
    { key: "sector", label: "القطاع", required: false },
  ],
  columns: ["الاسم التجاري", "التصنيف", "التاريخ", "المجال"],
  suggested_mapping: {
    name: "الاسم التجاري",
    company_type: "التصنيف",
    founded_on: "", // intentionally unmapped to test manual mapping
    sector: "المجال",
  },
  rows: [
    {
      row_index: 2,
      raw: {
        "الاسم التجاري": "5G",
        التصنيف: "فرعية",
        التاريخ: "2022-01-01",
        المجال: "اتصالات",
      },
      suggested_action: "link",
      suggested_target_id: 10,
      match_status: "auto_matched",
      match_reason: "مطابقة تلقائية مع '5G'",
    },
    {
      row_index: 3,
      raw: {
        "الاسم التجاري": "Tirget",
        التصنيف: "فرعية",
        التاريخ: "2024-05-10",
        المجال: "تسويق",
      },
      suggested_action: "create_new",
      suggested_target_id: null,
      match_status: "new",
      match_reason: "لم يُعثر على سجل مطابق في القاعدة",
    },
  ],
  db_records: [
    { id: 10, label: "5G (فرعية)" },
    { id: 11, label: "KDS (فرعية)" },
  ],
};

describe("Excel Import — template download & 3-step mapping modal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("downloads official Excel template with Bearer header and opens modal after parse", async () => {
    const createObjectURLMock = vi.fn(() => "blob:mock-url");
    const revokeObjectURLMock = vi.fn();
    vi.stubGlobal("URL", {
      ...URL,
      createObjectURL: createObjectURLMock,
      revokeObjectURL: revokeObjectURLMock,
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/imports/excel/template/")) {
        return {
          ok: true,
          status: 200,
          blob: async () => new Blob(["xlsx-bytes"]),
        } as any;
      }
      if (url.includes("/api/imports/excel/parse/")) {
        return {
          ok: true,
          status: 200,
          json: async () => SAMPLE_PARSE_DATA,
        } as any;
      }
      return { ok: false, status: 404, json: async () => ({}) } as any;
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <AdminImportScreen
        mode="import"
        guard={{ isBusy: () => false, run: vi.fn() } as any}
        token="admin-tok"
        fiscalYears={[]}
        newFyYear="2026"
        setNewFyYear={vi.fn()}
        importJsonText=""
        setImportJsonText={vi.fn()}
        clearMessages={vi.fn()}
        setSuccessMsg={vi.fn()}
        setErrorMsg={vi.fn()}
        loadCommonData={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "تحميل قالب Excel (.xlsx)" }));

    await waitFor(() => expect(createObjectURLMock).toHaveBeenCalledTimes(1));
    expect(fetchMock.mock.calls[0][0]).toContain("/api/imports/excel/template/");
    expect((fetchMock.mock.calls[0][1] as any).headers.Authorization).toBe("Bearer admin-tok");

    // Upload file -> parse -> opens modal
    const fileInput = screen.getByLabelText("رفع ملف Excel (.xlsx)");
    const file = new File(["dummy"], "external.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() =>
      expect(screen.getByRole("dialog", { name: "معالج الاستيراد عبر Excel" })).toBeTruthy()
    );
  });

  it("walks through all 3 steps (manual column mapping, row mapping, atomic commit with double-click guard)", async () => {
    let resolveCommit!: (v: any) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCommit = resolve;
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <ExcelImportModal
        open={true}
        onClose={onClose}
        initialData={SAMPLE_PARSE_DATA}
        file={new File(["x"], "external.xlsx")}
        token="admin-tok"
        onCompleted={onCompleted}
      />
    );

    // Step 1: try advancing while required founded_on is unmapped -> shows Arabic error
    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));
    expect(screen.getByRole("alert").textContent).toContain("تاريخ التأسيس");

    // Map founded_on manually to "التاريخ"
    fireEvent.change(screen.getByLabelText("تاريخ التأسيس"), { target: { value: "التاريخ" } });
    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));

    // Step 2: verify badges & change row 3 to "ignore"
    expect(screen.getByText("مطابقة تلقائية")).toBeTruthy();
    expect(screen.getByText("جديد")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("ربط الصف 3"), { target: { value: "ignore" } });

    fireEvent.click(screen.getByRole("button", { name: "التالي: المعاينة والتأكيد ←" }));

    // Step 3: enter decision ref & double-click confirm rapidly
    fireEvent.change(screen.getByLabelText("مرجع القرار (اختياري)"), {
      target: { value: "DEC-XLS-1" },
    });
    const confirmBtn = screen.getByRole("button", { name: "تأكيد وتنفيذ الاستيراد الذري" });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(confirmBtn).toBeDisabled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("/api/imports/excel/commit/");

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.target_type).toBe("companies");
    expect(body.column_mapping.founded_on).toBe("التاريخ");
    expect(body.row_mappings).toEqual([
      { row_index: 2, action: "link", target_id: 10, subsidiary_id: null, participation_id: null },
      { row_index: 3, action: "ignore", target_id: null, subsidiary_id: null, participation_id: null },
    ]);

    resolveCommit({
      ok: true,
      status: 201,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({
        batch_id: 5,
        target_type: "companies",
        created_count: 0,
        linked_count: 1,
        ignored_count: 1,
        row_count: 1,
      }),
    });

    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps modal and mappings intact when commit fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ detail: "مجموع نسب الجهد لا يساوي 100%." }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const onClose = vi.fn();
    render(
      <ExcelImportModal
        open={true}
        onClose={onClose}
        initialData={{
          ...SAMPLE_PARSE_DATA,
          suggested_mapping: { ...SAMPLE_PARSE_DATA.suggested_mapping, founded_on: "التاريخ" },
        }}
        file={new File(["x"], "external.xlsx")}
        token="admin-tok"
        onCompleted={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));
    fireEvent.click(screen.getByRole("button", { name: "التالي: المعاينة والتأكيد ←" }));
    fireEvent.click(screen.getByRole("button", { name: "تأكيد وتنفيذ الاستيراد الذري" }));

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain("مجموع نسب الجهد لا يساوي 100%.")
    );
    expect(onClose).not.toHaveBeenCalled();
  });
});
