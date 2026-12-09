"""Management command: check_budget_equation (DATA_MODEL.md §11)."""

from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandError

from apps.budgets.models import Budget, BudgetItem
from calc.rounding import round_money

ZERO = Decimal("0.00")


class Command(BaseCommand):
    help = "Verify that Assets == Capital + Debts + ResultBeforeGrants for all budgets."

    def handle(self, *args: Any, **options: Any) -> None:
        budgets = list(
            Budget.objects.select_related("subsidiary", "fiscal_year")
            .prefetch_related("lines__item")
            .order_by("id")
        )
        errors: list[str] = []

        for b in budgets:
            lines = list(b.lines.all())
            by_code = {line.item_id: line.amount for line in lines}
            assets = round_money(
                sum(
                    (
                        line.amount
                        for line in lines
                        if line.item.section == BudgetItem.Section.ASSET
                    ),
                    ZERO,
                )
            )
            capital = round_money(
                sum(
                    (line.amount for line in lines if line.item.group_code == "capital"),
                    ZERO,
                )
            )
            debts = round_money(
                sum(
                    (line.amount for line in lines if line.item.group_code == "debts"),
                    ZERO,
                )
            )
            rbg = round_money(by_code.get("result_before_grants", ZERO))
            rhs = round_money(capital + debts + rbg)

            if assets != rhs:
                errors.append(
                    f"[Budget#{b.pk} {b.subsidiary.name} {b.fiscal_year.label}] "
                    f"Assets ({assets}) != Capital ({capital}) + Debts ({debts}) "
                    f"+ Result ({rbg}) = {rhs}"
                )

        if errors:
            raise CommandError("فشل فحص معادلة الميزانية:\n" + "\n".join(errors))

        self.stdout.write(
            self.style.SUCCESS(f"OK: check_budget_equation passed for {len(budgets)} budgets.")
        )
