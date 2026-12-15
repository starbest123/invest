"""Services for intercompany loans, repayments, and derived budget balances (DATA_MODEL.md §8)."""

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from apps.companies.models import Company
from apps.core.models import FiscalYear
from apps.core.services import audit
from calc.rounding import round_money

from .exceptions import LoanValidationError
from .models import IntercompanyLoan, LoanRepayment

ZERO = Decimal("0.00")


@dataclass(frozen=True)
class IntercompanyBudgetBalances:
    """Derived intercompany loan balances for a subsidiary in a fiscal year."""

    receivables_from_other_units: Decimal  # مستحقات الوحدات الأخرى
    debts_to_other_units: Decimal  # ديون الوحدات الأخرى


@transaction.atomic
def create_intercompany_loan(
    *,
    lender: Company,
    borrower: Company,
    loan_date: date,
    amount: Decimal,
    reason: str,
    due_date: date | None = None,
    entered_by: Any = None,
    decision_ref: str = "",
) -> IntercompanyLoan:
    """Create a draft interest-free loan between two distinct subsidiary companies."""
    if lender.type != Company.CompanyType.SUBSIDIARY:
        raise LoanValidationError(
            f"الشركة الممولة '{lender.name}' يجب أن تكون شركة فرعية."
        )
    if borrower.type != Company.CompanyType.SUBSIDIARY:
        raise LoanValidationError(
            f"الشركة المستفيدة '{borrower.name}' يجب أن تكون شركة فرعية."
        )
    if not lender.is_active:
        raise LoanValidationError(f"الشركة الممولة '{lender.name}' مؤرشفة ولا يمكن إنشاء سلفة جديدة لها.")
    if not borrower.is_active:
        raise LoanValidationError(f"الشركة المستفيدة '{borrower.name}' مؤرشفة ولا يمكن إنشاء سلفة جديدة لها.")
    if lender.pk == borrower.pk:
        raise LoanValidationError(
            "لا يجوز أن تكون الشركة الممولة والشركة المستفيدة هي الشركة نفسها."
        )

    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise LoanValidationError("مبلغ السلفة يجب أن يكون أكبر من الصفر.")
    if not reason or not reason.strip():
        raise LoanValidationError("سبب السلفة إلزامي.")

    loan = IntercompanyLoan.objects.create(
        lender=lender,
        borrower=borrower,
        loan_date=loan_date,
        amount=amt_dec,
        reason=reason.strip(),
        status=IntercompanyLoan.Status.DRAFT,
        due_date=due_date,
        entered_by=entered_by,
        created_by=entered_by,
        updated_by=entered_by,
    )
    audit(
        actor=entered_by,
        action="create_intercompany_loan",
        obj=loan,
        old=None,
        new={
            "lender_id": lender.pk,
            "borrower_id": borrower.pk,
            "loan_date": loan_date.isoformat(),
            "amount": str(amt_dec),
            "reason": loan.reason,
            "status": loan.status,
            "due_date": due_date.isoformat() if due_date else None,
        },
        reason="إدخال سلفة بين شركتين فرعيتين",
        decision_ref=decision_ref,
        effective_on=loan_date,
    )
    return loan


@transaction.atomic
def approve_loan(
    *,
    loan: IntercompanyLoan,
    approved_by: Any,
    decision_ref: str = "",
) -> IntercompanyLoan:
    """Approve a draft intercompany loan so it becomes active in both subsidiaries' budgets."""
    fresh_loan = (
        IntercompanyLoan.objects.select_for_update(of=("self",))
        .select_related("lender", "borrower")
        .get(pk=loan.pk)
    )
    if not fresh_loan.lender.is_active:
        raise LoanValidationError(
            f"الشركة '{fresh_loan.lender.name}' مؤرشفة ولا يمكن اعتماد السلفة؛ يرجى إلغاء الأرشفة أولاً."
        )
    if not fresh_loan.borrower.is_active:
        raise LoanValidationError(
            f"الشركة '{fresh_loan.borrower.name}' مؤرشفة ولا يمكن اعتماد السلفة؛ يرجى إلغاء الأرشفة أولاً."
        )
    if fresh_loan.status != IntercompanyLoan.Status.DRAFT:
        raise LoanValidationError(f"لا يمكن اعتماد سلفة في الحالة '{fresh_loan.status}'.")

    now = timezone.now()
    fresh_loan.status = IntercompanyLoan.Status.ACTIVE
    fresh_loan.approved_by = approved_by
    fresh_loan.approved_at = now
    fresh_loan.updated_by = approved_by
    fresh_loan.save(
        update_fields=[
            "status",
            "approved_by",
            "approved_at",
            "updated_by",
            "updated_at",
        ]
    )
    loan.status = fresh_loan.status
    loan.approved_by = approved_by
    loan.approved_at = now
    loan.updated_by = approved_by
    audit(
        actor=approved_by,
        action="approve_intercompany_loan",
        obj=fresh_loan,
        old={"status": IntercompanyLoan.Status.DRAFT, "approved_by": None},
        new={
            "status": fresh_loan.status,
            "approved_by": getattr(approved_by, "pk", None),
            "approved_at": now.isoformat(),
        },
        reason="اعتماد سلفة بين الشركات الفرعية",
        decision_ref=decision_ref,
        effective_on=fresh_loan.loan_date,
    )
    return fresh_loan


def get_loan_remaining_balance(
    loan: IntercompanyLoan,
    *,
    as_of: date | None = None,
) -> Decimal:
    """Compute derived remaining balance of a loan up to `as_of`."""
    qs = loan.repayments.all()
    if as_of is not None:
        qs = qs.filter(repaid_on__lte=as_of)
    repaid_total = round_money(qs.aggregate(s=Sum("amount"))["s"] or ZERO)
    return round_money(loan.amount - repaid_total)


@transaction.atomic
def record_loan_repayment(
    *,
    loan: IntercompanyLoan,
    amount: Decimal,
    repaid_on: date,
    actor: Any = None,
    decision_ref: str = "",
) -> LoanRepayment:
    """Record a partial or full repayment on an approved intercompany loan."""
    locked_loan = IntercompanyLoan.objects.select_for_update().get(pk=loan.pk)
    if locked_loan.status not in {
        IntercompanyLoan.Status.ACTIVE,
        IntercompanyLoan.Status.SETTLED,
    }:
        raise LoanValidationError("لا يمكن تسجيل تسديد على سلفة غير معتمدة.")

    amt_dec = round_money(Decimal(str(amount)))
    if amt_dec <= ZERO:
        raise LoanValidationError("مبلغ التسديد يجب أن يكون أكبر من الصفر.")

    remaining = get_loan_remaining_balance(locked_loan)
    if amt_dec > remaining:
        raise LoanValidationError(
            f"مبلغ التسديد ({amt_dec}) يتجاوز الرصيد المتبقي للسلفة ({remaining})."
        )

    repayment = LoanRepayment.objects.create(
        loan=locked_loan,
        amount=amt_dec,
        repaid_on=repaid_on,
    )

    new_remaining = round_money(remaining - amt_dec)
    if new_remaining == ZERO and locked_loan.status != IntercompanyLoan.Status.SETTLED:
        locked_loan.status = IntercompanyLoan.Status.SETTLED
        locked_loan.updated_by = actor
        locked_loan.save(update_fields=["status", "updated_by", "updated_at"])

    audit(
        actor=actor,
        action="record_loan_repayment",
        obj=repayment,
        old={"remaining_before": str(remaining)},
        new={
            "loan_id": locked_loan.pk,
            "amount": str(amt_dec),
            "repaid_on": repaid_on.isoformat(),
            "remaining_after": str(new_remaining),
            "loan_status": locked_loan.status,
        },
        reason="تسديد سلفة بين الشركات الفرعية",
        decision_ref=decision_ref,
        effective_on=repaid_on,
    )
    return repayment


def get_subsidiary_intercompany_balances(
    *,
    subsidiary: Company,
    fiscal_year: FiscalYear,
) -> IntercompanyBudgetBalances:
    """Return derived intercompany receivables and debts for `subsidiary` at `fiscal_year` end."""
    if subsidiary.type != Company.CompanyType.SUBSIDIARY:
        raise LoanValidationError("أرصدة السلف تخص الشركات الفرعية فقط.")

    as_of = fiscal_year.end_date
    approved_statuses = [
        IntercompanyLoan.Status.ACTIVE,
        IntercompanyLoan.Status.SETTLED,
    ]

    loans_given = IntercompanyLoan.objects.filter(
        lender=subsidiary,
        status__in=approved_statuses,
        loan_date__lte=as_of,
    )
    receivables = sum(
        (get_loan_remaining_balance(loan, as_of=as_of) for loan in loans_given),
        ZERO,
    )

    loans_taken = IntercompanyLoan.objects.filter(
        borrower=subsidiary,
        status__in=approved_statuses,
        loan_date__lte=as_of,
    )
    debts = sum(
        (get_loan_remaining_balance(loan, as_of=as_of) for loan in loans_taken),
        ZERO,
    )

    return IntercompanyBudgetBalances(
        receivables_from_other_units=round_money(receivables),
        debts_to_other_units=round_money(debts),
    )
