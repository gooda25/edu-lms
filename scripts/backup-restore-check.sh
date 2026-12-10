#!/usr/bin/env bash
# يجرّب النسخة الاحتياطية فعليًا: dump ثم استرجاع في قاعدة جديدة ومقارنة الأعداد.
# الاستخدام: DATABASE_URL=... scripts/backup-restore-check.sh
set -euo pipefail
SRC="${DATABASE_URL:?DATABASE_URL مطلوب}"
TMP_DB="lms_restore_check_$$"
ADMIN="${SRC%/*}/postgres"
DUMP="$(mktemp)"
trap 'psql "$ADMIN" -qc "DROP DATABASE IF EXISTS $TMP_DB" >/dev/null; rm -f "$DUMP"' EXIT
pg_dump --format=custom "$SRC" > "$DUMP"
psql "$ADMIN" -qc "CREATE DATABASE $TMP_DB"
pg_restore --no-owner -d "${SRC%/*}/$TMP_DB" "$DUMP"
for t in organizations schools users audit_logs; do
  a=$(psql "$SRC" -tAc "SELECT count(*) FROM \"$t\"")
  b=$(psql "${SRC%/*}/$TMP_DB" -tAc "SELECT count(*) FROM \"$t\"")
  [ "$a" = "$b" ] || { echo "اختلاف في $t: الأصل $a والمسترجع $b"; exit 1; }
  echo "$t: $a = $b"
done
echo "الاسترجاع نجح"
