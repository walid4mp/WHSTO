/**
 * «حول الحساب» وزوار الملف الشخصي.
 * التاريخ والبلد يأتيان من الخادم كما سُجّلا عند الإنشاء؛ البلد المخفي لا يصل أصلاً لغير صاحبه.
 */
import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { fmtDay, timeAgo } from "../lib/format";
import { useCountries } from "./Identity";
import { Async, Avatar, Empty, Modal, Spinner, UserLine, Verified, useAsync } from "./ui";
import { Icon } from "./Icon";

type About = { username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; createdAt: string; signupCountry: string | null; countryHidden: boolean; own: boolean };

export function AboutAccount({ username, onClose }: { username: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ about: About }>(`/users/${encodeURIComponent(username)}/about`).then((r) => r.about), [username]);
  const countries = useCountries();
  return (
    <Modal title={t("about.title")} onClose={onClose}>
      <Async s={s}>{(a) => {
        const c = a.signupCountry ? countries.data?.find((x) => x.code === a.signupCountry) : null;
        const place = a.signupCountry ? (c ? `${c.flag} ${c.name}` : a.signupCountry) : a.countryHidden ? t("about.hidden") : t("about.unknown");
        return (
          <div className="stack" data-testid="about-account">
            <div className="col" style={{ alignItems: "center", gap: 6, textAlign: "center" }}>
              <Avatar src={a.avatarUrl} name={a.displayName} size={72} open={false} />
              <b className="row" style={{ gap: 4 }}>{a.displayName}{a.verifiedType && <Verified type={a.verifiedType} size={16} />}</b>
              <span className="muted small" dir="ltr">@{a.username}</span>
            </div>
            <div className="about-row"><Icon name="clock" size={18} /><div><div className="muted small">{t("about.joined")}</div><b data-testid="about-joined">{fmtDay(a.createdAt, locale)}</b></div></div>
            <div className="about-row"><Icon name="globe" size={18} /><div><div className="muted small">{t("about.createdIn")}</div>
              <b data-testid="about-country">{place}</b>
              {a.own && a.countryHidden && <div className="faint xs">{t("about.hiddenOwn")}</div>}
            </div></div>
            <p className="faint xs" style={{ margin: 0 }}>{t("about.note")}</p>
          </div>
        );
      }}</Async>
    </Modal>
  );
}

type Visitor = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; seenAt: string };
type Page = { enabled: boolean; total: number; items: Visitor[]; nextBefore: string | null };

export function ProfileVisitors({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const s = useAsync(() => api<Page>("/me/profile-visitors"), []);
  const [more, setMore] = useState<Visitor[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const cursor = next === undefined ? s.data?.nextBefore ?? null : next;
  const loadMore = async () => {
    if (!cursor || busy) return;
    setBusy(true);
    try { const r = await api<Page>("/me/profile-visitors", { query: { before: cursor } }); setMore((x) => [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))]); setNext(r.nextBefore); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={t("about.visitors")} onClose={onClose}>
      <Async s={s}>{(p) => !p.enabled ? <Empty icon="eye" title={t("about.visitorsOff")} />
        : (
          <div className="stack" data-testid="profile-visitors">
            <div className="muted small">{t("about.visitorsTotal").replace("{n}", String(p.total))}</div>
            {!p.items.length ? <Empty icon="eye" title={t("about.visitorsEmpty")} /> : [...p.items, ...more].map((v) => (
              <div key={v.id} data-testid="visitor-row" onClick={onClose}>
                <UserLine u={v} sub={<span title={new Date(v.seenAt).toLocaleString()}>{t("about.visitedAt").replace("{when}", timeAgo(v.seenAt, t))} · {new Date(v.seenAt).toLocaleString()}</span>} />
              </div>
            ))}
            {cursor && <button className="btn btn-ghost btn-sm" onClick={() => void loadMore()} disabled={busy}>{busy ? <Spinner /> : t("about.loadMore")}</button>}
          </div>
        )}</Async>
    </Modal>
  );
}
