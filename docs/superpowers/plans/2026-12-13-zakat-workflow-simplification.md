# Zakat Workflow Simplification Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Unify all zakat pre-calculation steps (budget readiness, inline Nisab entry, calculation with simplified group summary, and final approval with impact summary) inside `ZakatScreen` and fix the permanent approval deadlock caused by stale `draft_incomplete` versions.

**Architecture:** No database migrations and no changes to `backend/calc/zakat.py`. In the backend, `compute_fiscal_year_zakat` supersedes older unapproved drafts on recompute, a new read-only `get_fiscal_year_zakat_readiness` service + `GET /api/zakat/readiness/` endpoint becomes the single source of truth for per-year readiness and the simplified group zakatable ratio, and `GET /api/zakat/` defaults to latest non-superseded versions with `rate`, `capital_end_of_year`, and `result_share`. In the frontend, `ZakatScreen.tsx` presents a 1→2→3 workflow with inline Nisab saving via existing `POST /api/settings/`, while `App.tsx` loads budgets alongside zakat and provides a direct link to Budgets.

**Tech Stack:** Django 5, Django REST Framework, PostgreSQL, pytest-django, React, TypeScript, Vitest, Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-13-zakat-workflow-simplification-design.md`

## Global Constraints

- Money uses `Decimal(18, 2)` only and rates use `Decimal(12, 8)` (`float` forbidden in backend calculations).
- All rules (`nisab`, `zakat_rate`) live in append-only `core_rule_set` with `audit_log`; never mutate `rule_set` rows or hardcode rates in UI/backend.
- Never hard-delete financial records (`ZakatCalculation`, `ZakatComponent`); supersede old drafts via `status = "superseded"`.
- UI is strictly Arabic RTL; all error messages and impact summaries are Arabic; preserve existing test hooks (`role="region"` `"شريط جاهزية الزكاة"`, `role="note"` `"تنبيه شرعي:"`, `#z-adv-amt`, `#z-adv-date`, `"تسجيل تسبيق زكاة"`).
- No DB schema migrations; all existing backend (`pytest`) and frontend (`npm test`) tests must remain green.

## Review Focus

1. **Stale `draft_incomplete` deadlock:** Computing zakat before Nisab/budgets (`v1` `draft_incomplete`), then fixing prerequisites and recomputing (`v2` `draft`), must supersede `v1`, exclude `v1` from default `GET /api/zakat/`, report `can_approve=True`, and allow approval. (Pinned in Task 1 & Task 2 & Task 3)
2. **Mid-year Nisab rule shadowing:** When an earlier `nisab` rule already exists mid-year (e.g., `2026-06-15`), `nisab.suggested_effective_from` must equal `2026-06-15` (not `2026-01-01`) so the new `RuleSet` version overrides it without leaking to 2025 or 2027. (Pinned in Task 1 & Task 2)
3. **Zero or negative own funds / non-zakat > own funds:** `zakatable_ratio_pct` must never raise `DivisionByZero` and must return `"0.00"`. (Pinned in Task 1)
4. **Subsidiary eligibility alignment:** Readiness must check only active subsidiaries with `founded_on <= fiscal_year.end_date` (excluding archived or later-founded companies), matching `_gather_group_zakat_inputs` exactly. (Pinned in Task 1)
5. **Already-approved year & fiscal-year switching in UI:** An already-approved fiscal year must report `can_approve=False` and disable `"اعتماد الزكاة"` with a clear Arabic reason; switching `zakatFyId` must refresh readiness, filtered rows, and `selectedZakatCard`. (Pinned in Task 1 & Task 3)

---

### Task 1: Backend Service — Supersede Stale Drafts & Build `get_fiscal_year_zakat_readiness`

**Files:**
- Modify: `backend/apps/zakat/services.py:241-442`
- Create Test: `backend/tests/test_zakat_workflow_simplification.py`

**Interfaces:**
- Consumes: `get_rule` (`apps.core.services`), `_gather_group_zakat_inputs` (`apps.zakat.services`), `ZakatCalculation`, `ZakatComponent`, `ZakatAdvance`, `Budget`, `Company`, `FiscalYear`.
- Produces:
  - Updated `compute_fiscal_year_zakat(...) -> list[ZakatCalculation]` (marks older `draft`/`draft_incomplete` rows for the same `(person, fiscal_year)` as `SUPERSEDED` when a new version is saved).
  - `get_fiscal_year_zakat_readiness(*, fiscal_year: FiscalYear) -> dict[str, Any]` returning:
    ```python
    {
        "fiscal_year": {"id": int, "label": str, "start_date": str, "end_date": str},
        "nisab": {
            "is_set": bool,
            "value": str | None,
            "effective_from": str | None,
            "version": int | None,
            "suggested_effective_from": str,
        },
        "zakat_rate": {"value": str, "percent": str, "version": int},
        "subsidiaries": [
            {"id": int, "name": str, "budget_id": int | None, "budget_status": str}
        ],
        "approved_budgets_count": int,
        "required_budgets_count": int,
        "all_budgets_approved": bool,
        "latest_status": str,  # "not_calculated" | "draft_incomplete" | "draft" | "approved"
        "can_approve": bool,
        "missing_requirements": list[str],
        "group_summary": {
            "total_own_funds": str,
            "group_investments": str,
            "group_rent_advances": str,
            "group_non_zakat_total": str,
            "group_zakat_base": str,
            "zakatable_ratio_pct": str,
            "total_due": str,
            "total_advances": str,
            "total_remaining": str,
            "total_carried_out": str,
            "eligible_partners_count": int,
            "total_partners_count": int,
        },
    }
    ```

- [ ] **Step 1: Write failing service tests in `backend/tests/test_zakat_workflow_simplification.py`**

Add tests covering:
- `test_recompute_supersedes_stale_draft_incomplete_and_enables_approval`: compute without nisab (`v1` `draft_incomplete`), set nisab + approve budget, recompute (`v2` `draft`), assert `v1.status == SUPERSEDED`, `readiness["latest_status"] == "draft"`, `readiness["can_approve"] is True`, then `approve_fiscal_year_zakat` succeeds and `readiness["latest_status"] == "approved"` and `readiness["can_approve"] is False`.
- `test_readiness_suggested_effective_from_handles_mid_year_nisab`: set nisab at `2026-06-15`, assert `readiness["nisab"]["suggested_effective_from"] == "2026-06-15"`; for 2027 with no nisab, assert `suggested_effective_from == "2027-01-01"` and `is_set is False`.
- `test_readiness_excludes_archived_and_future_subsidiaries`: create an archived subsidiary and a subsidiary founded in 2027; assert 2026 readiness requires only the active 2026 subsidiary and lists exact `budget_status` (`missing`/`draft`/`submitted`/`approved`).
- `test_readiness_group_summary_and_zero_own_funds_safe`: verify `group_zakat_base` and `zakatable_ratio_pct` with real calculations (e.g. `1300000 / 2000000 -> "65.00"`), and verify zero own funds returns `"0.00"` with no `DivisionByZero`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `pytest backend/tests/test_zakat_workflow_simplification.py -v`
Expected: FAIL (`ImportError` for `get_fiscal_year_zakat_readiness` and assertion failure on stale `draft_incomplete` status).

- [ ] **Step 3: Implement stale draft superseding and `get_fiscal_year_zakat_readiness` in `backend/apps/zakat/services.py`**

1. In `compute_fiscal_year_zakat`, right after saving a newly created `calc_obj` (the `else` branch where `existing_draft` was not reused), mark any earlier `DRAFT` or `DRAFT_INCOMPLETE` calculations for `(person_id=pid, fiscal_year=fiscal_year)` excluding `calc_obj.pk` as `SUPERSEDED` (updating `status`, `updated_by`, `updated_at`).
2. Add helper `_resolve_nisab_for_year(fiscal_year: FiscalYear)` returning `(nisab_val, effective_from, version)` using `get_rule("nisab", fiscal_year.end_date)` where `effective_from >= fiscal_year.start_date` and value parses to positive `Decimal`. Reuse it in both `compute_fiscal_year_zakat` and `get_fiscal_year_zakat_readiness`.
3. Add `get_fiscal_year_zakat_readiness(*, fiscal_year: FiscalYear) -> dict[str, Any]`:
   - Resolve `zakat_rate` via `get_rule("zakat_rate", fiscal_year.end_date)`; format `percent` as trimmed decimal percent string (e.g., `Decimal("0.026") * 100` → `"2.6%"`).
   - Resolve `nisab` via `_resolve_nisab_for_year`; compute `suggested_effective_from`: latest `RuleSet(key="nisab", effective_from__gte=fy.start_date, effective_from__lte=fy.end_date)` date if any exists, otherwise `fy.start_date`.
   - Query active subsidiaries with `type=SUBSIDIARY, is_active=True, founded_on__lte=fy.end_date`; for each, inspect latest non-superseded `Budget` for `fiscal_year` (`approved` > `submitted` > `draft` > `missing`).
   - Query latest calculation per person for `fiscal_year` (excluding `SUPERSEDED`, taking highest `version` per `person_id`) to determine `latest_status`, `can_approve`, and `group_summary` (computing `group_zakat_base = max(ZERO, total_own_funds - group_non_zakat_total)` and `zakatable_ratio_pct = round_money((group_zakat_base * Decimal("100")) / total_positive_own_funds)` when `total_positive_own_funds > ZERO` else `ZERO`).
   - Populate `missing_requirements` in Arabic for missing Nisab and each unapproved subsidiary by name (or `"لا توجد شركات فرعية نشطة لهذه السنة."` if none).

- [ ] **Step 4: Run tests to verify they pass**

Run: `pytest backend/tests/test_zakat_workflow_simplification.py backend/tests/test_phase9_zakat.py backend/tests/test_phase10_corrections.py -v`
Expected: ALL PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/apps/zakat/services.py backend/tests/test_zakat_workflow_simplification.py
git commit -m "feat(zakat): supersede stale drafts and add fiscal year readiness service"
```

---

### Task 2: Backend API — `GET /api/zakat/readiness/` & Enrich/Filter `GET /api/zakat/`

**Files:**
- Modify: `backend/apps/core/api.py:96-102`, `backend/apps/core/api.py:1328-1396`
- Modify: `backend/config/urls.py:128-131`
- Modify Test: `backend/tests/test_zakat_workflow_simplification.py`

**Interfaces:**
- Consumes: `get_fiscal_year_zakat_readiness` from `apps.zakat.services`.
- Produces:
  - `GET /api/zakat/readiness/?fiscal_year_id=<int>` (returns `200` with readiness JSON; `400` if `fiscal_year_id` missing/invalid; `404` if fiscal year not found; `IsAuthenticated`).
  - `GET /api/zakat/` (returns latest non-superseded version per `(person_id, fiscal_year_id)` by default, or all versions if `?include_superseded=true`; adds `"rate"`, `"capital_end_of_year"`, `"result_share"` strings to each row).

- [ ] **Step 1: Write failing API tests in `backend/tests/test_zakat_workflow_simplification.py`**

Add `TestZakatReadinessAndWorkflowAPI` covering:
- `test_readiness_endpoint_requires_fiscal_year_id_and_returns_snapshot`: missing param → 400; valid `fiscal_year_id` → 200 with `nisab`, `zakat_rate`, `subsidiaries`, `group_summary`, `missing_requirements`.
- `test_end_to_end_recompute_via_api_filters_superseded_and_approves`:
  1. `POST /api/zakat/` before Nisab → `v1` `draft_incomplete`.
  2. `POST /api/settings/` with `key="nisab"`, `value="600000.00"`, `effective_from=readiness["nisab"]["suggested_effective_from"]` → 201.
  3. `POST /api/zakat/` again → `v2` `draft`.
  4. `GET /api/zakat/` returns only `v2` rows (no `draft_incomplete`!), each containing `rate`, `capital_end_of_year`, `result_share`.
  5. `GET /api/zakat/?include_superseded=true` includes `v1` (`superseded`).
  6. `GET /api/zakat/readiness/?fiscal_year_id=...` has `can_approve=True`, `latest_status="draft"`.
  7. `POST /api/zakat/approve/` → 200; subsequent readiness has `latest_status="approved"`, `can_approve=False`.

- [ ] **Step 2: Run API tests to verify they fail**

Run: `pytest backend/tests/test_zakat_workflow_simplification.py::TestZakatReadinessAndWorkflowAPI -v`
Expected: FAIL (404 on `/api/zakat/readiness/`).

- [ ] **Step 3: Wire `zakat_readiness_view` and update `zakat_view` in `backend/apps/core/api.py` and `backend/config/urls.py`**

1. Import `get_fiscal_year_zakat_readiness` in `backend/apps/core/api.py`.
2. Add `zakat_readiness_view(request: Request) -> Response` with `@api_view(["GET"])` and `@permission_classes([IsAuthenticated])`, parsing `fiscal_year_id` query param (returning Arabic 400 if missing/non-int, `get_object_or_404(FiscalYear, pk=...)`), returning `Response(get_fiscal_year_zakat_readiness(fiscal_year=fy))`.
3. Register `path("api/zakat/readiness/", api.zakat_readiness_view, name="api-zakat-readiness")` in `backend/config/urls.py`.
4. Update `zakat_view` (`GET`):
   - Prefetch `"components"` alongside `select_related("person", "fiscal_year")`.
   - Unless `request.query_params.get("include_superseded") in ("1", "true", "yes")`, filter out `status=ZakatCalculation.Status.SUPERSEDED` and keep only the highest `version` per `(person_id, fiscal_year_id)`.
   - Include `"rate": str(c.rate)`, `"capital_end_of_year"` and `"result_share"` extracted from prefetched `c.components.all()` (default `"0.00"`).

- [ ] **Step 4: Run backend API tests to verify they pass**

Run: `pytest backend/tests/test_zakat_workflow_simplification.py backend/tests/test_phase4_api.py backend/tests/test_phase11_permissions.py -v`
Expected: ALL PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/apps/core/api.py backend/config/urls.py backend/tests/test_zakat_workflow_simplification.py
git commit -m "feat(api): add zakat readiness endpoint and return latest versions with breakdown"
```

---

### Task 3: Frontend — Unified 1→2→3 `ZakatScreen`, Inline Nisab, Simplified Group Formula & `App.tsx` Wiring

**Files:**
- Modify: `frontend/src/App.tsx:758-765`, `frontend/src/App.tsx:1474-1498`
- Modify: `frontend/src/screens/zakat/ZakatScreen.tsx`
- Modify Tests: `frontend/src/screens/Phase4Screens.test.tsx`, `frontend/src/App.test.tsx`

**Interfaces:**
- Consumes:
  - `GET /api/zakat/readiness/?fiscal_year_id=<id>`
  - `POST /api/settings/` (`{key: "nisab", value, effective_from, reason}`)
  - `GET /api/zakat/`, `POST /api/zakat/`, `POST /api/zakat/approve/`, `GET /api/zakat/advances/`, `POST /api/zakat/advances/`
- Produces:
  - `ZakatScreenProps` (adds optional `onOpenBudgets?: () => void`; all existing props remain backward compatible).
  - Unified 1→2→3 UI inside `ZakatScreen.tsx`:
    - Step 1: Per-subsidiary budget status list + `"الانتقال إلى الميزانيات"` button + inline Nisab input (`#zakat-nisab-input`) & `"حفظ النصاب"` button.
    - Step 2: `"حساب الزكاة"` button + Group Simplified Formula Card (`الوعاء الإجمالي للمجموعة` & `نسبة الجزء الزكوي`) + latest-version partner table filtered to selected fiscal year (with toggle for all years) + enriched Partner Breakdown Card (`رأس المال آخر السنة` + `نصيب النتيجة`).
    - Step 3: Live `ImpactSummary` + `"اعتماد الزكاة"` button enabled strictly on latest version status (`draft`), disabled when `draft_incomplete` or already `approved` with clear Arabic reason.
    - Separate Zakat Advances panel below (preserving `#z-adv-sub`, `#z-adv-amt`, `#z-adv-date`, `"تسجيل تسبيق زكاة"`).

- [ ] **Step 1: Write failing frontend tests in `frontend/src/screens/Phase4Screens.test.tsx`**

Add tests in the Zakat describe block:
1. `ZakatScreen shows dynamic zakat rate, per-subsidiary readiness, and saves Nisab inline`:
   - Stubs `/api/zakat/readiness/` returning `zakat_rate.percent = "2.6%"`, `nisab.is_set = false`, `nisab.suggested_effective_from = "2026-01-01"`, and one subsidiary with `budget_status = "draft"` (`PHONIST`).
   - Asserts `role="note"` shows `2.6%` (and NOT `2.5%`), shows subsidiary name and `"الانتقال إلى الميزانيات"` button calling `onOpenBudgets`.
   - Enters `"600000"` in `#zakat-nisab-input` and clicks `"حفظ النصاب"`; asserts `POST /api/settings/` was called with `{key: "nisab", value: "600000.00", effective_from: "2026-01-01", ...}`.
2. `ZakatScreen enables approval from latest version even if legacy draft_incomplete exists and shows group zakatable ratio`:
   - Passes `zakatList` with both `v1` (`draft_incomplete`) and `v2` (`draft`) for the same partner + readiness returning `can_approve: true`, `latest_status: "draft"`, `group_summary.zakatable_ratio_pct: "65.00"`, `group_summary.group_zakat_base: "1300000.00"`.
   - Asserts `"اعتماد الزكاة"` button is **enabled**, `ImpactSummary` is displayed, and `"65.00%"` / `"65%"` appears in the group summary card.
3. `ZakatScreen disables approval when fiscal year is already approved`:
   - Passes approved rows + readiness `latest_status: "approved"`, `can_approve: false`.
   - Asserts `"اعتماد الزكاة"` is disabled with `"زكاة هذه السنة معتمدة بالفعل."`.

- [ ] **Step 2: Run frontend tests to verify new tests fail**

Run: `npm --prefix frontend test -- --run src/screens/Phase4Screens.test.tsx`
Expected: FAIL on the 3 new tests.

- [ ] **Step 3: Update `frontend/src/App.tsx` and refactor `frontend/src/screens/zakat/ZakatScreen.tsx`**

1. In `frontend/src/App.tsx`:
   - Inside `else if (screen === "S13")`, also fetch `/api/budgets/` (`setBudgets(await apiFetch("/api/budgets/", fetchOpts, token))`) alongside `/api/zakat/`.
   - Pass `onOpenBudgets={() => setScreen("S06")}` to `<ZakatScreen ... />`.
2. In `frontend/src/screens/zakat/ZakatScreen.tsx`:
   - Deduplicate `zakatList` to latest non-superseded version per `(person_id, fiscal_year)` as a client-side safeguard in addition to backend filtering.
   - Fetch `/api/zakat/readiness/?fiscal_year_id=${zakatFyId}` into `readiness` state (gracefully falling back to props if unavailable/unmocked).
   - Auto-sync `selectedZakatCard` to the first row of `selectedFy` when switching fiscal years.
   - Render:
     - Readiness bar (`role="region"`, `aria-label="شريط جاهزية الزكاة"`) with `الميزانيات المعتمدة: X / Y`, active Nisab, active rate, and accurate status badge.
     - Shariah alert (`role="note"`) using `readiness?.zakat_rate?.percent || "2.6%"` and explaining the simplified formula.
     - **Step 1 panel:** Year selector + per-subsidiary budget status badges + `"الانتقال إلى الميزانيات"` button (when `onOpenBudgets` provided and budgets incomplete) + inline Nisab input (`#zakat-nisab-input` using `BudgetAmountInput`) & `"حفظ النصاب"` button (admin only).
     - **Step 2 panel:** `"حساب الزكاة"` button + Group Simplified Formula Card (`إجمالي الأموال الخاصة للمجموعة`، `غير الزكوية`، `الوعاء الإجمالي للمجموعة`، `نسبة الجزء الزكوي`) + Partner Breakdown Card (showing `رأس المال آخر السنة` + `نصيب النتيجة` when available, preserving `"يُخصم: نصيب الشريك من تسبيقات الزكاة"`) + partner table filtered by selected year (with checkbox/button toggle `"عرض كل السنوات"`).
     - **Step 3 panel (admin):** `ImpactSummary` summarizing eligible partners, total due, advances settled, and carryover + `"اعتماد الزكاة"` button disabled when `!canApprove` with clear Arabic `approveReasons` (including `"زكاة هذه السنة معتمدة بالفعل."` when approved).
     - **Separate Zakat Advances panel:** Mid-year advance registration form (`#z-adv-sub`, `#z-adv-amt`, `#z-adv-date`, `"تسجيل تسبيق زكاة"`) + advances table.

- [ ] **Step 4: Run frontend test suite and production build**

Run: `npm --prefix frontend test -- --run`
Run: `npm --prefix frontend run build`
Expected: ALL Vitest tests pass and Vite TypeScript build succeeds with 0 errors.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/App.tsx frontend/src/screens/zakat/ZakatScreen.tsx frontend/src/screens/Phase4Screens.test.tsx
git commit -m "feat(ui): unify zakat workflow 1-2-3 with inline nisab and fix approval lock"
```

---

### Task 4: Full Verification Gate

**Files:**
- Verify only (no code edits unless a check fails).

- [ ] **Step 1: Run full backend test suite**

Run: `pytest`
Expected: 100% pass, 0 failures.

- [ ] **Step 2: Run Django system checks and domain invariants**

Run:
```powershell
python backend/manage.py check
python backend/manage.py check_capital_balance
python backend/manage.py check_effort_ratios
python backend/manage.py check_budget_equation
python backend/manage.py check_distribution_sum
python backend/manage.py check_entitlement_limits
python backend/manage.py check_approver_separation
```
Expected: All commands exit 0 with no issues.

- [ ] **Step 3: Run full frontend tests and build**

Run:
```powershell
npm --prefix frontend test -- --run
npm --prefix frontend run build
```
Expected: All tests pass, build succeeds cleanly.
