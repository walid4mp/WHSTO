import * as Location from "expo-location";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Place } from "@whsto/store-shared";
import { nearestCommune } from "@whsto/store-shared/place";
import { kv } from "./storage";

const K = "whsto.store.place", C = createContext<{ place: Place | null; setPlace(p: Place | null): void }>(null!);
/** مكان الزبون: على هاتفه فقط */
export const usePlace = () => useContext(C);
/** موقع الهاتف مع أقرب بلدية. يطلب الإذن عند الحاجة، والتطبيق مفتوح فقط */
export async function locatePlace(): Promise<Place> {
  if (!(await Location.requestForegroundPermissionsAsync().catch(() => { throw "geo_failed"; })).granted) throw "geo_denied";
  const late = new Promise<null>((r) => setTimeout(() => r(null), 12_000));
  const at = await Promise.race([Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), late]).catch(() => null) ?? await Location.getLastKnownPositionAsync({ maxAge: 600_000 }).catch(() => null);
  if (!at) throw "geo_failed";
  const p = { lat: at.coords.latitude, lng: at.coords.longitude }, c = nearestCommune(p);
  if (!c) throw "geo_outside";
  return { commune: c.code, wilaya: c.wilaya, ar: c.ar, fr: c.fr, ...p };
}
export function PlaceProvider({ children }: { children: ReactNode }) {
  const [place, set] = useState<Place | null>(null);
  const v = useMemo(() => ({ place, setPlace(p: Place | null) { set(p); (p ? kv.set(K, JSON.stringify(p)) : kv.del(K)).catch(() => {}); } }), [place]);
  useEffect(() => { void (async () => {
    const p = JSON.parse((await kv.get(K)) ?? "null") as Place | null;
    if (p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.commune && p.ar && p.fr) return set(p);
    // من سمح سابقاً يُعرف مكانه تلقائياً، ومن لم يسمح لا يُسأل قبل أن يطلب
    if ((await Location.getForegroundPermissionsAsync()).granted) set(await locatePlace());
  })().catch(() => {}); }, []);
  return <C.Provider value={v}>{children}</C.Provider>;
}
