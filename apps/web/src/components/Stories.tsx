import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { Avatar } from "./ui";
import { Icon } from "./Icon";
import { isReduced } from "../lib/motion";
import { stagger } from "./motion";
import { StoryViewer, type StoryGroup } from "./stories/StoryViewer";
import { StoryComposer } from "./stories/StoryComposer";
import { getSocket } from "../lib/realtime";
import { onStoryStatusChange } from "../lib/avatarStatus";

/**
 * شريط القصص: قصتك أولاً بإطار مميز، ثم من لم تشاهد قصصهم بحلقة ملوّنة، ثم المشاهدة بحلقة باهتة.
 * زر الإضافة يفتح محرر القصة، والنقر على شخص يفتح العارض على أول قصة لم تشاهدها.
 */
/** حلقة الشريط من بيانات الشريط نفسها إلى أن يصل المخزن المشترك */
const storyOf = (g: StoryGroup) => ({ total: g.stories.length, unseen: g.stories.filter((x) => !x.seen).length });

export default function Stories() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [groups, setGroups] = useState<StoryGroup[] | null>(null);
  const [open, setOpen] = useState<{ i: number; vt: boolean } | null>(null);
  const [compose, setCompose] = useState(false);
  const load = () => api<{ items: StoryGroup[] }>("/stories/feed").then((r) => setGroups(r.items)).catch(() => setGroups([]));
  useEffect(() => { void load(); }, []);
  // قصة جديدة أو مشاهدة أو انتهاء: إعادة جلب الشريط فوراً (مجمّعة) دون انتظار تحديث الصفحة
  useEffect(() => {
    let tm: ReturnType<typeof setTimeout> | null = null;
    const again = () => { if (tm) clearTimeout(tm); tm = setTimeout(() => { void load(); }, 400); };
    const s = getSocket();
    s?.on("stories:changed", again);
    const off = onStoryStatusChange(again);
    return () => { s?.off("stories:changed", again); off(); if (tm) clearTimeout(tm); };
  }, []);
  /** حيث يدعم المتصفح View Transitions تتمدد صورة صاحب القصة إلى إطار العارض؛ ولا انتقال عند الحركة المخففة */
  const openAt = (i: number, el: HTMLElement) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
    if (!doc.startViewTransition || isReduced()) { setOpen({ i, vt: false }); return; }
    el.style.setProperty("view-transition-name", "story-open");
    const vt = doc.startViewTransition(() => { el.style.removeProperty("view-transition-name"); flushSync(() => setOpen({ i, vt: true })); });
    vt.finished.catch(() => {}).finally(() => el.style.removeProperty("view-transition-name"));
  };
  if (!groups) return <div className="stories">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ width: 64, height: 64, borderRadius: "50%", flex: "none" }} />)}</div>;
  const mine = groups.findIndex((g) => g.isSelf);
  return (
    <>
      <div className="stories" aria-label="stories" data-testid="stories-bar">
        {mine < 0 ? (
          <button className="story-item appear-zoom" style={stagger(0)} onClick={() => setCompose(true)} data-testid="story-add">
            <span className="story-self">
              <Avatar src={user?.avatarUrl} name={user?.displayName} size={60} />
              <span className="story-plus"><Icon name="plus" size={14} /></span>
            </span>
            {t("stories.add")}
          </button>
        ) : (
          <div className="story-item appear-zoom" style={stagger(0)}>
            <button className="story-self-btn" onClick={(e) => openAt(mine, e.currentTarget.querySelector<HTMLElement>(".av") ?? e.currentTarget)} aria-label={t("stories.yours")} data-testid="story-mine">
              <Avatar src={user?.avatarUrl} name={user?.displayName} size={66} userId={user?.id} open={false} showOnline={false} status={{ story: storyOf(groups[mine]) }} />
            </button>
            <button className="story-plus floating" onClick={() => setCompose(true)} aria-label={t("stories.add")} data-testid="story-add"><Icon name="plus" size={14} /></button>
            <span className="ellipsis" style={{ maxWidth: 72 }}>{t("stories.yours")}</span>
          </div>
        )}
        {groups.map((g, i) => g.isSelf ? null : (
          <button key={g.author.id} className="story-item appear-zoom" style={stagger(i + 1)} onClick={(e) => openAt(i, e.currentTarget.querySelector<HTMLElement>(".av") ?? e.currentTarget)} data-testid="story-user">
            <Avatar src={g.author.avatarUrl} name={g.author.displayName} size={66} userId={g.author.id} open={false} status={{ story: storyOf(g) }} />
            <span className="ellipsis" style={{ maxWidth: 72 }}>{g.author.username}</span>
          </button>
        ))}
        <Link to="/stories/archive" className="story-item" aria-label={t("stories.openArchive")} title={t("stories.openArchive")} data-testid="story-archive-link">
          <span className="avatar" style={{ width: 60, height: 60, background: "var(--surface-2)" }}><Icon name="clock" size={22} /></span>
          <span className="ellipsis" style={{ maxWidth: 72 }}>{t("stories.archive")}</span>
        </Link>
      </div>
      {open !== null && <StoryViewer groups={groups} start={open.i} viaTransition={open.vt} onClose={() => { setOpen(null); void load(); }} onChanged={load} />}
      {compose && <StoryComposer onClose={() => setCompose(false)} onPublished={load} />}
    </>
  );
}
