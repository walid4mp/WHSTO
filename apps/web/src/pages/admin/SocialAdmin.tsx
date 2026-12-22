import { useEffect, useState } from "react";
import { api, upload } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Empty, Field, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { waitReady } from "../../components/Composer";
import { Head, useReason, type UC } from "./shared";

/* ───────────── إعدادات التواصل (التعليقات، الإشارات، الريلز، المحرر، الموسيقى، الملصقات، الحضور، الرسائل، المكالمات، الأسماء) ───────────── */
type Settings = Record<string, Record<string, unknown>>;
export function SocialSettingsAdmin() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ settings: Settings; defaults: Settings }>("/admin/social/settings"), []);
  const [draft, setDraft] = useState<Settings>({});
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { if (s.data) setDraft(structuredClone(s.data.settings)); }, [s.data]);
  const set = (k: string, f: string, v: unknown) => setDraft((d) => ({ ...d, [k]: { ...d[k], [f]: v } }));
  const save = async (k: string) => {
    setBusy(k);
    try { await api(`/admin/social/settings/${k}`, { method: "PUT", body: draft[k] }); toast(t("sa.saved")); s.reload(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(null); }
  };
  return (
    <>
      <Head title={t("admin.social")} />
      <Async s={s}>{(d) => (
        <div className="grid-2" style={{ display: "grid", gap: 16, gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))" }}>
          {Object.keys(d.defaults).map((k) => {
            const v = draft[k] ?? {};
            const dirty = JSON.stringify(v) !== JSON.stringify(d.settings[k]);
            return (
              <section key={k} className="card stack" data-testid={`setting-${k}`}>
                <h2 className="h3" style={{ margin: 0 }}>{t(`sa.groups.${k}`)}</h2>
                {Object.entries(d.defaults[k]).map(([f, def]) => {
                  const cur = v[f] ?? def;
                  if (typeof def === "boolean") return (
                    <label key={f} className="row between setting-row"><span>{t(`sa.f.${f}`)}</span><input type="checkbox" className="switch" checked={!!cur} onChange={(e) => set(k, f, e.target.checked)} data-testid={`f-${k}-${f}`} /></label>
                  );
                  if (typeof def === "number") return (
                    <Field key={f} label={t(`sa.f.${f}`)}><input className="input" type="number" min={0} value={String(cur)} onChange={(e) => set(k, f, Math.max(0, Number(e.target.value) || 0))} /></Field>
                  );
                  if (f === "mode") return (
                    <Field key={f} label={t("sa.f.mode")}><select className="input" value={String(cur)} onChange={(e) => set(k, f, e.target.value)} data-testid="f-username-mode">{["auto", "approval", "admin_only"].map((m) => <option key={m} value={m}>{t(`sa.modes.${m}`)}</option>)}</select></Field>
                  );
                  if (Array.isArray(def)) return (
                    <Field key={f} label={t(`sa.f.${f}`)} hint={t("sa.reservedHint")}><textarea className="textarea" dir="ltr" value={(cur as string[]).join("\n")} onChange={(e) => set(k, f, e.target.value.split(/\s+/).map((x) => x.trim().toLowerCase()).filter(Boolean))} /></Field>
                  );
                  return null;
                })}
                <div className="row">
                  <button className="btn btn-primary btn-sm" disabled={!dirty || busy === k} onClick={() => save(k)} data-testid={`save-${k}`}>{t("sa.save")}</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setDraft((x) => ({ ...x, [k]: { ...d.defaults[k] } }))}>{t("sa.defaults")}</button>
                </div>
              </section>
            );
          })}
        </div>
      )}</Async>
    </>
  );
}

/* ───────────── طلبات تغيير اسم المستخدم + تغيير مباشر ───────────── */
type UReq = { id: string; oldUsername: string; newUsername: string; status: string; reason: string | null; adminNote: string | null; source: string; createdAt: string; decidedAt: string | null; user: UC };
export function UsernamesAdmin({ can }: { can: (p: string) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState("pending");
  const [q, setQ] = useState("");
  const list = useAsync(() => api<{ items: UReq[]; pending: number }>("/admin/username-requests", { query: { status, q: q.trim() || undefined } }), [status, q]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const decide = async (r: UReq, decision: "approve" | "reject") => {
    try { await api(`/admin/username-requests/${r.id}/decide`, { body: { decision, note: notes[r.id]?.trim() || undefined } }); toast(t("sa.un.decided")); list.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };
  return (
    <>
      <Head title={t("admin.usernames")} />
      <Tabs value={status} onChange={setStatus} items={[["pending", t("sa.un.pending", { n: list.data?.pending ?? 0 })], ["applied", t("un.status.applied")], ["rejected", t("un.status.rejected")], ["all", t("sa.un.all")]]} />
      <input className="input" style={{ margin: "12px 0" }} placeholder={t("sa.un.search")} value={q} onChange={(e) => setQ(e.target.value)} dir="ltr" />
      <Async s={list}>{(d) => d.items.length === 0 ? <Empty icon="user" title={t("sa.un.empty")} /> : (
        <div className="stack">
          {d.items.map((r) => (
            <div key={r.id} className="card stack-1" data-testid="username-request">
              <div className="row between wrap"><UserLine u={r.user} size={32} sub={fmtDate(r.createdAt, locale)} /><span className="badge">{t(`un.status.${r.status}`)}</span></div>
              <div dir="ltr"><b>@{r.oldUsername}</b> → <b style={{ color: "var(--violet, #a78bfa)" }}>@{r.newUsername}</b>{r.source === "admin" ? ` · ${t("sa.un.by")} admin` : ""}</div>
              {r.reason && <div className="small" dir="auto">{r.reason}</div>}
              {r.adminNote && <div className="xs faint" dir="auto">{r.adminNote}</div>}
              {r.status === "pending" && (
                <div className="row wrap">
                  <input className="input grow" placeholder={t("sa.un.note")} value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} maxLength={300} dir="auto" />
                  <button className="btn btn-primary btn-sm" onClick={() => decide(r, "approve")} data-testid="approve">{t("sa.un.approve")}</button>
                  <button className="btn btn-danger btn-sm" onClick={() => decide(r, "reject")} data-testid="reject">{t("sa.un.reject")}</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}</Async>
      {can("users.manage") && <ForceRename onDone={list.reload} />}
    </>
  );
}
function ForceRename({ onDone }: { onDone: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [ref, setRef] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const key = ref.trim().replace(/^@/, "");
      const r = await api<{ items: Array<{ id: string; username: string }> }>("/admin/users", { query: { q: key } });
      const u = r.items.find((x) => x.id === key || x.username.toLowerCase() === key.toLowerCase());
      if (!u) { toast(t("errors.user_not_found")); return; }
      await api(`/admin/users/${u.id}/username`, { body: { username: name.trim().replace(/^@/, ""), note: note.trim() } });
      toast(t("sa.un.forced")); setRef(""); setName(""); setNote(""); onDone();
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <form className="card stack" style={{ marginTop: 24 }} onSubmit={go}>
      <h2 className="h3" style={{ margin: 0 }}>{t("sa.un.force")}</h2>
      <div className="row wrap">
        <Field label={t("sa.un.userRef")}><input className="input" dir="ltr" value={ref} onChange={(e) => setRef(e.target.value)} /></Field>
        <Field label={t("sa.un.newName")}><input className="input" dir="ltr" value={name} onChange={(e) => setName(e.target.value)} /></Field>
      </div>
      <Field label={t("sa.un.reason")}><input className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} dir="auto" /></Field>
      <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy || !ref.trim() || !name.trim() || note.trim().length < 3}>{t("sa.save")}</button>
    </form>
  );
}

/* ───────────── مكتبة الموسيقى المرخصة ───────────── */
type Track = { id: string; title: string; artist: string | null; genre: string | null; durationMs: number; url: string | null; usageCount: number; active: boolean; license: string; licenseNote: string | null; mediaStatus: string };
const LICENSES = ["owned", "royalty_free", "licensed", "cc_by"] as const;
export function MusicAdmin() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const list = useAsync(() => api<{ items: Track[] }>("/admin/music"), []);
  const [f, setF] = useState({ title: "", artist: "", genre: "", license: "royalty_free" as (typeof LICENSES)[number], licenseNote: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    try {
      const m = await upload(file, { purpose: "story_music" });
      await waitReady(m.media.id);
      await api("/admin/music", { body: { mediaId: m.media.id, title: f.title.trim(), artist: f.artist.trim() || null, genre: f.genre.trim() || null, license: f.license, licenseNote: f.licenseNote.trim() || null } });
      toast(t("sa.mu.added")); setF({ ...f, title: "", artist: "", genre: "", licenseNote: "" }); setFile(null); list.reload();
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const toggle = async (tr: Track) => { try { await api(`/admin/music/${tr.id}`, { method: "PATCH", body: { active: !tr.active } }); list.reload(); } catch (x) { toast(errorText(x, t)); } };
  const del = async (tr: Track) => {
    if (!(await ask(`${t("sa.mu.delete")}: ${tr.title}`))) return;
    try { const r = await api<{ disabled?: boolean }>(`/admin/music/${tr.id}`, { method: "DELETE" }); toast(r.disabled ? t("sa.mu.disabledUsed") : t("sa.mu.removed")); list.reload(); }
    catch (x) { toast(errorText(x, t)); }
  };
  const mmss = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, "0")}`;
  return (
    <>
      <Head title={t("admin.music")} />
      <form className="card stack" onSubmit={add} style={{ marginBottom: 16 }}>
        <h2 className="h3" style={{ margin: 0 }}>{t("sa.mu.add")}</h2>
        <div className="alert small">{t("sa.mu.licenseWarn")}</div>
        <Field label={t("sa.mu.file")}><input type="file" accept="audio/*" onChange={(e) => setFile(e.target.files?.[0] ?? null)} data-testid="music-file" /></Field>
        <div className="row wrap">
          <Field label={t("sa.mu.title")}><input className="input" value={f.title} maxLength={120} onChange={(e) => setF({ ...f, title: e.target.value })} dir="auto" data-testid="music-title" /></Field>
          <Field label={t("sa.mu.artist")}><input className="input" value={f.artist} maxLength={120} onChange={(e) => setF({ ...f, artist: e.target.value })} dir="auto" /></Field>
          <Field label={t("sa.mu.genre")}><input className="input" value={f.genre} maxLength={32} onChange={(e) => setF({ ...f, genre: e.target.value })} dir="auto" /></Field>
        </div>
        <div className="row wrap">
          <Field label={t("sa.mu.license")}><select className="input" value={f.license} onChange={(e) => setF({ ...f, license: e.target.value as typeof f.license })}>{LICENSES.map((l) => <option key={l} value={l}>{t(`sa.mu.licenses.${l}`)}</option>)}</select></Field>
          <Field label={t("sa.mu.licenseNote")}><input className="input" value={f.licenseNote} maxLength={300} onChange={(e) => setF({ ...f, licenseNote: e.target.value })} dir="auto" /></Field>
        </div>
        <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy || !file || !f.title.trim() || (f.license === "cc_by" && !f.licenseNote.trim())} data-testid="music-add">{busy ? t("sa.mu.uploading") : t("sa.mu.add")}</button>
      </form>
      <Async s={list}>{(d) => d.items.length === 0 ? <Empty icon="music" title={t("sa.mu.empty")} /> : (
        <div className="stack">
          {d.items.map((tr) => (
            <div key={tr.id} className="card row wrap" data-testid="music-track" style={{ opacity: tr.active ? 1 : 0.6 }}>
              <div className="grow" style={{ minWidth: 200 }}>
                <b dir="auto">{tr.title}</b>{tr.artist && <span className="muted" dir="auto"> · {tr.artist}</span>}
                <div className="xs faint">{t(`sa.mu.licenses.${tr.license}`)}{tr.licenseNote ? ` — ${tr.licenseNote}` : ""} · {mmss(tr.durationMs)} · {t("sa.mu.uses")}: {fmtNum(tr.usageCount, locale)}</div>
              </div>
              {tr.url && <audio controls preload="none" src={tr.url} style={{ height: 32 }} />}
              <span className={`badge ${tr.active ? "badge-success" : ""}`}>{tr.active ? t("sa.mu.active") : t("sa.mu.disabled")}</span>
              <button className="btn btn-sm" onClick={() => toggle(tr)}>{t("sa.mu.toggle")}</button>
              <button className="btn btn-sm btn-danger" onClick={() => del(tr)}>{t("sa.mu.delete")}</button>
            </div>
          ))}
        </div>
      )}</Async>
      {el}
    </>
  );
}

/* ───────────── سجل المكالمات (بدون محتوى) ───────────── */
type Call = { id: string; media: "voice" | "video"; status: string; endReason: string | null; createdAt: string; durationSec: number; initiator: UC };
export function CallLogAdmin() {
  const { t, locale } = useI18n();
  const [status, setStatus] = useState("all");
  const [media, setMedia] = useState("all");
  const [days, setDays] = useState(7);
  const s = useAsync(() => api<{ items: Call[]; stats: Array<{ status: string; media: string; n: number; avgSec: number }> }>("/admin/call-log", { query: { status, media, days } }), [status, media, days]);
  const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
  return (
    <>
      <Head title={t("admin.callLog")} />
      <div className="small muted" style={{ marginBottom: 12 }}>{t("sa.cl.privacy")}</div>
      <div className="row wrap" style={{ marginBottom: 12 }}>
        <select className="input" style={{ width: "auto" }} value={status} onChange={(e) => setStatus(e.target.value)}>{["all", "ended", "missed", "declined", "ringing", "active"].map((k) => <option key={k} value={k}>{t(`sa.cl.st.${k}`)}</option>)}</select>
        <select className="input" style={{ width: "auto" }} value={media} onChange={(e) => setMedia(e.target.value)}><option value="all">{t("sa.cl.st.all")}</option><option value="voice">{t("sa.cl.voice")}</option><option value="video">{t("sa.cl.video")}</option></select>
        <select className="input" style={{ width: "auto" }} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 7, 30, 90].map((n) => <option key={n} value={n}>{t("sa.cl.days", { n })}</option>)}</select>
      </div>
      <Async s={s}>{(d) => (
        <>
          <div className="row wrap" style={{ marginBottom: 12 }}>
            {d.stats.map((x) => <span key={x.status + x.media} className="badge">{t(`sa.cl.st.${x.status}`)} · {t(`sa.cl.${x.media}`)}: {fmtNum(x.n, locale)}{x.avgSec ? ` (${mmss(x.avgSec)})` : ""}</span>)}
          </div>
          {d.items.length === 0 ? <Empty icon="phone" title={t("sa.cl.empty")} /> : (
            <div className="table-wrap"><table className="table">
              <thead><tr><th>{t("sa.cl.initiator")}</th><th>{t("sa.cl.media")}</th><th>{t("sa.cl.status")}</th><th>{t("sa.cl.duration")}</th><th>{t("sa.cl.reason")}</th><th /></tr></thead>
              <tbody>{d.items.map((c) => (
                <tr key={c.id} data-testid="call-row"><td><UserLine u={c.initiator} size={24} /></td><td>{t(`sa.cl.${c.media}`)}</td><td>{t(`sa.cl.st.${c.status}`)}</td><td dir="ltr">{c.durationSec ? mmss(c.durationSec) : "—"}</td><td className="small muted">{c.endReason ?? "—"}</td><td className="xs faint">{fmtDate(c.createdAt, locale)}</td></tr>
              ))}</tbody>
            </table></div>
          )}
        </>
      )}</Async>
    </>
  );
}

/* ───────────── حالة الإشعارات (Firebase + الأجهزة + الأنواع) ───────────── */
export function NotificationsHealthAdmin() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ byType: Array<{ type: string; n: number; unread: number }>; tokens: Array<{ platform: string; n: number; users: number; lastAt: string | null }>; firebase: { projectId: string; source: string } | null }>("/admin/notifications/overview"), []);
  return (
    <>
      <Head title={t("admin.notifs")} />
      <Async s={s}>{(d) => (
        <div className="stack">
          <div className={`alert ${d.firebase ? "alert-success" : ""}`} data-testid="firebase-status"><b>{t("sa.nt.firebase")}:</b> {d.firebase ? t("sa.nt.connected", { p: d.firebase.projectId }) : t("sa.nt.notConfigured")}</div>
          <div className="small muted">{t("sa.nt.apkNote")}</div>
          <section className="card stack-1">
            <h2 className="h3" style={{ margin: 0 }}>{t("sa.nt.tokens")}</h2>
            {d.tokens.length === 0 ? <div className="muted small">—</div> : d.tokens.map((x) => (
              <div key={x.platform} className="row between small"><span>{x.platform}</span><span>{t("sa.nt.devices")}: {fmtNum(x.n, locale)} · {t("sa.nt.users")}: {fmtNum(x.users, locale)}{x.lastAt ? ` · ${t("sa.nt.last")}: ${fmtDate(x.lastAt, locale)}` : ""}</span></div>
            ))}
          </section>
          <section className="card stack-1">
            <h2 className="h3" style={{ margin: 0 }}>{t("sa.nt.byType")}</h2>
            {d.byType.map((x) => <div key={x.type} className="row between small"><span dir="ltr">{x.type}</span><span>{fmtNum(x.n, locale)} · {t("sa.nt.unread")}: {fmtNum(x.unread, locale)}</span></div>)}
          </section>
        </div>
      )}</Async>
    </>
  );
}
