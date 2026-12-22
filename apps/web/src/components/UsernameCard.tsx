import { useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { fmtDate } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { Field, useAsync, useToast } from "./ui";

type Req = { id: string; oldUsername: string; newUsername: string; status: "pending" | "applied" | "rejected" | "cancelled"; reason: string | null; adminNote: string | null; createdAt: string; decidedAt: string | null; source?: string };
type Info = { username: string; changedAt: string | null; policy: { mode: "auto" | "approval" | "admin_only"; cooldownDays: number; requireReason: boolean }; nextAllowedAt: string | null; pending: Req | null; history: Req[] };

/**
 * تغيير اسم المستخدم حسب سياسة الإدارة (فوري / بموافقة / عبر الإدارة فقط) مع فحص التوفر أثناء الكتابة،
 * مدة الانتظار، الطلب المعلق وإلغاؤه، وسجل التغييرات. الروابط مرتبطة بمعرّف الحساب فلا يضيع شيء.
 */
export function UsernameCard() {
  const { t, locale } = useI18n();
  const { reload } = useAuth();
  const toast = useToast();
  const info = useAsync(() => api<Info>("/me/username"), []);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [check, setCheck] = useState<{ v: string; ok: boolean; reason?: string } | "checking" | null>(null);
  const [busy, setBusy] = useState(false);
  const d = info.data;
  const clean = name.trim().replace(/^@/, "");

  useEffect(() => {
    if (!clean || !d || clean.toLowerCase() === d.username.toLowerCase()) { setCheck(null); return; }
    setCheck("checking");
    const tm = setTimeout(() => {
      api<{ available: boolean; reason?: string }>("/username/check", { query: { u: clean } })
        .then((r) => setCheck({ v: clean, ok: r.available, reason: r.reason }), () => setCheck(null));
    }, 350);
    return () => clearTimeout(tm);
  }, [clean, d]);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ status: "applied" | "pending" }>("/me/username", { body: { username: clean, reason: reason.trim() || undefined } });
      toast(r.status === "applied" ? t("un.applied", { u: clean }) : t("un.requested"));
      setName(""); setReason("");
      if (r.status === "applied") await reload();
      info.reload();
    } catch (e) {
      const nextAt = e instanceof ApiError && e.code === "username_cooldown" ? (e.details as { nextAt?: string } | undefined)?.nextAt : undefined;
      toast(nextAt ? t("un.nextAt", { d: fmtDate(nextAt, locale) }) : errorText(e, t));
    } finally { setBusy(false); }
  };
  const cancel = async () => {
    try { await api("/me/username/request", { method: "DELETE" }); toast(t("un.cancelled")); info.reload(); } catch (e) { toast(errorText(e, t)); }
  };

  if (!d) return null;
  const blocked = d.policy.mode === "admin_only" || !!d.nextAllowedAt || !!d.pending;
  const ok = typeof check === "object" && check?.ok && check.v === clean;
  const needReason = d.policy.requireReason && !reason.trim();
  return (
    <div className="card stack" data-testid="username-card">
      <div className="row between"><h2 className="h3" style={{ margin: 0 }}>{t("un.title")}</h2><span dir="ltr" className="muted">@{d.username}</span></div>
      <div className="small muted">{t(d.policy.mode === "auto" ? "un.modeAuto" : d.policy.mode === "approval" ? "un.modeApproval" : "un.modeAdminOnly")}{d.policy.cooldownDays > 0 && d.policy.mode !== "admin_only" ? ` · ${t("un.cooldownInfo", { n: d.policy.cooldownDays })}` : ""}</div>
      {d.pending && (
        <div className="alert row between wrap" role="status" data-testid="username-pending">
          <span>{t("un.pending", { u: d.pending.newUsername })}</span>
          <button className="btn btn-sm" onClick={cancel}>{t("un.cancelRequest")}</button>
        </div>
      )}
      {d.nextAllowedAt && !d.pending && <div className="alert" role="status">{t("un.nextAt", { d: fmtDate(d.nextAllowedAt, locale) })}</div>}
      {!blocked && (
        <>
          <Field label={t("un.newName")} hint={t("auth.usernameHint")}>
            <input className="input" dir="ltr" data-testid="username-input" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} value={name} onChange={(e) => setName(e.target.value)} placeholder="new_name" aria-describedby="un-check" />
          </Field>
          <div id="un-check" className="small" aria-live="polite" data-testid="username-check" style={{ minHeight: 18, color: ok ? "var(--success, #22c55e)" : check && check !== "checking" ? "var(--danger, #ef4444)" : undefined }}>
            {check === "checking" ? t("un.checking") : ok ? t("un.available") : check ? t(`un.reasons.${check.reason ?? "format"}`) : ""}
          </div>
          {d.policy.mode === "approval" && (
            <Field label={d.policy.requireReason ? t("un.reason") : t("un.reasonOptional")}>
              <textarea className="textarea" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} dir="auto" />
            </Field>
          )}
          <div className="xs faint">{t("un.linksKept")}</div>
          <button className="btn btn-primary" style={{ justifySelf: "start" }} data-testid="username-submit" disabled={!ok || busy || needReason} onClick={submit}>{d.policy.mode === "approval" ? t("un.request") : t("un.change")}</button>
        </>
      )}
      {d.history.length > 0 && (
        <details>
          <summary className="small">{t("un.history")}</summary>
          <div className="stack-1" style={{ marginTop: 8 }}>
            {d.history.map((h) => (
              <div key={h.id} className="row between small" data-testid="username-history">
                <span dir="ltr">@{h.oldUsername} → @{h.newUsername}</span>
                <span className="muted">{t(`un.status.${h.status}`)} · {fmtDate(h.decidedAt ?? h.createdAt, locale)}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
