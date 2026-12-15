"""System data reset and JSON backup export services (Admin-only Danger Zone)."""

from __future__ import annotations

from datetime import date
import importlib
import json
from typing import Any

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.sessions.models import Session
from django.core.serializers.json import DjangoJSONEncoder
from django.db import connection, transaction
from django.utils import timezone

from apps.assets.models import Asset, AssetValuation, DepreciationEntry
from apps.budgets.models import (
    Budget,
    BudgetItem,
    BudgetLine,
    BudgetLineEdit,
    CompanyResult,
    GrantShare,
)
from apps.capital.models import AllocationMovement, CapitalMovement, CapitalOperation
from apps.companies.models import Company, CompanySplit, EffortAssignment, Participation, Person
from apps.core.exceptions import CoreDomainError
from apps.core.models import AppUser, AuditLog, FiscalYear, RuleSet
from apps.core.permissions import is_admin_user
from apps.core.services import audit
from apps.distributions.models import (
    Distribution,
    DistributionLine,
    Entitlement,
    EntitlementChoice,
    Payment,
)
from apps.imports.models import ImportBatch
from apps.loans.models import IntercompanyLoan, LoanRepayment
from apps.zakat.models import (
    ZakatAdvance,
    ZakatAdvanceAllocation,
    ZakatCalculation,
    ZakatCarryover,
    ZakatComponent,
)
def _get_default_rules() -> list[tuple[str, Any]]:
    migration_mod = importlib.import_module(
        "apps.core.migrations.0002_triggers_and_default_rules"
    )
    return list(migration_mod.DEFAULT_RULES)

RESET_MODE_OPERATIONAL = "operational"
RESET_MODE_FACTORY = "factory"
VALID_RESET_MODES = (RESET_MODE_OPERATIONAL, RESET_MODE_FACTORY)
RESET_CONFIRMATION_TEXT = "إعادة ضبط النظام"

# Ordered child-to-parent for safe DELETE on non-PostgreSQL backends (e.g. SQLite tests).
OPERATIONAL_TABLES: tuple[str, ...] = (
    "zakat_zakat_carryover",
    "zakat_zakat_advance_allocation",
    "zakat_zakat_advance",
    "zakat_zakat_component",
    "zakat_zakat_calculation",
    "distributions_payment",
    "distributions_entitlement_choice",
    "distributions_entitlement",
    "distributions_distribution_line",
    "distributions_distribution",
    "budgets_grant_share",
    "budgets_company_result",
    "budgets_budget_line_edit",
    "budgets_budget_line",
    "budgets_budget",
    "loans_loan_repayment",
    "loans_intercompany_loan",
    "assets_depreciation_entry",
    "assets_asset_valuation",
    "assets_asset",
    "capital_allocation_movement",
    "capital_capital_movement",
    "capital_capital_operation",
    "imports_import_batch",
)

FACTORY_ADDITIONAL_TRUNCATE_TABLES: tuple[str, ...] = (
    "companies_effort_assignment",
    "companies_participation",
    "companies_company_split",
    "core_fiscal_year",
    "core_rule_set",
)


def is_system_reset_allowed() -> bool:
    """Return True when system reset is permitted in the current environment."""
    return bool(getattr(settings, "ALLOW_SYSTEM_RESET", False))


def get_reset_preview(mode: str) -> dict[str, Any]:
    """Return counts of records that will be deleted vs preserved for the given mode."""
    if mode not in VALID_RESET_MODES:
        raise CoreDomainError("نمط إعادة الضبط غير صالح. الأنماط المتاحة: operational أو factory.")

    will_delete: dict[str, int] = {
        "capital_operations": CapitalOperation.objects.count(),
        "capital_movements": CapitalMovement.objects.count(),
        "allocation_movements": AllocationMovement.objects.count(),
        "assets": Asset.objects.count(),
        "asset_valuations": AssetValuation.objects.count(),
        "depreciation_entries": DepreciationEntry.objects.count(),
        "loans": IntercompanyLoan.objects.count(),
        "loan_repayments": LoanRepayment.objects.count(),
        "budgets": Budget.objects.count(),
        "company_results": CompanyResult.objects.count(),
        "distributions": Distribution.objects.count(),
        "entitlements": Entitlement.objects.count(),
        "payments": Payment.objects.count(),
        "zakat_calculations": ZakatCalculation.objects.count(),
        "zakat_advances": ZakatAdvance.objects.count(),
        "import_batches": ImportBatch.objects.count(),
    }

    subsidiaries_count = Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).count()
    parent_count = Company.objects.filter(type=Company.CompanyType.PARENT).count()
    persons_count = Person.objects.count()
    participations_count = Participation.objects.count()
    effort_assignments_count = EffortAssignment.objects.count()
    company_splits_count = CompanySplit.objects.count()
    fiscal_years_count = FiscalYear.objects.count()
    rules_count = RuleSet.objects.count()
    effort_users_count = AppUser.objects.filter(role=AppUser.Role.EFFORT_PARTNER).count()
    admin_users_count = AppUser.objects.filter(role=AppUser.Role.ADMIN).count()
    budget_items_count = BudgetItem.objects.count()

    will_preserve: dict[str, int] = {
        "parent_company": parent_count,
        "budget_items": budget_items_count,
        "admin_users": admin_users_count,
        "audit_logs": AuditLog.objects.count(),
    }

    if mode == RESET_MODE_OPERATIONAL:
        will_preserve.update(
            {
                "subsidiaries": subsidiaries_count,
                "company_splits": company_splits_count,
                "persons": persons_count,
                "participations": participations_count,
                "effort_assignments": effort_assignments_count,
                "fiscal_years": fiscal_years_count,
                "rules": rules_count,
                "effort_partner_users": effort_users_count,
            }
        )
    else:
        will_delete.update(
            {
                "subsidiaries": subsidiaries_count,
                "company_splits": company_splits_count,
                "persons": persons_count,
                "participations": participations_count,
                "effort_assignments": effort_assignments_count,
                "fiscal_years": fiscal_years_count,
                "rules": rules_count,
                "effort_partner_users": effort_users_count,
            }
        )
        will_preserve["default_rules_restored"] = len(_get_default_rules())

    return {
        "mode": mode,
        "allowed": is_system_reset_allowed(),
        "confirmation_text": RESET_CONFIRMATION_TEXT,
        "will_delete": will_delete,
        "will_preserve": will_preserve,
        "total_records_to_delete": sum(will_delete.values()),
    }


def export_system_backup_payload(actor: Any) -> dict[str, Any]:
    """Build a JSON-serializable snapshot of all system domain data (excluding password hashes)."""
    if not is_admin_user(actor):
        raise CoreDomainError("تصدير النسخة الاحتياطية محصور بمستخدم admin فقط.")

    models_to_export: list[tuple[str, Any]] = [
        ("core_fiscal_year", FiscalYear.objects.order_by("id")),
        ("core_rule_set", RuleSet.objects.order_by("id")),
        ("companies_company", Company.objects.order_by("id")),
        ("companies_company_split", CompanySplit.objects.order_by("id")),
        ("companies_person", Person.objects.order_by("id")),
        ("companies_participation", Participation.objects.order_by("id")),
        ("companies_effort_assignment", EffortAssignment.objects.order_by("id")),
        ("capital_capital_operation", CapitalOperation.objects.order_by("id")),
        ("capital_capital_movement", CapitalMovement.objects.order_by("id")),
        ("capital_allocation_movement", AllocationMovement.objects.order_by("id")),
        ("assets_asset", Asset.objects.order_by("id")),
        ("assets_asset_valuation", AssetValuation.objects.order_by("id")),
        ("assets_depreciation_entry", DepreciationEntry.objects.order_by("id")),
        ("loans_intercompany_loan", IntercompanyLoan.objects.order_by("id")),
        ("loans_loan_repayment", LoanRepayment.objects.order_by("id")),
        ("budgets_budget", Budget.objects.order_by("id")),
        ("budgets_budget_line", BudgetLine.objects.order_by("id")),
        ("budgets_budget_line_edit", BudgetLineEdit.objects.order_by("id")),
        ("budgets_company_result", CompanyResult.objects.order_by("id")),
        ("budgets_grant_share", GrantShare.objects.order_by("id")),
        ("distributions_distribution", Distribution.objects.order_by("id")),
        ("distributions_distribution_line", DistributionLine.objects.order_by("id")),
        ("distributions_entitlement", Entitlement.objects.order_by("id")),
        ("distributions_entitlement_choice", EntitlementChoice.objects.order_by("id")),
        ("distributions_payment", Payment.objects.order_by("id")),
        ("zakat_zakat_calculation", ZakatCalculation.objects.order_by("id")),
        ("zakat_zakat_component", ZakatComponent.objects.order_by("id")),
        ("zakat_zakat_advance", ZakatAdvance.objects.order_by("id")),
        ("zakat_zakat_advance_allocation", ZakatAdvanceAllocation.objects.order_by("id")),
        ("zakat_zakat_carryover", ZakatCarryover.objects.order_by("id")),
        ("imports_import_batch", ImportBatch.objects.order_by("id")),
        ("core_audit_log", AuditLog.objects.order_by("id")),
    ]

    tables: dict[str, list[dict[str, Any]]] = {}
    for table_name, qs in models_to_export:
        tables[table_name] = list(qs.values())

    tables["core_app_user"] = [
        {
            "id": au.pk,
            "username": au.user.username,
            "role": au.role,
            "person_id": au.person_id,
            "is_active": au.user.is_active,
        }
        for au in AppUser.objects.select_related("user").order_by("id")
    ]

    payload = {
        "format_version": 1,
        "exported_at": timezone.now().isoformat(),
        "exported_by": getattr(actor, "username", str(actor)),
        "tables": tables,
    }
    # Normalize Decimal/Date/DateTime via DjangoJSONEncoder
    return json.loads(json.dumps(payload, cls=DjangoJSONEncoder))


def _clear_tables(table_names: tuple[str, ...]) -> None:
    """Clear tables safely, bypassing PostgreSQL append-only row triggers via TRUNCATE."""
    with connection.cursor() as cursor:
        if connection.vendor == "postgresql":
            quoted = ", ".join(connection.ops.quote_name(t) for t in table_names)
            cursor.execute("SET CONSTRAINTS ALL IMMEDIATE;")
            cursor.execute(f"TRUNCATE TABLE {quoted} RESTART IDENTITY CASCADE;")
        else:
            for t in table_names:
                cursor.execute(f"DELETE FROM {connection.ops.quote_name(t)};")


def _get_default_rules() -> list[tuple[str, Any]]:
    migration_mod = importlib.import_module(
        "apps.core.migrations.0002_triggers_and_default_rules"
    )
    return list(migration_mod.DEFAULT_RULES)


def _seed_default_rules() -> None:
    """Restore baseline RuleSet v1 rows from SETTINGS.md."""
    effective_from = date(1970, 1, 1)
    for key, value in _get_default_rules():
        RuleSet.objects.create(
            key=key,
            value=value,
            version=1,
            effective_from=effective_from,
        )


def _clear_factory_structural_records(current_session_key: str | None) -> None:
    """Delete subsidiaries, persons, non-admin users, and non-current sessions."""
    User = get_user_model()
    admin_app_users = list(AppUser.objects.filter(role=AppUser.Role.ADMIN).select_related("user"))
    preserved_user_ids = {au.user_id for au in admin_app_users}
    preserved_user_ids.update(User.objects.filter(is_superuser=True).values_list("id", flat=True))
    preserved_person_ids = {au.person_id for au in admin_app_users if au.person_id is not None}

    fallback_admin_id = next(iter(preserved_user_ids), None)

    # Detach PROTECT foreign keys on preserved parent company before removing non-admin users.
    if preserved_user_ids:
        Company.objects.filter(type=Company.CompanyType.PARENT).exclude(
            created_by_id__in=preserved_user_ids
        ).update(created_by_id=fallback_admin_id)
        Company.objects.filter(type=Company.CompanyType.PARENT).exclude(
            updated_by_id__in=preserved_user_ids
        ).update(updated_by_id=fallback_admin_id)
        AppUser.objects.filter(user_id__in=preserved_user_ids).exclude(
            created_by_id__in=preserved_user_ids
        ).update(created_by_id=fallback_admin_id)
        AppUser.objects.filter(user_id__in=preserved_user_ids).exclude(
            updated_by_id__in=preserved_user_ids
        ).update(updated_by_id=fallback_admin_id)

    # Delete non-parent companies directly via SQL (all child FKs already truncated).
    with connection.cursor() as cursor:
        cursor.execute(
            f"DELETE FROM {connection.ops.quote_name('companies_company')} WHERE type != %s;",
            [Company.CompanyType.PARENT],
        )

    # Delete non-admin AppUsers and Django auth users not referenced by preserved audit logs.
    AppUser.objects.exclude(user_id__in=preserved_user_ids).delete()
    audit_actor_ids = set(
        AuditLog.objects.exclude(actor_id__isnull=True).values_list("actor_id", flat=True)
    )
    protected_user_ids = preserved_user_ids | audit_actor_ids
    User.objects.exclude(id__in=protected_user_ids).delete()
    for audit_only_user in User.objects.filter(id__in=audit_actor_ids - preserved_user_ids):
        audit_only_user.is_active = False
        audit_only_user.set_unusable_password()
        audit_only_user.save(update_fields=["is_active", "password"])

    # Delete persons not linked to preserved admin.
    Person.objects.exclude(id__in=preserved_person_ids).delete()

    # Invalidate all other sessions so removed effort_partners are logged out immediately.
    sessions_qs = Session.objects.all()
    if current_session_key:
        sessions_qs = sessions_qs.exclude(session_key=current_session_key)
    sessions_qs.delete()


@transaction.atomic
def execute_system_reset(
    *,
    mode: str,
    actor: Any,
    password: str,
    confirmation_text: str,
    reason: str,
    current_session_key: str | None = None,
) -> dict[str, Any]:
    """Execute an atomic system data reset after strict authorization and confirmation checks."""
    if not is_system_reset_allowed():
        raise CoreDomainError(
            "إعادة ضبط البيانات معطّلة في هذه البيئة (ALLOW_SYSTEM_RESET=false)."
        )
    if not is_admin_user(actor):
        raise CoreDomainError("إعادة ضبط البيانات محصورة بمستخدم admin فقط.")
    if mode not in VALID_RESET_MODES:
        raise CoreDomainError("نمط إعادة الضبط غير صالح. الأنماط المتاحة: operational أو factory.")
    if not password or not actor.check_password(password):
        raise CoreDomainError("كلمة مرور المدير غير صحيحة.")
    if str(confirmation_text or "").strip() != RESET_CONFIRMATION_TEXT:
        raise CoreDomainError(
            f"نص التأكيد غير مطابق. يرجى كتابة: «{RESET_CONFIRMATION_TEXT}»."
        )
    clean_reason = str(reason or "").strip()
    if not clean_reason:
        raise CoreDomainError("سبب إعادة ضبط البيانات مطلوب للتوثيق في سجل التدقيق.")

    preview = get_reset_preview(mode)
    deleted_counts = preview["will_delete"]

    tables_to_truncate = OPERATIONAL_TABLES
    if mode == RESET_MODE_FACTORY:
        tables_to_truncate = FACTORY_ADDITIONAL_TRUNCATE_TABLES + OPERATIONAL_TABLES

    _clear_tables(tables_to_truncate)

    if mode == RESET_MODE_FACTORY:
        _clear_factory_structural_records(current_session_key)
        _seed_default_rules()

    audit_entry = audit(
        actor=actor,
        action="system_reset",
        obj=actor,
        old={"deleted_counts": deleted_counts},
        new={
            "mode": mode,
            "preserved_parent_company": True,
            "preserved_admin": True,
        },
        reason=clean_reason,
    )

    return {
        "mode": mode,
        "deleted_counts": deleted_counts,
        "audit_log_id": audit_entry.pk,
    }
