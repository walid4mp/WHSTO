import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { fmtDay } from "../lib/format";
import { Async, Avatar, Empty, Verified, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { StoryThumb } from "../components/stories/Highlights";
import { StoryViewer } from "../components/stories/StoryViewer";
import { PeoplePicker, type UserLite } from "../components/stories/PeoplePicker";
import type { StoryData } from "../components/stories/StoryCanvas";

/** أرشيف القصص (لصاحبها فقط) وقائمة الأصدقاء المقرّبين */
export default function StoriesPage() {
  const { t } = useI18n();
  const { tab = "archive" } = useParams();
  const nav = useNavigate();
  return (
    <main className="page">
      <div className="page-head"><h1 className="h2">{tab === "close-friends" ? t("stories.closeFriends") : t("stories.archive")}</h1></div>
      <div className="chip-row" role="tablist">
        <button role="tab" aria-selected={tab === "archive"} className={`chip${tab === "archive" ? " active" : ""}`} onClick={() => nav("/stories/archive")}><Icon name="clock" size={14} />{t("stories.archive")}</button>
        <button role="tab" aria-selected={tab === "close-friends"} className={`chip${tab === "close-friends" ? " active" : ""}`} onClick={() => nav("/stories/close-friends")} data-testid="tab-close-friends"><Icon name="star" size={14} />{t("stories.closeFriends")}</button>
      </div>
      {tab === "close-friends" ? <CloseFriends /> : <Archive />}
    </main>
  );
}

function Archive() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const s = useAsync(() => api<{ items: StoryData[] }>("/me/stories/archive"), []);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <>
      <p className="muted small">{t("stories.archiveSub")}</p>
      <Async s={s} loading={<div className="archive-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="skeleton" style={{ aspectRatio: "9/16", borderRadius: 10 }} />)}</div>}>
        {(d) => d.items.length ? (
          <div className="archive-grid" data-testid="archive-grid">
            {d.items.map((x, i) => {
              const live = !!x.expiresAt && new Date(x.expiresAt).getTime() > Date.now();
              return (
                <button key={x.id} className="archive-cell" onClick={() => setOpen(i)} data-testid="archive-item">
                  <StoryThumb story={x} size={120} />
                  <span className={`archive-tag${live ? " live" : ""}`}>{live ? t("stories.activeTag") : t("stories.expiredTag")}</span>
                  {x.createdAt && <span className="archive-date">{fmtDay(x.createdAt, locale)}</span>}
                </button>
              );
            })}
          </div>
        ) : <Empty icon="clock" title={t("stories.archiveEmpty")} />}
      </Async>
      {open !== null && user && s.data && (
        <StoryViewer
          groups={[{ author: { id: user.id, username: user.username, displayName: user.displayName, avatarUrl: user.avatarUrl ?? null, verifiedType: user.verifiedType }, stories: s.data.items, isSelf: true }]}
          start={0} startStory={open} onClose={() => setOpen(null)} onChanged={s.reload}
        />
      )}
    </>
  );
}

function CloseFriends() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: UserLite[] }>("/me/close-friends"), []);
  const [adding, setAdding] = useState(false);
  const items = s.data?.items ?? [];
  const remove = async (u: UserLite) => {
    try { await api(`/me/close-friends/${u.id}`, { method: "DELETE" }); s.setData({ items: items.filter((x) => x.id !== u.id) }); toast(t("stories.removed")); } catch (e) { toast(errorText(e, t)); }
  };
  const apply = async (picked: UserLite[]) => {
    const now = new Set(items.map((x) => x.id)), next = new Set(picked.map((x) => x.id));
    try {
      for (const u of picked) if (!now.has(u.id)) await api(`/me/close-friends/${u.id}`, { method: "PUT" });
      for (const u of items) if (!next.has(u.id)) await api(`/me/close-friends/${u.id}`, { method: "DELETE" });
      s.setData({ items: picked });
      toast(t("stories.saved"));
    } catch (e) { toast(errorText(e, t)); s.reload(); }
  };
  return (
    <>
      <p className="muted small">{t("stories.closeFriendsSub")}</p>
      <button className="btn btn-primary" onClick={() => setAdding(true)} data-testid="cf-add"><Icon name="plus" size={16} />{t("stories.addPeople")}</button>
      <Async s={s}>
        {() => items.length ? (
          <div className="stack" style={{ marginTop: 12 }} data-testid="cf-list">
            {items.map((u) => (
              <div key={u.id} className="row card" style={{ gap: 10, padding: 10 }}>
                <Avatar src={u.avatarUrl} name={u.displayName} size={40} userId={u.id} open={false} />
                <span className="grow" style={{ minWidth: 0 }}><span className="row bold" style={{ gap: 4 }}><span className="ellipsis">{u.displayName}</span><Verified type={u.verifiedType} /></span><span className="faint xs"><bdi>@{u.username}</bdi></span></span>
                <button className="btn btn-sm btn-ghost" onClick={() => remove(u)} aria-label={`${t("common.delete")} ${u.displayName}`} data-testid="cf-remove"><Icon name="x" size={16} /></button>
              </div>
            ))}
          </div>
        ) : <Empty icon="star" title={t("stories.noCloseFriends")} />}
      </Async>
      {adding && <PeoplePicker title={t("stories.manageCloseFriends")} initial={items.map((x) => x.id)} onDone={apply} onClose={() => setAdding(false)} />}
    </>
  );
}
