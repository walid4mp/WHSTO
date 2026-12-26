# بصمة القاعدة: عدد الصفوف وتجزئة محتوى كل جدول + عدد الفهارس والقيود والمشغّلات + قيم العدّادات
# pg_restore يعيد كتابة ARRAY[..]::text[] بصيغة مكافئة، لذا تُزال التحويلات والأقواس من التعريفات قبل المقارنة
fingerprint_sql() { cat <<'SQL'
\set ON_ERROR_STOP on
SET extra_float_digits=1; SET TimeZone='UTC'; SET DateStyle='ISO'; SET search_path='public','pg_catalog';
SELECT format('SELECT %L||E''\t''||count(*)||E''\t''||md5(coalesce(string_agg(md5(t::text),'''' ORDER BY md5(t::text)),'''')) FROM %I.%I t;', schemaname||'.'||tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') ORDER BY 1 \gexec
SELECT 'indexes'||E'\t'||count(*)||E'\t'||md5(string_agg(regexp_replace(indexdef,'::character varying|::text|\[\]|[()]','','g'),';' ORDER BY schemaname,indexname)) FROM pg_indexes WHERE schemaname NOT IN ('pg_catalog','information_schema');
SELECT 'constraints'||E'\t'||count(*)||E'\t'||md5(string_agg(conname||regexp_replace(pg_get_constraintdef(c.oid),'::character varying|::text|\[\]|[()]','','g'),';' ORDER BY n.nspname,conrelid::regclass::text,conname)) FROM pg_constraint c JOIN pg_namespace n ON n.oid=connamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema');
SELECT 'triggers'||E'\t'||count(*)||E'\t'||md5(coalesce(string_agg(pg_get_triggerdef(oid),';' ORDER BY pg_get_triggerdef(oid)),'')) FROM pg_trigger WHERE NOT tgisinternal;
SELECT 'sequences'||E'\t'||count(*)||E'\t'||md5(coalesce(string_agg(schemaname||'.'||sequencename||'='||coalesce(last_value::text,'-'),';' ORDER BY schemaname,sequencename),'')) FROM pg_sequences;
SQL
}
die() { echo "✗ $*" >&2; exit 1; }
