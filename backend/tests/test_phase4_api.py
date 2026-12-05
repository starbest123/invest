from datetime import date
from decimal import Decimal

import pytest
from django.contrib.auth import get_user_model
from rest_framework.test import APIClient

from apps.companies.models import Company
from apps.core.models import AppUser, FiscalYear
from apps.zakat.services import record_zakat_advance


@pytest.mark.django_db
def test_arabic_404_and_zakat_advances_list_api() -> None:
    user_model = get_user_model()
    admin = user_model.objects.create_user(username="p4_admin", password="StrongPass123!")
    AppUser.objects.create(user=admin, role=AppUser.Role.ADMIN)

    fy = FiscalYear.objects.create(
        label="2026",
        start_date=date(2026, 1, 1),
        end_date=date(2026, 12, 31),
        days_count=365,
    )
    sub = Company.objects.create(
        name="فرعية زكاة",
        type=Company.CompanyType.SUBSIDIARY,
        founded_on=date(2020, 1, 1),
    )
    record_zakat_advance(
        fiscal_year=fy,
        payer_subsidiary=sub,
        amount=Decimal("25000.00"),
        paid_on=date(2026, 5, 1),
        actor=admin,
    )

    client = APIClient()
    client.force_authenticate(user=admin)

    # 1. Non-existent loan repay returns Arabic 404 instead of English "Not found."
    r404 = client.post("/api/loans/999999/repay/", {"amount": "100.00", "repaid_on": "2026-06-01"}, format="json")
    assert r404.status_code == 404
    assert r404.data["detail"] == "السجل المطلوب غير موجود."

    # 2. GET /api/zakat/advances/ returns advances list
    r_adv = client.get("/api/zakat/advances/")
    assert r_adv.status_code == 200
    assert len(r_adv.data) == 1
    assert r_adv.data[0]["payer_subsidiary_name"] == "فرعية زكاة"
    assert r_adv.data[0]["amount"] == "25000.00"
