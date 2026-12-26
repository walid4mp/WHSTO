import { Fragment, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtDay } from "../lib/format";
import { ErrorState, Loading, useAsync } from "../components/ui";
import { Icon } from "../components/Icon";
import { Brand, LangSelect } from "../components/Layout";
import { Aurora } from "../components/motion";
import { pub } from "../lib/base";

type AppLink = { published: boolean; url?: string };
type Config = { brand?: { name: string; tagline: string; website: string }; contact?: { email: string }; social?: Record<string, string>; apps: { android: AppLink; ios: AppLink } };
type Loc = { ar: string; en: string; fr: string };

function useConfig() { return useAsync(() => api<Config>("/site/config"), []); }

export function SiteShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const cfg = useConfig();
  const c = cfg.data;
  return (
    <div className="site">
      <header className="site-nav">
        <Brand />
        <nav className="row site-nav-actions">
          <LangSelect />
          <Link className="btn btn-ghost btn-sm" to="/explore" data-testid="site-explore"><Icon name="search" size={16} /> <span className="site-explore-label">{t("nav.explore")}</span></Link>
          {user ? <Link className="btn btn-primary btn-sm" to="/home">{t("site.openWeb")}</Link> : <><Link className="btn btn-ghost btn-sm" to="/login">{t("site.signIn")}</Link><Link className="btn btn-primary btn-sm" to="/register">{t("site.join")}</Link></>}
        </nav>
      </header>
      {children}
      <footer className="footer">
        <div className="footer-in">
          <div className="stack-1"><Brand /><span className="small">{c?.brand?.tagline ?? "Connect. Create. Belong."}</span></div>
          <div className="stack-1"><b className="small">{t("site.legal")}</b>{["about", "privacy", "terms", "community-guidelines"].map((s) => <Link key={s} to={`/p/${s}`} className="small">{t(`site.pages.${s}`)}</Link>)}<Link to="/status" className="small">{t("svcStatus.title")}</Link><Link to="/account-deletion" className="small">{t("delAcc.title")}</Link></div>
          <div className="stack-1"><b className="small">{t("site.contact")}</b>{c?.contact?.email && <a className="small" href={`mailto:${c.contact.email}`} dir="ltr">{c.contact.email}</a>}</div>
          <div className="stack-1"><b className="small">{t("site.follow")}</b>{Object.entries(c?.social ?? {}).map(([k, url]) => <a key={k} className="small" href={url} target="_blank" rel="noopener noreferrer">{k.charAt(0).toUpperCase() + k.slice(1)} · @whsto.official</a>)}</div>
        </div>
        <div className="footer-in xs faint" style={{ paddingTop: 0 }}>© {new Date().getFullYear()} WHSTO</div>
      </footer>
    </div>
  );
}

export function Landing() {
  const { t } = useI18n();
  const L = useLocalized();
  const cfg = useConfig();
  const ann = useAsync(() => api<{ items: Array<{ id: string; title: Loc; body: Loc }> }>("/site/announcements", { query: { placement: "site" } }), []);
  const apps = cfg.data?.apps;
  const anyApp = apps && (apps.android.published || apps.ios.published);
  const features: Array<[string, string, string]> = [["spark", "f1t", "f1d"], ["chat", "f2t", "f2d"], ["users", "f3t", "f3d"], ["gift", "f4t", "f4d"], ["shield", "f5t", "f5d"], ["chart", "f6t", "f6d"]];
  return (
    <SiteShell>
      {ann.data?.items.map((a) => <div key={a.id} className="alert alert-info" style={{ maxWidth: 1120, margin: "16px auto" }}><b>{L(a.title)}</b> — {L(a.body)}</div>)}
      <section className="hero">
        <div className="stack">
          <span className="badge badge-purple" dir="ltr" style={{ justifySelf: "start" }}>Connect. Create. Belong.</span>
          <h1 className="grad-text">{t("site.heroTitle")}</h1>
          <p className="muted" style={{ fontSize: "var(--fs-lg)" }}>{t("site.heroSub")}</p>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <Link to="/register" className="btn btn-primary btn-lg">{t("site.join")}</Link>
            <Link to="/login" className="btn btn-ghost btn-lg">{t("site.openWeb")}</Link>
          </div>
          {/* أزرار المتاجر تظهر فقط إذا نُشر التطبيق فعلاً وأُضيف رابطه من لوحة الإدارة */}
          {anyApp ? (
            <div className="row" style={{ flexWrap: "wrap" }}>
              {apps!.android.published && apps!.android.url && <a className="btn btn-ghost" href={apps!.android.url} target="_blank" rel="noopener noreferrer"><Icon name="download" size={18} /> {t("site.getAndroid")}</a>}
              {apps!.ios.published && apps!.ios.url && <a className="btn btn-ghost" href={apps!.ios.url} target="_blank" rel="noopener noreferrer"><Icon name="download" size={18} /> {t("site.getIos")}</a>}
            </div>
          ) : cfg.data ? <p className="small faint">{t("site.appsSoon")}</p> : null}
        </div>
        <div className="hero-art"><Aurora /><img src={pub("/brand/whsto-icon-512.png")} alt="WHSTO" /></div>
      </section>
      <section className="section" style={{ maxWidth: 1120, margin: "0 auto", padding: "0 24px" }}>
        <h2 className="h2" style={{ textAlign: "center", marginBottom: 32 }}>{t("site.featuresTitle")}</h2>
        <div className="grid-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
          {features.map(([ic, ti, d]) => <div key={ti} className="feature"><div className="ic"><Icon name={ic} /></div><h3 className="h3">{t(`site.${ti}`)}</h3><p className="small muted">{t(`site.${d}`)}</p></div>)}
        </div>
      </section>
    </SiteShell>
  );
}

/** عرض نص الصفحات القانونية: فقرات، عناوين #، وخط عريض ** — بدون HTML خام */
function Markdown({ text }: { text: string }) {
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : <Fragment key={i}>{p}</Fragment>);
  return <>{text.split(/\n{2,}/).map((block, i) => {
    const h = /^(#{1,3})\s+(.*)$/.exec(block);
    if (h) return h[1].length === 1 ? <h2 key={i} className="h2">{inline(h[2])}</h2> : <h3 key={i} className="h3">{inline(h[2])}</h3>;
    if (/^[-*]\s/m.test(block)) return <ul key={i}>{block.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^[-*]\s+/, ""))}</li>)}</ul>;
    return <p key={i}>{block.split("\n").map((l, j) => <Fragment key={j}>{j > 0 && <br />}{inline(l)}</Fragment>)}</p>;
  })}</>;
}

export function CmsPage() {
  const { slug = "" } = useParams();
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ page: { title: string; body: string; updatedAt: string; locale: string } }>(`/site/pages/${slug}`, { query: { locale } }), [slug, locale]);
  return (
    <SiteShell>
      <main className="page prose">
        {s.loading && !s.data ? <Loading lines={3} /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : s.data && (
          <article dir={s.data.page.locale === "ar" ? "rtl" : "ltr"}>
            <h1 className="h1">{s.data.page.title}</h1>
            <p className="xs faint">{t("site.updated")}: {fmtDay(s.data.page.updatedAt, locale)}</p>
            <Markdown text={s.data.page.body} />
          </article>
        )}
      </main>
    </SiteShell>
  );
}

export function NotFound() {
  const { t } = useI18n();
  return <main className="page"><div className="state"><span className="state-icon"><Icon name="info" /></span><div className="state-title">404 — {t("errors.not_found")}</div><Link className="btn btn-ghost btn-sm" to="/">{t("common.back")}</Link></div></main>;
}
