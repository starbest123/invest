"""Management command: check_entitlement_limits (DATA_MODEL.md §11)."""

from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Sum

from apps.distributions.models import Entitlement, EntitlementChoice, Payment
from apps.distributions.services import compute_entitlement_buckets
from calc.rounding import round_money

ZERO = Decimal("0.00")


class Command(BaseCommand):
    help = (
        "Verify that payments + reinvest_amount <= entitlement.amount per row, "
        "no payments/reinvestments exist on negative rows, and no disbursement "
        "recorded after negative adjustments exceeds the netted (partner, subsidiary, year) limit."
    )

    def handle(self, *args: Any, **options: Any) -> None:
        entitlements = list(
            Entitlement.objects.select_related(
                "distribution_line__distribution__company_result__budget__subsidiary",
            ).order_by("id")
        )
        errors: list[str] = []

        if entitlements:
            ent_ids = [ent.pk for ent in entitlements]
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
        else:
            paid_by_ent = {}
            reinv_by_ent = {}

        for ent in entitlements:
            paid = paid_by_ent.get(ent.pk, ZERO)
            reinvested = reinv_by_ent.get(ent.pk, ZERO)
            used = round_money(paid + reinvested)
            if ent.amount <= ZERO:
                if used != ZERO:
                    errors.append(
                        f"[Entitlement#{ent.pk}] negative/zero entitlement ({ent.amount}) "
                        f"must not have paid ({paid}) or reinvested ({reinvested})"
                    )
            elif used > round_money(ent.amount):
                errors.append(
                    f"[Entitlement#{ent.pk}] paid ({paid}) + reinvested ({reinvested}) "
                    f"= {used} > amount ({ent.amount})"
                )

        if entitlements:
            buckets, _, _, sub_map = compute_entitlement_buckets(
                entitlements,
                paid_by_ent=paid_by_ent,
                reinv_by_ent=reinv_by_ent,
            )
            ents_by_bucket: dict[tuple[int, int | None, int], list[Entitlement]] = {}
            for ent in entitlements:
                sub_id = sub_map.get(ent.pk, (None, "", True))[0]
                bkey = (ent.participation_id, sub_id, ent.fiscal_year_id)
                ents_by_bucket.setdefault(bkey, []).append(ent)

            for bkey, bucket in buckets.items():
                if bucket.partner_debt <= ZERO:
                    continue
                bucket_ents = ents_by_bucket.get(bkey, [])
                bucket_ent_ids = [e.pk for e in bucket_ents]
                # Replay chronological events: a payment/reinvest recorded AFTER negative
                # adjustments already existed must never exceed the netted balance at that time.
                events: list[tuple[Any, int, str, Decimal]] = []
                for e in bucket_ents:
                    events.append((e.created_at, 0, "ent", round_money(e.amount)))
                for p in Payment.objects.filter(entitlement_id__in=bucket_ent_ids):
                    events.append((p.created_at, 1, "use", round_money(p.amount)))
                for c in EntitlementChoice.objects.filter(
                    entitlement_id__in=bucket_ent_ids,
                    reinvest_amount__gt=ZERO,
                ):
                    events.append((c.decided_at, 1, "use", round_money(c.reinvest_amount)))

                events.sort(key=lambda ev: (ev[0], ev[1]))
                running_net = ZERO
                running_used = ZERO
                for _, _, kind, val in events:
                    if kind == "ent":
                        running_net = round_money(running_net + val)
                    else:
                        running_used = round_money(running_used + val)
                        if val > ZERO and running_used > max(ZERO, running_net):
                            part_id, sub_id, fy_id = bkey
                            errors.append(
                                f"[Bucket part={part_id}, sub={sub_id}, fy={fy_id}] "
                                f"disbursed ({running_used}) exceeded "
                                f"netted entitlement ({running_net})"
                            )
                            break

        if errors:
            raise CommandError("فشل فحص حدود الاستحقاقات:\n" + "\n".join(errors))

        self.stdout.write(
            self.style.SUCCESS(
                f"OK: check_entitlement_limits passed for {len(entitlements)} entitlements."
            )
        )
