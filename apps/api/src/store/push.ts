import { eq, inArray } from "drizzle-orm";
import type { Message } from "firebase-admin/messaging";
import { messaging } from "../lib/firebase.js";
import { withSystem } from "./context.js";
import * as T from "./schema.js";

/**
 * إشعارات الهاتف لتطبيق المتجر، بحساب Firebase نفسه الذي يستعمله WHSTO SOCIAL، إلى أجهزة سجّلها تطبيق المتجر وحده.
 * بلا حساب خدمة: لا يُرسل شيء، والإشعارات داخل التطبيق تعمل كما هي. لا يحمل النص اسم زبون ولا عنوانه ولا نص رسالة.
 */
type L = readonly [ar: string, en: string, fr: string];
const TEXT: Record<string, L> = {
  order_new: ["طلب جديد {number}", "New order {number}", "Nouvelle commande {number}"],
  order_paid: ["دُفع الطلب {number}، جهّزه الآن", "Order {number} is paid. Time to prepare it", "Commande {number} payée, à préparer"],
  order_cancelled: ["ألغى الزبون الطلب {number}", "The customer cancelled order {number}", "Le client a annulé la commande {number}"],
  order_received: ["أكد الزبون استلام الطلب {number}", "The customer received order {number}", "Le client a reçu la commande {number}"],
  refund_due: ["الطلب {number} يحتاج رد المبلغ", "Order {number} needs a refund", "Commande {number} à rembourser"],
  order_update_confirmed: ["أكد «{storeName}» طلبك {number}", "{storeName} confirmed your order {number}", "{storeName} a confirmé votre commande {number}"],
  order_update_shipped: ["طلبك {number} في الطريق إليك", "Your order {number} is on its way", "Votre commande {number} est en route"],
  order_update_delivered: ["وصل طلبك {number}. ما رأيك فيه؟", "Order {number} was delivered. How was it?", "Commande {number} livrée. Votre avis ?"],
  order_update_cancelled: ["أُلغي طلبك {number}", "Your order {number} was cancelled", "Votre commande {number} a été annulée"],
  order_update_returned: ["سُجّل إرجاع طلبك {number}", "Order {number} was returned", "Commande {number} retournée"],
  order_update_paid_online: ["وصل دفعك للطلب {number}", "We got your payment for order {number}", "Paiement reçu pour la commande {number}"],
  order_update_refunded: ["رُدّ ثمن طلبك {number}", "Order {number} was refunded", "Commande {number} remboursée"],
  order_update_unpaid: ["أُلغي طلبك {number} لأنه لم يُدفع", "Order {number} was cancelled because it wasn't paid", "Commande {number} annulée, faute de paiement"],
  chat_new: ["رسالة جديدة من زبون", "New message from a customer", "Nouveau message d'un client"],
  chat_reply: ["ردّ «{storeName}» على رسالتك", "{storeName} replied to you", "{storeName} vous a répondu"],
  review_new: ["تقييم جديد لمتجرك", "Your store has a new review", "Nouvel avis sur votre boutique"],
  review_reply: ["ردّ «{storeName}» على تقييمك", "{storeName} replied to your review", "{storeName} a répondu à votre avis"],
  store_invite: ["دعوة للانضمام إلى «{storeName}»", "You're invited to join {storeName}", "Invitation à rejoindre {storeName}"],
  marketplace: ["قرار جديد بشأن ظهور متجرك في السوق", "There's a decision on your store's market listing", "Décision sur votre présence au marché"],
  moderation: ["تحديث من إدارة WHSTO عن متجرك", "WHSTO has an update about your store", "WHSTO a mis à jour votre boutique"],
  case_report: ["رد من إدارة WHSTO على بلاغك", "WHSTO answered your report", "WHSTO a répondu à votre signalement"],
  case_appeal: ["رد من إدارة WHSTO على اعتراضك", "WHSTO answered your appeal", "WHSTO a répondu à votre recours"],
  review_hidden: ["أخفت إدارة WHSTO أحد تقييماتك", "WHSTO hid one of your reviews", "WHSTO a masqué un de vos avis"],
  member_joined: ["انضم عضو جديد إلى متجرك", "A new member joined your store", "Un nouveau membre a rejoint votre boutique"],
  role_changed: ["تغيّر دورك في «{storeName}»", "Your role at {storeName} changed", "Votre rôle chez {storeName} a changé"],
  pay_ask: ["أكمل دفع طلبك {number} قبل أن يُلغى", "Finish paying for order {number} before it's cancelled", "Terminez le paiement de {number} avant son annulation"],
  order_ask: ["هل وصلك طلبك {number}؟", "Did your order {number} arrive?", "Avez-vous reçu votre commande {number} ?"],
  rate_ask: ["قيّم «{storeName}» وما اشتريته منه", "Rate {storeName} and what you bought", "Notez {storeName} et vos achats"],
  order_waiting: ["الطلب {number} ينتظر تأكيدك", "Order {number} is waiting for you to confirm", "La commande {number} attend votre confirmation"],
  order_to_ship: ["الطلب {number} مؤكد ولم يُشحن بعد", "Order {number} is confirmed but not shipped yet", "Commande {number} confirmée, pas encore expédiée"],
  stock_low: ["بقي {left} فقط من «{title}»", "Only {left} left of {title}", "Plus que {left} de {title}"],
  stock_out: ["نفد «{title}» من مخزونك", "{title} is out of stock", "{title} est en rupture de stock"],
  fav_price: ["انخفض سعر «{title}» في مفضلتك", "{title} from your favourites is cheaper now", "{title}, dans vos favoris, a baissé de prix"],
  fav_stock: ["عاد «{title}» إلى التوفر", "{title} is back in stock", "{title} est de nouveau disponible"],
  cart_left: ["منتجاتك ما زالت في السلة", "Your items are still in your cart", "Vos articles sont toujours dans le panier"],
  plan_trial: ["بدأ الشهر المجاني لمتجرك «{storeName}»", "The free trial of {storeName} has started", "L'essai gratuit de {storeName} a commencé"],
  plan_soon: ["اشتراك «{storeName}» ينتهي قريباً", "The plan for {storeName} ends soon", "L'abonnement de {storeName} se termine bientôt"],
  plan_ended: ["انتهى اشتراك «{storeName}» واختفى عن الزبائن", "The plan for {storeName} ended and customers can't see it", "L'abonnement de {storeName} est terminé, la boutique est masquée"],
  plan_active: ["اشتراك «{storeName}» يعمل الآن", "The plan for {storeName} is active", "L'abonnement de {storeName} est actif"],
  plan_rejected: ["لم يُقبل طلب اشتراك «{storeName}»", "The plan request for {storeName} was turned down", "La demande d'abonnement de {storeName} est refusée"],
  admin_store: ["متجر ينتظر موافقتك: «{storeName}»", "A store is waiting for approval: {storeName}", "Boutique en attente d'approbation : {storeName}"],
  admin_case: ["بلاغ أو اعتراض جديد عن «{storeName}»", "New report or appeal about {storeName}", "Nouveau signalement ou recours sur {storeName}"],
  admin_plan: ["طلب اشتراك جديد من «{storeName}»", "New plan request from {storeName}", "Nouvelle demande d'abonnement de {storeName}"],
  product_moderation: ["تحديث من إدارة WHSTO عن أحد منتجاتك", "WHSTO has an update about one of your products", "WHSTO a mis à jour un de vos produits"],
};
export type Notice = { storeId: string; type: string; data?: Record<string, unknown> };
/** null: نوع لا يستحق إيقاظ الهاتف */
export function pushText(n: Notice, locale: string): string | null {
  const d = n.data ?? {}, t = TEXT[n.type === "order_update" ? `order_update_${String(d.status)}` : n.type];
  return t ? t[locale === "en" ? 1 : locale === "fr" ? 2 : 0].replace(/\{(\w+)\}/g, (_, k: string) => { const v = d[k] ?? "", o = v as Record<string, string>; return typeof v === "object" ? o[locale] || o.ar || o.en || o.fr || "" : String(v); }) : null;
}
export function buildMessage(token: string, n: Notice, body: string): Message {
  const d = n.data ?? {}, about = String(d.orderId ?? d.chatId ?? d.productId ?? n.storeId);
  return {
    token, notification: { title: "WHSTO STORE", body },
    // ما يكفي التطبيق ليفتح الشاشة المعنية
    data: { type: n.type, storeId: n.storeId, orderId: String(d.orderId ?? ""), chatId: String(d.chatId ?? ""), productId: String(d.productId ?? "") },
    android: { priority: "high", ttl: 2 * 86400_000, collapseKey: `${n.type}:${about}`.slice(0, 64), notification: { channelId: n.type.startsWith("chat") ? "messages" : "orders", color: "#5b34c4", sound: "default", visibility: "private", tag: `${n.type}:${about}` } },
  };
}
const DEAD = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
type Sender = { sendEach(m: Message[]): Promise<{ responses: Array<{ success: boolean; error?: { code?: string } }> }> };
export async function sendToPhone(userId: string, n: Notice, sender: Sender | null = messaging()): Promise<number> {
  if (!sender) return 0;
  const rows = await withSystem(({ tx }) => tx.select().from(T.pushTokens).where(eq(T.pushTokens.userId, userId)));
  const list = rows.flatMap((r) => { const body = pushText(n, r.locale); return body ? [buildMessage(r.token, n, body)] : []; });
  if (!list.length) return 0;
  const { responses } = await sender.sendEach(list), dead = responses.flatMap((r, i) => (!r.success && DEAD.has(r.error?.code ?? "") ? [rows[i].token] : []));
  for (const r of responses) if (!r.success && !DEAD.has(r.error?.code ?? "")) console.error(`[store push] ${n.type}: ${r.error?.code ?? "unknown"}`);
  if (dead.length) await withSystem(({ tx }) => tx.delete(T.pushTokens).where(inArray(T.pushTokens.token, dead)));
  return responses.filter((r) => r.success).length;
}
/** بعد حفظ العملية. فشله لا يؤثر عليها */
export const pushToPhone = (userId: string, n: Notice) => { void sendToPhone(userId, n).catch((e: Error) => console.error("[store push]", e.message)); };
