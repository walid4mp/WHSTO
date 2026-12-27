import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { Async, Field, Tabs, useAsync, useToast } from "../../components/ui";
import { Head } from "./shared";

type L = "ar" | "en" | "fr";
type Texts = { subject: string; heading: string; body: string; cta?: string; note?: string };
type Item = { type: string; sender: "security" | "official"; locked: boolean; enabled: boolean; hasCode: boolean; hasCta: boolean; texts: Record<L, Texts>; defaults: Record<L, Texts>; customized: Record<L, boolean> };
type Dns = { domain: string; spf: { ok: boolean; records: string[]; includesBrevo: boolean }; dkim: { ok: boolean; selectors: string[] }; dmarc: { ok: boolean; record: string | null; policy: string | null } };

/** إدارة قوالب البريد: معاينة، تعديل النصوص لكل لغة، رسالة تجريبية للمشرف، تفعيل/إيقاف غير الأمني، وفحص DNS */
export default function EmailsAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ from: { security: string; official: string }; items: Item[] }>("/admin/emails"), []);
  const [sel, setSel] = useState<string | null>(null);
  const [dns, setDns] = useState<Dns | null>(null);
  const toggle = async (it: Item) => {
    try { await api(`/admin/emails/${it.type}/enabled`, { method: "PUT", body: { enabled: !it.enabled } }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const checkDns = async () => { try { setDns(await api<Dns>("/admin/emails/dns")); } catch (x) { toast(errorText(x, t)); } };
  return (
    <div className="stack" data-testid="emails-admin">
      <Head title={t("emailAdmin.title")} />
      <Async s={s}>{(d) => (
        <>
          <div className="card stack-1 small">
            <div>{t("emailAdmin.sender")} · {t("emailAdmin.security")}: <span dir="ltr">{d.from.security}</span></div>
            <div>{t("emailAdmin.sender")} · {t("emailAdmin.official")}: <span dir="ltr">{d.from.official}</span></div>
          </div>
          <div className="stack-1">
            {d.items.map((it) => (
              <div key={it.type} className="card row-2" data-testid="email-item" style={{ alignItems: "center", flexWrap: "wrap" }}>
                <div className="grow" style={{ minWidth: 200 }}>
                  <div className="bold">{t(`emailAdmin.types.${it.type}`)} {Object.values(it.customized).some(Boolean) && <span className="badge">{t("emailAdmin.customized")}</span>}</div>
                  <div className="xs muted">{t(`emailAdmin.${it.sender}`)} · {it.locked ? t("emailAdmin.locked") : it.enabled ? t("emailAdmin.enabled") : t("emailAdmin.disabled")}</div>
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => setSel(sel === it.type ? null : it.type)} data-testid="email-edit">{t("emailAdmin.edit")}</button>
                {!it.locked && <button className="btn btn-ghost btn-sm" onClick={() => void toggle(it)} data-testid="email-toggle">{it.enabled ? t("emailAdmin.disable") : t("emailAdmin.enable")}</button>}
                {sel === it.type && <Editor item={it} onSaved={s.reload} />}
              </div>
            ))}
          </div>
        </>
      )}</Async>
      <div className="card stack-1" data-testid="email-dns">
        <div className="row between"><div className="bold">{t("emailAdmin.dns")}</div><button className="btn btn-ghost btn-sm" onClick={() => void checkDns()}>{t("emailAdmin.check")}</button></div>
        {dns && (
          <div className="stack-1 small" dir="ltr" style={{ textAlign: "start" }}>
            <div>{dns.domain}</div>
            <div>SPF: {dns.spf.ok ? `✓ ${t("emailAdmin.ok")}` : `✗ ${t("emailAdmin.missing")}`} {dns.spf.records.join(" ")}</div>
            {dns.spf.ok && !dns.spf.includesBrevo && <div className="xs muted" dir="auto">{t("emailAdmin.spfNoBrevo")}</div>}
            <div>DKIM: {dns.dkim.ok ? `✓ ${dns.dkim.selectors.join(", ")}` : `✗ ${t("emailAdmin.missing")}`}</div>
            <div>DMARC: {dns.dmarc.ok ? `✓ p=${dns.dmarc.policy}` : `✗ ${t("emailAdmin.missing")}`}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function Editor({ item, onSaved }: { item: Item; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [loc, setLoc] = useState<L>("ar");
  const [tx, setTx] = useState<Texts>(item.texts.ar);
  const [html, setHtml] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setTx(item.texts[loc]); setHtml(null); }, [loc, item]);
  const vars = [...new Set(Object.values(item.defaults[loc]).join(" ").match(/\{\w+\}/g) ?? [])].join(" ");
  const preview = async () => { try { setHtml((await api<{ html: string }>("/admin/emails/preview", { body: { type: item.type, locale: loc, texts: tx } })).html); } catch (x) { toast(errorText(x, t)); } };
  const save = async (texts: Partial<Texts>) => {
    setBusy(true);
    try { await api(`/admin/emails/${item.type}/${loc}`, { method: "PUT", body: texts }); toast(t("emailAdmin.saved")); onSaved(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const test = async () => { try { const r = await api<{ via: string }>("/admin/emails/test", { body: { type: item.type, locale: loc } }); toast(t("emailAdmin.testSent", { via: r.via })); } catch (x) { toast(errorText(x, t)); } };
  const set = (k: keyof Texts) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setTx((x) => ({ ...x, [k]: e.target.value }));
  return (
    <div className="stack-1" style={{ flexBasis: "100%" }} data-testid="email-editor">
      <Tabs value={loc} onChange={setLoc} items={[["ar", "العربية"], ["en", "English"], ["fr", "Français"]]} />
      <div className="xs muted" dir="ltr">{t("emailAdmin.placeholders", { vars: vars || "—" })}</div>
      <Field label={t("emailAdmin.subject")}><input className="input" dir="auto" value={tx.subject} onChange={set("subject")} maxLength={200} /></Field>
      <Field label={t("emailAdmin.heading")}><input className="input" dir="auto" value={tx.heading} onChange={set("heading")} maxLength={200} /></Field>
      <Field label={t("emailAdmin.body")}><textarea className="input" dir="auto" rows={6} value={tx.body} onChange={set("body")} maxLength={5000} /></Field>
      {item.hasCta && <Field label={t("emailAdmin.cta")}><input className="input" dir="auto" value={tx.cta ?? ""} onChange={set("cta")} maxLength={60} /></Field>}
      <Field label={t("emailAdmin.note")}><input className="input" dir="auto" value={tx.note ?? ""} onChange={set("note")} maxLength={600} /></Field>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void save(tx)} data-testid="email-save">{t("emailAdmin.save")}</button>
        <button className="btn btn-ghost btn-sm" onClick={() => void preview()} data-testid="email-preview">{t("emailAdmin.preview")}</button>
        <button className="btn btn-ghost btn-sm" onClick={() => void test()} data-testid="email-test">{t("emailAdmin.test")}</button>
        {item.customized[loc] && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void save({})}>{t("emailAdmin.reset")}</button>}
      </div>
      {html && <iframe title={t("emailAdmin.preview")} srcDoc={html} sandbox="" data-testid="email-frame" style={{ width: "100%", height: 560, border: "1px solid var(--border)", borderRadius: 12, background: "#fff" }} />}
    </div>
  );
}
