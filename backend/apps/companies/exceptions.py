"""Domain exceptions for companies, persons, participations, and effort assignments."""

from apps.core.exceptions import CoreDomainError


class CompanyDomainError(CoreDomainError):
    """Base exception for companies app domain rules."""


class ParentCompanyConstraintError(CompanyDomainError):
    """Raised when attempting to create more than one parent company."""


class CompanyDeletionError(CompanyDomainError):
    """Raised when attempting to delete a company that has linked records."""


class CompanySplitValidationError(CompanyDomainError):
    """Raised when company_split violates subsidiary-only or effort+money=1 constraints."""


class ParticipationKindError(CompanyDomainError):
    """Raised when participation rules are violated."""


class EffortRatioValidationError(CompanyDomainError):
    """Raised when effort ratios for a subsidiary do not sum to 100% on every day."""


class CompanyArchiveBlockedError(CompanyDomainError):
    """Raised when archiving a company is blocked by unsettled balances or missing asset ack."""

    def __init__(
        self,
        message: str,
        *,
        blockers: list[dict] | None = None,
        assets: list[dict] | None = None,
    ) -> None:
        super().__init__(message)
        self.blockers = blockers or []
        self.assets = assets or []
