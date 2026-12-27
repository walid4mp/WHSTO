import { useEffect } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { can, endpoints as E, type MerchantStore } from "@whsto/store-api";
import { store } from "../../lib/api";
import { useT, type Lang } from "../../lib/i18n";
import { useAction, useLoad } from "../../lib/util";
import { SellerReviews } from "../../Reviews";
import { frontStyle } from "../../Shopfront";
import { ErrorNote, Load, useTitle, useToast } from "../../ui";
import Activity from "./Activity";
import { Appeal } from "./Appeal";
import SellerChats from "./Chats";
import Coupons from "./Coupons";
import Links from "./Links";
import Plan, { PlanNotice } from "./Plan";
import Stats from "./Stats";
import Orders, { SellerOrder } from "./Orders";
import ProductEditor from "./ProductEditor";
import Products from "./Products";
import Settings from "./Settings";
import Shipping from "./Shipping";
import { StoreLink } from "./StoreLink";
import Team from "./Team";

export type Panel = { s: MerchantStore; set(s: MerchantStore): void; /** لا يُعدَّل متجر موقوف أو مغلق */ locked: boolean; lang: Lang };
export default function Manage() {
  const storeId = useParams().storeId!, l = useLoad(storeId, () => store.call(E.merchantStore, { params: { storeId } }));
  return <Load of={l}>{(d) => <Inner key={d.store.id} s={d.store} set={(s) => l.set({ store: s })} />}</Load>;
}
function Inner({ s, set }: { s: MerchantStore; set(s: MerchantStore): void }) {
  const { t, lang } = useT(), toast = useToast(), nav = useNavigate(), locked = s.moderation === "suspended" || s.status === "closed", p: Panel = { s, set, locked, lang }; useTitle(s.name);
  const status = useAction(async (to: "active" | "paused") => { set((await store.call(E.setStoreStatus, { params: { storeId: s.id }, body: { status: to } })).store); toast(t(to === "active" ? "sell.published" : "sell.paused")); });
  const leave = useAction(async () => { if (!confirm(t("team.leave_ask", { store: s.name }))) return; await store.call(E.leaveStore, { params: { storeId: s.id } }); nav("/sell"); });
  return <div className="wrap manage" style={frontStyle(s)}>
    <header className="mhead"><h1>{s.name}</h1><span className={`tag ${s.status}`}>{t(`sell.status.${s.status}`)}</span>
      <div className="acts">{s.status === "active" && s.moderation !== "suspended" && !s.planLocked && <Link className="btn" to={`/s/${s.slug}`}>{t("sell.view")}</Link>}
        {!locked && can(s.role, "store.publish") && (s.status === "active" ? <button className="btn" disabled={status.busy} onClick={() => void status.run("paused")}>{t("sell.pause")}</button> : <button className="btn main" disabled={status.busy} onClick={() => void status.run("active")}>{t("sell.publish")}</button>)}
        {s.role !== "owner" && <button className="btn" disabled={leave.busy} onClick={() => void leave.run()}>{t("team.leave")}</button>}</div></header>
    <ErrorNote error={status.error ?? leave.error} />
    {!locked && !s.planLocked && <StoreLink s={s} live={s.status === "active"} />}
    {!locked && <PlanNotice s={s} />}
    {s.moderation !== "ok" && <p className="note bad">{t(`sell.${s.moderation}`, { reason: s.moderationReason ?? "" })}{can(s.role, "store.update") && <Appeal storeId={s.id} />}</p>}
    {s.status === "active" && !locked && can(s.role, "store.update") && <NoShipping id={s.id} />}
    <nav className="tabs"><NavLink to={`/sell/${s.id}/products`}>{t("sell.tab.products")}</NavLink>{can(s.role, "orders.read") && <NavLink to={`/sell/${s.id}/orders`}>{t("sell.tab.orders")}</NavLink>}{can(s.role, "orders.read") && <ChatTab id={s.id} />}<NavLink to={`/sell/${s.id}/reviews`}>{t("sell.tab.reviews")}</NavLink><NavLink to={`/sell/${s.id}/shipping`}>{t("sell.tab.shipping")}</NavLink>{can(s.role, "orders.read") && <NavLink to={`/sell/${s.id}/coupons`}>{t("sell.tab.coupons")}</NavLink>}{can(s.role, "orders.read") && <NavLink to={`/sell/${s.id}/stats`}>{t("sell.tab.stats")}</NavLink>}<NavLink to={`/sell/${s.id}/plan`}>{t("sell.tab.plan")}</NavLink>{can(s.role, "store.update") && <NavLink to={`/sell/${s.id}/links`}>{t("sell.tab.links")}</NavLink>}{can(s.role, "store.update") && <NavLink to={`/sell/${s.id}/settings`}>{t("sell.tab.settings")}</NavLink>}{can(s.role, "members.read") && <NavLink to={`/sell/${s.id}/team`}>{t("sell.tab.team")}</NavLink>}{can(s.role, "activity.read") && <NavLink to={`/sell/${s.id}/activity`}>{t("sell.tab.activity")}</NavLink>}</nav>
    <Routes>
      <Route index element={<Navigate to="products" replace />} />
      <Route path="products" element={<Products {...p} />} />
      <Route path="products/new" element={<ProductEditor key="new" {...p} />} />
      <Route path="products/:productId" element={<ProductEditor {...p} />} />
      <Route path="orders" element={<Orders {...p} />} /><Route path="orders/:orderId" element={<SellerOrder {...p} />} /><Route path="chats" element={<SellerChats {...p} />} /><Route path="chats/:chatId" element={<SellerChats {...p} />} /><Route path="reviews" element={<SellerReviews storeId={s.id} write={can(s.role, "orders.write")} />} /><Route path="shipping" element={<Shipping {...p} />} />
      <Route path="plan" element={<Plan {...p} />} /><Route path="stats" element={<Stats {...p} />} />
      <Route path="coupons" element={<Coupons {...p} />} /><Route path="links" element={<Links {...p} />} /><Route path="settings" element={<Settings {...p} />} /><Route path="team" element={<Team {...p} />} /><Route path="activity" element={<Activity {...p} />} />
      <Route path="*" element={<Navigate to={`/sell/${s.id}/products`} replace />} />
    </Routes>
  </div>;
}
function ChatTab({ id }: { id: string }) {
  const { t } = useT(), { pathname } = useLocation(), l = useLoad(`${id}${pathname}`, () => store.call(E.merchantChats, { params: { storeId: id }, query: { limit: 1 } }));
  useEffect(() => { const f = () => void l.reload(); window.addEventListener("store:chat-read", f); return () => window.removeEventListener("store:chat-read", f); }, [l.reload]);
  return <NavLink to={`/sell/${id}/chats`}>{t("sell.tab.chats")}{!!l.data?.unread && <i>{l.data.unread}</i>}</NavLink>;
}
/** متجر منشور بلا طريقة توصيل لا يستقبل طلبات، والبائع قد لا يلاحظ */
function NoShipping({ id }: { id: string }) {
  const { t } = useT(), { pathname } = useLocation(), l = useLoad(`${id}${pathname}`, () => store.call(E.shippingRates, { params: { storeId: id } }));
  return l.data && !l.data.items.some((r) => r.active) && !pathname.endsWith("/shipping") ? <p className="note">{t("ship.none_yet")} <Link to={`/sell/${id}/shipping`}>{t("ship.add")}</Link></p> : null;
}
