"""Models for capital_operation, capital_movement, and allocation_movement (DATA_MODEL.md §4)."""

from contextlib import contextmanager
from contextvars import ContextVar
from decimal import Decimal
from typing import Any

from django.conf import settings
from django.db import models
from django.db.models import Q
from django.utils import timezone

from apps.companies.models import Company, Participation
from apps.core.models import AppendOnlyModel

from .exceptions import CapitalValidationError

_CAPITAL_SERVICE_ACTIVE: ContextVar[bool] = ContextVar("_CAPITAL_SERVICE_ACTIVE", default=False)


@contextmanager
def allow_capital_writes() -> Any:
    """Context manager allowing capital movements to be created only via capital services."""
    token = _CAPITAL_SERVICE_ACTIVE.set(True)
    try:
        yield
    finally:
        _CAPITAL_SERVICE_ACTIVE.reset(token)


class CapitalOperation(models.Model):
    """Header of a capital operation recorded atomically with its movements (DATA_MODEL.md §4)."""

    class Kind(models.TextChoices):
        INITIAL = "initial", "رأس مال أصلي"
        ADDITION = "addition", "إضافة رأسمالية"
        WITHDRAWAL = "withdrawal", "سحب رأس مال"
        REDUCTION = "reduction", "تخفيض رأس مال"
        LOSS_REDUCTION = "loss_reduction", "تخفيض رأس مال بسبب خسارة"
        PROFIT_REINVEST = "profit_reinvest", "إعادة ضخ أرباح"
        ALLOCATION = "allocation", "تخصيص رأس مال"
        REALLOCATION = "reallocation", "إعادة تخصيص رأس مال"
        RETURN_TO_PARENT = "return_to_parent", "إرجاع رأس مال إلى الأم"
        OPENING_BALANCE = "opening_balance", "رصيد افتتاحي"

    kind = models.CharField(max_length=30, choices=Kind.choices, db_index=True)
    effective_on = models.DateField(db_index=True)
    entered_at = models.DateTimeField(default=timezone.now)
    decision_ref = models.CharField(max_length=150)
    performed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="capital_operations",
    )
    note = models.TextField(blank=True, default="")

    class Meta:
        db_table = "capital_capital_operation"
        ordering = ["effective_on", "id"]

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not _CAPITAL_SERVICE_ACTIVE.get():
            raise CapitalValidationError(
                "CapitalOperation must be created through apps.capital.services."
            )
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return f"CapitalOperation#{self.pk} ({self.kind} @ {self.effective_on})"


class CapitalMovement(AppendOnlyModel):
    """Append-only capital movement in the parent company pool (DATA_MODEL.md §4 🔒)."""

    operation = models.ForeignKey(
        CapitalOperation,
        on_delete=models.PROTECT,
        related_name="capital_movements",
    )
    participation = models.ForeignKey(
        Participation,
        on_delete=models.PROTECT,
        related_name="capital_movements",
    )
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    effective_on = models.DateField(db_index=True)
    source_entitlement_id = models.BigIntegerField(null=True, blank=True, db_index=True)

    class Meta:
        db_table = "capital_capital_movement"
        ordering = ["effective_on", "id"]
        constraints = [
            models.CheckConstraint(
                condition=~Q(amount=Decimal("0.00")),
                name="chk_capital_movement_nonzero",
            ),
        ]

    def save(self, *args: Any, **kwargs: Any) -> None:
        if self.pk is None and not _CAPITAL_SERVICE_ACTIVE.get():
            raise CapitalValidationError(
                "CapitalMovement must be created through apps.capital.services."
            )
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return (
            f"CapitalMovement#{self.pk} (Participation#{self.participation_id}: "
            f"{self.amount} @ {self.effective_on})"
        )


class AllocationMovement(AppendOnlyModel):
    """Append-only capital allocation movement to a subsidiary (DATA_MODEL.md §4 🔒)."""

    operation = models.ForeignKey(
        CapitalOperation,
        on_delete=models.PROTECT,
        related_name="allocation_movements",
    )
    subsidiary = models.ForeignKey(
        Company,
        on_delete=models.PROTECT,
        related_name="allocation_movements",
    )
    participation = models.ForeignKey(
        Participation,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="allocation_movements",
    )
    source_capital_movement = models.ForeignKey(
        CapitalMovement,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        related_name="derived_allocations",
    )
    amount = models.DecimalField(max_digits=18, decimal_places=2)
    effective_on = models.DateField(db_index=True)

    class Meta:
        db_table = "capital_allocation_movement"
        ordering = ["effective_on", "id"]
        constraints = [
            models.CheckConstraint(
                condition=~Q(amount=Decimal("0.00")),
                name="chk_allocation_movement_nonzero",
            ),
        ]

    def save(self, *args: Any, **kwargs: Any) -> None:
        if self.pk is None and not _CAPITAL_SERVICE_ACTIVE.get():
            raise CapitalValidationError(
                "AllocationMovement must be created through apps.capital.services."
            )
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        return (
            f"AllocationMovement#{self.pk} (Subsidiary#{self.subsidiary_id}: "
            f"{self.amount} @ {self.effective_on})"
        )
