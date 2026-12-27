/** قسم WHSTO STORE في لوحة الإدارة: طلبات السوق، المتاجر، المنتجات، التصنيفات، الإعدادات */
import { useEffect, useState } from "react";
import { endpoints as E, formatMoney, parseMoney, PLAN_FEATURES, PLAN_MONTHS, STORE_PREFIX, type AdminPlan, type AdminPlanRequest, ORDER_STATUSES, type AdminProduct, type AdminReview, type AdminStore, type CallArgs, type Category, type Endpoint, type Result, type StoreCase, type StoreSettings } from "@whsto/store-api";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { errorText } from "../../lib/errors";
import { fmtDate, fmtNum } from "../../lib/format";
import { useI18n, useLocalized } from "../../lib/i18n";
import { Async, Empty, Field, Loading, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Head, useReason, type Perm } from "./shared";

/** يستدعي مساراً من عقد المتجر بجلسة WHSTO نفسها */
const call = <T extends Endpoint>(e: T, a: CallArgs<T>) => {
  const o = a as { params?: Record<string, string>; query?: Record<string, string | undefined>; body?: unknown };
  return api<Result<T>>(STORE_PREFIX.replace("/v1", "") + e.path.replace(/:(\w+)/g, (_, k) => encodeURIComponent(o.params![k])), { method: e.method, query: o.query, body: o.body });
};

type Can = (p: Perm) => boolean;
const REASON_MIN = 5; // كما في العقد
const TONE: Record<string, string> = { active: "badge-success", ok: "badge-success", approved: "badge-success", pending: "badge-warning", restricted: "badge-warning", paused: "badge-warning", suspended: "badge-danger", removed: "badge-danger", rejected: "badge-danger", accepted: "badge-success", delivered: "badge-success", placed: "badge-warning", cancelled: "badge-danger", returned: "badge-danger" };
function Tag({ group, value }: { group: "status" | "moderation" | "market" | "pstatus" | "pmoderation" | "order" | "case"; value: string }) {
  const { t } = useI18n();
  return <span className={`badge ${TONE[value] ?? ""}`}>{t(`storeAdmin.${group}.${value}`)}</span>;
}
const useCountry = () => { const { locale } = useI18n(); return (c: string) => new Intl.DisplayNames([locale], { type: "region" }).of(c) ?? c; };

/** قائمة بصفحات: تعود للأولى عند تغيّر التصفية، وتتجاهل رداً متأخراً لتصفية سابقة */
function usePages<T>(load: (cursor?: string) => Promise<{ items: T[]; nextCursor: string | null }>, deps: unknown[]) {
  const first = useAsync(() => load(), deps);
  const [more, setMore] = useState<{ of: unknown; items: T[]; next: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const extra = more && more.of === first.data ? more : null;
  const next = extra ? extra.next : first.data?.nextCursor ?? null;
  const loadMore = async () => {
    const of = first.data; if (!next || busy) return;
    setBusy(true);
    try { const r = await load(next); setMore({ of, items: [...(extra?.items ?? []), ...r.items], next: r.nextCursor }); } finally { setBusy(false); }
  };
  return { s: first, items: [...(first.data?.items ?? []), ...(extra?.items ?? [])], next, busy, loadMore, reload: first.reload };
}
function More({ p }: { p: { next: string | null; busy: boolean; loadMore(): Promise<void> } }) {
  const { t } = useI18n(), toast = useToast();
  return p.next ? <button className="btn btn-ghost" style={{ marginTop: 16 }} disabled={p.busy} onClick={() => p.loadMore().catch((x) => toast(errorText(x, t)))}>{t("common.loadMore")}</button> : null;
}
function Search({ onSearch, label }: { onSearch(q: string): void; label: string }) {
  const { t } = useI18n(), [q, setQ] = useState("");
  return <form className="row store-search" onSubmit={(e) => { e.preventDefault(); onSearch(q.trim()); }}><input className="input grow" type="search" maxLength={100} value={q} onChange={(e) => { setQ(e.target.value); if (!e.target.value) onSearch(""); }} placeholder={label} aria-label={label} /><button className="btn btn-ghost">{t("common.search")}</button></form>;
}
function Filter({ label, value, onChange, group, values }: { label: string; value: string; onChange(v: string): void; group: string; values: readonly string[] }) {
  const { t } = useI18n();
  return <select className="input" style={{ width: "auto" }} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{label}: {t("common.all")}</option>{values.map((v) => <option key={v} value={v}>{t(`storeAdmin.${group}.${v}`)}</option>)}</select>;
}

type Tab = "requests" | "cases" | "stores" | "products" | "reviews" | "orders" | "plans" | "categories" | "settings";
export default function StoreAdmin({ can }: { can: Can }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("requests");
  const n = useAsync(() => call(E.adminOverview, {}), [tab]).data, waits: Partial<Record<Tab, number>> = { requests: n?.pendingStores, cases: n?.openCases, plans: can("store.settings") ? n?.planRequests : 0 };
  const tabs = (["requests", "cases", "stores", "products", "reviews", "orders", "plans", "categories", "settings"] as const).filter((k) => (k !== "plans" || can("store.settings")) && (k !== "cases" || can("store.moderate")) && (k !== "categories" || can("store.categories")) && (k !== "settings" || can("store.settings")));
  return (
    <>
      <Head title={t("admin.store")} />
      <Tabs value={tab} onChange={setTab} items={tabs.map((k) => [k, `${t(`storeAdmin.tabs.${k}`)}${waits[k] ? ` (${waits[k]})` : ""}`])} />
      {tab === "requests" && <Stores key="requests" can={can} requests />}
      {tab === "stores" && <Stores key="stores" can={can} />}
      {tab === "cases" && <Cases can={can} />}
      {tab === "orders" && <Orders />}
      {tab === "products" && <Products can={can} />}
      {tab === "reviews" && <Reviews can={can} />}
      {tab === "plans" && <Plans can={can} />}
      {tab === "categories" && <Categories />}
      {tab === "settings" && <Settings />}
    </>
  );
}

function Stores({ can, requests = false }: { can: Can; requests?: boolean }) {
  const { t, locale } = useI18n(), country = useCountry();
  const [q, setQ] = useState(""), [moderation, setModeration] = useState(""), [market, setMarket] = useState(""), [open, setOpen] = useState<string | null>(null);
  const p = usePages((cursor) => call(E.adminStores, { query: { q: q || undefined, cursor, moderation: (moderation || undefined) as AdminStore["moderation"] | undefined, marketplaceStatus: requests ? "pending" : (market || undefined) as AdminStore["marketplaceStatus"] | undefined } }), [q, moderation, market, requests]);
  return (
    <>
      {requests ? <p className="small muted" style={{ marginBottom: 16 }}>{t("storeAdmin.requestsHint")}</p> : (
        <div className="row wrap" style={{ marginBottom: 16 }}>
          <Search onSearch={setQ} label={t("storeAdmin.searchStores")} />
          <Filter label={t("storeAdmin.decision")} value={moderation} onChange={setModeration} group="moderation" values={["ok", "restricted", "suspended"]} />
          <Filter label={t("storeAdmin.marketCol")} value={market} onChange={setMarket} group="market" values={["none", "pending", "approved", "rejected"]} />
        </div>
      )}
      <Async s={p.s}>{() => p.items.length === 0 ? <Empty icon="store" title={t(requests ? "storeAdmin.noRequests" : "storeAdmin.noStores")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("storeAdmin.storeCol")}</th><th aria-label={t("common.actions")} /><th>{t("storeAdmin.countryCol")}</th><th>{t("common.status")}</th><th>{t("storeAdmin.decision")}</th><th>{t("storeAdmin.marketCol")}</th><th>{t("common.date")}</th></tr></thead>
          <tbody>{p.items.map((s) => <tr key={s.id}>
            <td><b>{s.name}</b> <bdi className="xs faint" dir="ltr">/{s.slug}</bdi></td><td><button className="btn btn-ghost btn-sm" onClick={() => setOpen(s.id)} aria-label={`${t("storeAdmin.review")}: ${s.name}`}>{t("storeAdmin.review")}</button></td><td className="small">{country(s.country)}</td>
            <td><Tag group="status" value={s.status} /></td><td><Tag group="moderation" value={s.moderation} /></td><td><Tag group="market" value={s.marketplaceStatus} /></td>
            <td className="small">{fmtDate(s.createdAt, locale)}</td></tr>)}</tbody></table></div>
      )}</Async>
      <More p={p} />
      {open && <StoreDetail id={open} can={can} onClose={() => setOpen(null)} onChanged={p.reload} />}
    </>
  );
}

/** بلاغات المتسوقين واعتراضات البائعين. الرد يغلق الملف؛ القرار بشأن المتجر أو المنتج من بطاقة المتجر */
function Cases({ can }: { can: Can }) {
  const { t, locale } = useI18n(), loc = useLocalized(), toast = useToast(), { user } = useAuth(), { ask, el } = useReason();
  const [status, setStatus] = useState("open"), [kind, setKind] = useState(""), [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const p = usePages((cursor) => call(E.adminCases, { query: { cursor, status: (status || undefined) as StoreCase["status"] | undefined, kind: (kind || undefined) as StoreCase["kind"] | undefined } }), [status, kind]);
  const close = async (k: StoreCase, to: "accepted" | "rejected") => {
    const reply = await ask(t(`storeAdmin.do.case_${to}`), { min: REASON_MIN, max: 500, hint: t("storeAdmin.replyHint") }); if (!reply) return;
    setBusy(true);
    try { await call(E.adminResolveCase, { params: { id: k.id }, body: { status: to, reply } }); toast(t("common.saved")); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); p.reload(); }
  };
  return <>
    <p className="small muted" style={{ marginBottom: 16 }}>{t("storeAdmin.casesHint")}</p>
    <div className="row wrap" style={{ marginBottom: 16 }}><Filter label={t("common.status")} value={status} onChange={setStatus} group="case" values={["open", "accepted", "rejected"]} /><Filter label={t("storeAdmin.kindCol")} value={kind} onChange={setKind} group="kind" values={["report", "appeal"]} /></div>
    <Async s={p.s}>{() => p.items.length === 0 ? <Empty icon="store" title={t("storeAdmin.noCases")} /> : <ul className="plain store-cases">{p.items.map((k) => { const mine = k.store.ownerId === user?.id || k.user.id === user?.id; return <li key={k.id} className="stack-1">
      <div className="row wrap"><span className="badge">{t(`storeAdmin.kind.${k.kind}`)}</span>{k.kind === "report" && <b className="small">{t(`storeAdmin.reasons.${k.reason}`)}</b>}{k.status !== "open" && <Tag group="case" value={k.status} />}<span className="xs faint">{fmtDate(k.createdAt, locale)}</span></div>
      <p className="small" dir="auto" style={{ whiteSpace: "pre-line" }}>{k.details}</p>
      <p className="xs muted">{t("storeAdmin.about")}: {k.store.name}{k.product && <>, {loc(k.product.title)}</>}{k.orderNumber && <>, <bdi>{k.orderNumber}</bdi></>}. {t("storeAdmin.from_user")}: {k.user.displayName} <bdi dir="ltr">@{k.user.username}</bdi></p>
      {k.reply && <p className="small"><b>{t("storeAdmin.reply")}:</b> <span dir="auto">{k.reply}</span></p>}
      <div className="row wrap"><button className="btn btn-ghost btn-sm" onClick={() => setOpen(k.store.id)}>{t("storeAdmin.openStore")}</button>{k.status === "open" && (mine ? <span className="xs muted">{t("storeAdmin.ownStore")}</span> : <><button className="btn btn-primary btn-sm" disabled={busy} onClick={() => close(k, "accepted")}>{t("storeAdmin.do.case_accepted")}</button><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => close(k, "rejected")}>{t("storeAdmin.do.case_rejected")}</button></>)}</div></li>; })}</ul>}</Async>
    <More p={p} />{el}{open && <StoreDetail id={open} can={can} onClose={() => setOpen(null)} onChanged={p.reload} />}
  </>;
}

/** للمتابعة فقط: بلا اسم الزبون وعنوانه، وبلا أي إجراء */
function Orders() {
  const { t, locale } = useI18n(), loc = useLocalized(), [q, setQ] = useState(""), [status, setStatus] = useState("");
  const p = usePages((cursor) => call(E.adminOrders, { query: { cursor, q: q || undefined, status: (status || undefined) as (typeof ORDER_STATUSES)[number] | undefined } }), [q, status]);
  return <>
    <div className="row wrap" style={{ marginBottom: 16 }}><Search onSearch={setQ} label={t("storeAdmin.searchOrders")} /><Filter label={t("common.status")} value={status} onChange={setStatus} group="order" values={ORDER_STATUSES} /></div>
    <Async s={p.s}>{() => p.items.length === 0 ? <Empty icon="store" title={t("storeAdmin.noOrders")} /> : <div className="table-wrap"><table className="table"><thead><tr><th>{t("storeAdmin.orderCol")}</th><th>{t("storeAdmin.storeCol")}</th><th>{t("storeAdmin.tabs.products")}</th><th>{t("common.status")}</th><th>{t("storeAdmin.payCol")}</th><th>{t("storeAdmin.total")}</th><th>{t("common.date")}</th></tr></thead>
      <tbody>{p.items.map((o) => <tr key={o.id}><td><bdi className="bold">{o.number}</bdi></td><td>{o.store.name}</td><td className="small">{o.items.map((i) => `${loc(i.title)} × ${fmtNum(i.qty, locale)}`).join(locale === "ar" ? "، " : ", ")}</td><td><Tag group="order" value={o.status} /></td><td className="small">{t(`storeAdmin.pay.${o.paymentMethod === "online" && o.paymentStatus !== "refunded" ? (o.paymentStatus === "paid" ? "card" : "awaiting") : o.paymentStatus}`)}</td><td>{formatMoney(o.total, locale)}</td><td className="small">{fmtDate(o.createdAt, locale)}</td></tr>)}</tbody></table></div>}</Async>
    <More p={p} />
  </>;
}

function StoreDetail({ id, can, onClose, onChanged }: { id: string; can: Can; onClose(): void; onChanged(): void }) {
  const { t, locale } = useI18n(), loc = useLocalized(), toast = useToast(), country = useCountry(), { user } = useAuth(), { ask, el } = useReason();
  const s = useAsync(() => call(E.adminStore, { params: { storeId: id } }), [id]);
  const [busy, setBusy] = useState(false);
  const decide = async (title: string, send: (reason: string) => Promise<unknown>, initial?: string) => {
    const reason = await ask(title, { min: REASON_MIN, max: 500, hint: t("storeAdmin.reasonHint"), initial }); if (!reason) return;
    setBusy(true);
    try { await send(reason); toast(t("common.saved")); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); s.reload(); onChanged(); }
  };
  const moderate = (m: AdminStore["moderation"]) => decide(t(`storeAdmin.do.${m}`), (reason) => call(E.adminModerateStore, { params: { storeId: id }, body: { moderation: m, reason } }));
  const market = (d: "approved" | "rejected") => decide(t(`storeAdmin.do.${d}`), (reason) => call(E.adminReviewMarketplace, { params: { storeId: id }, body: { decision: d, reason } }), d === "approved" ? t("storeAdmin.approveNote") : undefined);
  return (
    <Modal title={s.data?.store.name ?? t("storeAdmin.storeCol")} onClose={onClose}>
      <Async s={s}>{({ store: x }) => {
        const mine = x.ownerId === user?.id, act = can("store.moderate") && !mine, B = (p: { k: string; tone: string; on(): void }) => <button className={`btn btn-sm ${p.tone}`} disabled={busy} onClick={p.on}>{t(`storeAdmin.do.${p.k}`)}</button>;
        return (
          <div className="stack">
            {x.coverUrl && <img src={x.coverUrl} alt="" style={{ width: "100%", aspectRatio: "3 / 1", objectFit: "cover", borderRadius: "var(--r-md)" }} />}
            <div className="row wrap"><Tag group="status" value={x.status} /><Tag group="moderation" value={x.moderation} /><Tag group="market" value={x.marketplaceStatus} /></div>
            <UserLine u={x.owner} sub={<>{t("storeAdmin.owner")} · <bdi dir="ltr">@{x.owner.username}</bdi></>} />
            {loc(x.description) && <p className="small" dir="auto" style={{ whiteSpace: "pre-line" }}>{loc(x.description)}</p>}
            <dl className="store-facts small">
              <dt>{t("storeAdmin.link")}</dt><dd><bdi dir="ltr">/s/{x.slug}</bdi></dd>
              <dt>{t("storeAdmin.country")}</dt><dd>{country(x.country)} (<bdi dir="ltr">{x.currency}</bdi>)</dd>
              <dt>{t("storeAdmin.team")}</dt><dd>{fmtNum(x.members, locale)}</dd>
              {x.contactEmail && <><dt>{t("auth.email")}</dt><dd><bdi dir="ltr">{x.contactEmail}</bdi></dd></>}
              {x.contactPhone && <><dt>{t("storeAdmin.phone")}</dt><dd><bdi dir="ltr">{x.contactPhone}</bdi></dd></>}
              {x.planUntil && <><dt>{t("storeAdmin.tabs.plans")}</dt><dd>{x.planLocked ? t("storeAdmin.plan.ended") : t("storeAdmin.plan.until", { date: fmtDate(x.planUntil, locale) })}</dd></>}
              {x.moderationReason && <><dt>{t("common.reason")}</dt><dd dir="auto">{x.moderationReason}</dd></>}
            </dl>
            {mine && can("store.moderate") && <p className="small muted">{t("storeAdmin.ownStore")}</p>}
            {act && x.marketplaceStatus !== "none" && <div className="stack-1"><b className="small">{t("storeAdmin.marketCol")}</b><div className="row wrap">
              {x.marketplaceStatus !== "approved" && B({ k: "approved", tone: "btn-primary", on: () => market("approved") })}
              {x.marketplaceStatus !== "rejected" && B({ k: "rejected", tone: "btn-ghost", on: () => market("rejected") })}
            </div></div>}
            {act && <div className="stack-1"><b className="small">{t("storeAdmin.decision")}</b><div className="row wrap">
              {x.moderation !== "ok" && B({ k: "ok", tone: "btn-primary", on: () => moderate("ok") })}
              {x.moderation !== "restricted" && B({ k: "restricted", tone: "btn-ghost", on: () => moderate("restricted") })}
              {x.moderation !== "suspended" && B({ k: "suspended", tone: "btn-danger", on: () => moderate("suspended") })}
            </div><span className="field-hint">{t("storeAdmin.decisionHint")}</span></div>}
            {can("store.settings") && <Grant storeId={id} onDone={() => { s.reload(); onChanged(); }} />}
            <div className="stack-1"><b className="small">{t("storeAdmin.tabs.products")} ({fmtNum(x.products, locale)})</b><ProductList storeId={id} can={can} /></div>
            <details><summary className="small bold">{t("storeAdmin.activity")}</summary><ul className="plain small">{x.activity.map((a) => <li key={a.id} className="row between"><span>{t(`storeAdmin.act.${a.action.replaceAll(".", "_")}`)}{typeof a.meta.reason === "string" && <span className="muted" dir="auto">: {a.meta.reason}</span>}</span><span className="xs faint">{fmtDate(a.createdAt, locale)}</span></li>)}</ul></details>
          </div>
        );
      }}</Async>
      {el}
    </Modal>
  );
}

function Products({ can }: { can: Can }) {
  const { t } = useI18n(), [q, setQ] = useState(""), [status, setStatus] = useState(""), [moderation, setModeration] = useState("");
  return <>
    <div className="row wrap" style={{ marginBottom: 16 }}>
      <Search onSearch={setQ} label={t("storeAdmin.searchProducts")} />
      <Filter label={t("common.status")} value={status} onChange={setStatus} group="pstatus" values={["active", "draft", "archived"]} />
      <Filter label={t("storeAdmin.decision")} value={moderation} onChange={setModeration} group="pmoderation" values={["ok", "removed"]} />
    </div>
    <ProductList can={can} q={q} status={status} moderation={moderation} showStore />
  </>;
}
function ProductList({ can, storeId, q, status, moderation, showStore }: { can: Can; storeId?: string; q?: string; status?: string; moderation?: string; showStore?: boolean }) {
  const { t, locale } = useI18n(), loc = useLocalized(), toast = useToast(), { user } = useAuth(), { ask, el } = useReason();
  const p = usePages((cursor) => call(E.adminProducts, { query: { cursor, storeId, q: q || undefined, status: (status || undefined) as AdminProduct["status"] | undefined, moderation: (moderation || undefined) as AdminProduct["moderation"] | undefined } }), [storeId, q, status, moderation]);
  const [open, setOpen] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const decide = async (x: AdminProduct) => {
    const to = x.moderation === "ok" ? "removed" as const : "ok" as const;
    const reason = await ask(t(`storeAdmin.do.product_${to}`), { min: REASON_MIN, max: 500, hint: t("storeAdmin.reasonHint") }); if (!reason) return;
    setBusy(true);
    try { await call(E.adminModerateProduct, { params: { id: x.id }, body: { moderation: to, reason } }); toast(t("common.saved")); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); p.reload(); }
  };
  const price = (x: AdminProduct) => { const v = x.variants.filter((i) => i.active).map((i) => i.price).sort((a, b) => a.amount - b.amount); return v.length ? (v[0].amount === v.at(-1)!.amount ? "" : `${t("storeAdmin.from")} `) + formatMoney(v[0], locale) : "—"; };
  return <>
    <Async s={p.s}>{() => p.items.length === 0 ? <p className="small muted">{t("storeAdmin.noProducts")}</p> : (
      <ul className="plain store-products">{p.items.map((x) => <li key={x.id}>
        {x.images[0] ? <img src={x.images[0].url} alt="" loading="lazy" /> : <span className="ph" />}
        <div className="grow">
          <button className="linkish" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>{loc(x.title)}</button>
          <div className="xs muted">{price(x)}{showStore && <> · {x.store.name}</>}</div>
          <div className="row wrap" style={{ marginTop: 4 }}><Tag group="pstatus" value={x.status} />{x.moderation === "removed" && <Tag group="pmoderation" value="removed" />}</div>
          {open === x.id && <div className="stack-1" style={{ marginTop: 8 }}>
            {x.moderationReason && <p className="small"><b>{t("common.reason")}:</b> <span dir="auto">{x.moderationReason}</span></p>}
            <p className="small" dir="auto" style={{ whiteSpace: "pre-line" }}>{loc(x.description) || t("storeAdmin.noDescription")}</p>
            {x.images.length > 1 && <div className="row wrap">{x.images.map((i) => <img key={i.mediaId} src={i.url} alt="" loading="lazy" />)}</div>}
          </div>}
        </div>
        {can("store.moderate") && x.store.ownerId !== user?.id && <button className="btn btn-ghost btn-sm" disabled={busy} aria-label={`${t(`storeAdmin.do.product_${x.moderation === "ok" ? "removed" : "ok"}`)}: ${loc(x.title)}`} onClick={() => decide(x)}>{t(x.moderation === "ok" ? "storeAdmin.remove" : "storeAdmin.restore")}</button>}
      </li>)}</ul>
    )}</Async>
    <More p={p} />{el}
  </>;
}

/** إخفاء تقييم مسيء أو كاذب، بسبب يُحفظ ويصل صاحبه */
function Reviews({ can }: { can: Can }) {
  const { t, locale } = useI18n(), loc = useLocalized(), toast = useToast(), { user } = useAuth(), { ask, el } = useReason(), [only, setOnly] = useState(false), [busy, setBusy] = useState(false);
  const p = usePages((cursor) => call(E.adminReviews, { query: { cursor, hidden: only ? "1" : undefined } }), [only]);
  const decide = async (r: AdminReview) => {
    const reason = await ask(t(`storeAdmin.do.review_${r.hidden ? "show" : "hide"}`), { min: REASON_MIN, max: 500, hint: t("storeAdmin.reasonHint") }); if (!reason) return;
    setBusy(true);
    try { await call(E.adminHideReview, { params: { id: r.id }, body: { hidden: !r.hidden, reason } }); toast(t("common.saved")); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); p.reload(); }
  };
  return <>
    <p className="small muted" style={{ marginBottom: 16 }}>{t("storeAdmin.reviewsHint")}</p>
    <div className="row wrap" style={{ marginBottom: 16 }}><select className="input" style={{ width: "auto" }} aria-label={t("common.status")} value={only ? "1" : ""} onChange={(e) => setOnly(!!e.target.value)}><option value="">{t("common.all")}</option><option value="1">{t("storeAdmin.rvHidden")}</option></select></div>
    <Async s={p.s}>{() => p.items.length === 0 ? <Empty icon="store" title={t("storeAdmin.noReviews")} /> : <ul className="plain store-cases">{p.items.map((r) => <li key={r.id} className="stack-1">
      <div className="row wrap"><b>{fmtNum(r.rating, locale)}/{fmtNum(5, locale)}</b><span className={`badge ${r.hidden ? "badge-danger" : "badge-success"}`}>{t(r.hidden ? "storeAdmin.rvHidden" : "storeAdmin.rvShown")}</span><span className="xs faint">{fmtDate(r.createdAt, locale)}</span></div>
      {r.body && <p className="small" dir="auto" style={{ whiteSpace: "pre-line" }}>{r.body}</p>}{r.reply && <p className="small"><b>{t("storeAdmin.reply")}:</b> <span dir="auto">{r.reply}</span></p>}{r.hiddenReason && <p className="small"><b>{t("common.reason")}:</b> <span dir="auto">{r.hiddenReason}</span></p>}
      <p className="xs muted">{r.product ? loc(r.product.title) : t("storeAdmin.ofStore")}, {r.store.name}. {t("storeAdmin.from_user")}: {r.user.displayName} <bdi dir="ltr">@{r.user.username}</bdi></p>
      {can("store.moderate") && (r.store.ownerId === user?.id || r.user.id === user?.id ? <span className="xs muted">{t("storeAdmin.ownStore")}</span> : <div><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => decide(r)}>{t(`storeAdmin.do.review_${r.hidden ? "show" : "hide"}`)}</button></div>)}</li>)}</ul>}</Async>
    <More p={p} />{el}
  </>;
}

/** اشتراكات البائعين: طلبات تنتظر التأكد من التحويل، ثم الباقات وتشغيلها */
function Plans({ can }: { can: Can }) {
  const { t, locale } = useI18n(), loc = useLocalized(), toast = useToast(), { ask, el } = useReason();
  const plans = useAsync(() => call(E.adminPlans, {}), []), set = useAsync(() => call(E.adminSettings, {}), []);
  const [status, setStatus] = useState("pending"), [open, setOpen] = useState<string | null>(null), [edit, setEdit] = useState<AdminPlan | null>(null), [sure, setSure] = useState<AdminPlanRequest | null>(null), [busy, setBusy] = useState(false), [info, setInfo] = useState("");
  const p = usePages((cursor) => call(E.adminPlanRequests, { query: { cursor, status: (status || undefined) as AdminPlanRequest["status"] | undefined } }), [status]);
  useEffect(() => { if (set.data) setInfo(set.data.settings.payInfo); }, [set.data]);
  const act = async (f: () => Promise<unknown>) => { setBusy(true); try { await f(); toast(t("common.saved")); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); } };
  const approve = (r: AdminPlanRequest) => act(async () => { try { await call(E.adminDecidePlan, { params: { id: r.id }, body: { status: "approved" } }); } finally { setSure(null); p.reload(); plans.reload(); } });
  const reject = async (r: AdminPlanRequest) => { const reply = await ask(t("storeAdmin.plan.reject"), { min: REASON_MIN, max: 500, hint: t("storeAdmin.reasonHint") }); if (reply) await act(async () => { try { await call(E.adminDecidePlan, { params: { id: r.id }, body: { status: "rejected", reply } }); } finally { p.reload(); } }); };
  const save = (body: Partial<StoreSettings>) => act(async () => { set.setData(await call(E.adminUpdateSettings, { body })); plans.reload(); });
  const term = (m: number) => t(`storeAdmin.plan.m${m}`);
  return <>
    <Async s={set}>{({ settings: x }) => <div className="stack" style={{ maxWidth: 640, marginBottom: 24 }}>
      <label className="row between"><span><b className="small">{t("storeAdmin.plan.on")}</b><span className="field-hint" style={{ display: "block" }}>{t("storeAdmin.plan.onHint")}</span></span><input type="checkbox" className="switch" checked={x.subscriptions} disabled={busy} onChange={(e) => { if (window.confirm(t(e.target.checked ? "storeAdmin.plan.onAsk" : "storeAdmin.plan.offAsk"))) void save({ subscriptions: e.target.checked }); }} /></label>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save({ payInfo: info.trim() }); }}><Field label={t("storeAdmin.plan.payInfo")} hint={t("storeAdmin.plan.payInfoHint")}><textarea className="textarea" rows={3} maxLength={1000} value={info} onChange={(e) => setInfo(e.target.value)} /></Field><button className="btn btn-primary btn-sm" style={{ justifySelf: "start" }} disabled={busy || info.trim() === x.payInfo}>{t("common.save")}</button></form></div>}</Async>
    <Async s={plans}>{({ items }) => <div className="table-wrap" style={{ marginBottom: 24 }}><table className="table"><thead><tr><th>{t("storeAdmin.plan.name")}</th><th>{t("storeAdmin.plan.price")}</th><th>{t("storeAdmin.plan.limits")}</th><th>{t("storeAdmin.plan.features")}</th><th>{t("storeAdmin.plan.stores")}</th><th /></tr></thead>
      <tbody>{items.map((x) => <tr key={x.id}><td><b>{loc(x.name)}</b>{!x.active && <> <span className="badge">{t("storeAdmin.hidden")}</span></>}</td><td>{x.trial ? t("storeAdmin.plan.free", { n: x.days }) : x.price ? formatMoney(x.price, locale) : <span className="badge badge-warning">{t("storeAdmin.plan.noPrice")}</span>}</td><td className="small">{t("storeAdmin.plan.limit", { p: fmtNum(x.maxProducts, locale), m: fmtNum(x.maxMembers, locale) })}</td><td className="small">{PLAN_FEATURES.filter((f) => x[f]).map((f) => t(`storeAdmin.plan.f.${f}`)).join(locale === "ar" ? "، " : ", ") || t("storeAdmin.plan.none")}</td><td>{fmtNum(x.stores, locale)}</td>
        <td><button className="btn btn-ghost btn-sm" aria-label={`${t("common.edit")}: ${loc(x.name)}`} onClick={() => setEdit(x)}>{t("common.edit")}</button></td></tr>)}</tbody></table></div>}</Async>
    <h2 className="h3">{t("storeAdmin.plan.requests")}</h2><p className="small muted" style={{ marginBottom: 16 }}>{t("storeAdmin.plan.requestsHint")}</p>
    <div className="row wrap" style={{ marginBottom: 16 }}><Filter label={t("common.status")} value={status} onChange={setStatus} group="plan.st" values={["pending", "approved", "rejected"]} /></div>
    <Async s={p.s}>{() => p.items.length === 0 ? <Empty icon="store" title={t("storeAdmin.plan.noRequests")} /> : <ul className="plain store-cases">{p.items.map((r) => <li key={r.id} className="stack-1">
      <div className="row wrap"><b>{r.store.name}</b><span className={`badge ${TONE[r.status]}`}>{t(`storeAdmin.plan.st.${r.status}`)}</span><span className="xs faint">{fmtDate(r.createdAt, locale)}</span></div>
      <p>{loc(r.plan.name)}, {term(r.months)}: <b>{formatMoney(r.amount, locale)}</b></p><p className="small">{t("storeAdmin.plan.reference")}: <bdi className="bold">{r.reference}</bdi>{r.user && <span className="muted"> ({r.user.displayName} <bdi dir="ltr">@{r.user.username}</bdi>)</span>}</p>{r.reply && <p className="small" dir="auto">{r.reply}</p>}
      <div className="row wrap"><button className="btn btn-ghost btn-sm" onClick={() => setOpen(r.store.id)}>{t("storeAdmin.openStore")}</button>{r.status === "pending" && <><button className="btn btn-primary btn-sm" disabled={busy} onClick={() => setSure(r)}>{t("storeAdmin.plan.approve")}</button><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => reject(r)}>{t("storeAdmin.plan.reject")}</button></>}</div></li>)}</ul>}</Async>
    <More p={p} />{el}
    {sure && <Modal title={t("storeAdmin.plan.approve")} onClose={() => setSure(null)}><div className="stack"><p>{t("storeAdmin.plan.sure", { amount: formatMoney(sure.amount, locale), ref: sure.reference })}</p><button className="btn btn-primary btn-block" disabled={busy} onClick={() => approve(sure)}>{t("storeAdmin.plan.arrived")}</button></div></Modal>}
    {edit && <PlanForm init={edit} onClose={(saved) => { setEdit(null); if (saved) plans.reload(); }} />}{open && <StoreDetail id={open} can={can} onClose={() => setOpen(null)} onChanged={p.reload} />}
  </>;
}
function PlanForm({ init, onClose }: { init: AdminPlan; onClose(saved: boolean): void }) {
  const { t } = useI18n(), toast = useToast(), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [f, setF] = useState({ ar: init.name.ar ?? "", en: init.name.en ?? "", fr: init.name.fr ?? "", price: init.price ? String(init.price.amount / 100) : "", days: String(init.days), maxProducts: String(init.maxProducts), maxMembers: String(init.maxMembers), active: init.active, ...(Object.fromEntries(PLAN_FEATURES.map((k) => [k, init[k]])) as Record<(typeof PLAN_FEATURES)[number], boolean>) });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); const price = f.price.trim() ? parseMoney(f.price, "DZD") : null;
    if (f.price.trim() && !price) return setError(t("storeAdmin.plan.badPrice"));
    const name = Object.fromEntries((["ar", "en", "fr"] as const).map((l) => [l, f[l].trim()]).filter(([, v]) => v)); if (!Object.keys(name).length) return setError(t("storeAdmin.nameRequired"));
    setBusy(true); setError(null);
    try { await call(E.adminUpdatePlan, { params: { id: init.id }, body: { name, maxProducts: Number(f.maxProducts), maxMembers: Number(f.maxMembers), coupons: f.coupons, onlinePay: f.onlinePay, carriers: f.carriers, stats: f.stats, ...(init.trial ? { days: Number(f.days) } : { price, active: f.active }) } }); toast(t("common.saved")); onClose(true); }
    catch (x) { setError(errorText(x, t)); setBusy(false); }
  };
  const num = (k: "days" | "maxProducts" | "maxMembers", max: number) => <Field label={t(`storeAdmin.plan.${k}`)}><input className="input" type="number" required min={1} max={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  return <Modal title={t("storeAdmin.plan.edit")} onClose={() => onClose(false)}><form className="stack" onSubmit={save}>
    {LANGS.map(([l, label]) => <Field key={l} label={`${t("storeAdmin.plan.name")} (${label})`}><input className="input" dir={l === "ar" ? "rtl" : "ltr"} maxLength={60} value={f[l]} onChange={(e) => setF({ ...f, [l]: e.target.value })} /></Field>)}
    {init.trial ? num("days", 366) : <Field label={t("storeAdmin.plan.priceMonth")} hint={t("storeAdmin.plan.priceHint")}><input className="input" dir="ltr" inputMode="decimal" maxLength={12} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>}
    {num("maxProducts", 1_000_000)}{num("maxMembers", 50)}
    {PLAN_FEATURES.map((k) => <label key={k} className="row between small"><span>{t(`storeAdmin.plan.f.${k}`)}</span><input type="checkbox" className="switch" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /></label>)}
    {!init.trial && <label className="row between small"><span>{t("storeAdmin.plan.active")}</span><input type="checkbox" className="switch" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /></label>}
    {error && <p className="field-error" role="alert">{error}</p>}<button className="btn btn-primary btn-block" disabled={busy}>{t("common.save")}</button></form></Modal>;
}
/** هدية أو تمديد بلا دفع، بسبب يُحفظ في السجل */
function Grant({ storeId, onDone }: { storeId: string; onDone(): void }) {
  const { t } = useI18n(), loc = useLocalized(), toast = useToast(), [f, setF] = useState({ planId: "", months: "1", reason: "" }), [busy, setBusy] = useState(false), [on, setOn] = useState(false);
  const d = useAsync(async () => ((await call(E.adminSettings, {})).settings.subscriptions ? (await call(E.adminPlans, {})).items.filter((p) => !p.trial) : []), []).data;
  if (!d?.length) return null;
  const save = async (e: React.FormEvent) => { e.preventDefault(); setBusy(true); try { await call(E.adminGrantPlan, { params: { storeId }, body: { planId: f.planId, months: Number(f.months) as 1 | 3 | 12, reason: f.reason.trim() } }); toast(t("common.saved")); setOn(false); onDone(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); } };
  return !on ? <div><button className="btn btn-ghost btn-sm" onClick={() => setOn(true)}>{t("storeAdmin.plan.grant")}</button></div> : <form className="stack" onSubmit={save}><b className="small">{t("storeAdmin.plan.grant")}</b>
    <div className="row wrap"><select className="input" style={{ width: "auto" }} aria-label={t("storeAdmin.plan.name")} required value={f.planId} onChange={(e) => setF({ ...f, planId: e.target.value })}><option value="">{t("storeAdmin.plan.name")}</option>{d.map((p) => <option key={p.id} value={p.id}>{loc(p.name)}</option>)}</select><select className="input" style={{ width: "auto" }} aria-label={t("storeAdmin.plan.term")} value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })}>{PLAN_MONTHS.map((m) => <option key={m} value={m}>{t(`storeAdmin.plan.m${m}`)}</option>)}</select></div>
    <Field label={t("common.reason")}><input className="input" required minLength={REASON_MIN} maxLength={500} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field><button className="btn btn-primary btn-sm" style={{ justifySelf: "start" }} disabled={busy}>{t("common.confirm")}</button></form>;
}

function Categories() {
  const { t, locale } = useI18n(), loc = useLocalized();
  const s = useAsync(() => call(E.adminCategories, {}), []);
  const [edit, setEdit] = useState<Category | "new" | null>(null);
  return <>
    <div className="row between" style={{ marginBottom: 16 }}><p className="small muted">{t("storeAdmin.categoriesHint")}</p><button className="btn btn-primary btn-sm" onClick={() => setEdit("new")}>{t("storeAdmin.newCategory")}</button></div>
    <Async s={s}>{({ items }) => items.length === 0 ? <Empty icon="store" title={t("storeAdmin.noCategories")} /> : (
      <div className="table-wrap"><table className="table"><thead><tr><th>{t("storeAdmin.name")}</th><th>{t("storeAdmin.parent")}</th><th>{t("admin.sortOrder")}</th><th>{t("common.status")}</th><th /></tr></thead>
        <tbody>{items.map((c) => { const up = items.find((x) => x.id === c.parentId); return <tr key={c.id}>
          <td><b>{loc(c.name)}</b> <bdi className="xs faint" dir="ltr">{c.slug}</bdi></td><td className="small">{up ? loc(up.name) : "—"}</td><td className="small">{fmtNum(c.sort, locale)}</td>
          <td><span className={`badge ${c.active ? "badge-success" : ""}`}>{t(c.active ? "storeAdmin.shown" : "storeAdmin.hidden")}</span></td>
          <td><button className="btn btn-ghost btn-sm" aria-label={`${t("common.edit")}: ${loc(c.name)}`} onClick={() => setEdit(c)}>{t("common.edit")}</button></td></tr>; })}</tbody></table></div>
    )}</Async>
    {edit && <CategoryForm init={edit === "new" ? null : edit} all={s.data?.items ?? []} onClose={(saved) => { setEdit(null); if (saved) s.reload(); }} />}
  </>;
}
const LANGS = [["ar", "العربية"], ["en", "English"], ["fr", "Français"]] as const;
function CategoryForm({ init, all, onClose }: { init: Category | null; all: Category[]; onClose(saved: boolean): void }) {
  const { t } = useI18n(), loc = useLocalized(), toast = useToast();
  const [f, setF] = useState({ slug: init?.slug ?? "", name: { ar: "", en: "", fr: "", ...init?.name }, parentId: init?.parentId ?? "", sort: String(init?.sort ?? 0), active: init?.active ?? true });
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const name = Object.fromEntries(Object.entries(f.name).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!Object.keys(name).length) return setError(t("storeAdmin.nameRequired"));
    setBusy(true); setError(null);
    try {
      if (init) await call(E.adminUpdateCategory, { params: { id: init.id }, body: { name, sort: Number(f.sort), active: f.active } });
      else await call(E.adminCreateCategory, { body: { slug: f.slug, name, sort: Number(f.sort), parentId: f.parentId || null } });
      toast(t("common.saved")); onClose(true);
    } catch (x) { setError(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t(init ? "storeAdmin.editCategory" : "storeAdmin.newCategory")} onClose={() => onClose(false)}>
      <form className="stack" onSubmit={save}>
        {LANGS.map(([l, label]) => <Field key={l} label={`${t("storeAdmin.name")} (${label})`}><input className="input" dir={l === "ar" ? "rtl" : "ltr"} maxLength={80} value={f.name[l]} onChange={(e) => setF({ ...f, name: { ...f.name, [l]: e.target.value } })} /></Field>)}
        {!init && <>
          <Field label={t("storeAdmin.slug")} hint={t("storeAdmin.slugHint")}><input className="input" dir="ltr" required minLength={3} maxLength={48} pattern="[a-z0-9]+(-[a-z0-9]+)*" value={f.slug} onChange={(e) => setF({ ...f, slug: e.target.value.toLowerCase() })} /></Field>
          <Field label={t("storeAdmin.parent")}><select className="input" value={f.parentId} onChange={(e) => setF({ ...f, parentId: e.target.value })}><option value="">{t("storeAdmin.noParent")}</option>{all.filter((c) => !c.parentId).map((c) => <option key={c.id} value={c.id}>{loc(c.name)}</option>)}</select></Field>
        </>}
        <Field label={t("admin.sortOrder")} hint={t("storeAdmin.sortHint")}><input className="input" type="number" required min={0} max={10000} value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} /></Field>
        {init && <label className="row between small"><span>{t("storeAdmin.showCategory")}</span><input type="checkbox" className="switch" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /></label>}
        {error && <p className="field-error" role="alert">{error}</p>}
        <button className="btn btn-primary btn-block" disabled={busy}>{t("common.save")}</button>
      </form>
    </Modal>
  );
}

const LIMITS = [["maxStoresPerOwner", 0, 100], ["maxProductsPerStore", 0, 1_000_000], ["maxVariantsPerProduct", 1, 200], ["maxImagesPerProduct", 0, 30]] as const;
function Settings() {
  const { t } = useI18n(), toast = useToast();
  const s = useAsync(() => call(E.adminSettings, {}), []);
  const [f, setF] = useState<(Record<(typeof LIMITS)[number][0], string> & Pick<StoreSettings, "openRegistration" | "marketplaceRequiresReview">) | null>(null), [busy, setBusy] = useState(false);
  const from = (x: StoreSettings) => ({ ...x, ...(Object.fromEntries(LIMITS.map(([k]) => [k, String(x[k])])) as Record<(typeof LIMITS)[number][0], string>) });
  useEffect(() => { if (s.data) setF(from(s.data.settings)); }, [s.data]);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!f || !s.data) return;
    const all: StoreSettings = { ...s.data.settings, openRegistration: f.openRegistration, marketplaceRequiresReview: f.marketplaceRequiresReview, ...(Object.fromEntries(LIMITS.map(([k]) => [k, Number(f[k])])) as Pick<StoreSettings, (typeof LIMITS)[number][0]>) };
    // نرسل ما تغيّر فقط حتى لا نلغي تعديل مدير آخر
    const body = Object.fromEntries(Object.entries(all).filter(([k, v]) => s.data!.settings[k as keyof StoreSettings] !== v)) as Partial<StoreSettings>;
    setBusy(true);
    try { s.setData(await call(E.adminUpdateSettings, { body })); toast(t("common.saved")); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return <Async s={s}>{() => !f ? <Loading /> : (
    <form className="stack" style={{ maxWidth: 560 }} onSubmit={save}>
      {(["openRegistration", "marketplaceRequiresReview"] as const).map((k) => <label key={k} className="row between"><span><b className="small">{t(`storeAdmin.set.${k}`)}</b><span className="field-hint" style={{ display: "block" }}>{t(`storeAdmin.set.${k}Hint`)}</span></span><input type="checkbox" className="switch" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /></label>)}
      {LIMITS.map(([k, min, max]) => <Field key={k} label={t(`storeAdmin.set.${k}`)}><input className="input" type="number" required min={min} max={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>)}
      <p className="field-hint">{t("storeAdmin.set.limitsHint")}</p>
      <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy}>{t("common.save")}</button>
    </form>
  )}</Async>;
}
