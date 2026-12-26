import type { Tx } from "../db/index.js";

/** خدمات أخرى تشترك في حساب WHSTO: تعترض على الحذف (check) أو تمحو بياناتها ضمن معاملته (erase) */
type Hook = { check(tx: Tx, userId: string): Promise<void>; erase(tx: Tx, userId: string): Promise<void> };
const hooks = new Map<string, Hook>();
export const onAccountDelete = (name: string, h: Hook) => { hooks.set(name, h); };
export async function checkAccountDelete(tx: Tx, userId: string) { for (const h of hooks.values()) await h.check(tx, userId); }
export async function eraseAccountData(tx: Tx, userId: string) { for (const h of hooks.values()) await h.erase(tx, userId); }
