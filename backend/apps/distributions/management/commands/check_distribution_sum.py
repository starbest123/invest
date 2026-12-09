"""Management command: check_distribution_sum (DATA_MODEL.md §11)."""

from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Sum

from apps.distributions.models import Distribution
from calc.rounding import round_money

ZERO = Decimal("0.00")


class Command(BaseCommand):
    help = "Verify that sum(share_amount) == net_result for all approved distributions."

    def handle(self, *args: Any, **options: Any) -> None:
        distributions = list(
            Distribution.objects.filter(status=Distribution.Status.APPROVED)
            .select_related("company_result")
            .annotate(lines_sum=Sum("lines__share_amount"))
            .order_by("id")
        )
        errors: list[str] = []

        for dist in distributions:
            lines_sum = round_money(dist.lines_sum or ZERO)
            net_res = round_money(dist.company_result.net_result)
            if lines_sum != net_res:
                errors.append(
                    f"[Distribution#{dist.pk}] sum={lines_sum} != net_result={net_res}"
                )

        if errors:
            raise CommandError("فشل فحص مجموع التوزيع:\n" + "\n".join(errors))

        self.stdout.write(
            self.style.SUCCESS(
                f"OK: check_distribution_sum passed for {len(distributions)} distributions."
            )
        )
