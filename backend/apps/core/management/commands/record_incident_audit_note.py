from datetime import date

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import connection

from apps.core.models import AppUser, AuditLog
from apps.core.services import audit


class Command(BaseCommand):
    help = "Record an explanatory AuditLog entry for incident rows 61-162 using the system audit() helper."

    def add_arguments(self, parser):
        parser.add_argument(
            "--allow-db",
            default="kds_group_recover",
            help="Explicit database name allowed to receive this audit note (default: kds_group_recover).",
        )

    def handle(self, *args, **options):
        with connection.cursor() as cur:
            cur.execute("SELECT current_database()")
            db_name = cur.fetchone()[0]
        self.stdout.write(f"CONNECTED_DB: {db_name}")

        allowed_db = str(options["allow_db"]).strip()
        if db_name != allowed_db:
            raise CommandError(
                f"Refusing to run on '{db_name}'; expected --allow-db='{allowed_db}'."
            )

        existing = AuditLog.objects.filter(
            action="reconcile_incident_audit_note",
            object_type="AuditLog",
            object_id="61",
        ).first()
        if existing is not None:
            self.stdout.write(
                self.style.WARNING(
                    f"Explanatory AuditLog entry already exists (id={existing.pk}); skipping."
                )
            )
            return

        admin_app = AppUser.objects.filter(role=AppUser.Role.ADMIN).select_related("user").first()
        User = get_user_model()
        actor = (
            admin_app.user
            if admin_app is not None
            else User.objects.filter(is_superuser=True).order_by("id").first()
        )

        entry = audit(
            actor=actor,
            action="reconcile_incident_audit_note",
            obj="AuditLog:61",
            old={
                "incident_id_range": [61, 162],
                "window_utc": "2026-12-05T23:28:00Z..2026-12-05T23:34:15Z",
            },
            new={
                "cleaned_business_tables": True,
                "preserved_audit_rows": "61..162",
            },
            reason=(
                "توضيح: السجلات 61–162 ناتجة عن تشغيل اختبار آلي على القاعدة الأصلية "
                "قبل ضبط حماية DB_NAME، وقد أُزيلت آثارها من الجداول التشغيلية وبقيت هذه "
                "السجلات التوثيقية التزاماً بقاعدة append-only."
            ),
            effective_on=date(2026, 12, 6),
        )
        self.stdout.write(
            self.style.SUCCESS(
                f"Recorded explanatory AuditLog entry id={entry.pk} on '{db_name}'."
            )
        )
