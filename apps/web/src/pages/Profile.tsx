import { MuteSheet, ReportFlow } from "../components/Safety";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api, ApiError } from "../lib/api";
import { AccountState, AvatarPicker } from "../components/Identity";
import { errorText } from "../lib/errors";
import { fmtDate, fmtNum } from "../lib/format";
import { txt, typeOf, useVerificationTypes } from "../lib/verification";
import Feed from "../components/Feed";
import { ActionSheet, Avatar, ErrorState, Field, Loading, Modal, Tabs, Verified, useAsync, useToast } from "../components/ui";
import { useTabRefresh } from "../lib/tabRefresh";
import { AboutAccount, ProfileVisitors } from "../components/AboutAccount";
import { Icon } from "../components/Icon";
import { HighlightsRow } from "../components/stories/Highlights";
import { checkFile, uploadReady } from "../lib/uploads";
import { Aurora, stagger, useParallaxFallback } from "../components/motion";
import { AnimatedAvatar, ProfileBackground, type ProfileBg } from "../components/ProfileDecor";
import { ProfileDecorEditor } from "../components/ProfileDecorEditor";
import GiftPicker from "../components/Gifts";
import { PlanBadge } from "../components/PlanBadge";
import { ProfileShops } from "../components/Shop";

type P = Record<string, any>;

/** تفاصيل التوثيق كما يراها الجميع: النوع ووصفه وتاريخ المنح والانتهاء (بلا أي سبب داخلي) */
function VerificationInfo({ type, since, until, name, onClose }: { type: string; since?: string | null; until?: string | null; name: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  useVerificationTypes();
  const vt = typeOf(type);
  return (
    <Modal title={t("verif.details")} onClose={onClose}>
      <div className="stack" style={{ alignItems: "center", textAlign: "center" }} data-testid="verified-info">
        <Verified type={type} size={56} />
        <div className="bold">{name}</div>
        <div className="badge" style={{ background: `${vt?.color ?? "#3B82F6"}22`, color: vt?.color ?? "var(--blue)" }}>{vt ? txt(vt.name, locale) : type}</div>
        {vt && <p className="muted small">{txt(vt.description, locale)}</p>}
        {since && <div className="small" data-testid="verified-since">{t("verif.since", { date: fmtDate(since, locale) })}</div>}
        {until && <div className="small muted" data-testid="verified-until">{t("verif.until", { date: fmtDate(until, locale) })}</div>}
        <p className="muted small">{t("verif.notPaid")}</p>
      </div>
    </Modal>
  );
}
type Tab = "all" | "media" | "reel" | "reposts" | "text";

/** غلاف الملف: يتحرك أبطأ من الصفحة عند التمرير، ويظهر بتكبير خفيف عند فتح الملف */
function Cover({ url, bg }: { url?: string | null; bg?: ProfileBg | null }) {
  const par = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useParallaxFallback(par);
  const ok = !!url && failed !== url;
  return (
    <div className="profile-cover" data-testid="profile-cover">
      <div className="cover-par" ref={par}>
        {bg ? <ProfileBackground bg={bg} /> : ok ? <img src={url!} alt="" onError={() => setFailed(url ?? null)} /> : <div className="cover-fallback"><Aurora /></div>}
      </div>
    </div>
  );
}
function EditProfile({ p, onClose, onSaved }: { p: P; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const [f, setF] = useState({ displayName: p.displayName, bio: p.bio ?? "", website: p.website ?? "", location: p.location ?? "", isPrivate: p.isPrivate, showProfileViews: !!p.showProfileViews });
  const [picker, setPicker] = useState(false);
  const [cover, setCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const coverPreview = useMemo(() => (cover ? URL.createObjectURL(cover) : null), [cover]);
  useEffect(() => () => { if (coverPreview) URL.revokeObjectURL(coverPreview); }, [coverPreview]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      // فحص الصورة قبل رفعها (النوع والحجم) برسالة واضحة
      for (const f of [cover]) { const bad = f ? await checkFile(f, "avatar") : null; if (bad) throw bad; }
      let coverMediaId: string | null | undefined = removeCover ? null : undefined;
      if (cover) { coverMediaId = (await uploadReady(cover, { purpose: "avatar" }, { onProgress: setPct })).id; setPct(null); }
      await api("/me/profile", { method: "PATCH", body: { displayName: f.displayName, bio: f.bio, website: f.website || null, location: f.location.trim() || null, isPrivate: f.isPrivate, showProfileViews: f.showProfileViews, ...(coverMediaId !== undefined ? { coverMediaId } : {}) } });
      await reload(); onSaved(); onClose();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); setPct(null); }
  };
  if (picker) return <AvatarPicker onClose={() => setPicker(false)} onChanged={onSaved} />;
  return (
    <Modal title={t("profile.editProfile")} onClose={onClose}>
      {pct !== null && <div className="small muted" role="status" style={{ marginBottom: 8 }}>{pct < 1 ? t("upload.uploading", { p: Math.round(pct * 100) }) : t("upload.processing")}</div>}
      {err && <div className="alert alert-error" style={{ marginBottom: 16 }}>{err}</div>}
      <Field label={t("profile.cover")}>
        <div style={{ aspectRatio: "3 / 1", borderRadius: "var(--r-md)", background: coverPreview ? `url(${coverPreview}) center/cover` : !removeCover && p.coverUrl ? `url(${p.coverUrl}) center/cover` : "var(--grad-brand)", marginBottom: 8 }} />
        <div className="row wrap">
          <input type="file" accept="image/*" aria-label={t("profile.changeCover")} onChange={(e) => { setCover(e.target.files?.[0] ?? null); setRemoveCover(false); }} />
          {(p.coverUrl || cover) && !removeCover && <button type="button" className="btn btn-sm btn-danger" onClick={() => { setCover(null); setRemoveCover(true); }}>{t("profile.removeCover")}</button>}
        </div>
      </Field>
      <Field label={t("profile.avatar")}><div className="row" style={{ gap: 12 }}><Avatar src={user?.avatarUrl ?? p.avatarUrl} name={p.displayName} size={56} /><button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicker(true)} data-testid="avatar-change">{t("idn.avatar.change")}</button></div></Field>
      <Field label={t("auth.displayName")}><input className="input" value={f.displayName} maxLength={60} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></Field>
      <Field label={t("profile.bio")}><textarea className="textarea" value={f.bio} maxLength={300} onChange={(e) => setF({ ...f, bio: e.target.value })} dir="auto" /></Field>
      <Field label={t("profile.website")}><input className="input" type="url" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} dir="ltr" /></Field>
      <Field label={t("profile.location")}><input className="input" data-testid="edit-location" value={f.location} maxLength={80} onChange={(e) => setF({ ...f, location: e.target.value })} dir="auto" /></Field>
      <label className="row between" style={{ marginBottom: 12 }}><span>{t("settings.privateAccount")}</span><input type="checkbox" className="switch" checked={f.isPrivate} onChange={(e) => setF({ ...f, isPrivate: e.target.checked })} /></label>
      <label className="row between" style={{ marginBottom: 24 }}><span>{t("profile.showViews")}</span><input type="checkbox" className="switch" data-testid="edit-show-views" checked={f.showProfileViews} onChange={(e) => setF({ ...f, showProfileViews: e.target.checked })} /></label>
      {/* الزينة المتحركة تُحفظ فوراً عند تطبيقها (منفصلة عن زر الحفظ) وتظهر فقط لمن منحته الإدارة الصلاحية */}
      <ProfileDecorEditor p={p} onChanged={() => { void reload(); onSaved(); }} />
      <button className="btn btn-primary btn-block" disabled={busy} onClick={save}>{busy ? t("common.loading") : t("common.save")}</button>
    </Modal>
  );
}

export default function Profile() {
  const { username } = useParams();
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const s = useAsync(() => api<{ profile: P }>(`/users/${username}`), [username]);
  // ضغطتان على «حسابي»: العودة إلى الأعلى وتحديث البيانات والإحصائيات (والمنشورات عبر الخلاصة)
  const own = !!user && user.username === username;
  useTabRefresh(own ? "/me" : null, () => { window.scrollTo({ top: 0 }); if (!s.loading) s.reload(); });
  const [edit, setEdit] = useState(false);
  const [tab, setTab] = useState<Tab>("all");
  const [reporting, setReporting] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [muting, setMuting] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [visitorsOpen, setVisitorsOpen] = useState(false);
  const [gifting, setGifting] = useState(false);
  const [vInfo, setVInfo] = useState(false);
  useVerificationTypes();
  if (s.loading && !s.data) return <main className="page"><Loading lines={2} /></main>;
  if (s.error) return <main className="page">{s.error instanceof ApiError && s.error.status === 404 ? <AccountState state="blocked" action={<Link className="btn btn-ghost btn-sm" to="/explore">{t("profile.notFound")}</Link>} /> : <ErrorState error={s.error} onRetry={s.reload} />}</main>;
  const p = s.data!.profile;
  const vt = typeOf(p.verifiedType);
  const frame = !!vt?.benefits.avatarFrame;
  const act = async (fn: () => Promise<unknown>) => { if (!user) return nav("/login"); try { await fn(); s.reload(); } catch (e) { toast(errorText(e, t)); } };
  const message = () => act(async () => { const r = await api<{ conversation: { id: string } }>("/conversations", { body: { type: "direct", userIds: [p.id] } }); nav(`/messages/${r.conversation.id}`); });
  return (
    <main className="page">
      {vInfo && p.verifiedType && <VerificationInfo type={p.verifiedType} since={p.verifiedAt} until={p.verifiedUntil} name={p.displayName} onClose={() => setVInfo(false)} />}
      <div className="card" style={{ padding: 0, overflow: "hidden" }}>
        <Cover url={p.coverUrl} bg={p.profileBg} />
        <div className="profile-head" style={{ padding: 16, marginTop: -56 }}>
          <div className="row between" style={{ alignItems: "flex-end" }}>
            <span className="appear-zoom" data-testid="profile-avatar-frame" data-frame={frame ? vt!.key : undefined} style={{ border: `4px solid ${frame ? vt!.color : "var(--surface)"}`, borderRadius: "50%", ...(frame ? { boxShadow: `0 0 0 3px var(--surface), 0 0 18px ${vt!.color}66` } : {}), ...stagger(1) }}>{p.avatarAnimUrl ? <AnimatedAvatar anim={p.avatarAnimUrl} still={p.avatarUrl} name={p.displayName} size={96} /> : <Avatar src={p.avatarUrl} name={p.displayName} size={96} online={!!p.online} userId={p.id} />}</span>
            <div className="row wrap">
              <button className="btn btn-ghost" onClick={() => setMoreMenu(true)} aria-label={t("about.more")} title={t("about.more")} aria-haspopup="menu" data-testid="profile-more"><Icon name="more" size={18} /></button>
              {p.isSelf ? (<>
                <button className="btn btn-ghost" onClick={() => setEdit(true)}>{t("profile.editProfile")}</button>
                <Link to="/saved" className="btn btn-ghost"><Icon name="bookmark" size={18} />{t("profile.saved")}</Link>
                <Link to="/stories/archive" className="btn btn-ghost" data-testid="profile-archive"><Icon name="clock" size={18} />{t("stories.archive")}</Link>
              </>) : (<>
                <button className={`btn ${p.following || p.followRequested ? "btn-ghost" : "btn-primary"}`} onClick={() => act(() => api(`/users/${p.id}/follow`, { method: p.following || p.followRequested ? "DELETE" : "POST" }))}>
                  {p.following ? t("common.following") : p.followRequested ? t("common.requested") : t("common.follow")}</button>
                <button className="btn btn-ghost" onClick={message}><Icon name="chat" size={18} />{t("profile.message")}</button>
                <button className="btn btn-ghost" onClick={() => (user ? setGifting(true) : nav("/login"))} aria-label={t("gifts.send")} title={t("gifts.send")} data-testid="profile-gift"><Icon name="gift" size={18} /></button>
                {p.friendStatus === "none" && <button className="btn btn-ghost" onClick={() => act(() => api(`/friends/${p.id}/request`, { method: "POST" }))}>{t("profile.addFriend")}</button>}
                {p.friendStatus === "request_received" && <button className="btn btn-blue" onClick={() => act(() => api(`/friends/${p.id}/accept`, { method: "POST" }))}>{t("games.accept")}</button>}
                {p.friendStatus === "request_sent" && <span className="badge">{t("profile.friendRequested")}</span>}
                {p.friendStatus === "friends" && <span className="badge badge-success">{t("profile.friends")}</span>}
              </>)}
            </div>
          </div>
          <h1 className="h2 row appear" style={{ marginTop: 12, ...stagger(2) }}>{p.displayName}{p.verifiedType && <button type="button" className="btn-reset" style={{ display: "inline-flex", background: "none", border: 0, padding: 0, cursor: "pointer" }} aria-label={t("verif.details")} data-testid="verified-open" onClick={() => setVInfo(true)}><Verified type={p.verifiedType} size={20} /></button>}<PlanBadge plan={p.plan} size={20} />{p.isVip && <span className="badge badge-purple">VIP</span>}</h1>
          <div className="muted">@{p.username} · {t("profile.level")} {p.level}{p.followsYou && <span className="badge" style={{ marginInlineStart: 8 }}>{t("common.following")}</span>}</div>
          {p.bio && <p dir="auto" style={{ whiteSpace: "pre-wrap" }}>{p.bio}</p>}
          {p.location && <div className="small muted row" data-testid="profile-location" style={{ gap: 4 }}>📍 <span dir="auto">{p.location}</span></div>}
          {p.website && <a href={p.website} target="_blank" rel="noopener noreferrer nofollow" style={{ color: "var(--link)" }} className="small">{p.website.replace(/^https?:\/\//, "")}</a>}
          <ProfileShops userId={p.id} />
          {p.relationship && <div className="small muted" style={{ marginTop: 8 }}>♥ <Link to={`/u/${p.relationship.partner.username}`}>@{p.relationship.partner.username}</Link></div>}
          <div className="row-2 appear" style={{ marginTop: 16, ...stagger(3) }}>
            <span><b>{fmtNum(p.postCount, locale)}</b> <span className="muted small">{t("profile.posts")}</span></span>
            <span><b>{fmtNum(p.followerCount, locale)}</b> <span className="muted small">{t("profile.followers")}</span></span>
            <span><b>{fmtNum(p.followingCount, locale)}</b> <span className="muted small">{t("profile.following")}</span></span>
            {typeof p.profileViews === "number" && <span data-testid="profile-views" {...(p.isSelf ? { role: "button", tabIndex: 0, style: { cursor: "pointer" }, onClick: () => setVisitorsOpen(true), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") setVisitorsOpen(true); } } : {})}><b>{fmtNum(p.profileViews, locale)}</b> <span className="muted small">{t("profile.views")}</span></span>}
          </div>
          {p.statsAdjusted && <div className="xs faint" style={{ marginTop: 6 }} data-testid="stats-adjusted">ⓘ {t("profile.statsAdjusted")}</div>}
          {!p.isSelf && user && <div className="row" style={{ marginTop: 12 }}>
            <button className="btn btn-sm" onClick={() => { if (p.blockedByYou || window.confirm(`${t("common.block")} @${p.username}\n\n${t("postMenu.blockConfirm")}`)) act(() => api(`/users/${p.id}/block`, { method: p.blockedByYou ? "DELETE" : "POST" })); }}>{p.blockedByYou ? t("common.unblock") : t("common.block")}</button>
            <button className="btn btn-sm" data-testid="profile-restrict" onClick={() => { if (p.restrictedByYou || window.confirm(`${t("safety.restrict", { name: p.displayName })}\n\n${t("safety.restrictHint")}`)) act(() => api(`/users/${p.id}/restrict`, { method: p.restrictedByYou ? "DELETE" : "POST" })); }}>{t(p.restrictedByYou ? "safety.unrestrict" : "safety.restrict", { name: "" }).trim()}</button>
            <button className="btn btn-sm" data-testid="profile-mute" onClick={() => setMuting(true)} aria-haspopup="menu">{p.mutedByYou ? t("safety.unmute") : t("safety.mute", { name: "" }).trim()}</button>
            <button className="btn btn-sm" onClick={() => setReporting(true)} aria-haspopup="menu">{t("common.report")}</button>
          </div>}
        </div>
      </div>
      {p.canSeeContent && user && <HighlightsRow author={{ id: p.id, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl ?? null, verifiedType: p.verifiedType }} isSelf={!!p.isSelf} />}
      <div style={{ marginTop: 16 }}>
        {p.canSeeContent ? (<>
          {/* التبويبات من الخادم نفسه (/users/:id/posts?type=)، والمثبّتة تأتي مع الصفحة الأولى من «الكل» وتُعرض أولاً */}
          <Tabs value={tab} onChange={setTab} items={[["all", t("profile.tabAll")], ["media", t("profile.tabMedia")], ["reel", t("profile.tabReels")], ["reposts", t("profile.tabReposts")], ["text", t("profile.tabText")]]} />
          <Feed key={tab} tab={own ? "/me" : undefined} path={`/users/${p.id}/posts`} query={{ type: tab }} showPinned={tab === "all"} grid={tab === "media" || tab === "reel"}
            emptyIcon={tab === "reposts" ? "repost" : tab === "reel" ? "reels" : tab === "media" ? "image" : "inbox"} emptyTitle={t("profile.noPosts")} />
        </>) : <AccountState state="private" compact />}
      </div>
      {edit && <EditProfile p={p} onClose={() => setEdit(false)} onSaved={s.reload} />}
      {reporting && <ReportFlow targetType="user" targetId={p.id} aspects onClose={() => setReporting(false)} />}
      {muting && <MuteSheet userId={p.id} name={p.displayName} current={p.mutedByYou ?? null} onClose={() => setMuting(false)} onDone={() => s.reload()} />}
      {moreMenu && <ActionSheet title={`@${p.username}`} onClose={() => setMoreMenu(false)}
        actions={[{ label: t("about.title"), onSelect: () => setAboutOpen(true) }, ...(p.isSelf ? [{ label: t("about.visitors"), onSelect: () => setVisitorsOpen(true) }] : [])]} />}
      {aboutOpen && <AboutAccount username={p.username} onClose={() => setAboutOpen(false)} />}
      {visitorsOpen && <ProfileVisitors onClose={() => setVisitorsOpen(false)} />}
      {gifting && <GiftPicker receiverId={p.id} receiverName={p.displayName} onClose={() => setGifting(false)} />}
    </main>
  );
}
