#!/usr/bin/env bash
# يستعيد النسخة في قاعدة فارغة ويقارن محتوى كل جدول بالأصل. يرفض أي قاعدة فيها جداول.
#   RESTORE_URL='postgres://…/empty_db' BACKUP_PASSPHRASE='...' tools/db/verify-restore.sh <ملف .tar.enc>
set -euo pipefail; umask 077
. "$(dirname "$0")/lib.sh"
: "${RESTORE_URL:?}" "${BACKUP_PASSPHRASE:?}" "${1:?ملف النسخة}"; export BACKUP_PASSPHRASE
[ "$RESTORE_URL" != "${DATABASE_URL:-}" ] || die "RESTORE_URL هو قاعدة الإنتاج نفسها"
n=$(psql -XqAt "$RESTORE_URL" -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema')")
[ "$n" = 0 ] || die "القاعدة الهدف ليست فارغة ($n جدولاً)"
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$1" | tar -C "$tmp" -xf - || die "فك التشفير فشل: كلمة مرور خاطئة أو ملف تالف"
pg_restore --exit-on-error --single-transaction --no-owner --no-acl -d "$RESTORE_URL" "$tmp/db.dump"
fingerprint_sql | psql -XqAt "$RESTORE_URL" > "$tmp/restored.tsv"
diff "$tmp/fingerprint.tsv" "$tmp/restored.tsv" || die "المحتوى المستعاد لا يطابق الأصل"
echo "✓ تطابق كامل: $(grep -c '^\(public\|drizzle\)\.' "$tmp/restored.tsv") جدولاً، $(awk -F'\t' '/^(public|drizzle)\./{s+=$2} END{print s}' "$tmp/restored.tsv") صفاً، والفهارس والقيود والمشغّلات والعدّادات"
