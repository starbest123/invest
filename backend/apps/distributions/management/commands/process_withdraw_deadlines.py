"""Management command: process_withdraw_deadlines (WORKFLOWS.md W7)."""

from datetime import date
from decimal import Decimal
from typing import Any

from django.core.management.base import BaseCommand
from django.utils import timezone

from apps.distributions.services import (
    preview_withdraw_deadlines,
    process_withdraw_deadlines,
)


class Command(BaseCommand):
    help = "Idempotently auto-reinvest unpaid entitlements whose withdrawal deadline has arrived."

    def add_arguments(self, parser: Any) -> None:
        parser.add_argument(
            "--as-of",
            type=str,
            default=None,
            help="ISO date (YYYY-MM-DD) to evaluate deadlines against (defaults to today).",
        )
        parser.add_argument(
            "--dry-run",
            action="store_true",
            default=False,
            help="Preview eligible auto-reinvestments without writing to the database.",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        as_of_str = options.get("as_of")
        as_of = date.fromisoformat(as_of_str) if as_of_str else timezone.now().date()
        if options.get("dry_run"):
            rows = preview_withdraw_deadlines(as_of=as_of)
            total = sum((Decimal(r["reinvest_amount"]) for r in rows), Decimal("0.00"))
            self.stdout.write(
                self.style.WARNING(
                    f"DRY RUN: {len(rows)} entitlement(s) totaling {total:,.2f} DZD "
                    f"would be auto-reinvested as of {as_of.isoformat()} (no DB writes)."
                )
            )
            return
        ops = process_withdraw_deadlines(as_of=as_of)
        self.stdout.write(
            self.style.SUCCESS(
                f"OK: process_withdraw_deadlines processed {len(ops)} automatic "
                f"reinvestments as of {as_of.isoformat()}."
            )
        )
