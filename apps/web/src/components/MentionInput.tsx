import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { Avatar } from "./ui";

type U = { id: string; username: string; displayName: string; avatarUrl: string | null };
/**
 * حقل نص بإشارات @: اقتراحات الأشخاص (الأصدقاء والمتابَعون أولاً) مع الصورة والاسم،
 * بالأسهم وEnter أو بالنقر، والاختيار يُدرج @اسم_المستخدم في موضع المؤشر.
 */
export function MentionInput({ value, onChange, onSubmit, placeholder, autoFocus, ariaLabel, maxLength = 2000, testId }: { value: string; onChange: (v: string) => void; onSubmit?: () => void; placeholder?: string; autoFocus?: boolean; ariaLabel?: string; maxLength?: number; testId?: string }) {
  const { t } = useI18n();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [q, setQ] = useState<string | null>(null);
  const [items, setItems] = useState<U[] | null>(null);
  const [active, setActive] = useState(0);
  const detect = (v: string, pos: number) => { const m = /(^|[\s(])@([a-zA-Z0-9_.]{1,32})$/.exec(v.slice(0, pos)); setQ(m ? m[2] : null); setActive(0); };
  useEffect(() => {
    if (!q) { setItems(null); return; }
    let live = true;
    const tm = setTimeout(() => { api<{ items: U[] }>("/mentions/search", { query: { q } }).then((r) => { if (live) setItems(r.items); }, () => {}); }, 200);
    return () => { live = false; clearTimeout(tm); };
  }, [q]);
  const pick = (u: U) => {
    const el = ref.current; const pos = el?.selectionStart ?? value.length;
    const before = value.slice(0, pos).replace(/@([a-zA-Z0-9_.]{1,32})$/, `@${u.username} `);
    const next = before + value.slice(pos).replace(/^\S*/, "");
    onChange(next); setQ(null);
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(before.length, before.length); });
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (q && items?.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % items.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + items.length) % items.length); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(items[active]); return; }
      if (e.key === "Escape") { setQ(null); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && onSubmit) { e.preventDefault(); onSubmit(); }
  };
  return (
    <div className="mention-wrap">
      {q && items && (
        <div className="mention-suggest card" role="listbox" aria-label={t("cm.mentionSearch")} data-testid="mention-suggest">
          {items.length === 0 ? <div className="muted small" style={{ padding: 8 }}>{t("cm.noMatches")}</div> : items.map((u, i) => (
            <button key={u.id} type="button" role="option" aria-selected={i === active} className={`mention-opt${i === active ? " on" : ""}`} data-testid="mention-option"
              onMouseDown={(e) => { e.preventDefault(); pick(u); }}>
              <Avatar src={u.avatarUrl} name={u.displayName} size={28} userId={u.id} open={false} />
              <span className="stack-0" style={{ minWidth: 0 }}><b className="ellipsis">{u.displayName}</b><span className="muted small">@{u.username}</span></span>
            </button>
          ))}
        </div>
      )}
      <textarea ref={ref} className="input" rows={1} dir="auto" value={value} maxLength={maxLength} placeholder={placeholder} autoFocus={autoFocus} aria-label={ariaLabel ?? placeholder} data-testid={testId}
        onChange={(e) => { onChange(e.target.value); detect(e.target.value, e.target.selectionStart); }}
        onSelect={(e) => detect(e.currentTarget.value, e.currentTarget.selectionStart)}
        onKeyDown={onKey} style={{ resize: "none", minHeight: 42, maxHeight: 140 }} />
    </div>
  );
}
