import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { Sheet, Spinner, useToast } from "../ui";
import { Icon } from "../Icon";
import { PeoplePicker } from "./PeoplePicker";

export type Audience = "public" | "followers" | "friends" | "close_friends" | "private";
export type Privacy = { audience: Audience; customAudience: string[]; hiddenFrom: string[]; allowReplies: boolean; allowShare: boolean };
export const AUDIENCES: Audience[] = ["public", "followers", "friends", "close_friends", "private"];
const AUD_ICON: Record<Audience, string> = { public: "globe", followers: "users", friends: "heart", close_friends: "star", private: "lock" };

/** مفتاح تشغيل بسيط بنفس شكل بقية الموقع */
export function Toggle({ label, value, onChange, testId }: { label: string; value: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className="row between toggle-row" style={{ minHeight: 44, gap: 12, cursor: "pointer" }}>
      <span>{label}</span>
      <input type="checkbox" role="switch" className="switch" checked={value} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
    </label>
  );
}

/** الجمهور والإخفاء والردود والمشاركة */
export function PrivacyFields({ value: v, onChange }: { value: Privacy; onChange: (p: Privacy) => void }) {
  const { t } = useI18n();
  const [pick, setPick] = useState<null | "custom" | "hide">(null);
  const set = (p: Partial<Privacy>) => onChange({ ...v, ...p });
  return (
    <div className="stack" style={{ gap: 12 }}>
      <div>
        <div className="small bold" style={{ marginBottom: 6 }}>{t("stories.audience")}</div>
        <div className="chips" role="radiogroup" aria-label={t("stories.audience")}>
          {AUDIENCES.map((a) => (
            <button key={a} type="button" role="radio" aria-checked={v.audience === a} className={`chip${v.audience === a ? " active" : ""}`} data-testid={`aud-${a}`}
              onClick={() => { set({ audience: a }); if (a === "private" && !v.customAudience.length) setPick("custom"); }}>
              <Icon name={AUD_ICON[a]} size={14} />{t(`stories.aud_${a}`)}
            </button>
          ))}
        </div>
        {v.audience === "private" && (
          <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setPick("custom")} data-testid="pick-custom">
            <Icon name="users" size={16} />{t("stories.choosePeople")} · {t("stories.peopleCount", { n: v.customAudience.length })}
          </button>
        )}
        {v.audience === "close_friends" && <div className="faint xs" style={{ marginTop: 6 }}>{t("stories.closeFriendsSub")} <Link to="/stories/close-friends">{t("stories.closeFriends")} ↗</Link></div>}
      </div>
      <button type="button" className="row between btn-ghost settings-link" onClick={() => setPick("hide")} data-testid="pick-hide">
        <span className="row" style={{ gap: 8 }}><Icon name="eye" size={18} />{t("stories.hideFrom")}</span>
        <span className="faint small">{v.hiddenFrom.length ? t("stories.peopleCount", { n: v.hiddenFrom.length }) : t("stories.nobody")}</span>
      </button>
      <Toggle label={t("stories.allowReplies")} value={v.allowReplies} onChange={(x) => set({ allowReplies: x })} testId="allow-replies" />
      <Toggle label={t("stories.allowShare")} value={v.allowShare} onChange={(x) => set({ allowShare: x })} testId="allow-share" />
      {pick === "custom" && <PeoplePicker title={t("stories.aud_private")} initial={v.customAudience} onDone={(u) => set({ customAudience: u.map((x) => x.id), ...(u.length ? {} : { audience: "followers" as Audience }) })} onClose={() => setPick(null)} />}
      {pick === "hide" && <PeoplePicker title={t("stories.hideFrom")} initial={v.hiddenFrom} onDone={(u) => set({ hiddenFrom: u.map((x) => x.id) })} onClose={() => setPick(null)} />}
    </div>
  );
}

/** تعديل إعدادات قصة منشورة (لصاحبها) */
export function StorySettingsSheet({ story, onClose, onSaved }: { story: { id: string; audience?: string; customAudience?: string[]; hiddenFrom?: string[]; allowReplies?: boolean; allowShare?: boolean }; onClose: () => void; onSaved: (p: Privacy) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState<Privacy>({
    audience: (story.audience as Audience) ?? "followers", customAudience: story.customAudience ?? [], hiddenFrom: story.hiddenFrom ?? [],
    allowReplies: story.allowReplies !== false, allowShare: story.allowShare !== false,
  });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await api(`/stories/${story.id}`, { method: "PATCH", body: v.audience === "private" ? v : { ...v, customAudience: undefined } });
      toast(t("stories.saved")); onSaved(v); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("stories.settings")} onClose={onClose} footer={<button className="btn btn-primary btn-block" disabled={busy || (v.audience === "private" && !v.customAudience.length)} onClick={save} data-testid="settings-save">{busy ? <Spinner /> : <Icon name="check" size={18} />}{t("common.save")}</button>}>
      <PrivacyFields value={v} onChange={setV} />
    </Sheet>
  );
}
