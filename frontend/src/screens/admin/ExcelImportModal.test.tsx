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

  it("supports multi-sheet tabs, auto-enabling non-empty sheets, cross-sheet temp linking, and sheets payload commit", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({
        batch_id: 9,
        target_type: "multi",
        created_count: 3,
        linked_count: 1,
        ignored_count: 0,
        row_count: 4,
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const multiParseData: ExcelParseResponse = {
      file_name: "multi_4_sheets.xlsx",
      sheets: ["الشركات", "المشاركون", "نسب الجهد", "رأس المال والتخصيص", "المرجع_الحالي"],
      selected_sheet: "الشركات",
      target_type: "companies",
      target_fields: [
        { key: "name", label: "اسم الشركة", required: true },
        { key: "company_type", label: "النوع (أم/فرعية)", required: true },
        { key: "founded_on", label: "تاريخ التأسيس", required: true },
      ],
      columns: ["اسم الشركة", "النوع", "تاريخ التأسيس"],
      suggested_mapping: { name: "اسم الشركة", company_type: "النوع", founded_on: "تاريخ التأسيس" },
      rows: [],
      db_records: [],
      reference_data: { subsidiaries: [], participants: [] },
      parsed_sheets: [
        {
          sheet_name: "الشركات",
          detected_target_type: "companies",
          target_fields: [
            { key: "name", label: "اسم الشركة", required: true },
            { key: "company_type", label: "النوع (أم/فرعية)", required: true },
            { key: "founded_on", label: "تاريخ التأسيس", required: true },
          ],
          columns: ["اسم الشركة", "النوع", "تاريخ التأسيس"],
          suggested_column_mapping: {
            name: "اسم الشركة",
            company_type: "النوع",
            founded_on: "تاريخ التأسيس",
          },
          rows: [
            {
              row_index: 2,
              raw: { "اسم الشركة": "Phonist", النوع: "فرعية", "تاريخ التأسيس": "2023-01-01" },
              suggested_action: "create_new",
              suggested_target_id: null,
              match_status: "new",
              match_reason: "جديد",
            },
          ],
          db_records: [],
          has_data: true,
        },
        {
          sheet_name: "المشاركون",
          detected_target_type: "participants",
          target_fields: [
            { key: "full_name", label: "الاسم الكامل", required: true },
            { key: "kind", label: "نوع المشاركة", required: true },
            { key: "started_on", label: "تاريخ البدء", required: true },
          ],
          columns: ["الاسم الكامل", "نوع المشاركة", "تاريخ البدء"],
          suggested_column_mapping: {
            full_name: "الاسم الكامل",
            kind: "نوع المشاركة",
            started_on: "تاريخ البدء",
          },
          rows: [
            {
              row_index: 2,
              raw: { "الاسم الكامل": "شريك جديد", "نوع المشاركة": "جهد ومال", "تاريخ البدء": "2026-01-01" },
              suggested_action: "create_new",
              suggested_target_id: null,
              match_status: "new",
              match_reason: "جديد",
            },
          ],
          db_records: [],
          has_data: true,
        },
        {
          sheet_name: "نسب الجهد",
          detected_target_type: "effort_assignments",
          target_fields: [
            { key: "subsidiary", label: "الشركة الفرعية", required: true },
            { key: "participant", label: "المشارك", required: true },
            { key: "effort_ratio", label: "نسبة الجهد", required: true },
            { key: "effective_from", label: "تاريخ السريان", required: true },
          ],
          columns: ["الشركة", "الشريك", "النسبة", "التاريخ"],
          suggested_column_mapping: {
            subsidiary: "الشركة",
            participant: "الشريك",
            effort_ratio: "النسبة",
            effective_from: "التاريخ",
          },
          rows: [],
          db_records: [],
          has_data: false, // empty sheet -> auto-excluded
        },
        {
          sheet_name: "رأس المال والتخصيص",
          detected_target_type: "capital_opening",
          target_fields: [
            { key: "participant", label: "المشارك", required: true },
            { key: "subsidiary", label: "الشركة الفرعية (أو غير مخصّص)", required: false },
            { key: "amount", label: "المبلغ (د.ج)", required: true },
            { key: "effective_on", label: "تاريخ السريان", required: true },
          ],
          columns: ["المشارك", "الفرعية", "المبلغ", "التاريخ"],
          suggested_column_mapping: {
            participant: "المشارك",
            subsidiary: "الفرعية",
            amount: "المبلغ",
            effective_on: "التاريخ",
          },
          rows: [
            {
              row_index: 2,
              raw: { المشارك: "شريك جديد", الفرعية: "Phonist", المبلغ: "500000", التاريخ: "2026-01-01" },
              suggested_action: "create_new",
              suggested_target_id: null,
              match_status: "new",
              match_reason: "جديد",
            },
          ],
          db_records: [],
          has_data: true,
        },
      ],
    };

    const onCompleted = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();

    render(
      <ExcelImportModal
        open={true}
        onClose={onClose}
        initialData={multiParseData}
        file={new File(["x"], "multi_4_sheets.xlsx")}
        token="admin-tok"
        onCompleted={onCompleted}
      />
    );

    // Non-empty sheets are auto-enabled; empty sheet ("نسب الجهد") is auto-excluded
    expect((screen.getByLabelText("تفعيل ورقة الشركات") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("تفعيل ورقة المشاركون") as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText("تفعيل ورقة نسب الجهد") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("تفعيل ورقة رأس المال والتخصيص") as HTMLInputElement).checked).toBe(true);

    // Switch tab to المشاركون in Step 1
    fireEvent.click(screen.getByRole("tab", { name: /المشاركون/ }));
    expect(screen.getByLabelText("الاسم الكامل")).toBeTruthy();

    // Advance to Step 2
    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));

    // Switch to رأس المال والتخصيص in Step 2 and verify cross-sheet temp options exist
    fireEvent.click(screen.getByRole("tab", { name: /رأس المال والتخصيص/ }));
    fireEvent.change(screen.getByLabelText("ربط الصف 2"), {
      target: { value: "link:temp:المشاركون:2" },
    });
    fireEvent.change(screen.getByLabelText("الفرعية للصف 2"), {
      target: { value: "temp:الشركات:2" },
    });

    // Advance to Step 3 and verify aggregated summary & commit payload
    fireEvent.click(screen.getByRole("button", { name: "التالي: المعاينة والتأكيد ←" }));
    expect(screen.getByText(/ورقة مفعّلة/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "تأكيد وتنفيذ الاستيراد الذري" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(Array.isArray(body.sheets)).toBe(true);
    expect(body.sheets.map((s: any) => s.sheet_name)).toEqual([
      "الشركات",
      "المشاركون",
      "رأس المال والتخصيص",
    ]);
    const capSheet = body.sheets.find((s: any) => s.target_type === "capital_opening");
    expect(capSheet.row_mappings[0].target_id).toBe("temp:المشاركون:2");
    expect(capSheet.row_mappings[0].subsidiary_id).toBe("temp:الشركات:2");

    await waitFor(() => expect(onCompleted).toHaveBeenCalledTimes(1));
  });

  it("validates live effort ratios, company split sum, and blocks Step 3 when needs_review or invalid (#1)", () => {
    const parseData: ExcelParseResponse = {
      file_name: "validation.xlsx",
      sheets: ["الشركات", "نسب الجهد"],
      selected_sheet: "الشركات",
      target_type: "companies",
      target_fields: [],
      columns: [],
      suggested_mapping: {},
      rows: [],
      db_records: [],
      reference_data: {
        subsidiaries: [
          { id: 1, name: "KDS", is_active: true },
          { id: 2, name: "TIRGET", is_active: true },
        ],
        participants: [
          { id: 10, full_name: "أحمد", kind: "effort_only" },
          { id: 11, full_name: "سارة", kind: "effort_only" },
        ],
      },
      parsed_sheets: [
        {
          sheet_name: "الشركات",
          detected_target_type: "companies",
          target_fields: [
            { key: "name", label: "اسم الشركة", required: true },
            { key: "company_type", label: "النوع", required: true },
            { key: "founded_on", label: "تاريخ التأسيس", required: true },
            { key: "effort_share", label: "حصة الجهد", required: false },
            { key: "money_share", label: "حصة المال", required: false },
          ],
          columns: ["الاسم", "النوع", "التاريخ", "جهد", "مال"],
          suggested_column_mapping: {
            name: "الاسم",
            company_type: "النوع",
            founded_on: "التاريخ",
            effort_share: "جهد",
            money_share: "مال",
          },
          rows: [
            {
              row_index: 2,
              raw: { الاسم: "5G", النوع: "فرعية", التاريخ: "2024-01-01", جهد: "60%", مال: "30%" },
              suggested_action: "create_new",
              suggested_target_id: null,
              match_status: "new",
              match_reason: "جديد",
            },
          ],
          db_records: [],
          has_data: true,
        },
        {
          sheet_name: "نسب الجهد",
          detected_target_type: "effort_assignments",
          target_fields: [
            { key: "subsidiary", label: "الشركة الفرعية", required: true },
            { key: "participant", label: "المشارك", required: true },
            { key: "effort_ratio", label: "نسبة الجهد", required: true },
            { key: "effective_from", label: "تاريخ السريان", required: true },
          ],
          columns: ["الفرعية", "المشارك", "النسبة", "التاريخ"],
          suggested_column_mapping: {
            subsidiary: "الفرعية",
            participant: "المشارك",
            effort_ratio: "النسبة",
            effective_from: "التاريخ",
          },
          rows: [
            {
              row_index: 2,
              raw: { الفرعية: "KDS", المشارك: "أحمد", النسبة: "100%", التاريخ: "2026-01-01" },
              suggested_action: "create_new",
              suggested_target_id: null,
              match_status: "auto_matched",
              match_reason: "مطابقة تلقائية",
              suggested_subsidiary_id: 1,
              suggested_participation_id: 10,
            },
            {
              row_index: 3,
              raw: { الفرعية: "TIRGET", المشارك: "سارة", النسبة: "75%", التاريخ: "2026-01-01" },
              suggested_action: "create_new",
              suggested_target_id: null,
              match_status: "needs_review",
              match_reason: "مطابقة جزئية",
              suggested_subsidiary_id: 2,
              suggested_participation_id: 11,
            },
          ],
          db_records: [],
          has_data: true,
        },
      ],
    };

    render(
      <ExcelImportModal
        open={true}
        onClose={vi.fn()}
        initialData={parseData}
        file={new File(["x"], "validation.xlsx")}
        token="admin-tok"
        onCompleted={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));

    // Live effort summary banner shows KDS: 100% ✓ and TIRGET: 75% ✗
    const effortBanner = screen.getByRole("status", { name: "ملخص نسب الجهد لكل فرعية" });
    expect(effortBanner.textContent).toContain("KDS: 100% ✓");
    expect(effortBanner.textContent).toContain("TIRGET: 75% ✗");

    // Trying to advance to Step 3 is blocked with clear message
    fireEvent.click(screen.getByRole("button", { name: "التالي: المعاينة والتأكيد ←" }));
    expect(screen.getByRole("alert").textContent).toContain("100%");
    expect(screen.queryByLabelText("مرجع القرار (اختياري)")).toBeNull();
  });

  it("supports bulk actions and needs-review-only filter in Step 2 (#2) and detects in-file duplicates (#6)", () => {
    const parseData: ExcelParseResponse = {
      file_name: "bulk_dup.xlsx",
      sheets: ["الشركات"],
      selected_sheet: "الشركات",
      target_type: "companies",
      target_fields: [
        { key: "name", label: "اسم الشركة", required: true },
        { key: "company_type", label: "النوع", required: true },
        { key: "founded_on", label: "تاريخ التأسيس", required: true },
      ],
      columns: ["الاسم", "النوع", "التاريخ"],
      suggested_mapping: { name: "الاسم", company_type: "النوع", founded_on: "التاريخ" },
      rows: [
        {
          row_index: 2,
          raw: { الاسم: "شركة النجاح", النوع: "فرعية", التاريخ: "2024-01-01" },
          suggested_action: "link",
          suggested_target_id: null,
          match_status: "needs_review",
          match_reason: "يحتاج مراجعة",
        },
        {
          row_index: 3,
          raw: { الاسم: "شركـة النجـاح", النوع: "فرعية", التاريخ: "2024-01-01" },
          suggested_action: "create_new",
          suggested_target_id: null,
          match_status: "new",
          match_reason: "جديد",
        },
        {
          row_index: 4,
          raw: { الاسم: "5G", النوع: "فرعية", التاريخ: "2022-01-01" },
          suggested_action: "link",
          suggested_target_id: 10,
          match_status: "auto_matched",
          match_reason: "مطابقة تلقائية",
        },
      ],
      db_records: [{ id: 10, label: "5G (فرعية)" }],
    };

    render(
      <ExcelImportModal
        open={true}
        onClose={vi.fn()}
        initialData={parseData}
        file={new File(["x"], "bulk_dup.xlsx")}
        token="admin-tok"
        onCompleted={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));

    // Duplicate company name detected via Arabic normalization (tatweel stripped)
    expect(screen.getByText(/تكرار اسم الشركة «شركـة النجـاح»/)).toBeTruthy();

    // Filter to needs-review/conflict rows only -> hides row 4 (5G)
    const filterCheckbox = screen.getByLabelText(/عرض التي تحتاج مراجعة فقط/);
    fireEvent.click(filterCheckbox);
    expect(screen.queryByLabelText("ربط الصف 4")).toBeNull();
    expect(screen.getByLabelText("ربط الصف 2")).toBeTruthy();

    // Uncheck filter, then use bulk action "تجاهل غير المكتمل" -> ignores row 2 & 3 (both had issues), leaving row 4 active
    fireEvent.click(filterCheckbox);
    fireEvent.click(screen.getByRole("button", { name: "تجاهل غير المكتمل" }));

    // Now no blocking issues remain -> can advance to Step 3!
    fireEvent.click(screen.getByRole("button", { name: "التالي: المعاينة والتأكيد ←" }));
    expect(screen.getByLabelText("مرجع القرار (اختياري)")).toBeTruthy();
  });

  it("bulk creates new for unlinked rows in Step 2 (#2)", () => {
    const parseData: ExcelParseResponse = {
      file_name: "bulk_create.xlsx",
      sheets: ["المشاركون"],
      selected_sheet: "المشاركون",
      target_type: "participants",
      target_fields: [
        { key: "full_name", label: "الاسم الكامل", required: true },
        { key: "kind", label: "نوع المشاركة", required: true },
        { key: "started_on", label: "تاريخ البدء", required: true },
      ],
      columns: ["الاسم", "النوع", "التاريخ"],
      suggested_mapping: { full_name: "الاسم", kind: "النوع", started_on: "التاريخ" },
      rows: [
        {
          row_index: 2,
          raw: { الاسم: "مشارك غير مربوط", النوع: "جهد فقط", التاريخ: "2026-01-01" },
          suggested_action: "link",
          suggested_target_id: null,
          match_status: "needs_review",
          match_reason: "يحتاج مراجعة",
        },
      ],
      db_records: [],
    };

    render(
      <ExcelImportModal
        open={true}
        onClose={vi.fn()}
        initialData={parseData}
        file={new File(["x"], "bulk_create.xlsx")}
        token="admin-tok"
        onCompleted={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "التالي: ربط الصفوف ←" }));
    fireEvent.click(screen.getByRole("button", { name: "تعيين غير المربوطة ← إنشاء جديد" }));

    expect((screen.getByLabelText("ربط الصف 2") as HTMLSelectElement).value).toBe("create_new");
    fireEvent.click(screen.getByRole("button", { name: "التالي: المعاينة والتأكيد ←" }));
    expect(screen.getByLabelText("مرجع القرار (اختياري)")).toBeTruthy();
  });
});
