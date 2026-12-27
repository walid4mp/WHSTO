/**
 * «حول الحساب» وزوار الملف الشخصي (التطبيق).
 * التاريخ والبلد من الخادم كما سُجّلا عند الإنشاء؛ البلد المخفي لا يصل أصلاً لغير صاحبه.
 */
import { useState } from "react";
import { Pressable, View } from "react-native";
import { router } from "expo-router";
import { fmtDate, fmtDay, timeAgo } from "@whsto/i18n";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { C, R, S } from "../lib/theme";
import { useCountries } from "./Identity";
import { Avatar, Button, Empty, ErrorState, Loading, Sheet, Txt, Verified } from "./ui";
import { Icon } from "./Icon";

type About = { username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; createdAt: string; signupCountry: string | null; countryHidden: boolean; own: boolean };

function Item({ icon, label, value, hint, testID }: { icon: string; label: string; value: string; hint?: string; testID?: string }) {
  return (
    <View style={{ flexDirection: "row", gap: S(1.5), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border }}>
      <Icon name={icon} color={C.violet} size={20} />
      <View style={{ flex: 1 }}>
        <Txt variant="small" style={{ color: C.muted }}>{label}</Txt>
        <Txt testID={testID} style={{ fontWeight: "700" }}>{value}</Txt>
        {hint ? <Txt variant="small" style={{ color: C.faint }}>{hint}</Txt> : null}
      </View>
    </View>
  );
}

export function AboutSheet({ username, onClose }: { username: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ about: About }>(`/users/${encodeURIComponent(username)}/about`).then((r) => r.about), [username]);
  const countries = useCountries();
  const a = s.data;
  const c = a?.signupCountry ? countries.data?.find((x) => x.code === a.signupCountry) : null;
  const place = !a ? "" : a.signupCountry ? (c ? `${c.flag} ${c.name}` : a.signupCountry) : a.countryHidden ? t("about.hidden") : t("about.unknown");
  return (
    <Sheet title={t("about.title")} onClose={onClose}>
      {s.loading && !a ? <Loading /> : s.error && !a ? <ErrorState error={s.error} onRetry={s.reload} /> : a && (
        <View style={{ gap: S(1.5) }} testID="about-account">
          <View style={{ alignItems: "center", gap: 4 }}>
            <Avatar uri={a.avatarUrl} name={a.displayName} size={72} open={false} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Txt style={{ fontWeight: "800" }}>{a.displayName}</Txt>{a.verifiedType ? <Verified type={a.verifiedType} /> : null}</View>
            <Txt variant="small" style={{ color: C.muted }}>{"\u2066@" + a.username + "\u2069"}</Txt>
          </View>
          <Item icon="clock" label={t("about.joined")} value={fmtDay(a.createdAt, locale)} testID="about-joined" />
          <Item icon="globe" label={t("about.createdIn")} value={place} hint={a.own && a.countryHidden ? t("about.hiddenOwn") : undefined} testID="about-country" />
          <Txt variant="small" style={{ color: C.faint }}>{t("about.note")}</Txt>
        </View>
      )}
    </Sheet>
  );
}

type Visitor = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; seenAt: string };
type Page = { enabled: boolean; total: number; items: Visitor[]; nextBefore: string | null };

export function VisitorsSheet({ onClose }: { onClose: () => void }) {
  const { t, locale } = useI18n();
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
  const p = s.data;
  return (
    <Sheet title={t("about.visitors")} onClose={onClose}>
      {s.loading && !p ? <Loading /> : s.error && !p ? <ErrorState error={s.error} onRetry={s.reload} /> : p && (!p.enabled ? <Empty icon="eye" title={t("about.visitorsOff")} /> : (
        <View style={{ gap: S(1) }} testID="profile-visitors">
          <Txt variant="small" style={{ color: C.muted }}>{t("about.visitorsTotal").replace("{n}", String(p.total))}</Txt>
          {!p.items.length ? <Empty icon="eye" title={t("about.visitorsEmpty")} /> : [...p.items, ...more].map((v) => (
            <Pressable key={v.id} testID="visitor-row" accessibilityRole="link" onPress={() => { onClose(); router.push(`/u/${v.username}`); }}
              style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), paddingVertical: S(1), opacity: pressed ? 0.7 : 1 })}>
              <Avatar uri={v.avatarUrl} name={v.displayName} size={44} userId={v.id} open={false} />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Txt numberOfLines={1} style={{ fontWeight: "700", flexShrink: 1 }}>{v.displayName}</Txt>{v.verifiedType ? <Verified type={v.verifiedType} size={14} /> : null}</View>
                <Txt variant="small" numberOfLines={1} style={{ color: C.muted }}>{"\u2066@" + v.username + "\u2069"} · {t("about.visitedAt").replace("{when}", timeAgo(v.seenAt, t))}</Txt>
                <Txt variant="small" style={{ color: C.faint }}>{fmtDate(v.seenAt, locale)}</Txt>
              </View>
            </Pressable>
          ))}
          {cursor ? <Button title={t("about.loadMore")} kind="ghost" small loading={busy} onPress={() => void loadMore()} /> : null}
        </View>
      ))}
    </Sheet>
  );
}
