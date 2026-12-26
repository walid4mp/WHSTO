import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Place } from "@whsto/store-shared";

const K = "whsto.store.place";
const saved = (): Place | null => { try { const p = JSON.parse(localStorage.getItem(K) ?? "null"); return p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.commune && p.ar && p.fr ? p : null; } catch { return null; } };
const C = createContext<{ place: Place | null; setPlace(p: Place | null): void }>(null!);
/** مكان الزبون: على جهازه فقط */
export const usePlace = () => useContext(C);

type Dz = typeof import("@whsto/store-shared/place");
let dz: Dz | undefined;
/** قائمة البلديات (35KB) تُحمَّل عند أول حاجة إليها */
export const loadDz = async () => (dz ??= await import("@whsto/store-shared/place"));
export function useDz() {
  const [d, set] = useState(dz);
  useEffect(() => { let on = true; if (!d) loadDz().then((x) => on && set(x), () => {}); return () => { on = false; }; }, []);
  return d;
}
export const locate = () => new Promise<{ lat: number; lng: number }>((ok, no) => {
  if (!navigator.geolocation) return no("geo_failed");
  navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), (e) => no(e.code === 1 ? "geo_denied" : "geo_failed"), { enableHighAccuracy: true, timeout: 12_000, maximumAge: 60_000 });
});
/** المكان الحالي مع أقرب بلدية */
export async function locatePlace(): Promise<Place> {
  const [at, d] = await Promise.all([locate(), loadDz()]), c = d.nearestCommune(at);
  if (!c) throw "geo_outside";
  return { commune: c.code, wilaya: c.wilaya, ar: c.ar, fr: c.fr, ...at };
}
export function PlaceProvider({ children }: { children: ReactNode }) {
  const [place, set] = useState(saved);
  const v = useMemo(() => ({ place, setPlace(p: Place | null) { try { if (p) localStorage.setItem(K, JSON.stringify(p)); else localStorage.removeItem(K); } catch { /* */ } set(p); } }), [place]);
  // من سمح بالموقع سابقاً يُعرف مكانه تلقائياً. ومن لم يسمح لا يفاجئه سؤال المتصفح قبل أن يطلبه
  useEffect(() => { if (!place) navigator.permissions?.query({ name: "geolocation" }).then((r) => { if (r.state === "granted") locatePlace().then(v.setPlace, () => {}); }, () => {}); }, []);
  return <C.Provider value={v}>{children}</C.Provider>;
}
