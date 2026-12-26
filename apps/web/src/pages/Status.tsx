import { useCallback, useEffect, useState } from "react";
import { useI18n } from "../lib/i18n";
import { SiteShell } from "./Site";

/**
 * صفحة حالة الخدمة: كل فحص يُجرى الآن من متصفح الزائر مباشرةً على الخادم الحقيقي، ولا يُخزَّن أي سجل.
 * لا أرقام ثابتة ولا حالات مكتوبة مسبقاً: إن لم يصل الفحص تظهر الخدمة "متوقفة"، وإن تأخر تظهر "بطيئة".
 */
const API = ((import.meta.env.VITE_API_URL as string | undefined) ?? "").replace(/\/$/, "");
const LEGACY_API = "https://whsto-api-new.onrender.com";
const TIMEOUT = 45_000; // الخطة المجانية تنام: أول طلب قد يستغرق ~30 ثانية
const SLOW = 3_000;

type State = "checking" | "ok" | "slow" | "down";
type Row = { id: string; state: State; ms?: number; note?: string };

async function timed(url: string): Promise<{ ok: boolean; ms: number; res?: Response }> {
  const t0 = performance.now();
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { cache: "no-store", signal: ctl.signal });
    return { ok: res.ok, ms: Math.round(performance.now() - t0), res };
  } catch {
    return { ok: false, ms: Math.round(performance.now() - t0) };
  } finally {
    clearTimeout(tm);
  }
}

const verdict = (ok: boolean, ms?: number): State => (!ok ? "down" : ms != null && ms > SLOW ? "slow" : "ok");

type Svc = { ok?: boolean; latencyMs?: number; active?: string | null; configured?: boolean };
type Services = { db?: Svc; storage?: Svc; mail?: Svc; rtc?: Svc; push?: { android?: Svc } };

export default function Status() {
  const { t, locale } = useI18n();
  const ids = ["api", "legacy", "realtime", "db", "storage", "mail", "rtc", "push"] as const;
  const [rows, setRows] = useState<Row[]>(ids.map((id) => ({ id, state: "checking" })));
  const [at, setAt] = useState<Date | null>(null);
  const set = (id: string, r: Omit<Row, "id">) => setRows((xs) => xs.map((x) => (x.id === id ? { id, ...r } : x)));

  const run = useCallback(async () => {
    setRows(ids.map((id) => ({ id, state: "checking" })));
    setAt(null);
    const api = await timed(`${API}/health`);
    set("api", { state: verdict(api.ok, api.ms), ms: api.ms });
    await Promise.all([
      timed(`${LEGACY_API}/health`).then((r) => set("legacy", { state: verdict(r.ok, r.ms), ms: r.ms })),
      // مصافحة Engine.IO: تثبت أن نقطة الاتصال اللحظي (‎/realtime‎) تستقبل الاتصالات فعلاً
      timed(`${API}/realtime/?EIO=4&transport=polling&t=${Date.now()}`).then(async (r) => {
        const body = r.res ? await r.res.text().catch(() => "") : "";
        set("realtime", { state: verdict(r.ok && body.startsWith("0{"), r.ms), ms: r.ms });
      }),
      timed(`${API}/health/services`).then(async (r) => {
        const s: Services | null = r.ok && r.res ? await r.res.json().catch(() => null) : null;
        const one = (id: string, v?: Svc) => set(id, !s ? { state: "down" } : { state: v?.ok ? (v.latencyMs != null && v.latencyMs > SLOW ? "slow" : "ok") : "down", ms: v?.latencyMs });
        one("db", s?.db);
        one("storage", s?.storage);
        set("mail", !s ? { state: "down" } : { state: s.mail?.active ? "ok" : "down" });
        one("rtc", s?.rtc);
        set("push", !s ? { state: "down" } : { state: s.push?.android?.ok ? "ok" : "down" });
      }),
    ]);
    setAt(new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void run(); }, [run]);

  const done = rows.every((r) => r.state !== "checking");
  const overall: State = !done ? "checking" : rows.some((r) => r.state === "down") ? "down" : rows.some((r) => r.state === "slow") ? "slow" : "ok";
  const badge = (s: State) => ({ checking: "badge", ok: "badge badge-success", slow: "badge badge-warning", down: "badge badge-danger" })[s];

  return (
    <SiteShell>
      <main className="page prose" data-testid="status-page">
        <h1 className="h1">{t("svcStatus.title")}</h1>
        <p className="muted">{t("svcStatus.sub")}</p>
        <div className="card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: 16, margin: "16px 0" }}>
          <strong data-testid="status-overall">{t(`svcStatus.overall.${overall}`)}</strong>
          <span className={badge(overall)}>{t(`svcStatus.state.${overall}`)}</span>
        </div>
        <div className="card" style={{ padding: 0 }}>
          {rows.map((r, i) => (
            <div key={r.id} data-testid={`status-${r.id}`} data-state={r.state} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, padding: "12px 16px", borderTop: i ? "1px solid var(--border)" : undefined }}>
              <span>
                <span>{t(`svcStatus.svc.${r.id}`)}</span>
                <span className="xs faint" style={{ display: "block" }}>{t(`svcStatus.hint.${r.id}`)}</span>
              </span>
              <span style={{ display: "flex", alignItems: "center", gap: 8, whiteSpace: "nowrap" }}>
                {r.ms != null && r.state !== "checking" && <span className="xs faint">{t("svcStatus.ms", { n: r.ms })}</span>}
                <span className={badge(r.state)}>{t(`svcStatus.state.${r.state}`)}</span>
              </span>
            </div>
          ))}
        </div>
        <p className="xs faint" style={{ marginTop: 12 }}>
          {at ? t("svcStatus.checkedAt", { t: at.toLocaleTimeString(locale) }) : t("svcStatus.checking")} · {t("svcStatus.note")}
        </p>
        <button className="btn btn-ghost btn-sm" onClick={() => void run()} disabled={!done} data-testid="status-recheck">{t("svcStatus.recheck")}</button>
      </main>
    </SiteShell>
  );
}
