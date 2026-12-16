"""Services for dashboard summary and the 13 reports with Excel/PDF export."""

from datetime import date
from decimal import Decimal
from io import BytesIO, StringIO
from pathlib import Path
from typing import Any

from django.core.management import call_command
from django.core.management.base import CommandError
from django.db.models import Prefetch, Q, Sum

from apps.assets.models import Asset, DepreciationEntry
from apps.budgets.models import Budget, CompanyResult
from apps.capital.models import AllocationMovement, CapitalMovement, CapitalOperation
from apps.capital.services import (
    get_participant_allocated_balance,
    get_participant_balance,
    get_participant_unallocated_balance,
    get_pool_balance,
    get_subsidiary_allocation_balance,
    get_total_allocated_balance,
    get_total_unallocated_balance,
)
from apps.companies.models import Company, Participation
from apps.core.exceptions import RuleNotFoundError
from apps.core.models import FiscalYear
from apps.core.services import get_rule
from apps.distributions.models import (
    Distribution,
    DistributionLine,
    Entitlement,
    EntitlementChoice,
    Payment,
)
from apps.distributions.services import (
    compute_entitlement_buckets,
    compute_withdraw_deadline_for_entitlement,
    get_entitlement_subsidiary_q,
    prefetch_withdraw_deadline_rules,
)
from apps.loans.models import IntercompanyLoan, LoanRepayment
from apps.loans.services import get_loan_remaining_balance
from apps.zakat.models import ZakatCalculation
from calc.rounding import round_money, round_ratio
from calc.time_weight import compute_movement_days_and_weight

ZERO = Decimal("0.00")

REPORT_TITLES: dict[str, str] = {
    "companies": "تقرير الشركات",
    "participants": "تقرير المستثمرين والمشاركات",
    "capital": "تقرير رأس المال",
    "capital_movements": "تقرير الحركات الرأسمالية",
    "profits_losses": "تقرير الأرباح والخسائر",
    "entitlements_payments": "تقرير الاستحقاقات والمدفوعات",
    "loans": "تقرير السلف",
    "reallocations": "تقرير إعادة تخصيص رأس المال",
    "budgets": "تقرير الميزانيات",
    "assets_depreciation": "تقرير الأصول والاهتلاكات",
    "zakat": "تقرير الزكاة",
    "annual": "تقارير سنوية",
    "audit_log": "تقرير سجل التدقيق",
}


def run_all_consistency_checks() -> list[dict[str, Any]]:
    """Run all 6 check_* management commands and return their status for the dashboard."""
    commands = [
        ("check_capital_balance", "توازن رأس المال والتخصيصات"),
        ("check_effort_ratios", "نسب شركاء الجهد (100% يومياً)"),
        ("check_budget_equation", "معادلة توازن الميزانية"),
        ("check_distribution_sum", "مجموع أنصبة التوزيع"),
        ("check_entitlement_limits", "حدود الاستحقاقات والمدفوعات"),
        ("check_approver_separation", "فصل صلاحيات الاعتماد"),
    ]
    results: list[dict[str, Any]] = []
    for cmd_name, title_ar in commands:
        out = StringIO()
        try:
            call_command(cmd_name, stdout=out)
            results.append(
                {
                    "command": cmd_name,
                    "title_ar": title_ar,
                    "passed": True,
                    "message": out.getvalue().strip(),
                }
            )
        except CommandError as exc:
            results.append(
                {
                    "command": cmd_name,
                    "title_ar": title_ar,
                    "passed": False,
                    "message": str(exc),
                }
            )
    return results


def get_dashboard_summary(
    *,
    fiscal_year_label: str | None = None,
    company_id: int | None = None,
) -> dict[str, Any]:
    """Build read-only dashboard summary (spec.md §3 & UI.md S02)."""
    selected_fy = (
        FiscalYear.objects.filter(label=fiscal_year_label).first()
        if fiscal_year_label
        else None
    )
    selected_sub = (
        Company.objects.filter(pk=company_id, type=Company.CompanyType.SUBSIDIARY).first()
        if company_id
        else None
    )

    companies = list(Company.objects.all().order_by("type", "id"))
    participations = list(Participation.objects.select_related("person").all())
    investors_count = sum(
        1
        for p in participations
        if p.kind in {Participation.Kind.MONEY_ONLY, Participation.Kind.EFFORT_AND_MONEY}
    )

    if selected_sub is not None:
        pool_balance = get_subsidiary_allocation_balance(selected_sub)
        allocated_balance = pool_balance
        unallocated_balance = ZERO
    else:
        pool_balance = get_pool_balance()
        allocated_balance = get_total_allocated_balance()
        unallocated_balance = get_total_unallocated_balance()

    ent_qs = Entitlement.objects.select_related(
        "distribution_line__distribution__company_result__budget__subsidiary",
    ).all()
    if selected_fy is not None:
        ent_qs = ent_qs.filter(fiscal_year=selected_fy)
    if selected_sub is not None:
        ent_qs = ent_qs.filter(get_entitlement_subsidiary_q(selected_sub.pk))
    all_entitlements = list(ent_qs)
    if all_entitlements:
        buckets, _, _, _ = compute_entitlement_buckets(all_entitlements)
        total_entitled = round_money(sum((b.net_entitled for b in buckets.values()), ZERO))
        total_paid = round_money(sum((b.total_paid for b in buckets.values()), ZERO))
        total_reinvested = round_money(sum((b.total_reinvested for b in buckets.values()), ZERO))
        total_pending_entitlements = round_money(
            sum((b.payable_remaining for b in buckets.values()), ZERO)
        )
        total_partner_debts = round_money(sum((b.partner_debt for b in buckets.values()), ZERO))
    else:
        total_entitled = ZERO
        total_paid = ZERO
        total_reinvested = ZERO
        total_pending_entitlements = ZERO
        total_partner_debts = ZERO

    cr_qs = CompanyResult.objects.select_related(
        "budget__subsidiary", "budget__fiscal_year"
    ).filter(budget__status=Budget.Status.APPROVED)
    if selected_fy is not None:
        cr_qs = cr_qs.filter(budget__fiscal_year=selected_fy)
    if selected_sub is not None:
        cr_qs = cr_qs.filter(budget__subsidiary=selected_sub)
    company_results = list(
        cr_qs.order_by("-budget__fiscal_year__start_date", "budget__subsidiary_id")
    )

    op_qs = CapitalOperation.objects.prefetch_related(
        "capital_movements", "allocation_movements"
    )
    if selected_fy is not None:
        op_qs = op_qs.filter(
            effective_on__gte=selected_fy.start_date,
            effective_on__lte=selected_fy.end_date,
        )
    if selected_sub is not None:
        op_qs = op_qs.filter(allocation_movements__subsidiary=selected_sub).distinct()
    recent_operations = list(op_qs.order_by("-effective_on", "-id")[:10])

    loan_qs = IntercompanyLoan.objects.select_related("lender", "borrower").filter(
        status=IntercompanyLoan.Status.ACTIVE
    )
    if selected_fy is not None:
        loan_qs = loan_qs.filter(
            loan_date__gte=selected_fy.start_date,
            loan_date__lte=selected_fy.end_date,
        )
    if selected_sub is not None:
        loan_qs = loan_qs.filter(Q(lender=selected_sub) | Q(borrower=selected_sub))
    active_loans = list(loan_qs.order_by("-loan_date", "-id"))
    repaid_by_loan: dict[int, Decimal] = {}
    if active_loans:
        repaid_by_loan = {
            row["loan_id"]: round_money(row["s"] or ZERO)
            for row in LoanRepayment.objects.filter(loan_id__in=[l.pk for l in active_loans])
            .values("loan_id")
            .annotate(s=Sum("amount"))
        }

    checks = run_all_consistency_checks()

    # Alerts
    alerts: list[str] = []
    sub_budget_qs = Budget.objects.filter(status=Budget.Status.SUBMITTED)
    if selected_fy is not None:
        sub_budget_qs = sub_budget_qs.filter(fiscal_year=selected_fy)
    if selected_sub is not None:
        sub_budget_qs = sub_budget_qs.filter(subsidiary=selected_sub)
    submitted_budgets = sub_budget_qs.count()
    if submitted_budgets > 0:
        alerts.append(f"توجد {submitted_budgets} ميزانية مقدَّمة بانتظار اعتماد المدير.")

    target_fy = selected_fy or FiscalYear.objects.order_by("-start_date").first()
    if target_fy is not None:
        try:
            nisab_rule = get_rule("nisab", target_fy.end_date)
            if nisab_rule.effective_from < target_fy.start_date:
                alerts.append(f"نصاب الزكاة لسنة {target_fy.label} لم يُدخل بعد.")
        except RuleNotFoundError:
            alerts.append(f"نصاب الزكاة لسنة {target_fy.label} لم يُدخل بعد.")

    if total_pending_entitlements > ZERO:
        alerts.append(
            f"توجد استحقاقات معلقة بقيمة {total_pending_entitlements:,.2f} د.ج لم تُسحب ولم يُعَد ضخها بعد."
        )
    if total_partner_debts > ZERO:
        alerts.append(
            f"توجد ديون مستحقة على شركاء بقيمة {total_partner_debts:,.2f} د.ج ناتجة عن فروقات تصحيح أو تسويات زكاة غير مغطاة."
        )

    if unallocated_balance > ZERO:
        alerts.append(
            f"يوجد رصيد رأسمالي غير مخصص في صندوق الشركة الأم بقيمة {unallocated_balance:,.2f} د.ج بانتظار التخصيص على الفرعيات."
        )

    # Pending approval items for Top Bar Maker-Checker notification panel
    pending_items: list[dict[str, Any]] = []
    for b_sub in Budget.objects.select_related("subsidiary", "fiscal_year").filter(
        status=Budget.Status.SUBMITTED
    ):
        pending_items.append(
            {
                "kind": "budget",
                "title": f"مراجعة الميزانية الختامية — {b_sub.subsidiary.name}",
                "subtitle": f"الميزانيات الختامية · {b_sub.fiscal_year.label}",
                "screen": "S06",
            }
        )
    for ast in Asset.objects.select_related("subsidiary").filter(approved_by__isnull=True):
        pending_items.append(
            {
                "kind": "asset",
                "title": f"اعتماد أصل ثابت: {ast.name}",
                "subtitle": f"الأصول والاهتلاكات · {ast.subsidiary.name}",
                "screen": "S12",
            }
        )
    for ln in IntercompanyLoan.objects.select_related("lender", "borrower").filter(
        status=IntercompanyLoan.Status.DRAFT
    ):
        pending_items.append(
            {
                "kind": "loan",
                "title": f"اعتماد سلفة: {ln.lender.name} ← {ln.borrower.name}",
                "subtitle": f"السلف بين الفرعيات · {ln.amount} د.ج",
                "screen": "S11",
            }
        )
    for zc in ZakatCalculation.objects.select_related("person", "fiscal_year").filter(
        status=ZakatCalculation.Status.DRAFT
    ):
        pending_items.append(
            {
                "kind": "zakat",
                "title": f"اعتماد بطاقة زكاة: {zc.person.full_name}",
                "subtitle": f"حسابات الزكاة · {zc.fiscal_year.label}",
                "screen": "S13",
            }
        )

    return {
        "cards": {
            "companies_count": len(companies),
            "subsidiaries_count": sum(
                1 for c in companies if c.type == Company.CompanyType.SUBSIDIARY
            ),
            "investors_count": investors_count,
            "participants_count": len(participations),
            "pool_balance": str(pool_balance),
            "allocated_balance": str(allocated_balance),
            "unallocated_balance": str(unallocated_balance),
            "total_entitled": str(total_entitled),
            "total_paid": str(total_paid),
            "total_reinvested": str(total_reinvested),
            "pending_entitlements": str(total_pending_entitlements),
            "partner_debts": str(total_partner_debts),
            "pending_approvals_count": len(pending_items),
        },
        "pending_approvals": pending_items,
        "company_results": [
            {
                "id": r.pk,
                "subsidiary_id": r.budget.subsidiary_id,
                "subsidiary_name": r.budget.subsidiary.name,
                "fiscal_year": r.budget.fiscal_year.label,
                "result_before_grants": str(r.result_before_grants),
                "grants_total": str(r.grants_total),
                "net_result": str(r.net_result),
                "result_type": r.result_type,
            }
            for r in company_results
        ],
        "recent_capital_operations": [
            {
                "id": op.pk,
                "kind": op.kind,
                "kind_display": op.get_kind_display(),
                "effective_on": op.effective_on.isoformat(),
                "decision_ref": op.decision_ref,
                "note": op.note,
            }
            for op in recent_operations
        ],
        "active_loans": [
            {
                "id": loan.pk,
                "lender_id": loan.lender_id,
                "lender_name": loan.lender.name,
                "borrower_id": loan.borrower_id,
                "borrower_name": loan.borrower.name,
                "amount": str(loan.amount),
                "remaining": str(
                    round_money(loan.amount - repaid_by_loan.get(loan.pk, ZERO))
                ),
                "loan_date": loan.loan_date.isoformat(),
            }
            for loan in active_loans
        ],
        "consistency_checks": checks,
        "alerts": alerts,
    }


def generate_report_data(
    report_type: str,
    *,
    company_id: int | None = None,
    participation_id: int | None = None,
    month: int | None = None,
    fiscal_year_id: int | None = None,
    movement_kind: str | None = None,
    approval_status: str | None = None,
) -> dict[str, Any]:
    """Generate structured report data for any of the 13 reports (spec.md §15)."""
    title = REPORT_TITLES.get(report_type, "تقرير النظام")

    if report_type == "companies":
        qs = Company.objects.all().order_by("type", "id")
        if company_id:
            qs = qs.filter(pk=company_id)
        rows = []
        total_alloc = ZERO
        for c in qs:
            alloc = (
                get_subsidiary_allocation_balance(c)
                if c.type == Company.CompanyType.SUBSIDIARY
                else get_pool_balance()
            )
            if c.type == Company.CompanyType.SUBSIDIARY:
                total_alloc = round_money(total_alloc + alloc)
            rows.append(
                {
                    "id": c.pk,
                    "name": c.name,
                    "type": "شركة أم" if c.type == "parent" else "شركة فرعية",
                    "sector": c.sector,
                    "founded_on": c.founded_on.isoformat(),
                    "allocated_capital": str(alloc),
                    "status": "نشطة" if c.is_active else "مؤرشفة",
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "name", "label": "الشركة"},
                {"key": "type", "label": "النوع"},
                {"key": "sector", "label": "المجال"},
                {"key": "founded_on", "label": "تاريخ الإنشاء"},
                {"key": "allocated_capital", "label": "رأس المال (د.ج)"},
                {"key": "status", "label": "الحالة"},
            ],
            "rows": rows,
            "totals": {"total_allocated_capital": str(total_alloc)},
        }

    if report_type == "participants":
        qs = Participation.objects.select_related("person").order_by("id")
        if participation_id:
            qs = qs.filter(pk=participation_id)
        rows = []
        total_cap = ZERO
        kind_labels = {
            "money_only": "مال فقط (مستثمر)",
            "effort_only": "جهد فقط",
            "effort_and_money": "جهد ومال معاً",
        }
        for p in qs:
            bal = get_participant_balance(p)
            total_cap = round_money(total_cap + bal)
            rows.append(
                {
                    "id": p.pk,
                    "full_name": p.person.full_name,
                    "kind": kind_labels.get(p.kind, p.kind),
                    "started_on": p.started_on.isoformat(),
                    "capital_balance": str(bal),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "full_name", "label": "المشارك"},
                {"key": "kind", "label": "نوع المشاركة"},
                {"key": "started_on", "label": "تاريخ البداية"},
                {"key": "capital_balance", "label": "رصيد رأس المال (د.ج)"},
            ],
            "rows": rows,
            "totals": {"total_capital": str(total_cap)},
        }

    if report_type == "capital":
        subs = Company.objects.filter(type=Company.CompanyType.SUBSIDIARY).order_by("id")
        if company_id:
            subs = subs.filter(pk=company_id)
        rows = []
        total_alloc = ZERO
        for sub in subs:
            bal = get_subsidiary_allocation_balance(sub)
            total_alloc = round_money(total_alloc + bal)
            rows.append(
                {
                    "subsidiary_name": sub.name,
                    "allocated_capital": str(bal),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "subsidiary_name", "label": "الشركة الفرعية"},
                {"key": "allocated_capital", "label": "رأس المال المخصص (د.ج)"},
            ],
            "rows": rows,
            "totals": {
                "pool_balance": str(get_pool_balance()),
                "total_allocated": str(total_alloc),
            },
        }

    if report_type == "capital_movements":
        qs = CapitalMovement.objects.select_related("operation", "participation__person").order_by(
            "effective_on", "id"
        )
        if participation_id:
            qs = qs.filter(participation_id=participation_id)
        if movement_kind:
            qs = qs.filter(operation__kind=movement_kind)
        if month:
            qs = qs.filter(effective_on__month=month)
        if movement_kind in {"allocation", "reallocation", "loss_reduction"} or report_type == "capital_movements":
            pass
        rows = []
        total_amt = ZERO
        for m in qs:
            total_amt = round_money(total_amt + m.amount)
            kind_label = m.operation.get_kind_display()
            if m.operation.kind == CapitalOperation.Kind.LOSS_REDUCTION:
                kind_label = f"تخفيض رأس مال بسبب خسارة ({m.operation.note or 'صندوق مجمّع'})"
            elif m.operation.kind == CapitalOperation.Kind.WITHDRAWAL and not m.operation.allocation_movements.exists():
                kind_label = "سحب رأس مال (من الرصيد غير المخصص في الأم)"
            rows.append(
                {
                    "id": m.pk,
                    "participant": m.participation.person.full_name,
                    "kind": kind_label,
                    "effective_on": m.effective_on.isoformat(),
                    "decision_ref": m.operation.decision_ref,
                    "amount": str(m.amount),
                }
            )
        # Also include AllocationMovements so investor statements show every allocation and internal loss offset
        alloc_qs = AllocationMovement.objects.select_related(
            "operation", "subsidiary", "participation__person"
        ).order_by("effective_on", "id")
        if participation_id:
            alloc_qs = alloc_qs.filter(participation_id=participation_id)
        if company_id:
            alloc_qs = alloc_qs.filter(subsidiary_id=company_id)
        if movement_kind:
            alloc_qs = alloc_qs.filter(operation__kind=movement_kind)
        if month:
            alloc_qs = alloc_qs.filter(effective_on__month=month)

        loss_op_ids = {
            am.operation_id
            for am in alloc_qs
            if am.operation.kind == CapitalOperation.Kind.LOSS_REDUCTION
        }
        loss_sub_by_op: dict[int, int] = {}
        if loss_op_ids:
            for op_id in loss_op_ids:
                op_allocs = list(
                    AllocationMovement.objects.filter(operation_id=op_id)
                    .values("subsidiary_id")
                    .annotate(s=Sum("amount"))
                )
                for oa in op_allocs:
                    if round_money(oa["s"] or ZERO) < ZERO:
                        loss_sub_by_op[op_id] = int(oa["subsidiary_id"])

        for am in alloc_qs:
            part_name = (
                am.participation.person.full_name
                if am.participation is not None
                else "تخصيص مجمّع"
            )
            op_kind = am.operation.kind
            if op_kind == CapitalOperation.Kind.LOSS_REDUCTION:
                losing_sid = loss_sub_by_op.get(am.operation_id)
                if losing_sid is not None and am.subsidiary_id != losing_sid:
                    desc = (
                        f"مقاصة داخلية لتسوية خسارة الفرعية — "
                        f"{'تعويض في' if am.amount > ZERO else 'خصم مقاصة من'} {am.subsidiary.name}"
                    )
                elif am.amount < ZERO:
                    desc = f"تخفيض تخصيص بسبب خسارة الفرعية ({am.subsidiary.name}) / مقاصة داخلية"
                else:
                    desc = f"مقاصة داخلية لتسوية خسارة ({am.subsidiary.name})"
            elif op_kind == CapitalOperation.Kind.ALLOCATION:
                desc = f"تخصيص رأس مال من صندوق الأم إلى ({am.subsidiary.name})"
            elif op_kind in {CapitalOperation.Kind.ADDITION, CapitalOperation.Kind.INITIAL}:
                desc = f"تخصيص فوري عند الإيداع إلى ({am.subsidiary.name})"
            elif op_kind == CapitalOperation.Kind.WITHDRAWAL:
                desc = f"تخفيض تخصيص بسبب سحب رأسمالي من ({am.subsidiary.name})"
            elif op_kind == CapitalOperation.Kind.REALLOCATION:
                desc = (
                    f"إعادة تخصيص بين الفرعيات ({'إلى' if am.amount > ZERO else 'من'} {am.subsidiary.name})"
                )
            elif op_kind == CapitalOperation.Kind.PROFIT_REINVEST:
                desc = f"تخصيص أرباح معاد ضخها في ({am.subsidiary.name})"
            else:
                desc = f"{am.operation.get_kind_display()} — ({am.subsidiary.name})"

            rows.append(
                {
                    "id": f"A-{am.pk}",
                    "participant": part_name,
                    "kind": desc,
                    "effective_on": am.effective_on.isoformat(),
                    "decision_ref": am.operation.decision_ref,
                    "amount": str(am.amount),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "participant", "label": "المشارك"},
                {"key": "kind", "label": "نوع الحركة"},
                {"key": "effective_on", "label": "تاريخ السريان"},
                {"key": "decision_ref", "label": "مرجع القرار"},
                {"key": "amount", "label": "المبلغ (د.ج)"},
            ],
            "rows": rows,
            "totals": {"net_movements": str(total_amt)},
        }

    if report_type == "profits_losses":
        qs = DistributionLine.objects.select_related(
            "distribution__company_result__budget__subsidiary",
            "distribution__company_result__budget__fiscal_year",
            "participation__person",
        ).order_by("distribution_id", "id")
        if company_id:
            qs = qs.filter(distribution__company_result__budget__subsidiary_id=company_id)
        if participation_id:
            qs = qs.filter(participation_id=participation_id)
        if fiscal_year_id:
            qs = qs.filter(distribution__company_result__budget__fiscal_year_id=fiscal_year_id)
        if approval_status:
            qs = qs.filter(distribution__status=approval_status)

        rows = []
        total_shares = ZERO
        comp_labels = {"effort": "جهد", "money": "مال", "loss": "خسارة"}
        for line in qs:
            b = line.distribution.company_result.budget
            total_shares = round_money(total_shares + line.share_amount)
            rows.append(
                {
                    "subsidiary": b.subsidiary.name,
                    "fiscal_year": b.fiscal_year.label,
                    "participant": line.participation.person.full_name,
                    "component": comp_labels.get(line.component, line.component),
                    "share_amount": str(line.share_amount),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "subsidiary", "label": "الشركة الفرعية"},
                {"key": "fiscal_year", "label": "السنة التجارية"},
                {"key": "participant", "label": "الشريك"},
                {"key": "component", "label": "العنصر"},
                {"key": "share_amount", "label": "النصيب (د.ج)"},
            ],
            "rows": rows,
            "totals": {"total_shares": str(total_shares)},
        }

    if report_type == "entitlements_payments":
        qs = Entitlement.objects.select_related(
            "participation__person",
            "fiscal_year",
            "distribution_line__distribution__company_result__budget__subsidiary",
        ).order_by("id")
        if participation_id:
            qs = qs.filter(participation_id=participation_id)
        if fiscal_year_id:
            qs = qs.filter(fiscal_year_id=fiscal_year_id)
        if company_id:
            qs = qs.filter(get_entitlement_subsidiary_q(company_id))

        ents = list(qs)
        paid_by_ent: dict[int, Decimal] = {}
        reinv_by_ent: dict[int, Decimal] = {}
        prefetched_rules = None
        row_rem: dict[int, Decimal] = {}
        row_debt: dict[int, Decimal] = {}
        sub_map: dict[int, tuple[int | None, str, bool]] = {}
        if ents:
            ent_ids = [ent.pk for ent in ents]
            paid_by_ent = {
                int(row["entitlement_id"]): round_money(row["s"] or ZERO)
                for row in Payment.objects.filter(entitlement_id__in=ent_ids)
                .values("entitlement_id")
                .annotate(s=Sum("amount"))
            }
            reinv_by_ent = {
                int(row["entitlement_id"]): round_money(row["s"] or ZERO)
                for row in EntitlementChoice.objects.filter(entitlement_id__in=ent_ids)
                .values("entitlement_id")
                .annotate(s=Sum("reinvest_amount"))
            }
            prefetched_rules = prefetch_withdraw_deadline_rules()
            _, row_rem, row_debt, sub_map = compute_entitlement_buckets(
                ents,
                paid_by_ent=paid_by_ent,
                reinv_by_ent=reinv_by_ent,
            )

        rows = []
        total_ent = ZERO
        total_paid = ZERO
        total_reinv = ZERO
        total_rem = ZERO
        total_debt = ZERO
        for ent in ents:
            paid = paid_by_ent.get(ent.pk, ZERO)
            reinv = reinv_by_ent.get(ent.pk, ZERO)
            rem = row_rem.get(ent.pk, ZERO)
            debt = row_debt.get(ent.pk, ZERO)
            sub_name = sub_map.get(ent.pk, (None, "", True))[1] or "—"
            total_ent = round_money(total_ent + ent.amount)
            total_paid = round_money(total_paid + paid)
            total_reinv = round_money(total_reinv + reinv)
            total_rem = round_money(total_rem + rem)
            total_debt = round_money(total_debt + debt)
            deadline = compute_withdraw_deadline_for_entitlement(
                ent,
                prefetched_rules=prefetched_rules,
            )
            rows.append(
                {
                    "id": ent.pk,
                    "participant": ent.participation.person.full_name,
                    "subsidiary": sub_name,
                    "fiscal_year": ent.fiscal_year.label,
                    "kind": ent.get_kind_display(),
                    "amount": str(ent.amount),
                    "paid": str(paid),
                    "reinvested": str(reinv),
                    "remaining": str(rem),
                    "partner_debt": str(debt),
                    "deadline": deadline.isoformat(),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "participant", "label": "الشريك"},
                {"key": "subsidiary", "label": "الشركة"},
                {"key": "fiscal_year", "label": "السنة"},
                {"key": "kind", "label": "النوع"},
                {"key": "amount", "label": "المستحق (د.ج)"},
                {"key": "paid", "label": "المدفوع (د.ج)"},
                {"key": "reinvested", "label": "المُعاد ضخه (د.ج)"},
                {"key": "remaining", "label": "المتبقي (د.ج)"},
                {"key": "partner_debt", "label": "دين على الشريك (د.ج)"},
                {"key": "deadline", "label": "موعد السحب"},
            ],
            "rows": rows,
            "totals": {
                "total_entitled": str(total_ent),
                "total_paid": str(total_paid),
                "total_reinvested": str(total_reinv),
                "total_remaining": str(total_rem),
                "total_partner_debts": str(total_debt),
            },
        }

    if report_type == "loans":
        qs = IntercompanyLoan.objects.select_related("lender", "borrower").order_by(
            "loan_date", "id"
        )
        if company_id:
            qs = qs.filter(lender_id=company_id) | qs.filter(borrower_id=company_id)
        if approval_status:
            qs = qs.filter(status=approval_status)
        if month:
            qs = qs.filter(loan_date__month=month)

        rows = []
        total_loan = ZERO
        total_rem = ZERO
        for loan in qs:
            rem = get_loan_remaining_balance(loan)
            total_loan = round_money(total_loan + loan.amount)
            total_rem = round_money(total_rem + rem)
            rows.append(
                {
                    "id": loan.pk,
                    "lender": loan.lender.name,
                    "borrower": loan.borrower.name,
                    "loan_date": loan.loan_date.isoformat(),
                    "amount": str(loan.amount),
                    "remaining": str(rem),
                    "status": loan.get_status_display(),
                    "reason": loan.reason,
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "lender", "label": "الشركة الممولة"},
                {"key": "borrower", "label": "الشركة المستفيدة"},
                {"key": "loan_date", "label": "التاريخ"},
                {"key": "amount", "label": "المبلغ (د.ج)"},
                {"key": "remaining", "label": "الرصيد المتبقي (د.ج)"},
                {"key": "status", "label": "الحالة"},
                {"key": "reason", "label": "السبب"},
            ],
            "rows": rows,
            "totals": {
                "total_loans": str(total_loan),
                "total_remaining": str(total_rem),
            },
        }

    if report_type == "reallocations":
        qs = (
            AllocationMovement.objects.select_related("operation", "subsidiary")
            .filter(operation__kind=CapitalOperation.Kind.REALLOCATION)
            .order_by("effective_on", "id")
        )
        if company_id:
            qs = qs.filter(subsidiary_id=company_id)
        if month:
            qs = qs.filter(effective_on__month=month)

        rows = []
        net_sum = ZERO
        for am in qs:
            net_sum = round_money(net_sum + am.amount)
            rows.append(
                {
                    "operation_id": am.operation_id,
                    "subsidiary": am.subsidiary.name,
                    "effective_on": am.effective_on.isoformat(),
                    "decision_ref": am.operation.decision_ref,
                    "amount": str(am.amount),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "subsidiary", "label": "الشركة الفرعية"},
                {"key": "effective_on", "label": "تاريخ السريان"},
                {"key": "decision_ref", "label": "مرجع القرار"},
                {"key": "amount", "label": "أثر التخصيص (د.ج)"},
            ],
            "rows": rows,
            "totals": {"net_reallocation_effect": str(net_sum)},
        }

    if report_type == "budgets":
        qs = Budget.objects.select_related("subsidiary", "fiscal_year").order_by(
            "-fiscal_year__start_date", "subsidiary_id", "-version"
        )
        if company_id:
            qs = qs.filter(subsidiary_id=company_id)
        if fiscal_year_id:
            qs = qs.filter(fiscal_year_id=fiscal_year_id)
        if approval_status:
            qs = qs.filter(status=approval_status)

        rows = []
        total_net = ZERO
        for b in qs:
            comp_res = getattr(b, "company_result", None)
            net = comp_res.net_result if comp_res else ZERO
            rbg = comp_res.result_before_grants if comp_res else ZERO
            grants = comp_res.grants_total if comp_res else ZERO
            total_net = round_money(total_net + net)
            rows.append(
                {
                    "id": b.pk,
                    "subsidiary": b.subsidiary.name,
                    "fiscal_year": b.fiscal_year.label,
                    "version": b.version,
                    "kind": b.get_kind_display(),
                    "status": b.get_status_display(),
                    "result_before_grants": str(rbg),
                    "grants_total": str(grants),
                    "net_result": str(net),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "subsidiary", "label": "الشركة الفرعية"},
                {"key": "fiscal_year", "label": "السنة"},
                {"key": "version", "label": "الإصدار"},
                {"key": "kind", "label": "النوع"},
                {"key": "status", "label": "الحالة"},
                {"key": "result_before_grants", "label": "النتيجة قبل المنح (د.ج)"},
                {"key": "grants_total", "label": "مجموع المنح (د.ج)"},
                {"key": "net_result", "label": "النتيجة الصافية (د.ج)"},
            ],
            "rows": rows,
            "totals": {"total_net_result": str(total_net)},
        }

    if report_type == "assets_depreciation":
        from apps.assets.services import compute_asset_state_for_year

        qs = DepreciationEntry.objects.select_related("asset__subsidiary", "fiscal_year").order_by(
            "asset__subsidiary_id", "asset_id", "fiscal_year__start_date"
        )
        if company_id:
            qs = qs.filter(asset__subsidiary_id=company_id)
        if fiscal_year_id:
            qs = qs.filter(fiscal_year_id=fiscal_year_id)

        rows = []
        total_depr = ZERO
        total_net = ZERO
        if qs.exists():
            for e in qs:
                total_depr = round_money(total_depr + e.amount)
                total_net = round_money(total_net + e.net_after)
                rows.append(
                    {
                        "subsidiary": e.asset.subsidiary.name,
                        "asset_name": e.asset.name,
                        "category": e.asset.category,
                        "valuation_method": e.asset.get_valuation_method_display(),
                        "fiscal_year": e.fiscal_year.label,
                        "original_value": str(e.asset.original_value),
                        "depreciation_amount": str(e.amount),
                        "accumulated_after": str(e.accumulated_after),
                        "net_after": str(e.net_after),
                    }
                )
        else:
            target_fy = (
                FiscalYear.objects.filter(pk=fiscal_year_id).first()
                if fiscal_year_id
                else FiscalYear.objects.order_by("-start_date").first()
            )
            assets_qs = (
                Asset.objects.select_related("subsidiary")
                .prefetch_related("depreciation_entries__fiscal_year", "valuations__fiscal_year")
                .order_by("id")
            )
            if company_id:
                assets_qs = assets_qs.filter(subsidiary_id=company_id)
            for a in assets_qs:
                if target_fy is not None:
                    state = compute_asset_state_for_year(
                        asset=a,
                        fiscal_year=target_fy,
                        locked_entries_cache=list(a.depreciation_entries.all()),
                        valuations_cache=list(a.valuations.all()),
                    )
                    fy_label = target_fy.label
                    dep_amt = state.amount
                    acc_after = state.accumulated_after
                    net_after = state.net_after
                else:
                    fy_label = "-"
                    dep_amt = ZERO
                    acc_after = ZERO
                    net_after = a.original_value
                total_depr = round_money(total_depr + dep_amt)
                total_net = round_money(total_net + net_after)
                rows.append(
                    {
                        "subsidiary": a.subsidiary.name,
                        "asset_name": a.name,
                        "category": a.category,
                        "valuation_method": a.get_valuation_method_display(),
                        "fiscal_year": fy_label,
                        "original_value": str(a.original_value),
                        "depreciation_amount": str(dep_amt),
                        "accumulated_after": str(acc_after),
                        "net_after": str(net_after),
                    }
                )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "subsidiary", "label": "الشركة الفرعية"},
                {"key": "asset_name", "label": "الأصل"},
                {"key": "category", "label": "التصنيف"},
                {"key": "valuation_method", "label": "طريقة التقييم"},
                {"key": "fiscal_year", "label": "السنة"},
                {"key": "original_value", "label": "القيمة الأصلية (د.ج)"},
                {"key": "depreciation_amount", "label": "قسط الاهتلاك (د.ج)"},
                {"key": "accumulated_after", "label": "الاهتلاك المتراكم (د.ج)"},
                {"key": "net_after", "label": "القيمة الصافية (د.ج)"},
            ],
            "rows": rows,
            "totals": {
                "total_depreciation": str(total_depr),
                "total_net_value": str(total_net),
            },
        }

    if report_type == "zakat":
        qs = ZakatCalculation.objects.select_related("person", "fiscal_year").order_by(
            "-fiscal_year__start_date", "person_id", "-version"
        )
        if fiscal_year_id:
            qs = qs.filter(fiscal_year_id=fiscal_year_id)
        if approval_status:
            qs = qs.filter(status=approval_status)

        rows = []
        total_due = ZERO
        total_rem = ZERO
        for z in qs:
            total_due = round_money(total_due + z.due)
            total_rem = round_money(total_rem + z.remaining)
            rows.append(
                {
                    "person": z.person.full_name,
                    "fiscal_year": z.fiscal_year.label,
                    "version": z.version,
                    "status": z.get_status_display(),
                    "own_funds": str(z.own_funds),
                    "non_zakat_share": str(z.non_zakat_share),
                    "base": str(z.base),
                    "due": str(z.due),
                    "advances_share": str(z.advances_share),
                    "carried_in": str(z.carried_in),
                    "remaining": str(z.remaining),
                    "carried_out": str(z.carried_out),
                }
            )
        return {
            "report_type": report_type,
            "title": title,
            "columns": [
                {"key": "person", "label": "الشريك"},
                {"key": "fiscal_year", "label": "السنة"},
                {"key": "version", "label": "الإصدار"},
                {"key": "status", "label": "الحالة"},
                {"key": "own_funds", "label": "الأموال الخاصة (د.ج)"},
                {"key": "non_zakat_share", "label": "غير الزكوية (د.ج)"},
                {"key": "base", "label": "وعاء الزكاة (د.ج)"},
                {"key": "due", "label": "الزكاة المستحقة (د.ج)"},
                {"key": "advances_share", "label": "التسبيقات (د.ج)"},
                {"key": "remaining", "label": "الزكاة المتبقية (د.ج)"},
                {"key": "carried_out", "label": "الفائض المرحَّل (د.ج)"},
            ],
            "rows": rows,
            "totals": {
                "total_due": str(total_due),
                "total_remaining": str(total_rem),
            },
        }

    if report_type == "audit_log":
        from apps.core.models import AuditLog

        qs = AuditLog.objects.select_related("actor").order_by("-at", "-id")[:200]
        rows = [
            {
                "at": log.at.isoformat()[:19].replace("T", " "),
                "actor": log.actor.username if log.actor else "النظام",
                "action": log.action,
                "object_type": f"{log.object_type} #{log.object_id}",
                "reason": log.reason or "—",
                "decision_ref": log.decision_ref or "—",
            }
            for log in qs
        ]
        return {
            "report_type": "audit_log",
            "title": title,
            "columns": [
                {"key": "at", "label": "التوقيت"},
                {"key": "actor", "label": "الفاعل"},
                {"key": "action", "label": "العملية"},
                {"key": "object_type", "label": "السجل"},
                {"key": "reason", "label": "السبب"},
                {"key": "decision_ref", "label": "مرجع القرار"},
            ],
            "rows": rows,
            "totals": {"total_logs": str(len(rows))},
        }

    # Default / annual summary report ("annual")
    fys = FiscalYear.objects.all().order_by("start_date")
    if fiscal_year_id:
        fys = fys.filter(pk=fiscal_year_id)
    rows = []
    grand_net = ZERO
    grand_zakat = ZERO
    for fy in fys:
        net_fy = (
            CompanyResult.objects.filter(
                budget__fiscal_year=fy,
                budget__status=Budget.Status.APPROVED,
            ).aggregate(s=Sum("net_result"))["s"]
            or ZERO
        )
        zakat_fy = (
            ZakatCalculation.objects.filter(
                fiscal_year=fy,
                status=ZakatCalculation.Status.APPROVED,
            ).aggregate(s=Sum("due"))["s"]
            or ZERO
        )
        paid_fy = (
            Payment.objects.filter(entitlement__fiscal_year=fy).aggregate(s=Sum("amount"))["s"]
            or ZERO
        )
        pool_fy = get_pool_balance(as_of=fy.end_date)
        grand_net = round_money(grand_net + net_fy)
        grand_zakat = round_money(grand_zakat + zakat_fy)
        rows.append(
            {
                "fiscal_year": fy.label,
                "days_count": fy.days_count,
                "pool_capital": str(pool_fy),
                "total_net_result": str(round_money(net_fy)),
                "total_payments": str(round_money(paid_fy)),
                "total_zakat_due": str(round_money(zakat_fy)),
            }
        )
    return {
        "report_type": "annual",
        "title": REPORT_TITLES["annual"],
        "columns": [
            {"key": "fiscal_year", "label": "السنة التجارية"},
            {"key": "days_count", "label": "عدد الأيام"},
            {"key": "pool_capital", "label": "رأس المال المجمّع (د.ج)"},
            {"key": "total_net_result", "label": "صافي نتائج الفرعيات (د.ج)"},
            {"key": "total_payments", "label": "المدفوعات المسددة (د.ج)"},
            {"key": "total_zakat_due", "label": "إجمالي الزكاة المستحقة (د.ج)"},
        ],
        "rows": rows,
        "totals": {
            "grand_total_net_result": str(grand_net),
            "grand_total_zakat_due": str(grand_zakat),
        },
    }


def export_report_to_excel(report_data: dict[str, Any]) -> bytes:
    """Export structured report data to an RTL Excel (.xlsx) workbook in memory."""
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font

    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = str(report_data.get("title", "تقرير"))[:31]
    ws.sheet_view.rightToLeft = True

    header_font = Font(bold=True, size=12)
    rtl_align = Alignment(horizontal="right", vertical="center")

    # Title row
    ws.append([report_data.get("title", "تقرير GROUP KDS")])
    ws["A1"].font = Font(bold=True, size=14)

    # Column headers
    columns = report_data.get("columns", [])
    headers = [col["label"] for col in columns]
    ws.append(headers)
    for cell in ws[2]:
        cell.font = header_font
        cell.alignment = rtl_align

    # Data rows
    for row in report_data.get("rows", []):
        ws.append([str(row.get(col["key"], "")) for col in columns])

    # Totals row
    totals = report_data.get("totals", {})
    if totals:
        ws.append([])
        totals_text = " | ".join(f"{k}: {v}" for k, v in totals.items())
        ws.append(["المجاميع", totals_text])

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()


def _shape_arabic(text: str) -> str:
    """Reshape and apply BiDi algorithm so Arabic text renders properly in ReportLab PDF."""
    if not text:
        return ""
    import arabic_reshaper
    from bidi.algorithm import get_display

    reshaped = arabic_reshaper.reshape(str(text))
    return str(get_display(reshaped))


BUNDLED_ARABIC_FONT_PATH = Path(__file__).resolve().parent / "fonts" / "DejaVuSans.ttf"


def _register_arabic_font() -> str:
    """Register a bundled or system TrueType font that supports Arabic glyphs."""
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    font_name = "ArabicFont"
    if font_name in pdfmetrics.getRegisteredFontNames():
        return font_name

    candidates = [
        BUNDLED_ARABIC_FONT_PATH,
        Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"),
        Path("C:/Windows/Fonts/arial.ttf"),
        Path("C:/Windows/Fonts/tahoma.ttf"),
    ]
    for path in candidates:
        if path.exists():
            pdfmetrics.registerFont(TTFont(font_name, str(path)))
            return font_name
    return "Helvetica"


def export_report_to_pdf(report_data: dict[str, Any]) -> bytes:
    """Export structured report data to an Arabic RTL PDF document in memory."""
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    font_name = _register_arabic_font()
    buf = BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=landscape(A4),
        rightMargin=24,
        leftMargin=24,
        topMargin=24,
        bottomMargin=24,
    )

    title_style = ParagraphStyle(
        name="ArabicTitle",
        fontName=font_name,
        fontSize=16,
        leading=22,
        alignment=2,  # right align
    )
    elements: list[Any] = []
    title_str = _shape_arabic(str(report_data.get("title", "تقرير GROUP KDS")))
    elements.append(Paragraph(title_str, title_style))
    elements.append(Spacer(1, 14))

    columns = list(reversed(report_data.get("columns", [])))
    table_data: list[list[str]] = []

    if columns:
        table_data.append([_shape_arabic(col["label"]) for col in columns])
        for row in report_data.get("rows", []):
            table_data.append([_shape_arabic(str(row.get(col["key"], ""))) for col in columns])

        tbl = Table(table_data, repeatRows=1)
        tbl.setStyle(
            TableStyle(
                [
                    ("FONTNAME", (0, 0), (-1, -1), font_name),
                    ("FONTSIZE", (0, 0), (-1, -1), 10),
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e293b")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.whitesmoke),
                    ("ALIGN", (0, 0), (-1, -1), "RIGHT"),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        elements.append(tbl)

    totals = report_data.get("totals", {})
    if totals:
        elements.append(Spacer(1, 12))
        totals_line = " | ".join(f"{k}: {v}" for k, v in totals.items())
        elements.append(Paragraph(_shape_arabic(totals_line), title_style))

    doc.build(elements)
    return buf.getvalue()


PAYMENT_METHOD_LABELS_AR: dict[str, str] = {
    "bank": "تحويل بنكي",
    "bank_transfer": "تحويل بنكي",
    "transfer": "تحويل بنكي",
    "cash": "نقداً",
    "check": "شيك",
    "cheque": "شيك",
    "ccp": "حساب بريدي",
}

PARTICIPATION_KIND_LABELS_AR: dict[str, str] = {
    Participation.Kind.EFFORT_AND_MONEY: "شريك جهد ومال",
    Participation.Kind.MONEY_ONLY: "شريك بالمال",
    Participation.Kind.EFFORT_ONLY: "شريك بالجهد",
}


def _localize_payment_method(raw: str | None) -> str:
    """Return an Arabic label for known English payment method codes, preserving Arabic text."""
    text = (raw or "").strip()
    if not text:
        return "—"
    return PAYMENT_METHOD_LABELS_AR.get(text.lower(), text)


def get_partner_statement_data(
    *,
    participation_id: int,
    fiscal_year_id: int | None = None,
    fiscal_year_label: str | None = None,
) -> dict[str, Any]:
    """Build simplified, exact Decimal partner account statement for a fiscal year."""
    participation = Participation.objects.select_related("person").get(pk=participation_id)
    person = participation.person

    today = date.today()
    fy: FiscalYear | None = None
    if fiscal_year_id is not None:
        fy = FiscalYear.objects.filter(pk=fiscal_year_id).first()
    elif fiscal_year_label:
        fy = FiscalYear.objects.filter(label=fiscal_year_label).first()
    else:
        fy = (
            FiscalYear.objects.filter(start_date__lte=today, end_date__gte=today)
            .order_by("-start_date")
            .first()
            or FiscalYear.objects.order_by("-start_date").first()
        )

    if fy is not None:
        year_start = fy.start_date
        year_end = fy.end_date
        fy_label = fy.label
        fy_pk: int | None = fy.pk
    else:
        yr = (
            int(fiscal_year_label)
            if fiscal_year_label and fiscal_year_label.isdigit() and len(fiscal_year_label) == 4
            else today.year
        )
        year_start = date(yr, 1, 1)
        year_end = date(yr, 12, 31)
        fy_label = str(yr)
        fy_pk = None

    days_in_year = (year_end - year_start).days + 1

    # 1. Capital movements (allocated/invested capital up to year_end)
    allocs = list(
        AllocationMovement.objects.select_related("operation")
        .filter(
            participation=participation,
            effective_on__lte=year_end,
        )
        .order_by("effective_on", "id")
    )

    opening_capital = round_money(
        sum((am.amount for am in allocs if am.effective_on <= year_start), ZERO)
    )

    # Group mid-year allocation movements by operation_id so internal reallocations net to 0
    midyear_by_op: dict[int, Decimal] = {}
    for am in allocs:
        if year_start < am.effective_on <= year_end:
            midyear_by_op[am.operation_id] = midyear_by_op.get(am.operation_id, ZERO) + am.amount

    midyear_additions = round_money(
        sum((amt for amt in midyear_by_op.values() if amt > ZERO), ZERO)
    )
    midyear_withdrawals = round_money(
        sum((-amt for amt in midyear_by_op.values() if amt < ZERO), ZERO)
    )
    invested_capital = round_money(opening_capital + midyear_additions - midyear_withdrawals)
    unallocated_capital = get_participant_unallocated_balance(participation, as_of=year_end)

    # Time-weighted average capital in DZD (no intermediate rounding)
    weighted_dinar_days = ZERO
    for am in allocs:
        active_days, _ = compute_movement_days_and_weight(
            effective_on=am.effective_on,
            year_start=year_start,
            year_end=year_end,
        )
        if active_days > 0:
            weighted_dinar_days += am.amount * Decimal(active_days)

    weighted_capital_exact = (
        weighted_dinar_days / Decimal(days_in_year) if days_in_year > 0 else ZERO
    )
    weighted_capital = round_money(weighted_capital_exact)
    has_midyear_movements = midyear_additions > ZERO or midyear_withdrawals > ZERO

    # 2. Profits & losses from approved distributions in this fiscal year
    money_profit_gross = ZERO
    loss_share = ZERO
    effort_profit = ZERO
    if fy is not None:
        dist_lines = list(
            DistributionLine.objects.filter(
                participation=participation,
                distribution__status=Distribution.Status.APPROVED,
                distribution__company_result__budget__fiscal_year=fy,
                distribution__company_result__budget__status=Budget.Status.APPROVED,
            )
        )
        money_profit_gross = round_money(
            sum(
                (line.share_amount for line in dist_lines if line.component == DistributionLine.Component.MONEY),
                ZERO,
            )
        )
        loss_share = round_money(
            sum(
                (line.share_amount for line in dist_lines if line.component == DistributionLine.Component.LOSS),
                ZERO,
            )
        )
        effort_profit = round_money(
            sum(
                (line.share_amount for line in dist_lines if line.component == DistributionLine.Component.EFFORT),
                ZERO,
            )
        )

    money_profit = round_money(money_profit_gross + loss_share)
    total_result = round_money(money_profit + effort_profit)

    # Financial return (%) = money_profit / weighted_capital_exact * 100
    if weighted_capital_exact > ZERO:
        financial_return_ratio = round_ratio(money_profit / weighted_capital_exact)
        financial_return_pct = round_money((money_profit * Decimal("100")) / weighted_capital_exact)
    else:
        financial_return_ratio = Decimal("0.00000000")
        financial_return_pct = ZERO

    # 3. Grand total = invested capital + total result (matches Zakat own_funds)
    grand_total = round_money(invested_capital + total_result)

    # 4. Zakat (informational only, never deducted from new_capital)
    zakat_payload: dict[str, Any] | None = None
    if fy is not None:
        zakat_calc = (
            ZakatCalculation.objects.filter(
                person=person,
                fiscal_year=fy,
            )
            .exclude(status=ZakatCalculation.Status.SUPERSEDED)
            .order_by("-version")
            .first()
        )
        if zakat_calc is not None:
            zakat_payload = {
                "id": zakat_calc.pk,
                "status": zakat_calc.status,
                "status_display": zakat_calc.get_status_display(),
                "own_funds": str(zakat_calc.own_funds),
                "non_zakat_share": str(zakat_calc.non_zakat_share),
                "base": str(zakat_calc.base),
                "nisab": str(zakat_calc.nisab) if zakat_calc.nisab is not None else None,
                "rate": str(zakat_calc.rate),
                "due": str(zakat_calc.due),
                "advances_share": str(zakat_calc.advances_share),
                "carried_in": str(zakat_calc.carried_in),
                "remaining": str(zakat_calc.remaining),
                "carried_out": str(zakat_calc.carried_out),
            }

    # 5. Payments table & programmed payments (EntitlementChoice withdraw_amount + actual Payment rows)
    payment_rows: list[dict[str, Any]] = []
    total_payments = ZERO
    total_programmed_payments = ZERO
    total_reinvested = ZERO
    total_entitled_net = ZERO
    remaining_entitlement = ZERO
    partner_debt = ZERO
    subsidiary_debts: list[dict[str, Any]] = []

    if fy is not None:
        entitlements = list(
            Entitlement.objects.filter(
                participation=participation,
                fiscal_year=fy,
            )
            .select_related(
                "distribution_line__distribution__company_result__budget__subsidiary",
            )
            .prefetch_related(
                Prefetch("payments", queryset=Payment.objects.order_by("paid_on", "id")),
                Prefetch("choices", queryset=EntitlementChoice.objects.order_by("decided_at", "id")),
            )
            .order_by("id")
        )
        all_payments: list[tuple[Payment, Entitlement]] = []
        reversed_ids: set[int] = set()
        paid_by_ent: dict[int, Decimal] = {}
        reinv_by_ent: dict[int, Decimal] = {}
        programmed_by_ent: dict[int, Decimal] = {}

        for ent in entitlements:
            ent_choices = list(ent.choices.all())
            ent_payments = list(ent.payments.all())

            ent_reinv = round_money(sum((c.reinvest_amount for c in ent_choices), ZERO))
            ent_withdraw_chosen = round_money(sum((c.withdraw_amount for c in ent_choices), ZERO))
            ent_paid = round_money(sum((p.amount for p in ent_payments), ZERO))
            paid_by_ent[ent.pk] = ent_paid
            reinv_by_ent[ent.pk] = ent_reinv

            if ent.amount > ZERO:
                if ent_choices:
                    first_choice_at = ent_choices[0].decided_at
                    paid_before = round_money(
                        sum(
                            (p.amount for p in ent_payments if p.created_at < first_choice_at),
                            ZERO,
                        )
                    )
                    paid_after = round_money(ent_paid - paid_before)
                    ent_programmed = round_money(
                        min(
                            max(ZERO, ent.amount - ent_reinv),
                            paid_before + max(paid_after, ent_withdraw_chosen),
                        )
                    )
                else:
                    ent_programmed = ent_paid
                programmed_by_ent[ent.pk] = ent_programmed
            else:
                programmed_by_ent[ent.pk] = ZERO

            total_reinvested = round_money(total_reinvested + ent_reinv)
            for pmt in ent_payments:
                all_payments.append((pmt, ent))
                if pmt.reverses_id is not None:
                    reversed_ids.add(pmt.reverses_id)

        buckets, _, _, sub_map = compute_entitlement_buckets(
            entitlements,
            paid_by_ent=paid_by_ent,
            reinv_by_ent=reinv_by_ent,
        )
        total_entitled_net = round_money(sum((b.net_entitled for b in buckets.values()), ZERO))
        remaining_entitlement = round_money(
            sum((b.payable_remaining for b in buckets.values()), ZERO)
        )
        partner_debt = round_money(sum((b.partner_debt for b in buckets.values()), ZERO))
        subsidiary_debts = [
            {
                "subsidiary_id": b.subsidiary_id,
                "subsidiary_name": b.subsidiary_name,
                "amount": str(b.partner_debt),
            }
            for b in buckets.values()
            if b.partner_debt > ZERO
        ]

        # Cap programmed payments per (participation, subsidiary, fy) bucket so
        # un-paid withdrawal choices do not exceed the bucket's net entitled minus reinvested.
        programmed_by_bucket: dict[tuple[int, int | None, int], Decimal] = {}
        for ent in entitlements:
            sub_id = sub_map.get(ent.pk, (None, "", True))[0]
            bkey = (ent.participation_id, sub_id, ent.fiscal_year_id)
            programmed_by_bucket[bkey] = round_money(
                programmed_by_bucket.get(bkey, ZERO) + programmed_by_ent.get(ent.pk, ZERO)
            )
        for bkey, b in buckets.items():
            raw_prog = programmed_by_bucket.get(bkey, ZERO)
            cap = max(b.total_paid, max(ZERO, round_money(b.net_entitled - b.total_reinvested)))
            total_programmed_payments = round_money(total_programmed_payments + min(raw_prog, cap))

        all_payments.sort(key=lambda pair: (pair[0].paid_on, pair[0].pk))
        for pmt, ent in all_payments:
            total_payments = round_money(total_payments + pmt.amount)
            sub_name = sub_map.get(ent.pk, (None, "", True))[1]
            payment_rows.append(
                {
                    "id": pmt.pk,
                    "entitlement_id": ent.pk,
                    "paid_on": pmt.paid_on.isoformat(),
                    "amount": str(pmt.amount),
                    "method": _localize_payment_method(pmt.method),
                    "note": pmt.note or "",
                    "subsidiary_name": sub_name,
                    "reverses_id": pmt.reverses_id,
                    "is_reversed": pmt.reverses_id is not None or pmt.pk in reversed_ids,
                }
            )

    remaining_programmed_payments = round_money(
        max(ZERO, total_programmed_payments - total_payments)
    )

    # 6. New capital = grand_total - total_programmed_payments (Zakat is NOT deducted)
    new_capital = round_money(grand_total - total_programmed_payments)

    has_effort = participation.kind in {
        Participation.Kind.EFFORT_ONLY,
        Participation.Kind.EFFORT_AND_MONEY,
    }
    has_money = participation.kind in {
        Participation.Kind.MONEY_ONLY,
        Participation.Kind.EFFORT_AND_MONEY,
    }

    return {
        "statement_number": f"ST-{fy_label}-{participation.pk:04d}",
        "issued_on": today.isoformat(),
        "fiscal_year": {
            "id": fy_pk,
            "label": fy_label,
            "start_date": year_start.isoformat(),
            "end_date": year_end.isoformat(),
            "days_count": days_in_year,
        },
        "participant": {
            "id": participation.pk,
            "person_id": person.pk,
            "full_name": person.full_name,
            "kind": participation.kind,
            "kind_display": PARTICIPATION_KIND_LABELS_AR.get(participation.kind, "شريك"),
            "has_effort": has_effort,
            "has_money": has_money,
            "started_on": participation.started_on.isoformat(),
        },
        "capital": {
            "opening_capital": str(opening_capital),
            "midyear_additions": str(midyear_additions),
            "midyear_withdrawals": str(midyear_withdrawals),
            "invested_capital": str(invested_capital),
            "weighted_capital": str(weighted_capital),
            "has_midyear_movements": has_midyear_movements,
            "unallocated_capital": str(unallocated_capital),
        },
        "profits": {
            "money_profit": str(money_profit),
            "money_profit_gross": str(money_profit_gross),
            "loss_share": str(loss_share),
            "financial_return_pct": str(financial_return_pct),
            "financial_return_ratio": str(financial_return_ratio),
            "effort_profit": str(effort_profit),
            "total_result": str(total_result),
        },
        "grand_total": str(grand_total),
        "zakat": zakat_payload,
        "new_capital": str(new_capital),
        "payments_summary": {
            "total_entitled": str(total_entitled_net),
            "total_programmed_payments": str(total_programmed_payments),
            "total_payments": str(total_payments),
            "remaining_programmed_payments": str(remaining_programmed_payments),
            "total_reinvested": str(total_reinvested),
            "remaining_entitlement": str(remaining_entitlement),
            "partner_debt": str(partner_debt),
            "subsidiary_debts": subsidiary_debts,
        },
        "payments": payment_rows,
    }
