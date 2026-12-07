from django.contrib.sessions.models import Session
from django.core.management.base import BaseCommand
from django.db import connection


class Command(BaseCommand):
    help = "Delete ALL rows from django_session (active and expired) to revoke all access and refresh tokens."

    def handle(self, *args, **options):
        with connection.cursor() as cur:
            cur.execute("SELECT current_database()")
            db_name = cur.fetchone()[0]
        deleted_count, _ = Session.objects.all().delete()
        self.stdout.write(f"CONNECTED_DB: {db_name}")
        self.stdout.write(
            self.style.SUCCESS(f"Deleted {deleted_count} django_session row(s) from '{db_name}'.")
        )
