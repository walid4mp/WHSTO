import { useRef, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { checkFile, kindOf, uploadReady } from "../../lib/uploads";
import { Modal, Sheet, Spinner, useAsync, useToast } from "../ui";
import { Icon } from "../Icon";
import { BACKGROUNDS, mediaThumb, type MediaLite, type StoryData } from "./StoryCanvas";
import { StoryViewer, type StoryAuthor } from "./StoryViewer";

export type Highlight = {
  id: string; userId: string; title: string; position: number; coverMediaId: string | null; coverStoryId: string | null;
  cover: MediaLite | null; coverStory: { id: string; type: string; background: string | null; text: string | null } | null; stories: StoryData[];
};

/** صورة مصغرة للقصة: الصورة أو إطار الفيديو، وإلا الخلفية والنص */
export function StoryThumb({ story, size = 64, round }: { story: Pick<StoryData, "type" | "media" | "background" | "text">; size?: number; round?: boolean }) {
  const img = mediaThumb(story.media);
  const bg = story.background ?? BACKGROUNDS[0];
  return (
    <span className="story-thumb" style={{ width: size, height: round ? size : (size * 16) / 9, borderRadius: round ? "50%" : 10, background: bg.startsWith("linear") ? undefined : bg, backgroundImage: bg.startsWith("linear") ? bg : undefined }}>
      {img ? <img src={img} alt="" loading="lazy" /> : <span className="story-thumb-text" dir="auto" style={{ fontSize: Math.max(8, size / 7) }}>{story.text?.slice(0, 40)}</span>}
      {story.type === "video" && !round && <span className="story-thumb-play" aria-hidden="true"><Icon name="play" size={12} fill /></span>}
    </span>
  );
}

function HighlightCover({ h, size }: { h: Highlight; size: number }) {
  if (h.cover) return <span className="story-thumb" style={{ width: size, height: size, borderRadius: "50%" }}><img src={mediaThumb(h.cover) ?? undefined} alt="" loading="lazy" /></span>;
  if (h.coverStory) return <StoryThumb story={{ type: h.coverStory.type as StoryData["type"], background: h.coverStory.background, text: h.coverStory.text, media: null }} size={size} round />;
  return <span className="story-thumb" style={{ width: size, height: size, borderRadius: "50%", background: "var(--surface-2)" }} />;
}

/** صف «الأبرز» في الملف الشخصي: فتح المجموعة في العارض، وللمالك: إنشاء وتعديل وترتيب */
export function HighlightsRow({ author, isSelf }: { author: StoryAuthor; isSelf: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Highlight[] }>(`/users/${author.id}/highlights`), [author.id]);
  const [open, setOpen] = useState<number | null>(null);
  const [edit, setEdit] = useState<Highlight | "new" | null>(null);
  const [manage, setManage] = useState(false);
  const items = s.data?.items ?? [];
  if (!isSelf && !items.length) return null;
  const move = async (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = [...items];
    [next[i], next[j]] = [next[j], next[i]];
    s.setData({ items: next });
    try { await api("/me/highlights/order", { method: "PUT", body: { ids: next.map((x) => x.id) } }); toast(t("stories.orderSaved")); } catch (e) { toast(errorText(e, t)); s.reload(); }
  };
  const viewable = items.filter((h) => h.stories.length);
  return (
    <div className="highlights" aria-label={t("stories.highlights")} data-testid="highlights">
      <div className="highlights-row">
        {isSelf && (
          <button className="story-item" onClick={() => setEdit("new")} data-testid="highlight-new">
            <span className="avatar" style={{ width: 60, height: 60, border: "2px dashed var(--border-strong)" }}><Icon name="plus" /></span>
            <span className="ellipsis" style={{ maxWidth: 72 }}>{t("stories.newHighlight")}</span>
          </button>
        )}
        {items.map((h, i) => (
          <div key={h.id} className="highlight-cell">
            <button className="story-item" data-testid="highlight-item" onClick={() => (manage ? setEdit(h) : h.stories.length ? setOpen(viewable.indexOf(h)) : setEdit(h))}>
              <span className="avatar-ring seen"><HighlightCover h={h} size={60} /></span>
              <span className="ellipsis" style={{ maxWidth: 72 }} dir="auto">{h.title}</span>
            </button>
            {manage && (
              <span className="highlight-move">
                <button className="icon-btn" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("stories.moveUp")}><Icon name="chevron" size={14} /></button>
                <button className="icon-btn flip" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={t("stories.moveDown")}><Icon name="chevron" size={14} /></button>
              </span>
            )}
          </div>
        ))}
        {isSelf && items.length > 0 && (
          <button className={`chip${manage ? " active" : ""}`} style={{ alignSelf: "center", flex: "none" }} onClick={() => setManage((m) => !m)} aria-pressed={manage} data-testid="highlight-manage">
            <Icon name={manage ? "check" : "edit"} size={14} />{manage ? t("common.done") : t("stories.edit")}
          </button>
        )}
      </div>
      {open !== null && viewable.length > 0 && (
        <StoryViewer groups={viewable.map((h) => ({ author, stories: h.stories, isSelf, title: h.title }))} start={open} startStory={0} onClose={() => setOpen(null)} onChanged={s.reload} />
      )}
      {edit && <HighlightEditor initial={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); s.reload(); }} />}
    </div>
  );
}

/** إنشاء مجموعة أو تعديلها: العنوان، القصص وترتيبها، الغلاف (من القصص أو صورة مرفوعة)، والحذف */
export function HighlightEditor({ initial, onClose, onSaved }: { initial: Highlight | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const archive = useAsync(() => api<{ items: StoryData[] }>("/me/stories/archive"), []);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [ids, setIds] = useState<string[]>(initial?.stories.map((x) => x.id) ?? []);
  const [coverStoryId, setCoverStoryId] = useState<string | null>(initial?.coverStoryId ?? null);
  const [cover, setCover] = useState<MediaLite | null>(initial?.coverMediaId ? initial.cover : null);
  const [uploading, setUploading] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const all = archive.data?.items ?? [];
  const byId = new Map([...(initial?.stories ?? []), ...all].map((x) => [x.id, x]));
  const toggle = (id: string) => setIds((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id]));
  const move = (i: number, d: -1 | 1) => setIds((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });
  const upload = async (f?: File) => {
    if (file.current) file.current.value = "";
    if (!f) return;
    if (kindOf(f) !== "image") { toast(t("errors.unsupported_file_type")); return; }
    const bad = await checkFile(f, "story");
    if (bad) { toast(errorText(bad, t)); return; }
    setUploading(0);
    try { setCover(await uploadReady(f, { purpose: "story" }, { onProgress: setUploading })); setCoverStoryId(null); } catch (e) { toast(errorText(e, t)); } finally { setUploading(null); }
  };
  const save = async () => {
    if (!title.trim() || !ids.length) return;
    setBusy(true);
    const body = { title: title.trim(), storyIds: ids, coverMediaId: cover?.id ?? null, coverStoryId: cover ? null : coverStoryId && ids.includes(coverStoryId) ? coverStoryId : ids[0] };
    try {
      if (initial) await api(`/highlights/${initial.id}`, { method: "PATCH", body });
      else await api("/highlights", { body: { ...body, coverMediaId: body.coverMediaId ?? undefined, coverStoryId: body.coverStoryId ?? undefined } });
      toast(t("stories.highlightSaved")); onSaved();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!initial || !window.confirm(t("stories.deleteHighlightConfirm"))) return;
    try { await api(`/highlights/${initial.id}`, { method: "DELETE" }); onSaved(); } catch (e) { toast(errorText(e, t)); }
  };
  const effectiveCover = cover ? null : (coverStoryId && ids.includes(coverStoryId) ? coverStoryId : ids[0]);
  return (
    <Modal title={initial ? t("stories.editHighlight") : t("stories.newHighlight")} onClose={onClose}>
      <div className="stack" data-testid="highlight-editor">
        <label className="field"><span className="small bold">{t("stories.highlightTitle")}</span>
          <input className="input" value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} dir="auto" data-testid="highlight-title" />
        </label>
        <div>
          <div className="small bold" style={{ marginBottom: 6 }}>{t("stories.cover")}</div>
          <div className="row" style={{ gap: 10, alignItems: "center" }}>
            {cover ? <span className="story-thumb" style={{ width: 56, height: 56, borderRadius: "50%" }}><img src={mediaThumb(cover) ?? undefined} alt="" /></span>
              : effectiveCover && byId.get(effectiveCover) ? <StoryThumb story={byId.get(effectiveCover)!} size={56} round /> : <span className="story-thumb" style={{ width: 56, height: 56, borderRadius: "50%", background: "var(--surface-2)" }} />}
            <input ref={file} type="file" hidden accept="image/*" onChange={(e) => upload(e.target.files?.[0])} />
            <button className="btn btn-sm" onClick={() => file.current?.click()} disabled={uploading !== null} data-testid="highlight-cover-upload">
              {uploading !== null ? <><Spinner /> {Math.round(uploading * 100)}%</> : <><Icon name="image" size={16} />{t("stories.coverUpload")}</>}
            </button>
            {cover && <button className="btn btn-sm btn-ghost" onClick={() => setCover(null)}><Icon name="x" size={16} /></button>}
          </div>
          <div className="faint xs" style={{ marginTop: 4 }}>{t("stories.coverFromStory")}</div>
        </div>
        {ids.length > 0 && (
          <div className="hl-selected" aria-label={t("stories.reorder")}>
            {ids.map((id, i) => byId.get(id) && (
              <div key={id} className={`hl-sel${!cover && effectiveCover === id ? " cover" : ""}`}>
                <button type="button" className="hl-sel-thumb" onClick={() => { setCover(null); setCoverStoryId(id); }} aria-label={t("stories.cover")} title={t("stories.cover")}>
                  <StoryThumb story={byId.get(id)!} size={52} />
                  {!cover && effectiveCover === id && <span className="hl-cover-badge"><Icon name="star" size={12} fill /></span>}
                </button>
                <span className="row" style={{ gap: 2, justifyContent: "center" }}>
                  <button className="icon-btn sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={t("stories.moveUp")}><Icon name="chevron" size={12} /></button>
                  <button className="icon-btn sm flip" disabled={i === ids.length - 1} onClick={() => move(i, 1)} aria-label={t("stories.moveDown")}><Icon name="chevron" size={12} /></button>
                </span>
              </div>
            ))}
          </div>
        )}
        <div>
          <div className="small bold" style={{ marginBottom: 6 }}>{t("stories.chooseStories", { n: ids.length })}</div>
          {archive.loading && !archive.data ? <div className="state"><Spinner /></div> : !all.length ? <div className="muted small">{t("stories.archiveEmpty")}</div> : (
            <div className="hl-grid">
              {all.map((x) => {
                const n = ids.indexOf(x.id);
                return (
                  <button key={x.id} type="button" role="checkbox" aria-checked={n >= 0} className={`hl-pick${n >= 0 ? " on" : ""}`} onClick={() => toggle(x.id)} data-testid="highlight-pick">
                    <StoryThumb story={x} size={72} />
                    {n >= 0 && <span className="hl-num">{n + 1}</span>}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <div className="row" style={{ gap: 8 }}>
          {initial && <button className="btn btn-ghost" style={{ color: "var(--danger)" }} onClick={del} data-testid="highlight-delete"><Icon name="trash" size={16} />{t("stories.deleteHighlight")}</button>}
          <button className="btn btn-primary grow" disabled={busy || !title.trim() || !ids.length || uploading !== null} onClick={save} data-testid="highlight-save">{busy ? <Spinner /> : <Icon name="check" size={18} />}{t("common.save")}</button>
        </div>
      </div>
    </Modal>
  );
}

/** إضافة قصة إلى مجموعة موجودة أو جديدة */
export function AddToHighlight({ storyId, onClose }: { storyId: string; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Highlight[] }>(`/users/${user!.id}/highlights`), [user?.id]);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const addTo = async (h: Highlight) => {
    if (h.stories.some((x) => x.id === storyId)) { toast(t("stories.addedToHighlight", { name: h.title })); onClose(); return; }
    setBusy(true);
    try { await api(`/highlights/${h.id}`, { method: "PATCH", body: { storyIds: [...h.stories.map((x) => x.id), storyId] } }); toast(t("stories.addedToHighlight", { name: h.title })); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const create = async () => {
    if (!title.trim()) return;
    setBusy(true);
    try { await api("/highlights", { body: { title: title.trim(), storyIds: [storyId] } }); toast(t("stories.addedToHighlight", { name: title.trim() })); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("stories.addToHighlight")} onClose={onClose}>
      <div className="stack">
        <div className="row" style={{ gap: 8 }}>
          <input className="input grow" placeholder={t("stories.highlightTitle")} value={title} maxLength={40} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void create(); }} dir="auto" data-testid="add-hl-title" />
          <button className="btn btn-primary" disabled={!title.trim() || busy} onClick={create} data-testid="add-hl-create"><Icon name="plus" size={16} />{t("stories.newHighlight")}</button>
        </div>
        {s.loading && !s.data ? <div className="state"><Spinner /></div> : (s.data?.items ?? []).map((h) => (
          <button key={h.id} className="share-row" onClick={() => addTo(h)} disabled={busy} data-testid="add-hl-item">
            <HighlightCover h={h} size={44} />
            <span className="grow bold ellipsis" dir="auto">{h.title}</span>
            <span className="faint xs">{h.stories.length}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}
