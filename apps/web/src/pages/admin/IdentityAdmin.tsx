/**
 * لوحة الإدارة — الهوية والاكتشاف: مكتبة صور البروفايل، صور حالات الحساب، طلبات تغيير الدولة،
 * إحصائيات الدول والانتشار، وأوزان خوارزمية التوصيات. كل تعديل يُسجَّل في سجل التدقيق من الخادم.
 */
import { useRef, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Empty, Field, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Head, useReason, type Perm, type UC } from "./shared";

type Asset = { id: string; kind: "avatar" | "status"; category: string; key: string; url: string; active: boolean; sort: number; usageCount: number; createdAt: string };
const flag = (c: string | null | undefined) => (c ? c.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0))) : "🌐");

export default function IdentityAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const tabs: Array<[string, string]> = [];
  if (can("country.review")) tabs.push(["requests", t("idn.admin.countryReq")]);
  if (can("dashboard.view")) tabs.push(["stats", t("idn.admin.stats")]);
  if (can("identity.manage")) tabs.push(["avatars", t("idn.admin.avatars")], ["status", t("idn.admin.statusImages")]);
  if (can("reco.manage")) tabs.push(["reco", t("idn.admin.reco")]);
  const [tab, setTab] = useState(tabs[0]?.[0] ?? "requests");
  return (
    <div className="stack">
      <Head title={t("idn.admin.identity")} />
      <Tabs value={tab} onChange={setTab} items={tabs} />
      {tab === "requests" && <CountryRequests />}
      {tab === "stats" && <Stats />}
      {tab === "avatars" && <Library kind="avatar" />}
      {tab === "status" && <Library kind="status" />}
      {tab === "reco" && <Reco />}
    </div>
  );
}

function Library({ kind }: { kind: "avatar" | "status" }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Asset[]; usersWithDefault: number; states: string[] }>("/admin/avatars", { query: { kind } }), [kind]);
  const cats = kind === "avatar" ? ["male", "female", "neutral"] : (s.data?.states ?? []);
  const [cat, setCat] = useState(kind === "avatar" ? "male" : "banned");
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (f: File) => {
    setBusy(true);
    try { const fd = new FormData(); fd.append("file", f); await api("/admin/avatars", { form: fd, query: { kind, category: cat } }); toast(t("common.saved")); s.reload(); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const patch = async (a: Asset, body: Partial<Asset>) => { try { await api(`/admin/avatars/${a.id}`, { method: "PATCH", body }); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  const backfill = async () => { try { const r = await api<{ assigned: number }>("/admin/avatars/backfill", { method: "POST" }); toast(t("idn.admin.backfillDone", { n: r.assigned })); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  const label = (c: string) => (kind === "avatar" ? t(`idn.avatar.${c}`) : t(`idn.state.${c}.t`));
  return (
    <Async s={s}>{(d) => {
      const items = d.items.filter((a) => a.category === cat);
      return (
        <div className="stack" data-testid={`admin-library-${kind}`}>
          <div className="row wrap" style={{ gap: 8 }}>
            {cats.map((c) => <button key={c} className={`chip${cat === c ? " active" : ""}`} onClick={() => setCat(c)}>{label(c)} <span className="xs faint">({d.items.filter((a) => a.category === c && a.active).length})</span></button>)}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => file.current?.click()} data-testid="admin-avatar-upload"><Icon name="upload" size={16} /> {t("idn.admin.upload")} · {label(cat)}</button>
            <input ref={file} hidden type="file" accept="image/png,image/webp,image/jpeg" data-testid="admin-avatar-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
            {kind === "avatar" && <button className="btn btn-ghost btn-sm" onClick={backfill}>{t("idn.admin.backfill")}</button>}
            {kind === "avatar" && <span className="xs faint" style={{ alignSelf: "center" }}>{t("idn.admin.usage")}: {fmtNum(d.usersWithDefault, locale)}</span>}
          </div>
          {items.length === 0 ? <Empty icon="image" title={t("common.empty")} /> : (
            <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${kind === "avatar" ? 120 : 170}px, 1fr))`, gap: 12 }}>
              {items.map((a) => (
                <div key={a.id} className="card stack-1" style={{ padding: 8, opacity: a.active ? 1 : 0.45, alignItems: "center" }} data-testid="admin-asset">
                  <img src={a.url} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", borderRadius: kind === "avatar" ? "50%" : 12 }} />
                  <span className="xs faint">{a.key.startsWith("upload:") ? t("idn.admin.uploaded") : t("idn.admin.builtin")} · {t("idn.admin.usage")} {a.usageCount}</span>
                  <div className="row" style={{ gap: 4, flexWrap: "wrap", justifyContent: "center" }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => patch(a, { active: !a.active })} data-testid="admin-asset-toggle">{a.active ? t("idn.admin.active") : t("idn.admin.inactive")}</button>
                    <select className="input" style={{ width: "auto", padding: "2px 6px", fontSize: 12 }} value={a.category} onChange={(e) => patch(a, { category: e.target.value })} aria-label={t("idn.admin.category")}>
                      {cats.map((c) => <option key={c} value={c}>{label(c)}</option>)}
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }}</Async>
  );
}

type Req = { id: string; status: string; reason: string; review_note: string | null; created_at: string; from_country: string | null; to_country: string; fromName: string | null; toName: string | null; user: UC; countrySource: string | null; userCreatedAt: string; requestCount: number; reviewer: UC | null };
function CountryRequests() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const reason = useReason();
  const [status, setStatus] = useState("pending");
  const s = useAsync(() => api<{ items: Req[] }>("/admin/country-requests", { query: { status, locale } }), [status, locale]);
  const decide = async (r: Req, approve: boolean) => {
    const note = await reason.ask(approve ? t("idn.admin.approve") : t("idn.admin.reject"));
    if (!note) return;
    try { await api(`/admin/country-requests/${r.id}/decide`, { body: { approve, note } }); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="stack" data-testid="admin-country-requests">
      <div className="row wrap" style={{ gap: 8 }}>{["pending", "approved", "rejected", "all"].map((k) => <button key={k} className={`chip${status === k ? " active" : ""}`} onClick={() => setStatus(k)}>{k === "all" ? t("common.all") : t(`idn.country.status.${k}`)}</button>)}</div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="globe" title={t("common.empty")} /> : (
        <div className="stack">
          {d.items.map((r) => (
            <div key={r.id} className="card stack-1" data-testid="admin-country-request">
              <div className="row between wrap" style={{ gap: 8 }}>
                <UserLine u={r.user} sub={`${t("idn.admin.userSince")} ${fmtDate(r.userCreatedAt, locale)} · ${t("idn.admin.requestCount")}: ${r.requestCount}`} />
                <span className={`badge ${r.status === "approved" ? "badge-success" : r.status === "rejected" ? "badge-danger" : "badge-purple"}`}>{t(`idn.country.status.${r.status}`)}</span>
              </div>
              <div className="row wrap small" style={{ gap: 12 }}>
                <span>{t("idn.admin.from")}: <b>{flag(r.from_country)} {r.fromName ?? "—"}</b> {r.countrySource && <span className="xs faint">({t(`idn.country.source.${r.countrySource}`)})</span>}</span>
                <span>→ {t("idn.admin.to")}: <b>{flag(r.to_country)} {r.toName}</b></span>
                <span className="xs faint">{fmtDate(r.created_at, locale)}</span>
              </div>
              <p className="small" style={{ whiteSpace: "pre-wrap" }}>{r.reason}</p>
              {r.review_note && <p className="xs muted">{t("idn.country.note")}: {r.review_note}{r.reviewer ? ` — @${r.reviewer.username}` : ""}</p>}
              {r.status === "pending" && (
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => decide(r, true)} data-testid="admin-country-approve">{t("idn.admin.approve")}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => decide(r, false)} data-testid="admin-country-reject">{t("idn.admin.reject")}</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}</Async>
      {reason.el}
    </div>
  );
}

type StatsT = {
  days: number; byCountry: Array<{ country: string | null; name: string | null; users: number; newUsers: number; active: number }>;
  genders: Array<{ gender: string; n: number }>; sources: Array<{ source: string; n: number }>;
  reach: { local: number; international: number; unknown: number };
  crossBorder: Array<{ from: string; to: string; fromName: string; toName: string; views: number }>;
  suggestions: { dismissals: number; contactSyncUsers: number; contactMatches: number; suggestionNotifications: number; notificationsOff: number };
};
function Stats() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState(30);
  const s = useAsync(() => api<StatsT>("/admin/identity/stats", { query: { locale, days: String(days) } }), [locale, days]);
  return (
    <div className="stack" data-testid="admin-identity-stats">
      <div className="row" style={{ gap: 8 }}>{[7, 30, 90].map((d) => <button key={d} className={`chip${days === d ? " active" : ""}`} onClick={() => setDays(d)}>{d}</button>)}</div>
      <Async s={s}>{(d) => {
        const total = d.reach.local + d.reach.international + d.reach.unknown || 1;
        const maxU = Math.max(1, ...d.byCountry.map((c) => c.users));
        return (
          <div className="stack">
            <div className="grid-3">
              <div className="stat"><div className="l">{t("idn.admin.local")}</div><div className="v">{fmtNum(d.reach.local, locale)}</div><div className="xs faint">{Math.round((d.reach.local / total) * 100)}%</div></div>
              <div className="stat"><div className="l">{t("idn.admin.international")}</div><div className="v">{fmtNum(d.reach.international, locale)}</div><div className="xs faint">{Math.round((d.reach.international / total) * 100)}%</div></div>
              <div className="stat"><div className="l">{t("idn.admin.unknown")}</div><div className="v">{fmtNum(d.reach.unknown, locale)}</div></div>
            </div>
            <div className="card stack-1">
              <b className="small">{t("idn.admin.byCountry")}</b>
              <div className="table-wrap"><table className="table"><thead><tr><th></th><th>{t("idn.admin.users")}</th><th>{t("idn.admin.newUsers")}</th><th>{t("idn.admin.activeUsers")}</th></tr></thead>
                <tbody>{d.byCountry.map((c) => (
                  <tr key={c.country ?? "none"}><td className="small">{flag(c.country)} {c.name ?? t("idn.admin.unknown")}<div style={{ height: 4, borderRadius: 2, marginTop: 4, width: `${(c.users / maxU) * 100}%`, background: "linear-gradient(90deg,#7c3aed,#f5c451)" }} /></td>
                    <td>{fmtNum(c.users, locale)}</td><td>{fmtNum(c.newUsers, locale)}</td><td>{fmtNum(c.active, locale)}</td></tr>
                ))}</tbody></table></div>
            </div>
            <div className="grid-2">
              <div className="card stack-1"><b className="small">{t("idn.admin.genders")}</b>{d.genders.map((g) => <div key={g.gender} className="row between small"><span>{g.gender === "not_set" ? "—" : t(`idn.gender.${g.gender}`)}</span><b>{fmtNum(g.n, locale)}</b></div>)}</div>
              <div className="card stack-1"><b className="small">{t("idn.admin.sources")}</b>{d.sources.map((g) => <div key={g.source} className="row between small"><span>{g.source === "none" ? "—" : t(`idn.country.source.${g.source}`)}</span><b>{fmtNum(g.n, locale)}</b></div>)}</div>
              <div className="card stack-1"><b className="small">{t("idn.admin.suggestions")}</b>
                {(["suggestionNotifications", "dismissals", "contactSyncUsers", "contactMatches", "notificationsOff"] as const).map((k) => <div key={k} className="row between small"><span>{t(`idn.admin.${k}`)}</span><b>{fmtNum(d.suggestions[k], locale)}</b></div>)}
              </div>
              <div className="card stack-1"><b className="small">{t("idn.admin.crossBorder")}</b>
                {d.crossBorder.length === 0 ? <span className="xs faint">{t("common.empty")}</span> : d.crossBorder.map((c) => <div key={c.from + c.to} className="row between small"><span>{flag(c.from)} {c.fromName} → {flag(c.to)} {c.toName}</span><b>{fmtNum(c.views, locale)}</b></div>)}
              </div>
            </div>
          </div>
        );
      }}</Async>
    </div>
  );
}

type W = { local: number; regional: number; language: number; newCreator: number; newCreatorDays: number };
function Reco() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ weights: W; defaults: W }>("/admin/reco/settings"), []);
  const [w, setW] = useState<W | null>(null);
  const v = w ?? s.data?.weights ?? null;
  const save = async () => { if (!v) return; try { await api("/admin/reco/settings", { method: "PUT", body: v }); toast(t("common.saved")); s.reload(); setW(null); } catch (x) { toast(errorText(x, t)); } };
  const ranges: Record<keyof W, [number, number, number]> = { local: [1, 5, 0.05], regional: [1, 5, 0.05], language: [1, 5, 0.05], newCreator: [1, 3, 0.05], newCreatorDays: [0, 90, 1] };
  return (
    <Async s={s}>{(d) => (
      <div className="card stack" data-testid="admin-reco">
        <p className="small muted">{t("idn.admin.weightsHint")}</p>
        {(Object.keys(ranges) as Array<keyof W>).map((k) => (
          <Field key={k} label={`${t(`idn.admin.weights.${k}`)}: ${v![k]}`} hint={`${t("common.default")}: ${d.defaults[k]}`}>
            <input type="range" min={ranges[k][0]} max={ranges[k][1]} step={ranges[k][2]} value={v![k]} onChange={(e) => setW({ ...v!, [k]: Number(e.target.value) })} data-testid={`reco-${k}`} />
          </Field>
        ))}
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-primary" disabled={!w} onClick={save} data-testid="reco-save">{t("common.save")}</button>
          <button className="btn btn-ghost" onClick={() => setW(d.defaults)}>{t("common.reset")}</button>
        </div>
      </div>
    )}</Async>
  );
}
