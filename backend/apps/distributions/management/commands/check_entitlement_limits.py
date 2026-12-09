"""Management command: check_entitlement_limits (DATA_MODEL.md §11)."""

from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Sum

from apps.distributions.models import Entitlement, EntitlementChoice, Payment
from calc.rounding import round_money

ZERO = Decimal("0.00")


class Command(BaseCommand):
    help = "Verify that payments + reinvest_amount <= entitlement.amount."

    def handle(self, *args: Any, **options: Any) -> None:
        entitlements = list(Entitlement.objects.filter(amount__gt=ZERO).order_by("id"))
        errors: list[str] = []

        if entitlements:
            ent_ids = [ent.pk for ent in entitlements]
            paid_by_ent = {
                row["entitlement_id"]: round_money(row["s"] or ZERO)
                for row in Payment.objects.filter(entitlement_id__in=ent_ids)
                .values("entitlement_id")
                .annotate(s=Sum("amount"))
            }
            reinv_by_ent = {
                row["entitlement_id"]: round_money(row["s"] or ZERO)
                for row in EntitlementChoice.objects.filter(entitlement_id__in=ent_ids)
                .values("entitlement_id")
                .annotate(s=Sum("reinvest_amount"))
            }
        else:
            paid_by_ent = {}
            reinv_by_ent = {}

        for ent in entitlements:
            paid = paid_by_ent.get(ent.pk, ZERO)
            reinvested = reinv_by_ent.get(ent.pk, ZERO)
            used = round_money(paid + reinvested)
            if used > round_money(ent.amount):
                errors.append(
                    f"[Entitlement#{ent.pk}] paid ({paid}) + reinvested ({reinvested}) "
                    f"= {used} > amount ({ent.amount})"
                )

        if errors:
            raise CommandError("فشل فحص حدود الاستحقاقات:\n" + "\n".join(errors))

        self.stdout.write(
            self.style.SUCCESS(
                f"OK: check_entitlement_limits passed for {len(entitlements)} entitlements."
            )
        )
