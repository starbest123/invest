"""Tests for simplified zakat workflow, stale draft superseding, and readiness API."""

from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.assets.services import approve_asset, create_asset
from apps.budgets.services import (
    approve_budget,
    create_budget,
    submit_budget,
    update_manual_budget_line,
)
from apps.capital.services import opening_balance
from apps.companies.models import Company, Participation
from apps.companies.services import (
    archive_company,
    create_company,
    create_participation,
    create_person,
    rebalance_effort_assignments,
    set_company_split,
)
from apps.core.services import create_fiscal_year, set_rule
from apps.distributions.services import (
    approve_distribution,
    prepare_distribution,
    review_distribution,
)
from apps.zakat.exceptions import ZakatApprovalError, ZakatValidationError
from apps.zakat.models import ZakatCalculation, ZakatCarryover
from apps.zakat.services import (
    approve_fiscal_year_zakat,
    compute_fiscal_year_zakat,
    get_fiscal_year_zakat_readiness,
    record_zakat_advance,
)

User = get_user_model()


@pytest.fixture()
def workflow_setup() -> dict[str, object]:
    """Minimal group setup mirroring Example 7.1 (X=1.2M, Y=0.8M, non-zakat=0.7M)."""
    admin_user = User.objects.create_user(username="admin_zwf", is_staff=True, is_superuser=True)
    partner_user = User.objects.create_user(username="partner_zwf")

    for k in ("grant_rate_staff", "grant_rate_charity", "grant_rate_sadaqa"):
        set_rule(
            key=k,
            value="0.00",
            effective_from=date(2025, 1, 1),
            created_by=admin_user,
        )

    parent = create_company(
        name="GROUP KDS Parent",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.PARENT,
    )
    sub = create_company(
        name="فرعية الإنتاج",
        founded_on=date(2025, 1, 1),
        company_type=Company.CompanyType.SUBSIDIARY,
    )

    person_x = create_person(full_name="الشريك أ")
    person_y = create_person(full_name="الشريك ب")

    part_x = create_participation(
        person=person_x,
        kind=Participation.Kind.EFFORT_AND_MONEY,
        started_on=date(2026, 1, 1),
    )
    part_y = create_participation(
        person=person_y,
        kind=Participation.Kind.MONEY_ONLY,
        started_on=date(2026, 1, 1),
    )

    opening_balance(
        effective_on=date(2026, 1, 1),
        capital_lines=[
            (part_x, Decimal("1000000.00")),
            (part_y, Decimal("800000.00")),
        ],
        allocation_lines=[(sub, Decimal("1800000.00"))],
        decision_ref="DEC-ZWF-OPEN",
    )

    set_company_split(
        subsidiary=sub,
        effort_share=Decimal("1.00"),
        money_share=Decimal("0.00"),
        effective_from=date(2026, 1, 1),
        decision_ref="DEC-ZWF-SPLIT",
    )
    rebalance_effort_assignments(
        subsidiary=sub,
        effective_from=date(2026, 1, 1),
        assignments=[(part_x, Decimal("1.00"))],
        decision_ref="DEC-ZWF-EFF",
    )

    fy_2026 = create_fiscal_year(year=2026)
    fy_2027 = create_fiscal_year(year=2027)

    asset = create_asset(
        subsidiary=sub,
        category="العتاد والتجهيزات",
        name="آلة رئيسية",
        original_value=Decimal("1200000.00"),
        acquired_on=date(2026, 1, 1),
        useful_life_years=2,
        entered_by=partner_user,
    )
    approve_asset(asset=asset, approved_by=admin_user)

    return {
        "admin_user": admin_user,
        "partner_user": partner_user,
        "parent": parent,
        "sub": sub,
        "person_x": person_x,
        "person_y": person_y,
        "fy_2026": fy_2026,
        "fy_2027": fy_2027,
    }


def _approve_2026_budget_and_distribution(setup: dict[str, object]) -> None:
    sub: Company = setup["sub"]  # type: ignore[assignment]
    fy_2026 = setup["fy_2026"]
    partner_user = setup["partner_user"]
    admin_user = setup["admin_user"]

    budget = create_budget(
        subsidiary=sub,
        fiscal_year=fy_2026,  # type: ignore[arg-type]
        actor=partner_user,
    )
    update_manual_budget_line(
        budget=budget,
        item_code="adv_rent",
        new_amount=Decimal("100000.00"),
        actor=partner_user,
    )
    update_manual_budget_line(
        budget=budget,
        item_code="bank_current",
        new_amount=Decimal("1300000.00"),
        actor=partner_user,
    )
    submit_budget(budget=budget, actor=partner_user)
    approve_budget(budget=budget, actor=admin_user)

    dist = prepare_distribution(
        company_result=budget.company_result,
        idempotency_key="DIST-ZWF-2026",
        actor=admin_user,
    )
    review_distribution(distribution=dist, actor=admin_user)
    approve_distribution(distribution=dist, actor=admin_user)


@pytest.mark.django_db
class TestZakatWorkflowReadinessService:
    """Task 1: stale draft superseding and readiness service behavior."""

    def test_recompute_supersedes_stale_draft_incomplete_and_enables_approval(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        fy_2026 = workflow_setup["fy_2026"]
        admin_user = workflow_setup["admin_user"]

        # 1. Compute before Nisab and before budget approval -> v1 draft_incomplete
        v1_calcs = compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        assert len(v1_calcs) == 2
        assert all(c.status == ZakatCalculation.Status.DRAFT_INCOMPLETE for c in v1_calcs)

        readiness_before = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert readiness_before["latest_status"] == "draft_incomplete"
        assert readiness_before["can_approve"] is False
        assert readiness_before["nisab"]["is_set"] is False
        assert readiness_before["all_budgets_approved"] is False
        assert len(readiness_before["missing_requirements"]) == 2

        # 2. Complete prerequisites and recompute -> v2 draft, v1 superseded
        _approve_2026_budget_and_distribution(workflow_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )
        v2_calcs = compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        assert all(c.status == ZakatCalculation.Status.DRAFT for c in v2_calcs)
        assert all(c.version == 2 for c in v2_calcs)

        for old_c in v1_calcs:
            old_c.refresh_from_db()
            assert old_c.status == ZakatCalculation.Status.SUPERSEDED

        readiness_ready = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert readiness_ready["latest_status"] == "draft"
        assert readiness_ready["can_approve"] is True
        assert readiness_ready["missing_requirements"] == []
        assert readiness_ready["zakat_rate"]["percent"] == "2.6%"

        # 3. Approve succeeds and locks year
        approved = approve_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        assert len(approved) == 2
        readiness_approved = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert readiness_approved["latest_status"] == "approved"
        assert readiness_approved["can_approve"] is False

    def test_readiness_suggested_effective_from_handles_mid_year_nisab(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        fy_2026 = workflow_setup["fy_2026"]
        fy_2027 = workflow_setup["fy_2027"]
        admin_user = workflow_setup["admin_user"]

        set_rule(
            key="nisab",
            value="550000.00",
            effective_from=date(2026, 6, 15),
            created_by=admin_user,
        )

        r2026 = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert r2026["nisab"]["is_set"] is True
        assert r2026["nisab"]["value"] == "550000.00"
        assert r2026["nisab"]["effective_from"] == "2026-06-15"
        assert r2026["nisab"]["suggested_effective_from"] == "2026-06-15"

        # 2027 has no nisab of its own; suggested date defaults to 2027-01-01
        r2027 = get_fiscal_year_zakat_readiness(fiscal_year=fy_2027)  # type: ignore[arg-type]
        assert r2027["nisab"]["is_set"] is False
        assert r2027["nisab"]["value"] is None
        assert r2027["nisab"]["suggested_effective_from"] == "2027-01-01"

    def test_readiness_excludes_archived_and_future_subsidiaries(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        fy_2026 = workflow_setup["fy_2026"]
        admin_user = workflow_setup["admin_user"]
        partner_user = workflow_setup["partner_user"]
        sub: Company = workflow_setup["sub"]  # type: ignore[assignment]

        archived_sub = create_company(
            name="فرعية مؤرشفة",
            founded_on=date(2025, 1, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
        )
        archive_company(company=archived_sub, actor=admin_user, reason="اختبار أرشفة")

        create_company(
            name="فرعية مستقبلية",
            founded_on=date(2027, 2, 1),
            company_type=Company.CompanyType.SUBSIDIARY,
        )

        # Draft budget for the active 2026 subsidiary
        b = create_budget(
            subsidiary=sub,
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=partner_user,
        )
        r_draft = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert r_draft["required_budgets_count"] == 1
        assert r_draft["approved_budgets_count"] == 0
        assert len(r_draft["subsidiaries"]) == 1
        assert r_draft["subsidiaries"][0]["name"] == "فرعية الإنتاج"
        assert r_draft["subsidiaries"][0]["budget_status"] == "draft"
        assert r_draft["subsidiaries"][0]["budget_id"] == b.pk

        submit_budget(budget=b, actor=partner_user)
        r_submitted = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert r_submitted["subsidiaries"][0]["budget_status"] == "submitted"

    def test_readiness_group_summary_and_zero_own_funds_safe(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        fy_2026 = workflow_setup["fy_2026"]
        fy_2027 = workflow_setup["fy_2027"]
        admin_user = workflow_setup["admin_user"]

        # Before any calculation (total_own_funds == 0) -> no ZeroDivisionError
        r_empty = get_fiscal_year_zakat_readiness(fiscal_year=fy_2027)  # type: ignore[arg-type]
        assert r_empty["latest_status"] == "not_calculated"
        assert r_empty["group_summary"]["zakatable_ratio_pct"] == "0.00"
        assert r_empty["group_summary"]["group_zakat_base"] == "0.00"

        # With Example 7.1 calculations: own_funds=2,000,000, non_zakat=700,000 -> base=1,300,000 (65.00%)
        _approve_2026_budget_and_distribution(workflow_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )
        compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            actor=admin_user,
        )
        r_calc = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        summary = r_calc["group_summary"]
        assert summary["total_own_funds"] == "2000000.00"
        assert summary["group_investments"] == "600000.00"
        assert summary["group_rent_advances"] == "100000.00"
        assert summary["group_non_zakat_total"] == "700000.00"
        assert summary["group_zakat_base"] == "1300000.00"
        assert summary["zakatable_ratio_pct"] == "65.00"
        assert summary["total_due"] == "20280.00"
        assert summary["eligible_partners_count"] == 1
        assert summary["total_partners_count"] == 2


@pytest.mark.django_db
class TestZakatReadinessAndWorkflowAPI:
    """Task 2: readiness endpoint and latest-version filtered zakat list API."""

    def test_readiness_endpoint_requires_fiscal_year_id_and_returns_snapshot(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        admin_user = workflow_setup["admin_user"]
        fy_2026 = workflow_setup["fy_2026"]
        client = APIClient()
        client.force_authenticate(user=admin_user)

        r_missing = client.get("/api/zakat/readiness/")
        assert r_missing.status_code == 400

        r_ok = client.get(f"/api/zakat/readiness/?fiscal_year_id={fy_2026.pk}")  # type: ignore[attr-defined]
        assert r_ok.status_code == 200
        assert r_ok.data["fiscal_year"]["label"] == "2026"
        assert r_ok.data["nisab"]["is_set"] is False
        assert r_ok.data["nisab"]["suggested_effective_from"] == "2026-01-01"
        assert r_ok.data["zakat_rate"]["percent"] == "2.6%"
        assert len(r_ok.data["subsidiaries"]) == 1
        assert r_ok.data["subsidiaries"][0]["budget_status"] == "missing"
        assert len(r_ok.data["missing_requirements"]) == 2

    def test_end_to_end_recompute_via_api_filters_superseded_and_approves(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        admin_user = workflow_setup["admin_user"]
        fy_2026 = workflow_setup["fy_2026"]
        client = APIClient()
        client.force_authenticate(user=admin_user)

        # 1. Compute before prerequisites -> v1 draft_incomplete
        r_calc1 = client.post("/api/zakat/", {"fiscal_year_id": fy_2026.pk}, format="json")  # type: ignore[attr-defined]
        assert r_calc1.status_code == 200
        assert r_calc1.data["status"] == "draft_incomplete"

        # 2. Approve budget + set Nisab via /api/settings/ using readiness suggested_effective_from
        _approve_2026_budget_and_distribution(workflow_setup)
        readiness1 = client.get(f"/api/zakat/readiness/?fiscal_year_id={fy_2026.pk}").data  # type: ignore[attr-defined]
        r_nisab = client.post(
            "/api/settings/",
            {
                "key": "nisab",
                "value": "600000.00",
                "effective_from": readiness1["nisab"]["suggested_effective_from"],
                "reason": "تحديد نصاب 2026 من شاشة الزكاة",
            },
            format="json",
        )
        assert r_nisab.status_code == 201

        # 3. Recompute -> v2 draft; v1 superseded and excluded from default GET /api/zakat/
        r_calc2 = client.post("/api/zakat/", {"fiscal_year_id": fy_2026.pk}, format="json")  # type: ignore[attr-defined]
        assert r_calc2.status_code == 200
        assert r_calc2.data["status"] == "draft"

        r_list = client.get("/api/zakat/")
        assert r_list.status_code == 200
        assert len(r_list.data) == 2
        assert all(row["version"] == 2 and row["status"] == "draft" for row in r_list.data)
        by_name = {row["person_name"]: row for row in r_list.data}
        assert by_name["الشريك أ"]["rate"] == "0.02600000"
        assert by_name["الشريك أ"]["capital_end_of_year"] == "1000000.00"
        assert by_name["الشريك أ"]["result_share"] == "200000.00"

        # include_superseded=true returns historical versions too
        r_all = client.get("/api/zakat/?include_superseded=true")
        assert r_all.status_code == 200
        assert len(r_all.data) == 4
        assert sum(1 for row in r_all.data if row["status"] == "superseded") == 2

        # 4. Readiness reports can_approve=True and approve endpoint succeeds
        readiness2 = client.get(f"/api/zakat/readiness/?fiscal_year_id={fy_2026.pk}").data  # type: ignore[attr-defined]
        assert readiness2["latest_status"] == "draft"
        assert readiness2["can_approve"] is True
        assert readiness2["group_summary"]["zakatable_ratio_pct"] == "65.00"

        r_approve = client.post(
            "/api/zakat/approve/", {"fiscal_year_id": fy_2026.pk}, format="json"  # type: ignore[attr-defined]
        )
        assert r_approve.status_code == 200
        assert len(r_approve.data["approved_ids"]) == 2

        readiness3 = client.get(f"/api/zakat/readiness/?fiscal_year_id={fy_2026.pk}").data  # type: ignore[attr-defined]
        assert readiness3["latest_status"] == "approved"
        assert readiness3["can_approve"] is False

    def test_approved_year_blocks_original_recompute_and_preserves_correction_supersedes(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        """Critical #1: approved year rejects original recompute; correction draft keeps supersedes."""
        admin_user = workflow_setup["admin_user"]
        fy_2026 = workflow_setup["fy_2026"]
        client = APIClient()
        client.force_authenticate(user=admin_user)

        _approve_2026_budget_and_distribution(workflow_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )
        v1_calcs = compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]

        # Recomputing an already-approved year with ORIGINAL must be rejected
        with pytest.raises(ZakatValidationError):
            compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        r_recalc = client.post("/api/zakat/", {"fiscal_year_id": fy_2026.pk}, format="json")  # type: ignore[attr-defined]
        assert r_recalc.status_code == 400

        # If a CORRECTION draft exists, calling POST /api/zakat/ preserves CORRECTION + supersedes=v1
        corr_v2 = compute_fiscal_year_zakat(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            kind=ZakatCalculation.Kind.CORRECTION,
            actor=admin_user,
        )
        assert all(c.kind == ZakatCalculation.Kind.CORRECTION and c.supersedes_id is not None for c in corr_v2)

        set_rule(
            key="nisab",
            value="500000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )
        r_corr_recalc = client.post("/api/zakat/", {"fiscal_year_id": fy_2026.pk}, format="json")  # type: ignore[attr-defined]
        assert r_corr_recalc.status_code == 200

        v1_ids = {c.pk for c in v1_calcs}
        v3_calcs = list(
            ZakatCalculation.objects.filter(
                fiscal_year=fy_2026,  # type: ignore[arg-type]
                status=ZakatCalculation.Status.DRAFT,
            )
        )
        assert len(v3_calcs) == 2
        assert all(c.kind == ZakatCalculation.Kind.CORRECTION for c in v3_calcs)
        assert all(c.supersedes_id in v1_ids for c in v3_calcs)

        approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        for old_v1 in v1_calcs:
            old_v1.refresh_from_db()
            assert old_v1.status == ZakatCalculation.Status.SUPERSEDED

    def test_stale_draft_after_advance_or_nisab_change_blocks_approval_and_creates_new_version(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        """Important #1 & #2: post-calculation advance or Nisab change invalidates draft until recomputed."""
        admin_user = workflow_setup["admin_user"]
        fy_2026 = workflow_setup["fy_2026"]
        sub: Company = workflow_setup["sub"]  # type: ignore[assignment]
        person_x = workflow_setup["person_x"]

        _approve_2026_budget_and_distribution(workflow_setup)
        set_rule(
            key="nisab",
            value="600000.00",
            effective_from=date(2026, 1, 1),
            created_by=admin_user,
        )
        v1 = compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        v1_x = next(c for c in v1 if c.person_id == person_x.pk)  # type: ignore[attr-defined]

        # Record a mid-year ZakatAdvance AFTER v1 draft was computed
        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("25000.00"),
            paid_on=date(2026, 7, 1),
            actor=admin_user,
        )
        readiness_stale = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert readiness_stale["can_approve"] is False
        assert any("أعد حساب الزكاة" in msg for msg in readiness_stale["missing_requirements"])

        with pytest.raises(ZakatApprovalError):
            approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]

        # Recompute creates v2 with advance allocated and supersedes v1
        v2 = compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        v2_x = next(c for c in v2 if c.person_id == person_x.pk)  # type: ignore[attr-defined]
        assert v2_x.version == 2
        assert v2_x.advances_share == Decimal("25000.00")
        assert v2_x.carried_out == Decimal("4720.00")
        v1_x.refresh_from_db()
        assert v1_x.status == ZakatCalculation.Status.SUPERSEDED

        # Add a second advance while remaining is already 0 -> MUST create v3 (not mutate v2 in place)
        record_zakat_advance(
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            payer_subsidiary=sub,
            amount=Decimal("1000.00"),
            paid_on=date(2026, 8, 1),
            actor=admin_user,
        )
        v3 = compute_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        v3_x = next(c for c in v3 if c.person_id == person_x.pk)  # type: ignore[attr-defined]
        assert v3_x.version == 3
        assert v3_x.advances_share == Decimal("26000.00")
        assert v3_x.carried_out == Decimal("5720.00")
        v2_x.refresh_from_db()
        assert v2_x.status == ZakatCalculation.Status.SUPERSEDED
        assert v2_x.advances_share == Decimal("25000.00")

        # Now readiness allows approval and approve succeeds
        readiness_ok = get_fiscal_year_zakat_readiness(fiscal_year=fy_2026)  # type: ignore[arg-type]
        assert readiness_ok["can_approve"] is True
        approve_fiscal_year_zakat(fiscal_year=fy_2026, actor=admin_user)  # type: ignore[arg-type]
        assert ZakatCarryover.objects.filter(person=person_x, from_year=fy_2026).count() == 1

    def test_missing_components_return_none_instead_of_zero(
        self,
        workflow_setup: dict[str, object],
    ) -> None:
        """Imported calculations without ZakatComponent rows must return None for capital/result."""
        admin_user = workflow_setup["admin_user"]
        fy_2026 = workflow_setup["fy_2026"]
        person_x = workflow_setup["person_x"]

        ZakatCalculation.objects.create(
            person=person_x,  # type: ignore[arg-type]
            fiscal_year=fy_2026,  # type: ignore[arg-type]
            version=1,
            status=ZakatCalculation.Status.APPROVED,
            own_funds=Decimal("500000.00"),
            non_zakat_share=Decimal("100000.00"),
            base=Decimal("400000.00"),
            nisab=Decimal("300000.00"),
            rate=Decimal("0.02600000"),
            due=Decimal("10400.00"),
            remaining=Decimal("10400.00"),
            created_by=admin_user,  # type: ignore[arg-type]
            updated_by=admin_user,  # type: ignore[arg-type]
        )

        client = APIClient()
        client.force_authenticate(user=admin_user)
        resp = client.get("/api/zakat/")
        assert resp.status_code == 200
        assert len(resp.data) == 1
        assert resp.data[0]["capital_end_of_year"] is None
        assert resp.data[0]["result_share"] is None


