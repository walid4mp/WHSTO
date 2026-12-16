import { useEffect, useMemo, useState } from "react";
import { useI18n } from "../lib/i18n";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { checkFile, kindOf, uploadReady } from "../lib/uploads";
import { useAsync } from "./ui";
import { ProfileBackground, type ProfileBg } from "./ProfileDecor";

type P = Record<string, any>;
type Perks = { animatedAvatar: boolean; animatedAvatarUntil: string | null; backgroundKinds: string[]; backgroundUntil: string | null };
type PerksRes = { perks: Perks; presets: Record<string, string[]>; kinds: string[] };
const PRESET_KINDS = ["gradient", "light", "seasonal", "tier"];

/** خلفيات نوع الحساب: نفس شرط الخادم (tierAllowed) حتى لا تظهر خيارات سيرفضها */
const tierOk = (preset: string, p: P) => preset === "vip_gold" ? !!p.isVip : preset === "verified_royal" ? !!p.verifiedType : preset === "creator_neon" ? p.verifiedType === "creator" : false;

/**
 * قسم «الزينة المتحركة» في تعديل الملف: يظهر فقط لمن منحته الإدارة الصلاحية،
 * والخادم يتحقق من الصلاحية والنوع المسموح عند الرفع وعند الحفظ.
 */
export function ProfileDecorEditor({ p, onChanged }: { p: P; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<PerksRes>("/me/perks"), []);
  const perks = s.data?.perks;
  if (!perks || (!perks.animatedAvatar && perks.backgroundKinds.length === 0)) return null;
  const until = (d: string | null) => d ? t("decor.until", { date: new Date(d).toLocaleDateString(locale) }) : t("decor.permanent");
  return (
    <section className="card" style={{ padding: 12, marginBottom: 16 }} data-testid="decor-editor">
      <h3 className="h4" style={{ marginBottom: 8 }}>✨ {t("decor.title")}</h3>
      {perks.backgroundKinds.length > 0 && <BgEditor p={p} kinds={perks.backgroundKinds} presets={s.data!.presets} untilText={until(perks.backgroundUntil)} onChanged={onChanged} />}
      {perks.animatedAvatar && <AvatarAnimEditor p={p} untilText={until(perks.animatedAvatarUntil)} onChanged={onChanged} />}
    </section>
  );
}

function BgEditor({ p, kinds, presets, untilText, onChanged }: { p: P; kinds: string[]; presets: Record<string, string[]>; untilText: string; onChanged: () => void }) {
  const { t } = useI18n();
  const cur = p.profileBg as ProfileBg | null;
  const [kind, setKind] = useState<string>(cur && kinds.includes(cur.kind) ? cur.kind : kinds[0]);
  const [preset, setPreset] = useState<string | undefined>(cur?.preset);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);
  const list = PRESET_KINDS.includes(kind) ? (presets[kind] ?? []).filter((x) => kind !== "tier" || tierOk(x, p)) : [];
  const isMedia = kind === "video" || kind === "animated_image";
  // المعاينة قبل الحفظ: الإعداد الجاهز المختار أو الملف المختار أو الخلفية الحالية
  const preview: ProfileBg | null = isMedia
    ? fileUrl ? (kind === "video" ? { kind: "video", url: fileUrl } : { kind: "animated_image", url: fileUrl }) : cur?.kind === kind ? cur : null
    : preset && list.includes(preset) ? { kind: kind as ProfileBg["kind"], preset } : null;
  const apply = async () => {
    setBusy(true); setErr(null);
    try {
      let body: Record<string, string> = { kind };
      if (isMedia) {
        if (!file) throw new Error(t("decor.pickFile"));
        if (kind === "animated_image" && kindOf(file) !== "image") throw new Error(t("errors.animated_media_required"));
        if (kind === "video" && kindOf(file) !== "video") throw new Error(t("errors.animated_media_required"));
        const bad = await checkFile(file, "profile_bg"); if (bad) throw bad;
        const m = await uploadReady(file, { purpose: "profile_bg" }, { onProgress: setPct });
        body = { kind, mediaId: m.id };
      } else {
        if (!preset || !list.includes(preset)) throw new Error(t("decor.pickPreset"));
        body = { kind, preset };
      }
      await api("/me/profile-background", { method: "PUT", body });
      setFile(null); onChanged();
    } catch (e) { setErr(e instanceof Error && !("status" in e) ? e.message : errorText(e, t)); } finally { setBusy(false); setPct(null); }
  };
  const remove = async () => {
    setBusy(true); setErr(null);
    try { await api("/me/profile-background", { method: "DELETE" }); onChanged(); } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <div style={{ marginBottom: 16 }}>
      <div className="row between"><b>{t("decor.background")}</b><span className="small muted" data-testid="bg-until">{untilText}</span></div>
      <div className="row wrap" role="tablist" style={{ margin: "8px 0" }}>
        {kinds.map((k) => <button key={k} type="button" role="tab" aria-selected={k === kind} className={`chip ${k === kind ? "active" : ""}`} data-testid={`bg-kind-${k}`} onClick={() => { setKind(k); setFile(null); setPreset(undefined); }}>{t(`decor.kinds.${k}`)}</button>)}
      </div>
      <div className="decor-preview" data-testid="bg-preview"><ProfileBackground bg={preview} testId="bg-preview-inner" /></div>
      {list.length > 0 && <div className="row wrap" style={{ gap: 8, marginBottom: 8 }}>
        {list.map((x) => <button key={x} type="button" className="pbg-swatch" aria-pressed={preset === x} aria-label={t(`decor.presets.${x}`)} title={t(`decor.presets.${x}`)} data-testid={`bg-preset-${x}`} onClick={() => setPreset(x)}><ProfileBackground bg={{ kind: kind as ProfileBg["kind"], preset: x }} testId="swatch" /></button>)}
      </div>}
      {kind === "tier" && list.length === 0 && <div className="small muted">{t("errors.account_type_required")}</div>}
      {isMedia && <div style={{ marginBottom: 8 }}>
        <input type="file" data-testid="bg-file" accept={kind === "video" ? "video/*" : "image/gif,image/webp"} aria-label={t("decor.pickFile")} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        <div className="small muted">{t(kind === "video" ? "decor.videoHint" : "decor.animHint")}</div>
      </div>}
      {pct !== null && <div className="small muted" role="status">{pct < 1 ? t("upload.uploading", { p: Math.round(pct * 100) }) : t("upload.processing")}</div>}
      {err && <div className="alert alert-error" role="alert" style={{ margin: "8px 0" }}>{err}</div>}
      <div className="row wrap">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={apply} data-testid="bg-apply">{busy ? t("common.loading") : t("decor.apply")}</button>
        {cur && <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={remove} data-testid="bg-remove">{t("decor.removeBg")}</button>}
      </div>
    </div>
  );
}

function AvatarAnimEditor({ p, untilText, onChanged }: { p: P; untilText: string; onChanged: () => void }) {
  const { t } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [c, setC] = useState({ cx: 0.5, cy: 0.5, cs: 1 });
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const url = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const isVideo = file ? kindOf(file) === "video" : false;
  // نفس حساب مربع القص في الخادم (cropBox) حتى تطابق المعاينة النتيجة
  const box = dims ? (() => {
    const side = Math.min(dims.w, dims.h) * c.cs;
    const left = Math.min(dims.w - side, Math.max(0, c.cx * dims.w - side / 2));
    const top = Math.min(dims.h - side, Math.max(0, c.cy * dims.h - side / 2));
    return { side, left, top };
  })() : null;
  const S = 128;
  const mediaStyle = box && dims ? { width: (dims.w * S) / box.side, height: (dims.h * S) / box.side, left: -(box.left * S) / box.side, top: -(box.top * S) / box.side } : { width: "100%", height: "100%", objectFit: "cover" as const };
  const save = async () => {
    if (!file) return;
    setBusy(true); setErr(null);
    try {
      const bad = await checkFile(file, "avatar_anim"); if (bad) throw bad;
      const m = await uploadReady(file, { purpose: "avatar_anim", cx: c.cx.toFixed(3), cy: c.cy.toFixed(3), cs: c.cs.toFixed(3) }, { onProgress: setPct });
      await api("/me/animated-avatar", { method: "PUT", body: { mediaId: m.id } });
      setFile(null); setDims(null); onChanged();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); setPct(null); }
  };
  const remove = async () => {
    setBusy(true); setErr(null);
    try { await api("/me/animated-avatar", { method: "DELETE" }); onChanged(); } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  const slider = (k: "cx" | "cy" | "cs", min: number) => (
    <label className="small" style={{ display: "block" }}>{t(`decor.crop.${k}`)}
      <input type="range" min={min} max={1} step={0.01} value={c[k]} data-testid={`crop-${k}`} onChange={(e) => setC({ ...c, [k]: Number(e.target.value) })} style={{ width: "100%" }} />
    </label>
  );
  return (
    <div>
      <div className="row between"><b>{t("decor.avatar")}</b><span className="small muted" data-testid="avatar-until">{untilText}</span></div>
      <input type="file" data-testid="avatar-anim-file" accept="image/gif,image/webp,video/*" aria-label={t("decor.pickAvatar")} style={{ margin: "8px 0" }}
        onChange={(e) => { setFile(e.target.files?.[0] ?? null); setDims(null); setC({ cx: 0.5, cy: 0.5, cs: 1 }); }} />
      <div className="small muted">{t("decor.avatarHint")}</div>
      {url && <div className="row" style={{ gap: 16, alignItems: "flex-start", marginTop: 8 }}>
        <div className="crop-preview" data-testid="crop-preview">
          {isVideo
            ? <video src={url} muted loop autoPlay playsInline style={mediaStyle} onLoadedMetadata={(e) => setDims({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })} />
            : <img src={url} alt="" style={mediaStyle} onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />}
        </div>
        <div style={{ flex: 1 }}>{slider("cs", 0.2)}{slider("cx", 0)}{slider("cy", 0)}</div>
      </div>}
      {pct !== null && <div className="small muted" role="status">{pct < 1 ? t("upload.uploading", { p: Math.round(pct * 100) }) : t("upload.processing")}</div>}
      {err && <div className="alert alert-error" role="alert" style={{ margin: "8px 0" }}>{err}</div>}
      <div className="row wrap" style={{ marginTop: 8 }}>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy || !file} onClick={save} data-testid="avatar-anim-save">{busy ? t("common.loading") : t("decor.saveAvatar")}</button>
        {p.avatarAnimUrl && <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={remove} data-testid="avatar-anim-remove">{t("decor.removeAvatar")}</button>}
      </div>
    </div>
  );
}
