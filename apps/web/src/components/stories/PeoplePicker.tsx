import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { Avatar, Sheet, Spinner, Verified, useAsync } from "../ui";
import { Icon } from "../Icon";

export type UserLite = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}

/** بطاقات من اختيروا سابقاً (معرّفات فقط في القصة المحفوظة) */
export function useUsersByIds(ids: string[]) {
  const key = [...ids].sort().join(",");
  return useAsync(() => (key ? api<{ items: UserLite[] }>("/users-by-ids", { query: { ids: key } }) : Promise.resolve({ items: [] as UserLite[] })), [key]);
}

/**
 * اختيار أشخاص بالبحث: لجمهور «أشخاص محددون» و«إخفاء القصة عن» والإشارة.
 * single: اختيار شخص واحد ثم الإغلاق.
 */
export function PeoplePicker({ title, initial, single, onDone, onClose }: { title: string; initial: string[]; single?: boolean; onDone: (users: UserLite[]) => void; onClose: () => void }) {
  const { t } = useI18n();
  const known = useUsersByIds(initial);
  const [sel, setSel] = useState<UserLite[] | null>(initial.length ? null : []);
  useEffect(() => { if (sel === null && known.data) setSel(known.data.items); }, [known.data, sel]);
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 300);
  const found = useAsync(() => (dq.length >= 1 ? api<{ items: UserLite[] }>("/search/users", { query: { q: dq } }) : Promise.resolve({ items: [] as UserLite[] })), [dq]);
  const list = sel ?? [];
  const has = (id: string) => list.some((u) => u.id === id);
  const toggle = (u: UserLite) => {
    if (single) { onDone([u]); onClose(); return; }
    setSel(has(u.id) ? list.filter((x) => x.id !== u.id) : [...list, u]);
  };
  const footer = single ? undefined : (
    <button className="btn btn-primary btn-block" onClick={() => { onDone(list); onClose(); }} data-testid="people-done"><Icon name="check" size={18} />{t("common.done")} · {t("stories.peopleCount", { n: list.length })}</button>
  );
  const row = (u: UserLite) => (
    <button key={u.id} type="button" role={single ? "option" : "checkbox"} aria-checked={single ? undefined : has(u.id)} className={`share-row${has(u.id) ? " on" : ""}`} onClick={() => toggle(u)}>
      <Avatar src={u.avatarUrl} name={u.displayName} size={40} userId={u.id} open={false} />
      <span className="grow" style={{ minWidth: 0 }}>
        <span className="row bold" style={{ gap: 4 }}><span className="ellipsis">{u.displayName}</span><Verified type={u.verifiedType} /></span>
        <span className="faint xs ellipsis" style={{ display: "block" }}><bdi>@{u.username}</bdi></span>
      </span>
      {!single && <span className="share-check" aria-hidden="true">{has(u.id) && <Icon name="check" size={16} />}</span>}
    </button>
  );
  const results = (found.data?.items ?? []).filter((u) => !has(u.id));
  return (
    <Sheet title={title} onClose={onClose} footer={footer} className="share-sheet">
      <div className="share-search">
        <span className="share-search-ic"><Icon name="search" size={18} /></span>
        <input className="input" type="search" autoFocus placeholder={t("stories.searchPeople")} aria-label={t("stories.searchPeople")} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" data-testid="people-search" />
      </div>
      {sel === null ? <div className="state"><Spinner /></div> : (
        <div className="share-list">
          {list.length > 0 && !single && list.map(row)}
          {results.map(row)}
          {found.loading && dq && <div className="state" style={{ padding: 12 }}><Spinner /></div>}
          {!found.loading && dq && !results.length && <div className="muted small" style={{ textAlign: "center", padding: 16 }}>{t("explore.noResults")}</div>}
        </div>
      )}
    </Sheet>
  );
}
