import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { endpoints as E } from "@whsto/store-api";
import { store } from "./api";
import { useAuth } from "./auth";

/** عدد أصناف السلة في الرأس. السلة نفسها في الخادم، فتتبع الحساب بين الموقع والتطبيق */
const C = createContext<{ count: number; setCount(n: number): void }>(null!);
export const useCart = () => useContext(C);
export function CartProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth(), [count, setCount] = useState(0);
  useEffect(() => {
    let on = true; setCount(0);
    if (me) store.call(E.cart, {}).then((r) => on && setCount(r.cart.count), () => {});
    return () => { on = false; };
  }, [me?.id]);
  return <C.Provider value={useMemo(() => ({ count, setCount }), [count])}>{children}</C.Provider>;
}
