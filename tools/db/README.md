# حماية قاعدة البيانات

| الأداة | العمل |
|---|---|
| `backup.sh` | نسخة كاملة مشفّرة من لقطة واحدة. للقراءة فقط |
| `verify-restore.sh` | تستعيد النسخة في قاعدة **فارغة** وتقارن محتوى كل جدول بالأصل |

المتطلبات: أدوات Postgres 18 (`psql`, `pg_dump`, `pg_restore`) و`openssl` وbash 4 أو أحدث (على macOS: `brew install bash postgresql@18`).

```bash
# 1) النسخ. العنوان: Render ← whsto-db ← Connect ← External Database URL
read -rs DATABASE_URL; read -rs BACKUP_PASSPHRASE; export DATABASE_URL BACKUP_PASSPHRASE
tools/db/backup.sh ~/whsto-backups

# 2) تجربة الاستعادة في قاعدة محلية فارغة
createdb whsto_restore_test
RESTORE_URL=postgres://localhost/whsto_restore_test tools/db/verify-restore.sh ~/whsto-backups/whsto-….tar.enc
```

- لا ترفع النسخة إلى Git ولا ترسلها في محادثة: فيها بيانات المستخدمين. احفظ كلمة مرورها في مكان منفصل، فلا استعادة بدونها.
- النسخة لا تشمل ملفات الوسائط (S3/R2 أو قرص الخادم) ولا متغيرات البيئة. بدون `DATA_ENCRYPTION_KEY` نفسه لا تُفك أسرار 2FA بعد الاستعادة.
