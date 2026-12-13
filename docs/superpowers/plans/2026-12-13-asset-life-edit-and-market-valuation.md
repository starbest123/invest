# Asset Useful Life Editing & Yearly Market Valuation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow editing an asset's useful life (`useful_life_years`) and valuation method (`depreciation` vs `market_value`), and allow recording yearly market valuations (`AssetValuation`) per fiscal year so machines and non-depreciated assets feed budgets, zakat, and reports using their market price for that year.

**Architecture:** Extend `Asset` with `valuation_method` (`depreciation` default, `market_value`) and nullable `useful_life_years`, and add an audited `AssetValuation` table unique per `(asset, fiscal_year)`. Centralize all state resolution in `compute_asset_state_for_year` (frozen `DepreciationEntry` first, then `AssetValuation` fallback for `market_value`, or prospective/standard linear depreciation for `depreciation`) so budgets, company archive previews, reports, and the assets API stay automatically consistent.

**Tech Stack:** Django 6 / Django REST Framework / PostgreSQL (Neon in production), React + TypeScript + Vite + Vitest, Vercel.

**Spec:** [2026-12-13-asset-life-edit-and-market-valuation-design.md](file:///c:/Users/Admin/Desktop/invest/docs/superpowers/specs/2026-12-13-asset-life-edit-and-market-valuation-design.md)

## Global Constraints

- Append-only `assets_depreciation_entry` (`🔒`) MUST NEVER be updated or deleted for already-approved fiscal years.
- Existing assets (113 rows in production) default to `valuation_method="depreciation"` with existing `useful_life_years` intact; zero data loss on migration.
- `Asset.useful_life_years` is required (`>= 1`) when `valuation_method == "depreciation"`, and nullable (`None`) when `valuation_method == "market_value"`.
- `AssetValuation.market_value` must be `>= Decimal("0.00")` (`0.00` is valid).
- All asset edits and market valuations must write `AuditLog` entries and respect archived subsidiary blocks (`subsidiary.is_active == False`).
- Editing `useful_life_years` or `valuation_method` on an approved asset is admin-only (effort partner of the subsidiary may edit unapproved draft assets); setting `AssetValuation` on an open year is permitted for both `admin` and the subsidiary's effort partner.
- Production deploys on Vercel do NOT auto-run Django migrations; migration `0003` must be applied to production PostgreSQL before/with deployment.

## Review Focus

1. **Switching a `depreciation` asset to `market_value` and back:** Switching to `market_value` clears/ignores `useful_life_years` cleanly (`amount=0.00`, `accumulated=0.00`), while switching back to `depreciation` without providing `useful_life_years >= 1` must be rejected with a clear Arabic validation error (covered in Task 2 & Task 3 tests).
2. **Editing `useful_life_years` after a past year is locked in `DepreciationEntry`:** Past locked rows stay untouched; remaining `net_after` from the last locked year depreciates prospectively over remaining life, and setting `useful_life_years` so `end_of_life <= last_locked_fy.end_date` is rejected (covered in Task 2 tests).
3. **Editing `AssetValuation` on a locked fiscal year (budget already approved):** Must be rejected (`400`) when a `DepreciationEntry` already exists for `(asset, fiscal_year)` (covered in Task 2 & Task 3 tests).
4. **Unvalued `market_value` asset in a new open year:** Falls back to the most recent prior `AssetValuation` (or `original_value` if never valued) with `needs_valuation=True`, and shows a visible warning badge in UI without crashing budgets or company archive previews (covered in Task 2, Task 3 & Task 4 tests).
5. **Cross-subsidiary effort partner permissions & zero market value (`0.00`):** An effort partner of Sub A cannot edit or value an asset of Sub B (`403`), and setting `market_value="0.00"` is accepted and flows `0.00` into budgets (covered in Task 2 & Task 3 tests).

---

## File Structure

- **Modify:** `backend/apps/assets/models.py` — add `Asset.ValuationMethod`, `valuation_method`, nullable `useful_life_years`, conditional check constraint, and `AssetValuation` model.
- **Create:** `backend/apps/assets/migrations/0003_asset_valuation_method_and_market_valuations.py` — schema migration for `Asset` + `AssetValuation`.
- **Modify:** `backend/apps/core/reset_service.py` — include `AssetValuation` (`assets_asset_valuation`) in truncate, preview, and backup export lists.
- **Modify:** `backend/apps/assets/services.py` — update `create_asset`, `compute_asset_state_for_year`, `generate_depreciation_entries_for_year`; add `AssetYearState`, `update_asset`, `set_asset_market_valuation`, `compute_asset_display_schedule`.
- **Modify:** `backend/apps/companies/services.py` — switch archive preview asset valuation to `compute_asset_state_for_year` so `market_value` assets work accurately.
- **Modify:** `backend/apps/reports/services.py` — add `valuation_method` display column to `assets_depreciation` report and use `compute_asset_state_for_year` when no `DepreciationEntry` exists yet.
- **Modify:** `backend/apps/core/api.py` & `backend/config/urls.py` — update `assets_view` (`GET` with `fiscal_year`/`fiscal_year_id`, `POST` with `valuation_method`), add `asset_detail_view` (`PATCH /api/assets/<asset_id>/`) and `asset_valuation_view` (`PUT /api/assets/<asset_id>/valuations/<fiscal_year_id>/`).
- **Modify:** `frontend/src/screens/assets/AssetsScreen.tsx`, `frontend/src/App.tsx`, `frontend/src/i18n/technicalLabels.ts`, `frontend/src/screens/admin/AdminSettingsScreen.tsx` — add valuation method selection, Edit Asset drawer, Yearly Market Valuation modal, badges, and global year query sync.
- **Modify Docs:** `DATA_MODEL.md`, `CALCULATIONS.md`, `WORKFLOWS.md`, `GLOSSARY.md`.
- **Tests:** `backend/tests/test_asset_valuation_and_edit.py` (new), `frontend/src/screens/Phase4Screens.test.tsx`, `frontend/src/App.test.tsx`.

---

### Task 1: Asset Schema, `AssetValuation` Model, Migration, and Reset Wiring

**Files:**
- Modify: `backend/apps/assets/models.py:13-94`
- Create: `backend/apps/assets/migrations/0003_asset_valuation_method_and_market_valuations.py`
- Modify: `backend/apps/core/reset_service.py:17,77-80,109-112,196-199`
- Test: `backend/tests/test_asset_valuation_and_edit.py`

**Interfaces:**
- Produces:
  - `Asset.ValuationMethod` (`DEPRECIATION = "depreciation"`, `MARKET_VALUE = "market_value"`)
  - `Asset.valuation_method: CharField(default="depreciation")`
  - `Asset.useful_life_years: PositiveSmallIntegerField(null=True, blank=True)`
  - `AssetValuation(BaseAuditedModel)` with fields `asset`, `fiscal_year`, `market_value`, `note`, `db_table="assets_asset_valuation"`, `UniqueConstraint(fields=["asset", "fiscal_year"])`, `CheckConstraint(market_value >= 0.00)`.

- [ ] **Step 1: Write failing model & constraint tests in `backend/tests/test_asset_valuation_and_edit.py`**

```python
@pytest.mark.django_db
def test_asset_valuation_model_constraints_and_defaults(asset_edit_setup):
    sub = asset_edit_setup["sub"]
    fy_2026 = asset_edit_setup["fy_2026"]

    dep_asset = Asset.objects.create(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="أصل خطي",
        original_value=Decimal("100000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=5,
    )
    assert dep_asset.valuation_method == Asset.ValuationMethod.DEPRECIATION

    mkt_asset = Asset.objects.create(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="CNC",
        original_value=Decimal("1320000.00"),
        acquired_on=date(2022, 1, 1),
        valuation_method=Asset.ValuationMethod.MARKET_VALUE,
        useful_life_years=None,
    )
    val = AssetValuation.objects.create(
        asset=mkt_asset,
        fiscal_year=fy_2026,
        market_value=Decimal("0.00"),
        note="خارج الخدمة عملياً",
    )
    assert val.market_value == Decimal("0.00")

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            Asset.objects.create(
                subsidiary=sub,
                category="العتاد والتجهيزات",
                name="خطأ بدون سنوات",
                original_value=Decimal("50000.00"),
                acquired_on=date(2026, 1, 1),
                valuation_method=Asset.ValuationMethod.DEPRECIATION,
                useful_life_years=None,
            )

    with pytest.raises(IntegrityError):
        with transaction.atomic():
            AssetValuation.objects.create(
                asset=mkt_asset,
                fiscal_year=fy_2026,
                market_value=Decimal("-1.00"),
            )
```

- [ ] **Step 2: Run test to verify it fails**

Run: `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest tests/test_asset_valuation_and_edit.py -v`  
Expected: FAIL (`ImportError: cannot import name 'AssetValuation'`).

- [ ] **Step 3: Update `backend/apps/assets/models.py`, create migration `0003`, and register `assets_asset_valuation` in `backend/apps/core/reset_service.py`**

- In `backend/apps/assets/models.py`:
  - Add `class ValuationMethod(models.TextChoices)` with `DEPRECIATION = "depreciation", "اهتلاك خطي"` and `MARKET_VALUE = "market_value", "تقييم سوقي سنوي"`.
  - Add `valuation_method = models.CharField(max_length=20, choices=ValuationMethod.choices, default=ValuationMethod.DEPRECIATION, db_index=True)`.
  - Change `useful_life_years = models.PositiveSmallIntegerField(null=True, blank=True)`.
  - Replace `chk_asset_useful_life_positive` with `Q(valuation_method="market_value") | Q(valuation_method="depreciation", useful_life_years__gt=0)`.
  - Define `AssetValuation(BaseAuditedModel)` with `db_table = "assets_asset_valuation"`, `UniqueConstraint(fields=["asset", "fiscal_year"], name="uq_assets_valuation_asset_year")`, and `CheckConstraint(condition=Q(market_value__gte=Decimal("0.00")), name="chk_asset_valuation_non_negative")`.
- Generate migration with `python manage.py makemigrations assets --name asset_valuation_method_and_market_valuations` and inspect it to confirm zero destructive drops.
- In `backend/apps/core/reset_service.py`: import `AssetValuation`, add `"assets_asset_valuation"` right before `"assets_asset"` in `OPERATIONAL_TRUNCATE_TABLES`, add `"asset_valuations": AssetValuation.objects.count()` in `get_reset_preview`, and add `("assets_asset_valuation", AssetValuation.objects.order_by("id"))` in `build_reset_backup`.

- [ ] **Step 4: Run test to verify it passes**

Run: `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest tests/test_asset_valuation_and_edit.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add backend/apps/assets/models.py backend/apps/assets/migrations/0003_asset_valuation_method_and_market_valuations.py backend/apps/core/reset_service.py backend/tests/test_asset_valuation_and_edit.py
git commit -m "feat(assets): add valuation_method and AssetValuation model"
```

---

### Task 2: Domain Services, Prospective Life Edit, Budget/Archive/Report Integration

**Files:**
- Modify: `backend/apps/assets/services.py:21-221`
- Modify: `backend/apps/companies/services.py:82,210-241`
- Modify: `backend/apps/reports/services.py:831-895`
- Test: `backend/tests/test_asset_valuation_and_edit.py`

**Interfaces:**
- Consumes: `Asset.ValuationMethod`, `AssetValuation` (Task 1), `compute_asset_depreciation_for_year`, `compute_asset_schedule`, `compute_useful_life_end_date` (`calc.depreciation`).
- Produces:
  - `create_asset(*, subsidiary, category, name, original_value, acquired_on, useful_life_years=None, valuation_method=Asset.ValuationMethod.DEPRECIATION, entered_by=None, decision_ref="") -> Asset`
  - `update_asset(*, asset: Asset, actor: Any, valuation_method: str | None = None, useful_life_years: int | None = ..., reason: str = "", decision_ref: str = "") -> Asset`
  - `set_asset_market_valuation(*, asset: Asset, fiscal_year: FiscalYear, market_value: Decimal, note: str = "", actor: Any = None, decision_ref: str = "") -> AssetValuation`
  - `resolve_asset_market_valuation(*, asset: Asset, fiscal_year: FiscalYear) -> tuple[Decimal, bool, str]` returning `(effective_value, needs_valuation, note)`
  - `compute_asset_state_for_year(*, asset: Asset, fiscal_year: FiscalYear) -> YearlyDepreciationRow` (respects locked `DepreciationEntry`, `market_value` valuations, and prospective life edit after locked years)
  - `compute_asset_display_schedule(*, asset: Asset) -> list[dict[str, Any]]` (returns yearly schedule rows honoring locked entries for `depreciation`, or `[]` for `market_value`)

- [ ] **Step 1: Write failing service tests covering all 5 Review Focus cases in `backend/tests/test_asset_valuation_and_edit.py`**

Add tests for:
1. `test_create_market_value_asset_and_budget_integration`: Create & approve a `market_value` machine (`1,320,000.00`), check unvalued fallback (`net_after=1,320,000.00`, `amount=0.00`, `needs_valuation=True`), set 2026 market value to `1,150,000.00`, verify `get_subsidiary_net_investments_by_category` returns `1,150,000.00`, verify `0.00` is also accepted and flows to budget, and verify `generate_depreciation_entries_for_year` freezes `net_after` with `amount=0.00`.
2. `test_market_valuation_blocked_on_locked_year_or_non_market_asset`: Setting valuation after `DepreciationEntry` exists for that `(asset, fy)` raises `AssetValidationError`; setting valuation on a `depreciation` asset raises `AssetValidationError`.
3. `test_update_asset_life_before_and_after_locked_year`:
   - Before any `DepreciationEntry`: changing `useful_life_years` from `10` to `5` immediately changes 2026 `amount` from `2,700.00` to `5,400.00`.
   - After 2026 is locked in `DepreciationEntry` (e.g. `120,000`, acquired `2026-01-01`, `4` years -> 2026 locked `amount=30,000`, `net=90,000`): changing `useful_life_years` from `4` to `7` keeps 2026 frozen at `30,000.00` and depreciates remaining `90,000.00` over the 6 remaining years (`2027..2032`, `15,000.00/yr`, closing at `0.00` in 2032); changing `useful_life_years` to `1` (`end_of_life <= 2026-12-31`) raises `AssetValidationError`.
4. `test_switch_asset_between_depreciation_and_market_value`: Switching `depreciation -> market_value` sets `useful_life_years=None`; switching `market_value -> depreciation` without `useful_life_years >= 1` raises `AssetValidationError`; switching back with `useful_life_years=5` succeeds and logs `AuditLog`.
5. `test_company_archive_preview_and_report_support_market_value`: Archive preview (`get_company_archive_preview`) and `generate_report("assets_depreciation")` return the market value `net_after` and include `valuation_method`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest tests/test_asset_valuation_and_edit.py -v`  
Expected: FAIL (`ImportError: cannot import name 'update_asset'`).

- [ ] **Step 3: Implement service layer updates**

- In `backend/apps/assets/services.py`:
  - Update `create_asset` to accept `valuation_method` (default `DEPRECIATION`) and optional `useful_life_years`; validate `valuation_method in {DEPRECIATION, MARKET_VALUE}`, require positive integer `useful_life_years` only when `DEPRECIATION`, force `useful_life_years=None` when `MARKET_VALUE`.
  - Implement `update_asset`: validate `subsidiary.is_active`, validate `valuation_method` & `useful_life_years`, reject reducing `useful_life_years` so `end_of_life <= last_locked_entry.fiscal_year.end_date` when locked `DepreciationEntry` rows exist, save and write `audit(action="update_asset", ...)`.
  - Implement `resolve_asset_market_valuation`: query `AssetValuation` for `(asset, fiscal_year)`; if missing, query latest prior `AssetValuation` (`fiscal_year__start_date__lt=fiscal_year.start_date`) ordered by `-fiscal_year__start_date`; if still missing, fall back to `asset.original_value`; return `(val, is_fallback, note)`.
  - Implement `set_asset_market_valuation`: validate `subsidiary.is_active`, `asset.valuation_method == MARKET_VALUE`, `market_value >= 0.00`, and no existing `DepreciationEntry(asset=asset, fiscal_year=fiscal_year)`; upsert `AssetValuation` and write `audit(action="set_asset_market_valuation", ...)`.
  - Update `compute_asset_state_for_year`:
    1. Check `DepreciationEntry.objects.filter(asset=asset, fiscal_year=fiscal_year).first()` — if found, return its locked `YearlyDepreciationRow`.
    2. If `asset.valuation_method == MARKET_VALUE`: call `resolve_asset_market_valuation`, return `YearlyDepreciationRow(year_label=year_int, days_counted=0, amount=ZERO, accumulated_after=ZERO, net_after=val)`.
    3. If `asset.valuation_method == DEPRECIATION`: check latest prior locked `DepreciationEntry` (`fiscal_year__end_date__lt=fiscal_year.start_date`); if none, call `compute_asset_depreciation_for_year` from `asset.acquired_on`; if a prior locked entry exists, compute prospectively over the remaining life (`remaining_start = last_locked.fiscal_year.end_date + timedelta(days=1)`, `remaining_end = compute_useful_life_end_date(acquired_on=asset.acquired_on, useful_life_years=asset.useful_life_years)[0]`, remaining years fraction from `remaining_start` to `remaining_end` on `last_locked.net_after`, adding `last_locked.accumulated_after`).
  - Implement `compute_asset_display_schedule(asset)` returning `[]` for `market_value` and full schedule (combining locked entries + open years via `compute_asset_state_for_year`-compatible logic) for `depreciation`.
- In `backend/apps/companies/services.py`: replace direct `compute_asset_depreciation_for_year` call in `get_company_archive_preview` with `compute_asset_state_for_year` when `latest_fy` exists (or market value fallback / depreciation otherwise).
- In `backend/apps/reports/services.py`: in `assets_depreciation` branch, add `"valuation_method"` column (`"تقييم سوقي"` / `"اهتلاك خطي"`) and when no `DepreciationEntry` exists yet, use `compute_asset_state_for_year` for the selected/latest fiscal year rather than hardcoded `original_value`.

- [ ] **Step 4: Run asset & regression tests to verify they pass**

Run: `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest tests/test_asset_valuation_and_edit.py tests/test_phase5_assets.py tests/test_phase7_budgets.py tests/test_phase14_reports.py tests/test_company_archive_rules.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add backend/apps/assets/services.py backend/apps/companies/services.py backend/apps/reports/services.py backend/tests/test_asset_valuation_and_edit.py
git commit -m "feat(assets): add update_asset, market valuations, and budget/report integration"
```

---

### Task 3: REST API Endpoints & Permissions

**Files:**
- Modify: `backend/apps/core/api.py:860-944,2260-2275`
- Modify: `backend/config/urls.py:86-92`
- Test: `backend/tests/test_asset_valuation_and_edit.py`

**Interfaces:**
- Consumes: `create_asset`, `update_asset`, `set_asset_market_valuation`, `resolve_asset_market_valuation`, `compute_asset_state_for_year`, `compute_asset_display_schedule` (Task 2).
- Produces:
  - `GET /api/assets/?fiscal_year=<label>&fiscal_year_id=<id>` returning asset rows with `valuation_method`, `useful_life_years`, `fiscal_year_id`, `fiscal_year_label`, `is_year_locked`, `needs_valuation`, `current_valuation_note`, `valuations`, `year_depreciation`, `accumulated_depreciation`, `net_value`, `schedule`.
  - `POST /api/assets/` accepting optional `valuation_method` (default `"depreciation"`), optional `useful_life_years` when `"market_value"`, and optional `initial_market_value` + `fiscal_year_id` (if provided for `"market_value"`, calls `set_asset_market_valuation` in the same request).
  - `PATCH /api/assets/<int:asset_id>/` updating `valuation_method` and/or `useful_life_years` (`admin` for approved assets; `admin` or owning effort partner for draft assets).
  - `PUT /api/assets/<int:asset_id>/valuations/<int:fiscal_year_id>/` setting `{ "market_value": "1150000.00", "note": "..." }` (`admin` or owning effort partner when year is open).

- [ ] **Step 1: Write failing API & permission tests in `backend/tests/test_asset_valuation_and_edit.py`**

Add tests for:
1. `test_api_create_market_value_asset_and_list_with_fiscal_year_filter`: POST `valuation_method="market_value"` (no `useful_life_years`), GET `/api/assets/?fiscal_year=2026` returns `needs_valuation=True`, `valuation_method="market_value"`, `useful_life_years=None`, `year_depreciation="0.00"`, `net_value="1320000.00"`.
2. `test_api_patch_asset_life_and_valuation_method_permissions`:
   - `admin` PATCHes approved asset `useful_life_years` (`10 -> 5`) -> `200`, updated `year_depreciation` reflects `5` years.
   - Effort partner PATCHing an approved asset -> `403`.
   - Effort partner of Sub A PATCHing own draft asset -> `200`; PATCHing Sub B draft asset -> `403`.
3. `test_api_put_market_valuation_permissions_and_lock`:
   - Effort partner of Sub A PUTs `/api/assets/<id>/valuations/<fy_2026>/` with `{"market_value": "1100000.00", "note": "تقدير السوق"}` -> `200`; GET returns `needs_valuation=False`, `net_value="1100000.00"`, and entry in `valuations`.
   - Effort partner of Sub B PUTs on Sub A's asset -> `403`.
   - PUTting `market_value: "0.00"` -> `200`.
   - PUTting after `DepreciationEntry` locks `(asset, fy_2026)` -> `400`.

- [ ] **Step 2: Run API tests to verify they fail**

Run: `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest tests/test_asset_valuation_and_edit.py -k api -v`  
Expected: FAIL (`404` on PATCH/PUT routes).

- [ ] **Step 3: Implement API endpoints in `backend/apps/core/api.py` and register URLs in `backend/config/urls.py`**

- Update `assets_view`:
  - Resolve `target_fy` from `request.query_params.get("fiscal_year_id")` or `request.query_params.get("fiscal_year")` (label), falling back to `FiscalYear.objects.order_by("-start_date").first()`.
  - Prefetch `valuations__fiscal_year` and `depreciation_entries__fiscal_year` to avoid N+1 queries on 113+ assets!
  - Include new fields in GET response and support `valuation_method` (and optional `initial_market_value`) on POST.
- Add `asset_detail_view` (`@api_view(["PATCH"])`) and `asset_valuation_view` (`@api_view(["PUT"])`) in `backend/apps/core/api.py`.
- Register `api/assets/<int:asset_id>/` and `api/assets/<int:asset_id>/valuations/<int:fiscal_year_id>/` in `backend/config/urls.py`.

- [ ] **Step 4: Run API & permission tests to verify they pass**

Run: `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest tests/test_asset_valuation_and_edit.py tests/test_phase11_permissions.py tests/test_fix_deferred_assets.py -v`  
Expected: PASS.

- [ ] **Step 5: Commit**

```powershell
git add backend/apps/core/api.py backend/config/urls.py backend/tests/test_asset_valuation_and_edit.py
git commit -m "feat(api): add asset edit and yearly market valuation endpoints"
```

---

### Task 4: Frontend Assets Screen (Method Selector, Edit Drawer, Yearly Valuation Modal)

**Files:**
- Modify: `frontend/src/screens/assets/AssetsScreen.tsx:1-490`
- Modify: `frontend/src/App.tsx:753-755,1438-1464`
- Modify: `frontend/src/i18n/technicalLabels.ts` (add `update_asset`, `set_asset_market_valuation`, `AssetValuation`)
- Modify: `frontend/src/screens/admin/AdminSettingsScreen.tsx` (add `asset_valuations: "تقييمات الأصول السوقية"` label)
- Test: `frontend/src/screens/Phase4Screens.test.tsx`, `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes: `GET /api/assets/?fiscal_year=<label>`, `POST /api/assets/`, `PATCH /api/assets/<id>/`, `PUT /api/assets/<id>/valuations/<fy_id>/` (Task 3).
- Produces:
  - Updated `AssetsScreenProps` accepting `fiscalYears?: any[]` and `globalFyLabel?: string` (optional for backward compatibility with existing tests).
  - Add Asset drawer supporting `valuation_method` (`depreciation` | `market_value`).
  - Edit Asset drawer (`تعديل`) for changing `useful_life_years` and/or switching `valuation_method`.
  - Yearly Market Valuation modal (`تقييم السنة`) for entering `market_value` + `note` per fiscal year and viewing recorded yearly valuations with locked badges.

- [ ] **Step 1: Write failing Vitest tests in `frontend/src/screens/Phase4Screens.test.tsx`**

Add tests for:
1. Creating a `market_value` asset hides `مدة الاهتلاك (بالسنوات)` and POSTs `{ valuation_method: "market_value", useful_life_years: null }`.
2. Clicking `تعديل` on an approved asset (as `admin`) opens the edit drawer, changes `useful_life_years` or switches to `تقييم سوقي سنوي`, and calls `PATCH /api/assets/<id>/`.
3. Clicking `تقييم السنة` on a `market_value` asset opens the yearly valuation modal, displays the `لم يُقيَّم` badge when `needs_valuation=true`, allows entering `market_value` (including `0.00`) + `note`, and calls `PUT /api/assets/<id>/valuations/<fy_id>/`.

- [ ] **Step 2: Run Vitest on `Phase4Screens.test.tsx` to verify failure**

Run: `Set-Location c:\Users\Admin\Desktop\invest\frontend; npx vitest run src/screens/Phase4Screens.test.tsx`  
Expected: FAIL (missing `valuation_method` select / `تعديل` / `تقييم السنة` controls).

- [ ] **Step 3: Implement frontend changes**

- In `frontend/src/screens/assets/AssetsScreen.tsx`:
  - Add `valuation_method` select in Add Asset drawer (`اهتلاك خطي (بالسنوات)` vs `تقييم سوقي سنوي (آلات...)`); hide `مدة الاهتلاك` & linear preview when `market_value` is selected; include `valuation_method` in POST payload.
  - Add `تعديل` button (shown to `isAdmin` or for unapproved draft assets) opening an Edit Asset `Drawer` (`PATCH /api/assets/${editingAsset.id}/`) with `valuation_method` and `useful_life_years` fields.
  - Add `تقييم السنة` button on `market_value` rows opening a Market Valuation modal (`PUT /api/assets/${asset.id}/valuations/${fyId}/`) with fiscal year dropdown, `BudgetAmountInput` allowing `0.00`, optional note input, and a table of existing `valuations` showing locked status.
  - Display clear badges in `سجل الأصول`: `تقييم سوقي` in the years column, `—` in `قسط السنة`, and an amber tag `لم يُقيَّم لـ ${a.fiscal_year_label}` next to `القيمة الصافية` when `a.needs_valuation` is true.
  - Pass current `globalFyLabel` when reloading `/api/assets/` after mutations.
- In `frontend/src/App.tsx`:
  - Send `?fiscal_year=${encodeURIComponent(globalFyLabel)}` in `S12` fetch when `globalFyLabel` is non-empty.
  - Pass `fiscalYears={fiscalYears}` and `globalFyLabel={globalFyLabel}` to `<AssetsScreen>`.
- Update `frontend/src/i18n/technicalLabels.ts` and `frontend/src/screens/admin/AdminSettingsScreen.tsx` with Arabic labels for the new audit actions and reset count.

- [ ] **Step 4: Run full frontend tests and production build**

Run: `Set-Location c:\Users\Admin\Desktop\invest\frontend; npm test -- --run; if ($LASTEXITCODE -eq 0) { npm run build }`  
Expected: All Vitest tests PASS and `tsc -b && vite build` succeeds cleanly.

- [ ] **Step 5: Commit**

```powershell
git add frontend/src/screens/assets/AssetsScreen.tsx frontend/src/App.tsx frontend/src/i18n/technicalLabels.ts frontend/src/screens/admin/AdminSettingsScreen.tsx frontend/src/screens/Phase4Screens.test.tsx
git commit -m "feat(frontend): add asset life editing and yearly market valuation UI"
```

---

### Task 5: Documentation, Full Verification, Production Migration & Live Deployment

**Files:**
- Modify: `DATA_MODEL.md` (§6 Assets)
- Modify: `CALCULATIONS.md` (§5 Depreciation & Market Valuation)
- Modify: `WORKFLOWS.md` (W10)
- Modify: `GLOSSARY.md` (Assets section)

**Interfaces:**
- Consumes: Tasks 1–4.
- Produces: Updated docs, verified full test suites, migrated production Neon database, deployed production build on `https://invest-xi-five.vercel.app/`, and live browser verification.

- [ ] **Step 1: Update `DATA_MODEL.md`, `CALCULATIONS.md`, `WORKFLOWS.md`, and `GLOSSARY.md`**

Document `Asset.valuation_method`, nullable `useful_life_years`, `AssetValuation`, editing rules, and market-value feeding into budgets/zakat.

- [ ] **Step 2: Run full backend and frontend verification**

Run:
- `Set-Location c:\Users\Admin\Desktop\invest\backend; python -m pytest -q` (verify all asset/calc/budget/zakat/report/api tests pass)
- `Set-Location c:\Users\Admin\Desktop\invest\frontend; npm test -- --run; npm run build`

- [ ] **Step 3: Commit docs and push to `origin master`**

```powershell
git add DATA_MODEL.md CALCULATIONS.md WORKFLOWS.md GLOSSARY.md docs/superpowers/specs/2026-12-13-asset-life-edit-and-market-valuation-design.md docs/superpowers/plans/2026-12-13-asset-life-edit-and-market-valuation.md
git commit -m "docs(assets): document useful life editing and yearly market valuation"
git push origin master
```

- [ ] **Step 4: Apply Django migration `0003` to production database and deploy production on Vercel**

- Apply `0003_asset_valuation_method_and_market_valuations` safely to the production Neon Postgres database (verify columns/table + `django_migrations` record, preserving all 113 existing assets with `valuation_method='depreciation'`).
- Trigger Vercel production deployment (`create_deployment` with `target: "production"`) and confirm `state == "READY"` on `https://invest-xi-five.vercel.app/`.

- [ ] **Step 5: Verify live on `https://invest-xi-five.vercel.app/` via browser subagent**

- Verify the new `تعديل` button and `valuation_method` selector appear on `الأصول والاهتلاكات` and all 113 existing assets render with exact expected totals (`12,939,600.00 د.ج` original value) and zero errors.
