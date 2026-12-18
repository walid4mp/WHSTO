/** صلاحيات الزينة المتحركة (خلفية متحركة/صورة متحركة): منح وسحب من لوحة الإدارة، والخادم يتحقق ويسجل في التدقيق */
import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate } from "../../lib/format";
import { Async, Empty, Field, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { ProfileBackground, type ProfileBg } from "../../components/ProfileDecor";
import { Head, useReason, type Perm, type UC } from "./shared";

export type PerkItem = { id: string; userId: string; perk: "animated_background" | "animated_avatar"; kinds: string[]; expiresAt: string | null; note: string | null; createdAt: string; revokedAt: string | null; grantedBy: string | null; revokedBy: string | null; active: boolean; user?: UC };
const KINDS = ["gradient", "light", "seasonal", "tier", "video", "animated_image"] as const;

function PerkLine({ it, canEdit, onRevoke }: { it: PerkItem; canEdit: boolean; onRevoke: (id: string) => void }) {
  const { t, locale } = useI18n();
  return (
    <div className="card stack-1" data-testid="perk-row" data-perk={it.perk} data-active={it.active}>
      <div className="row between">
        <b className="small">{t(`decor.perk.${it.perk}`)}</b>
        <span className={`badge ${it.active ? "badge-success" : ""}`}>{it.active ? t("decor.active") : it.revokedAt ? t("decor.revoked") : t("decor.expired")}</span>
      </div>
      {it.perk === "animated_background" && <div className="row wrap xs">{it.kinds.map((k) => <span key={k} className="badge">{t(`decor.kinds.${k}`)}</span>)}</div>}
      <div className="xs faint">
        {it.expiresAt ? t("decor.until", { date: fmtDate(it.expiresAt, locale) }) : t("decor.permanent")}
        {it.grantedBy && <> · {t("decor.grantedBy")} @{it.grantedBy}</>} · {fmtDate(it.createdAt, locale)}
        {it.revokedBy && <> · {t("decor.revokedBy")} @{it.revokedBy}</>}
      </div>
      {it.note && <div className="xs" dir="auto">{it.note}</div>}
      {canEdit && it.active && <button className="btn btn-danger btn-sm" style={{ justifySelf: "start" }} data-testid="perk-revoke" onClick={() => onRevoke(it.id)}>{t("decor.revoke")}</button>}
    </div>
  );
}

/** لوحة الصلاحيات داخل تفاصيل المستخدم */
export function UserPerksPanel({ userId, can }: { userId: string; can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const s = useAsync(() => api<{ items: PerkItem[]; current: { avatarAnimUrl: string | null; profileBg: ProfileBg | null } }>(`/admin/users/${userId}/perks`), [userId]);
  const [perk, setPerk] = useState<PerkItem["perk"]>("animated_background");
  const [kinds, setKinds] = useState<string[]>(["gradient"]);
  const [permanent, setPermanent] = useState(false);
  const [days, setDays] = useState(30);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const canEdit = can("users.perks");
  const grant = async () => {
    setBusy(true);
    try {
      await api(`/admin/users/${userId}/perks`, { body: { perk, kinds: perk === "animated_background" ? kinds : [], days: permanent ? null : days, note: note.trim() || undefined } });
      toast(t("common.saved")); setNote(""); s.reload();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    if (!(await ask(t("decor.revoke")))) return;
    try { await api(`/admin/perks/${id}`, { method: "DELETE" }); toast(t("common.saved")); s.reload(); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="card stack" data-testid="perks-panel">
      <b className="small">✨ {t("decor.adminTitle")}</b>
      <Async s={s}>{(d) => (<>
        {(d.current.profileBg || d.current.avatarAnimUrl) && <div className="row" style={{ gap: 8, alignItems: "center" }}>
          {d.current.profileBg && <div className="decor-preview" style={{ width: 150, marginBottom: 0 }}><ProfileBackground bg={d.current.profileBg} testId="admin-current-bg" /></div>}
          {d.current.avatarAnimUrl && <img src={d.current.avatarAnimUrl} alt="" width={48} height={48} style={{ borderRadius: "50%" }} data-testid="admin-current-avatar" />}
        </div>}
        {d.items.length === 0 ? <div className="xs faint">{t("decor.none")}</div> : d.items.map((it) => <PerkLine key={it.id} it={it} canEdit={canEdit} onRevoke={revoke} />)}
      </>)}</Async>
      {canEdit && <div className="stack-1" data-testid="perk-grant">
        <Field label={t("decor.perkType")}>
          <select className="input" value={perk} data-testid="perk-type" onChange={(e) => setPerk(e.target.value as PerkItem["perk"])}>
            <option value="animated_background">{t("decor.perk.animated_background")}</option>
            <option value="animated_avatar">{t("decor.perk.animated_avatar")}</option>
          </select>
        </Field>
        {perk === "animated_background" && <div className="row wrap" role="group" aria-label={t("decor.allowedKinds")}>
          {KINDS.map((k) => <label key={k} className="chip" style={{ gap: 4 }}><input type="checkbox" data-testid={`perk-kind-${k}`} checked={kinds.includes(k)} onChange={(e) => setKinds(e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k))} />{t(`decor.kinds.${k}`)}</label>)}
        </div>}
        <label className="row between small"><span>{t("decor.permanent")}</span><input type="checkbox" className="switch" data-testid="perk-permanent" checked={permanent} onChange={(e) => setPermanent(e.target.checked)} /></label>
        {!permanent && <Field label={t("admin.days")}><input className="input" type="number" min={1} max={3650} value={days} data-testid="perk-days" onChange={(e) => setDays(Math.max(1, Math.min(3650, Number(e.target.value) || 1)))} /></Field>}
        <Field label={t("decor.note")}><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} dir="auto" /></Field>
        <button className="btn btn-primary btn-sm" disabled={busy || (perk === "animated_background" && kinds.length === 0)} data-testid="perk-grant-btn" onClick={grant}>{t("decor.grant")}</button>
      </div>}
      {el}
    </div>
  );
}

/** قسم «الزينة المتحركة» في لوحة الإدارة: كل المنح الفعالة أو السجل الكامل */
export default function PerksAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [tab, setTab] = useState<"true" | "false">("true");
  const s = useAsync(() => api<{ items: PerkItem[] }>(`/admin/perks?active=${tab}`), [tab]);
  const revoke = async (id: string) => {
    if (!(await ask(t("decor.revoke")))) return;
    try { await api(`/admin/perks/${id}`, { method: "DELETE" }); toast(t("common.saved")); s.reload(); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div>
      <Head title={t("admin.perks")} />
      <p className="small muted">{t("decor.adminHint")}</p>
      <Tabs value={tab} onChange={setTab} items={[["true", t("decor.active")], ["false", t("decor.history")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="spark" title={t("decor.none")} /> : (
        <div className="stack" style={{ marginTop: 12 }}>
          {d.items.map((it) => <div key={it.id} className="stack-1">
            {it.user && <UserLine u={it.user} />}
            <PerkLine it={it} canEdit={can("users.perks")} onRevoke={revoke} />
          </div>)}
        </div>
      )}</Async>
      {el}
    </div>
  );
}
