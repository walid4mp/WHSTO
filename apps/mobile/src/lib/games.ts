/**
 * أنواع وأدوات مشتركة لشاشات الألعاب (نفس عقد الويب): قائمة الألعاب وقدراتها، شكل المباراة والغرفة كما يرسلها الخادم،
 * ومعرّف الحركة الذي يجعل إعادة الإرسال بعد انقطاع الشبكة بلا أثر مكرر على الخادم.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { localized } from "@whsto/i18n";
import { api } from "./api";
import { useI18n } from "./i18n";
import { uuid } from "./uuid";

export type Loc = { ar: string; en: string; fr: string };
export type GameMode = "1v1" | "2v2" | "ffa";
export type AiLevel = "easy" | "medium" | "hard" | "expert";
export const AI_LEVELS: AiLevel[] = ["easy", "medium", "hard", "expert"];

export type GameInfo = {
  id: string; slug: string; name: Loc; minPlayers: number; maxPlayers: number;
  meta: { modes: GameMode[]; seats: Partial<Record<GameMode, [number, number]>>; defaultMode: GameMode; simultaneous: boolean; ai: boolean; solo: boolean } | null;
  features: { ai: boolean; aiLevels: AiLevel[]; matchmaking: boolean; rooms: boolean; chat: boolean; voice: boolean; gifts: boolean; solo: boolean } | null;
};

export type MatchPlayer = {
  id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null;
  seat: number; state: string; score: number; team: number | null; result: "win" | "loss" | "draw" | null;
  online: boolean; disconnectedAt: string | null; absentDeadline: string | null; controllerId: string | null; aiTakeover: boolean;
};
export type MatchView = {
  id: string; game: string; status: "waiting" | "playing" | "finished" | "abandoned"; kind: string; mode: GameMode;
  roomId: string | null; voiceRoomId: string | null; hostId: string; winnerId: string | null; moveSeq: number;
  pausedAt: string | null; pauseReason: string | null; rated: boolean; mySeat: number | null;
  ai: { seat: number; level: AiLevel }[]; players: MatchPlayer[];
  // حالة اللعبة يرسلها الخادم بشكل يختلف من لعبة لأخرى
   
  state: any;
};

let gamesCache: Promise<{ items: GameInfo[] }> | null = null;
/** قائمة الألعاب (تُحمّل مرة واحدة في الجلسة؛ تُعاد عند الفشل) */
export function loadGames() {
  if (!gamesCache) gamesCache = api<{ items: GameInfo[] }>("/games").catch((e) => { gamesCache = null; throw e; });
  return gamesCache;
}

export const newMoveId = () => uuid().replace(/-/g, "").slice(0, 24);

/** نص مترجم من حقل متعدد اللغات حسب لغة الواجهة */
export function useLocalized() {
  const { locale } = useI18n();
  return useCallback((v: Partial<Loc> | null | undefined) => localized(locale, v), [locale]);
}

/** ساعة تُحدَّث دورياً لعرض العدّ التنازلي */
export function useNow(intervalMs = 250) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const h = setInterval(() => setNow(Date.now()), intervalMs); return () => clearInterval(h); }, [intervalMs]);
  return now;
}

/** إعادة التحميل عند العودة إلى الشاشة (لا عند فتحها أول مرة: الطلب الأول أُرسل للتو) */
export function useRefocus(fn: () => void) {
  const first = useRef(true);
  const latest = useRef(fn);
  useEffect(() => { latest.current = fn; });
  useFocusEffect(useCallback(() => {
    if (first.current) { first.current = false; return; }
    latest.current();
  }, []));
}

/** أكبر عدد مقاعد تسمح به اللعبة في أي نمط (الحقل القديم maxPlayers يبقى 1 لألعاب الحفلات رغم أنها تُلعب حتى 8) */
export const maxSeats = (g: GameInfo) => (g.meta ? Math.max(...Object.values(g.meta.seats).map((r) => r?.[1] ?? 0)) : g.maxPlayers);

export const secondsLeft = (until: number | string | null | undefined, now: number) => {
  if (until === null || until === undefined) return null;
  const t = typeof until === "number" ? until : new Date(until).getTime();
  return Math.max(0, Math.ceil((t - now) / 1000));
};

/** المقاعد: لاعب بشري أو ذكاء اصطناعي */
export function seatsOf(v: MatchView) {
  const n = Math.max(v.players.length + v.ai.length, ...v.players.map((p) => p.seat + 1), ...v.ai.map((a) => a.seat + 1));
  return Array.from({ length: n }, (_, seat) => ({ seat, player: v.players.find((p) => p.seat === seat) ?? null, ai: v.ai.find((a) => a.seat === seat) ?? null }));
}

// ── غرف اللعب الدائمة ──
export type Rotation = "seniority" | "winner_stays" | "loser_spectates" | "rotate_all" | "manual";
export type RoomSettings = {
  mode: GameMode; seats: number; rotation: Rotation; allowPartners: boolean; queueJoin: "single" | "pair" | "both"; autoStart: boolean;
  joinPolicy: "open" | "request" | "invite"; spectators: "everyone" | "members" | "off"; maxSpectators: number;
  chat: "everyone" | "players_during_match" | "off"; voice: "off" | "approval" | "open" | "friends"; spectatorsCanSpeak: boolean;
  gifts: boolean; effects: boolean; aiFill: boolean; aiLevel: AiLevel; aiMax: number; reconnectSec: number; timeControl?: TimeControl; quizCategory?: string | null; quizDifficulty?: "easy" | "medium" | "hard" | null; absence: "forfeit" | "ai" | "wait";
  successorId: string | null; successorPolicy: "moderator" | "oldest_member" | "none";
  /** قيود فرضتها إدارة المنصة: تسري على الجميع ولا يغيّرها المالك */
  adminLocks?: AdminLocks;
};
export type AdminLocks = Partial<Pick<RoomSettings, "chat" | "voice" | "spectators" | "gifts">>;
export const ROTATIONS: Rotation[] = ["winner_stays", "loser_spectates", "rotate_all", "seniority", "manual"];
export const MOD_PERMS = ["requests", "spectators", "queue", "mute", "kick", "mic", "manage"] as const;
export type ModPerm = (typeof MOD_PERMS)[number];
export type Card = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
export type RoomMember = Card & { role: "owner" | "moderator" | "member"; wins: number; mic: "none" | "requested" | "granted"; micMuted: boolean; chatMuted: boolean; present: boolean; online: boolean };
export type QueueEntry = { userId: string; user: Card | null; partnerId: string | null; partner: Card | null; partnerAccepted: boolean; pos: number; enqueuedAt: string; online: boolean; next: boolean };
export type RoomSnapshot = {
  id: string; title: string; game: string; gameName: Loc; isPublic: boolean; status: "open" | "locked" | "closed"; settings: RoomSettings;
  ownerId: string; owner: Card; matchesPlayed: number; lastActivityAt: string; createdAt: string; actingManagerId: string | null;
  members: RoomMember[]; spectators: (Partial<Card> & { id: string; member: boolean })[]; spectatorCount: number;
  queue: QueueEntry[]; nextUp: string[]; match: MatchView | null; nextStartAt: number | null;
};
export type RoomFor = {
  room: RoomSnapshot; code: string | null;
  me: { role: "owner" | "moderator" | "member" | null; state: "member" | "invited" | "requested" | "banned" | null; perms: ModPerm[]; mic: "none" | "requested" | "granted"; micMuted: boolean; chatMutedUntil: string | null; inQueue: boolean; partnerRequestFrom: string | null };
  requests: (Card & { at: string })[]; invites: (Card & { at: string })[];
};
export type RoomMessage = {
  id: string; roomId: string; userId: string | null; kind: "text" | "quick" | "emoji" | "system" | "gift"; body: string | null;
  data: Record<string, unknown>; reactions: Record<string, string[]>; deletedAt: string | null; createdAt: string; user: Card | null;
};
export type RoomListItem = {
  id: string; title: string; game: string; gameName: Loc; isPublic: boolean; status: string; mode: GameMode; seats: number; joinPolicy: string;
  owner: Card | undefined; myRole: string | null; myState: string | null; members: number; present: number; playing: boolean; lastActivityAt: string;
};

/** أنظمة وقت الشطرنج (دقائق+زيادة بالثواني)؛ الخادم يتحقق منها ويطبق الساعة */
export const TIME_CONTROLS = ["none", "1+0", "3+2", "5+0", "10+0", "15+10", "30+0"] as const;
export type TimeControl = (typeof TIME_CONTROLS)[number];
