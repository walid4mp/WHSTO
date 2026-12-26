#!/usr/bin/env bash
# نسخة احتياطية كاملة ومشفّرة. تقرأ فقط من القاعدة ولا تكتب فيها شيئاً.
#   DATABASE_URL='...' BACKUP_PASSPHRASE='...' tools/db/backup.sh [مجلد]
# يحتاج أدوات Postgres 18 (نفس إصدار الخادم أو أحدث) وopenssl. لا تضع المجلد داخل مستودع Git: الملف يحوي بيانات المستخدمين.
[ "${BASH_VERSINFO[0]}" -ge 4 ] || { echo "يحتاج bash 4 أو أحدث" >&2; exit 1; }
set -euo pipefail; umask 077
. "$(dirname "$0")/lib.sh"
: "${DATABASE_URL:?}" "${BACKUP_PASSPHRASE:?}"; export BACKUP_PASSPHRASE
[ ${#BACKUP_PASSPHRASE} -ge 16 ] || die "BACKUP_PASSPHRASE أقصر من 16 حرفاً"
out=${1:-"$HOME/whsto-backups"}; mkdir -p "$out"
! git -C "$out" rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "المجلد داخل مستودع Git"
f="$out/whsto-$(date -u +%Y%m%dT%H%M%SZ)"; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
export PGOPTIONS='-c default_transaction_read_only=on'
# لقطة واحدة للنسخة والبصمة: يتطابقان حتى لو كتب المستخدمون أثناء النسخ
coproc SNAP { psql -XqAt "$DATABASE_URL"; }
echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SELECT pg_export_snapshot();" >&"${SNAP[1]}"
read -r -t 60 snap <&"${SNAP[0]}" || die "تعذر الاتصال بالقاعدة"
pg_dump -Fc --no-owner --no-acl --snapshot="$snap" -f "$tmp/db.dump" "$DATABASE_URL"
{ echo "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET TRANSACTION SNAPSHOT '$snap';"; fingerprint_sql; } | psql -XqAt "$DATABASE_URL" > "$tmp/fingerprint.tsv"
echo "COMMIT;" >&"${SNAP[1]}"; exec {SNAP[1]}>&-
tar -C "$tmp" -cf - db.dump fingerprint.tsv | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$f.tar.enc"
(cd "$out" && { sha256sum "$(basename "$f").tar.enc" 2>/dev/null || shasum -a 256 "$(basename "$f").tar.enc"; } > "$f.sha256")
echo "✓ $f.tar.enc ($(wc -c < "$f.tar.enc") bytes, $(grep -c '^\(public\|drizzle\)\.' "$tmp/fingerprint.tsv") جدولاً)"
echo "  الخطوة التالية: tools/db/verify-restore.sh للتأكد من أن النسخة تُستعاد فعلاً"
