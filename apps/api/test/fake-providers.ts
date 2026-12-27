import http from "node:http";
import { randomUUID } from "node:crypto";

/** مزودون وهميون بأشكال ردود Chargily Pay v2 وYalidine وProcolis كما نعرفها. لا اتصال بالإنترنت */
export const LIVE = "live_sk_abcdefgh1234", TEST = "test_sk_abcdefgh9876";
export type FakeCheckout = { id: string; status: string; amount: number; currency: string; livemode: boolean; checkout_url: string; metadata: Record<string, string>; webhook_endpoint: string; success_url: string };
export function fakeProviders(port: number) {
  const st = { checkouts: new Map<string, FakeCheckout>(), parcels: [] as Record<string, unknown>[], colis: [] as Record<string, unknown>[], /** مسار يفشل: انقطاع أو 500 */ down: null as RegExp | null, refuse: "", calls: [] as string[] };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => { raw += d; }).on("end", () => {
      const url = new URL(req.url!, "http://x"), p = url.pathname, body = raw ? JSON.parse(raw) : {}, out = (v: unknown, code = 200) => { res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(v)); };
      st.calls.push(`${req.method} ${p}`);
      if (st.down?.test(`${req.method} ${p}`)) return void req.socket.destroy();
      const m = /^(\/test)?\/api\/v2\/(.*)$/.exec(p);
      if (m) {
        const live = !m[1], path = m[2];
        if (req.headers.authorization !== `Bearer ${live ? LIVE : TEST}`) return out({ message: "Unauthenticated." }, 401);
        if (path === "balance") return out({ entity: "balance", livemode: live, wallets: [] });
        if (path === "checkouts") { const c: FakeCheckout = { id: `01${randomUUID().replace(/-/g, "")}`, status: "pending", amount: body.amount, currency: body.currency, livemode: live, checkout_url: "", metadata: body.metadata, webhook_endpoint: body.webhook_endpoint, success_url: body.success_url }; c.checkout_url = `http://127.0.0.1:${port}/pay/${c.id}`; st.checkouts.set(c.id, c); return out(c); }
        const c = st.checkouts.get(path.split("/")[1]);
        if (!c) return out({ message: "not found" }, 404);
        if (path.endsWith("/expire")) { if (c.status !== "pending") return out({ message: "not pending" }, 422); c.status = "expired"; }
        return out(c);
      }
      // صفحة دفع للاختبار اليدوي والآلي
      const pay = /^\/pay\/(\w+)(\/done)?$/.exec(p), pc = pay && st.checkouts.get(pay[1]);
      if (pc) { if (!pay[2]) return void res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Fake checkout ${pc.amount}</h1><a id="pay" href="/pay/${pc.id}/done">Pay</a>`); pc.status = "paid"; return void res.writeHead(302, { location: pc.success_url }).end(); }
      if (p.startsWith("/v1/")) {
        if (req.headers["x-api-token"] !== "yal-token-1" || req.headers["x-api-id"] !== "42") return out({ error: { message: "Invalid credentials" } }, 401);
        if (p === "/v1/wilayas/") return out({ data: [{ id: 31, name: "Oran" }] });
        if (p === "/v1/communes/") return out({ data: [{ id: 3101, name: "ORAN", wilaya_name: "Oran" }, { id: 3104, name: "Es Sénia", wilaya_name: "Oran" }] });
        if (p === "/v1/centers/") return out({ data: [{ center_id: 310101, name: "Agence Oran", commune_name: "Oran" }] });
        if (req.method === "POST") { const x = body[0]; if (st.refuse) return out({ [x.order_id]: { success: false, message: st.refuse } }); st.parcels.push(x); return out({ [x.order_id]: { success: true, order_id: x.order_id, tracking: `yal-${st.parcels.length}`, label: "https://example.com/label.pdf", message: "" } }); }
        return out({ data: [{ tracking: p.split("/")[3], last_status: "En préparation" }] });
      }
      if (req.headers.token !== "zr-token-1" || req.headers.key !== "zr-key") return out({ Statut: "Refus" });
      if (p === "/token") return out({ Statut: "Accès activé" });
      if (p === "/add_colis") { st.colis.push(body.Colis[0]); return out({ Colis: [{ ...body.Colis[0], MessageRetour: st.refuse || "Good" }] }); }
      return out({ Colis: [{ Situation: "En livraison" }] });
    });
  });
  return { st, start: () => new Promise<void>((r) => server.listen(port, "127.0.0.1", r)), stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
