import crypto from "node:crypto";
import type { CarrierId, RateKind } from "@whsto/store-api";
import { communeOf, wilayaOf } from "@whsto/store-api/dz";
import { config } from "../config.js";
import { normalize } from "./lib.js";

/**
 * الاتصال بمزودي الدفع والتوصيل بحساب البائع نفسه. لا قاعدة بيانات هنا، ولا يُسجَّل مفتاح ولا رد كامل.
 * - offline: لم يصل الطلب المهم أصلاً.
 * - refused: رد المزود بالرفض، فلم يحدث شيء. auth: المفتاح مرفوض. unknown: انقطع الاتصال فلا نعرف ما حدث
 */
export class ProviderError extends Error {
  constructor(public kind: "refused" | "auth" | "unknown" | "offline", message = "") { super(message.replace(/\s+/g, " ").slice(0, 200)); }
}
type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");

async function send(url: string, o: { method?: string; headers: Record<string, string>; body?: unknown }): Promise<unknown> {
  let res: Response, text: string;
  try {
    res = await fetch(url, { method: o.method ?? "GET", headers: { accept: "application/json", ...(o.body ? { "content-type": "application/json" } : {}), ...o.headers }, body: o.body ? JSON.stringify(o.body) : undefined, redirect: "error", signal: AbortSignal.timeout(15_000) });
    text = await res.text();
  } catch { throw new ProviderError("unknown"); }
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new ProviderError(res.status === 401 || res.status === 403 ? "auth" : res.status >= 400 && res.status < 500 ? "refused" : "unknown"); }
  if (res.status === 401 || res.status === 403) throw new ProviderError("auth");
  if (res.status >= 500 || res.status === 408) throw new ProviderError("unknown");
  if (!res.ok) throw new ProviderError("refused", str(obj(obj(data).error).message) || str(obj(data).message));
  return data;
}

// ── Chargily Pay v2 (CIB والذهبية). المبلغ بالدينار الصحيح، لا بالسنتيم ──
export type Checkout = { id: string; status: "pending" | "paid" | "failed"; url: string | null; amount: number; currency: string; live: boolean; orderId: string | null };
const CHARGILY_KEY = /^(test|live)_sk_[A-Za-z0-9]+$/;
export const chargilyMode = (key: string) => { const m = CHARGILY_KEY.exec(key); return m ? (m[1] === "live" ? "live" as const : "test" as const) : null; };
const chargily = (key: string, path: string, body?: unknown, method = body ? "POST" : "GET") =>
  send(`${config.CHARGILY_BASE}${chargilyMode(key) === "live" ? "" : "/test"}/api/v2/${path}`, { method, body, headers: { authorization: `Bearer ${key}` } });
const checkoutOf = (v: unknown): Checkout => {
  const c = obj(v), s = str(c.status), url = str(c.checkout_url);
  if (!str(c.id) || typeof c.amount !== "number") throw new ProviderError("unknown");
  // حالة لا نعرفها تبقى معلقة: لا تُعدّ دفعاً ولا فشلاً
  return { id: str(c.id), status: s === "paid" ? "paid" : s === "failed" || s === "canceled" || s === "expired" ? "failed" : "pending", url: /^https:\/\//.test(url) || !config.CHARGILY_BASE.startsWith("https:") ? url || null : null, amount: c.amount, currency: str(c.currency).toUpperCase(), live: c.livemode === true, orderId: str(obj(c.metadata).order_id) || null };
};
export const Chargily = {
  /** يتحقق من المفتاح ويؤكد وضعه */
  async check(key: string) { const live = obj(await chargily(key, "balance")).livemode === true; if (live !== (chargilyMode(key) === "live")) throw new ProviderError("auth"); return live; },
  create: async (key: string, x: { amount: number; orderId: string; number: string; back: string; webhook: string; locale: string }) =>
    checkoutOf(await chargily(key, "checkouts", { amount: x.amount, currency: "dzd", success_url: x.back, failure_url: x.back, webhook_endpoint: x.webhook, description: x.number, locale: x.locale, metadata: { order_id: x.orderId } })),
  get: async (key: string, id: string) => checkoutOf(await chargily(key, `checkouts/${encodeURIComponent(id)}`)),
  expire: async (key: string, id: string) => checkoutOf(await chargily(key, `checkouts/${encodeURIComponent(id)}/expire`, undefined, "POST")),
  signed(key: string, raw: Buffer, signature: unknown) {
    const want = Buffer.from(crypto.createHmac("sha256", key).update(raw).digest("hex")), got = Buffer.from(typeof signature === "string" ? signature : "");
    return want.length === got.length && crypto.timingSafeEqual(want, got);
  },
};

// ── شركات التوصيل ──
export type Cred = { key: string; id: string };
export type ParcelInput = {
  number: string; from: number; to: { recipient: string; phone: string; line: string; commune: number }; kind: RateKind; /** رقم مكتب الشركة عند الاستلام منه */ office?: string;
  /** ما يقبضه السائق، بالدينار. صفر لطلب مدفوع */ collect: number; /** قيمة البضاعة */ value: number; products: string; weightKg: number; note: string;
};
type Office = { id: string; name: string };
type Carrier = {
  name: string; check(c: Cred): Promise<void>; create(c: Cred, p: ParcelInput): Promise<{ tracking: string; label: string | null }>; state(c: Cred, tracking: string): Promise<string | null>;
  /** مكاتب الشركة في ولاية. غائبة: تختار الشركة المكتب بنفسها */ offices?(c: Cred, wilaya: number): Promise<Office[]>; track(tracking: string): string | null;
};
/** 0555000111: الصيغة المحلية التي تكتبها الشركات */
const localPhone = (p: string) => p.replace(/^\+213/, "0");
const list = (v: unknown) => (Array.isArray(v) ? v : Array.isArray(obj(v).data) ? (obj(v).data as unknown[]) : []).map(obj);
const https = (v: unknown) => (/^https:\/\/\S+$/.test(str(v)) ? str(v).slice(0, 500) : null);
const plainName = (s: string) => normalize(s).replace(/[^a-z0-9ء-ي]+/g, "");

const yal = (c: Cred, path: string, body?: unknown) => send(`${config.YALIDINE_BASE}/v1/${path}`, { method: body ? "POST" : "GET", body, headers: { "X-API-ID": c.id, "X-API-TOKEN": c.key } });
const zr = (c: Cred, path: string, body?: unknown) => send(`${config.ZREXPRESS_BASE}/${path}`, { method: body ? "POST" : "GET", body, headers: { token: c.key, key: c.id } });
export const CARRIER: Record<CarrierId, Carrier> = {
  yalidine: {
    name: "Yalidine",
    track: (n) => `https://yalidine.com/suivre-un-colis/?tracking=${encodeURIComponent(n)}`,
    async check(c) { if (!list(await yal(c, "wilayas/")).length) throw new ProviderError("auth"); },
    async offices(c, wilaya) { return list(await yal(c, `centers/?wilaya_id=${wilaya}&page_size=1000`)).map((x) => ({ id: str(x.center_id), name: [str(x.name), str(x.commune_name)].filter(Boolean).join(" - ") })).filter((x) => x.id); },
    async create(c, p) {
      const to = communeOf(p.to.commune)!, w = wilayaOf(to.wilaya)!, desk = p.kind === "desk";
      // أسماء البلديات كما تكتبها الشركة: اسم لا تعرفه يرفض الطرد، فنطابقه قبل الإرسال
      const theirs = list(await yal(c, `communes/?wilaya_id=${w.code}&page_size=1000`).catch((e: ProviderError) => { throw e.kind === "unknown" ? new ProviderError("offline") : e; })), hit = theirs.find((x) => plainName(str(x.name)) === plainName(to.fr));
      if (!hit) throw new ProviderError("refused", `commune: ${to.fr}`);
      const [first, ...rest] = p.to.recipient.trim().split(/\s+/);
      const r = obj(obj(await yal(c, "parcels/", [{
        order_id: p.number, from_wilaya_name: wilayaOf(p.from)!.fr, firstname: first, familyname: rest.join(" ") || first, contact_phone: localPhone(p.to.phone), address: p.to.line,
        to_commune_name: str(hit.name), to_wilaya_name: str(hit.wilaya_name) || w.fr, product_list: p.products, price: p.collect, do_insurance: false, declared_value: p.value, length: 0, width: 0, height: 0, weight: p.weightKg,
        // ثمن التوصيل محسوب في الطلب أصلاً، فلا تضيفه الشركة على الزبون
        freeshipping: true, is_stopdesk: desk, ...(desk ? { stopdesk_id: Number(p.office) } : {}), has_exchange: false,
      }]))[p.number]);
      if (r.success !== true) throw new ProviderError(r.success === false ? "refused" : "unknown", str(r.message));
      if (!str(r.tracking)) throw new ProviderError("unknown");
      return { tracking: str(r.tracking).slice(0, 80), label: https(r.label) };
    },
    async state(c, n) { return str(list(await yal(c, `parcels/${encodeURIComponent(n)}`))[0]?.last_status).slice(0, 120) || null; },
  },
  zrexpress: {
    name: "ZR Express", track: () => null,
    async check(c) { if (!/activ/i.test(str(obj(await zr(c, "token")).Statut))) throw new ProviderError("auth"); },
    async create(c, p) {
      const to = communeOf(p.to.commune)!, r = await zr(c, "add_colis", { Colis: [{
        Tracking: p.number, TypeLivraison: p.kind === "desk" ? "1" : "0", TypeColis: "0", Confrimee: "", Client: p.to.recipient, MobileA: localPhone(p.to.phone), MobileB: "", Adresse: p.to.line,
        IDWilaya: String(to.wilaya), Commune: to.fr, Total: String(p.collect), Note: p.note, TProduit: p.products, id_Externe: p.number, Source: "",
      }] });
      const x = list(obj(r).Colis)[0] ?? {}, m = str(x.MessageRetour);
      if (m !== "Good") throw new ProviderError(m ? "refused" : "unknown", m);
      return { tracking: str(x.Tracking) || p.number, label: null };
    },
    async state(c, n) { return str(list(obj(await zr(c, "lire", { Colis: [{ Tracking: n }] })).Colis)[0]?.Situation).slice(0, 120) || null; },
  },
};
