"""Migration: create PostgreSQL table for Django DatabaseCache (shared login throttle on Vercel)."""

from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0003_appuser"),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
            CREATE TABLE IF NOT EXISTS "core_cache_entry" (
                "cache_key" varchar(255) NOT NULL PRIMARY KEY,
                "value" text NOT NULL,
                "expires" timestamp with time zone NOT NULL
            );
            CREATE INDEX IF NOT EXISTS "core_cache_entry_expires"
                ON "core_cache_entry" ("expires");
            """,
            reverse_sql='DROP TABLE IF EXISTS "core_cache_entry";',
        ),
    ]
