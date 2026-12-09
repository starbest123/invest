"""Management command: check_capital_balance (DATA_MODEL.md §11)."""

from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Sum

from apps.capital.exceptions import CapitalDomainError
from apps.capital.models import AllocationMovement, CapitalMovement, CapitalOperation
from apps.capital.services import (
    get_pool_balance,
    get_total_allocated_balance,
    get_total_unallocated_balance,
    verify_capital_balance,
    verify_operation_balance,
)
from calc.rounding import round_money

ZERO = Decimal("0.00")


class Command(BaseCommand):
    help = "Verify that Investor Capital == Allocated + Unallocated and Unallocated >= 0 globally."

    def handle(self, *args: Any, **options: Any) -> None:
        errors: list[str] = []

        cap_by_op = {
            row["operation_id"]: round_money(row["s"] or ZERO)
            for row in CapitalMovement.objects.values("operation_id").annotate(s=Sum("amount"))
        }
        alloc_by_op = {
            row["operation_id"]: round_money(row["s"] or ZERO)
            for row in AllocationMovement.objects.values("operation_id").annotate(s=Sum("amount"))
        }

        for op in CapitalOperation.objects.all().order_by("id"):
            try:
                verify_operation_balance(
                    op,
                    op_cap=cap_by_op.get(op.pk, ZERO),
                    op_alloc=alloc_by_op.get(op.pk, ZERO),
                )
            except CapitalDomainError as exc:
                errors.append(str(exc))

        try:
            verify_capital_balance()
        except CapitalDomainError as exc:
            errors.append(str(exc))

        if errors:
            raise CommandError("فشل فحص توازن رأس المال:\n" + "\n".join(errors))

        pool = get_pool_balance()
        allocated = get_total_allocated_balance()
        unallocated = get_total_unallocated_balance()
        self.stdout.write(
            self.style.SUCCESS(
                f"OK: check_capital_balance passed (pool={pool} == allocated={allocated} + unallocated={unallocated})."
            )
        )
