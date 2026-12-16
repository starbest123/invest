"""URL configuration for GROUP KDS."""

from django.contrib import admin
from django.urls import path
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.request import Request
from rest_framework.response import Response

from apps.core import api


@api_view(["GET"])
@permission_classes([AllowAny])
def health_check(_request: Request) -> Response:
    """Health check endpoint verifying database connectivity."""
    from django.db import connection

    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
            cursor.fetchone()
    except Exception:
        return Response({"status": "error", "database": "unavailable"}, status=503)
    return Response({"status": "ok", "database": "ok"})


urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/health/", health_check, name="health-check"),
    path("api/auth/login/", api.auth_login_view, name="api-auth-login"),
    path("api/auth/change-password/", api.auth_change_password_view, name="api-auth-change-password"),
    path("api/auth/refresh/", api.auth_refresh_view, name="api-auth-refresh"),
    path("api/auth/logout/", api.auth_logout_view, name="api-auth-logout"),
    path("api/auth/me/", api.auth_me_view, name="api-auth-me"),
    path("api/users/", api.users_view, name="api-users"),
    path("api/users/<int:user_id>/", api.user_detail_view, name="api-user-detail"),
    path("api/dashboard/", api.dashboard_view, name="api-dashboard"),
    path("api/fiscal-years/", api.fiscal_years_view, name="api-fiscal-years"),
    path("api/settings/", api.settings_view, name="api-settings"),
    path("api/companies/", api.companies_view, name="api-companies"),
    path(
        "api/companies/<int:company_id>/split/",
        api.company_split_view,
        name="api-company-split",
    ),
    path(
        "api/companies/<int:company_id>/effort/",
        api.effort_rebalance_view,
        name="api-company-effort",
    ),
    path(
        "api/companies/<int:company_id>/archive-check/",
        api.company_archive_check_view,
        name="api-company-archive-check",
    ),
    path(
        "api/companies/<int:company_id>/archive/",
        api.company_archive_view,
        name="api-company-archive",
    ),
    path(
        "api/companies/<int:company_id>/unarchive/",
        api.company_unarchive_view,
        name="api-company-unarchive",
    ),
    path("api/participants/", api.participants_view, name="api-participants"),
    path("api/capital/", api.capital_overview_view, name="api-capital-overview"),
    path("api/capital/add/", api.capital_add_view, name="api-capital-add"),
    path("api/capital/allocate/", api.capital_allocate_view, name="api-capital-allocate"),
    path("api/capital/withdraw/", api.capital_withdraw_view, name="api-capital-withdraw"),
    path("api/capital/reallocate/", api.capital_reallocate_view, name="api-capital-reallocate"),
    path(
        "api/capital/return-to-parent/",
        api.capital_return_to_parent_view,
        name="api-capital-return-to-parent",
    ),
    path("api/budgets/", api.budgets_view, name="api-budgets"),
    path("api/budgets/<int:budget_id>/", api.budget_detail_view, name="api-budget-detail"),
    path("api/budgets/<int:budget_id>/preview/", api.budget_preview_view, name="api-budget-preview"),
    path("api/budgets/<int:budget_id>/submit/", api.budget_submit_view, name="api-budget-submit"),
    path(
        "api/budgets/<int:budget_id>/return-to-draft/",
        api.budget_return_to_draft_view,
        name="api-budget-return-to-draft",
    ),
    path(
        "api/budgets/<int:budget_id>/approve/",
        api.budget_approve_view,
        name="api-budget-approve",
    ),
    path("api/assets/", api.assets_view, name="api-assets"),
    path("api/assets/<int:asset_id>/", api.asset_detail_view, name="api-asset-detail"),
    path(
        "api/assets/<int:asset_id>/valuations/<int:fiscal_year_id>/",
        api.asset_valuation_view,
        name="api-asset-valuation",
    ),
    path(
        "api/assets/<int:asset_id>/approve/",
        api.asset_approve_view,
        name="api-asset-approve",
    ),
    path("api/loans/", api.loans_view, name="api-loans"),
    path(
        "api/loans/<int:loan_id>/approve/",
        api.loan_approve_view,
        name="api-loan-approve",
    ),
    path("api/loans/<int:loan_id>/repay/", api.loan_repay_view, name="api-loan-repay"),
    path("api/distributions/", api.distributions_list_view, name="api-distributions"),
    path(
        "api/distributions/preview/",
        api.distribution_preview_view,
        name="api-distribution-preview",
    ),
    path(
        "api/distributions/approve/",
        api.distribution_approve_view,
        name="api-distribution-approve",
    ),
    path("api/entitlements/", api.entitlements_list_view, name="api-entitlements"),
    path(
        "api/entitlements/<int:entitlement_id>/choice/",
        api.entitlement_choice_view,
        name="api-entitlement-choice",
    ),
    path("api/payments/", api.payments_view, name="api-payments"),
    path(
        "api/payments/<int:payment_id>/reverse/",
        api.payment_reverse_view,
        name="api-payment-reverse",
    ),
    path("api/zakat/", api.zakat_view, name="api-zakat"),
    path("api/zakat/readiness/", api.zakat_readiness_view, name="api-zakat-readiness"),
    path("api/zakat/approve/", api.zakat_approve_view, name="api-zakat-approve"),
    path("api/zakat/advances/", api.zakat_advance_view, name="api-zakat-advances"),
    path("api/reports/<str:report_type>/", api.reports_view, name="api-reports"),
    path("api/partner-statement/", api.partner_statement_view, name="api-partner-statement"),
    path("api/imports/", api.imports_view, name="api-imports"),
    path("api/imports/excel/template/", api.imports_excel_template_view, name="api-imports-excel-template"),
    path("api/imports/excel/parse/", api.imports_excel_parse_view, name="api-imports-excel-parse"),
    path("api/imports/excel/commit/", api.imports_excel_commit_view, name="api-imports-excel-commit"),
    path("api/audit-logs/", api.audit_logs_view, name="api-audit-logs"),
    path("api/admin/reset/preview/", api.system_reset_preview_view, name="api-admin-reset-preview"),
    path("api/admin/reset/backup/", api.system_backup_export_view, name="api-admin-reset-backup"),
    path("api/admin/reset/", api.system_reset_execute_view, name="api-admin-reset"),
]
