/**
 * مخطط قاعدة بيانات WHSTO الكامل.
 * كل الجداول تستخدم UUID كمعرّف أساسي وطوابع زمنية بالمنطقة الزمنية.
 */
import { sql } from "drizzle-orm";
import {
  pgTable, pgEnum, uuid, text, varchar, timestamp, boolean, integer, bigint, jsonb,
  primaryKey, index, uniqueIndex, check, date, smallint, real, doublePrecision,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });
const big = (name: string) => bigint(name, { mode: "number" });

// ───────────────────────── Enums ─────────────────────────
export const userStatus = pgEnum("user_status", ["active", "suspended", "banned", "deleted"]);
export const adminRole = pgEnum("admin_role", [
  "super_admin", "admin", "moderator", "support", "finance_manager",
  "ads_manager", "verification_manager", "content_manager",
]);
export const verifiedType = pgEnum("verified_type", [
  "official", "public_figure", "creator", "business", "organization", "other",
]);
export const otpPurpose = pgEnum("otp_purpose", [
  "verify_email", "verify_phone", "reset_password", "login_2fa",
  "change_email", "change_phone", "delete_account",
]);
export const visibility = pgEnum("visibility", ["public", "followers", "friends", "close_friends", "private"]);
export const postType = pgEnum("post_type", ["text", "photo", "video", "poll", "reel"]);
export const postStatus = pgEnum("post_status", ["published", "draft", "scheduled", "removed"]);
export const mediaKind = pgEnum("media_kind", ["image", "video", "audio", "file", "document"]);
export const mediaStatus = pgEnum("media_status", ["uploaded", "processing", "ready", "failed"]);
export const reactionTarget = pgEnum("reaction_target", ["post", "comment", "message", "story", "channel_message"]);
export const conversationType = pgEnum("conversation_type", ["direct", "group", "love"]);
export const messageKind = pgEnum("message_kind", [
  "text", "image", "video", "audio", "file", "sticker", "gif", "system", "gift", "call", "story_reply",
  // مشاركة منشور أو Reel داخل محادثة: meta.postId، وتُعرض المعاينة لكل مستلم حسب صلاحية مشاهدته
  "post_share",
  // مشاركة قصة داخل محادثة (إن سمح صاحبها): meta.storyId، وتُعرض لكل مستلم حسب صلاحية مشاهدته
  "story_share",
  // مشاركة حساب داخل محادثة: meta.userId
  "profile_share",
  // موقع: ثابت (meta.lat/lng) أو مباشر (meta.live، وآخر نقطة في live_locations)
  "location",
  // استطلاع داخل محادثة: السؤال والخيارات في chat_polls والأصوات في chat_poll_votes
  "poll",
]);
export const walletCurrency = pgEnum("wallet_currency", ["coins", "promo_coins", "diamonds"]);
export const txType = pgEnum("tx_type", [
  "recharge", "gift_sent", "gift_received", "refund", "promo_credit", "promotion_spend",
  "promotion_refund", "admin_adjust", "payout", "sticker_purchase", "reward", "subscription_spend", "subscription_earn",
]);
export const paymentProvider = pgEnum("payment_provider", ["stripe", "google_play", "apple"]);
export const paymentStatus = pgEnum("payment_status", ["pending", "succeeded", "failed", "refunded"]);
export const verificationStatus = pgEnum("verification_status", [
  "pending", "needs_info", "approved", "rejected", "revoked", "expired",
]);
export const reportStatus = pgEnum("report_status", ["open", "actioned", "dismissed"]);
export const campaignStatus = pgEnum("campaign_status", [
  "draft", "pending_review", "active", "paused", "rejected", "completed", "cancelled",
]);
export const adEventType = pgEnum("ad_event_type", ["impression", "click", "video_view", "profile_visit", "engagement"]);
export const liveStatus = pgEnum("live_status", ["scheduled", "live", "ended"]);
export const callStatus = pgEnum("call_status", ["ringing", "active", "ended", "missed", "declined"]);
export const channelType = pgEnum("channel_type", ["text", "voice", "video", "stage", "announcement"]);
export const roomPurpose = pgEnum("room_purpose", ["general", "gaming", "study", "social", "presentation"]);

/** خلفية الملف الشخصي: نوع مسموح به + إعداد جاهز أو وسيط مرفوع */
export type ProfileBg = { kind: "gradient" | "light" | "seasonal" | "tier" | "video" | "animated_image"; preset?: string; mediaId?: string; url?: string; poster?: string };
export const PROFILE_BG_KINDS = ["gradient", "light", "seasonal", "tier", "video", "animated_image"] as const;

// ───────────────────────── Users & Auth ─────────────────────────
export const users = pgTable("users", {
  id: id(),
  email: varchar("email", { length: 254 }),
  phone: varchar("phone", { length: 32 }),
  passwordHash: text("password_hash"),
  googleSub: varchar("google_sub", { length: 64 }),
  username: varchar("username", { length: 32 }).notNull(),
  displayName: varchar("display_name", { length: 64 }).notNull(),
  bio: varchar("bio", { length: 500 }).notNull().default(""),
  avatarUrl: text("avatar_url"),
  coverUrl: text("cover_url"),
  website: varchar("website", { length: 200 }),
  location: varchar("location", { length: 80 }),
  // الصورة الشخصية المتحركة (webp متحرك) وخلفية الملف الشخصي: تُعرضان فقط ما دامت صلاحية المدير فعّالة
  avatarAnimUrl: text("avatar_anim_url"),
  profileBg: jsonb("profile_bg").$type<ProfileBg | null>(),
  showProfileViews: boolean("show_profile_views").notNull().default(false),
  profileViews: integer("profile_views").notNull().default(0),
  locale: varchar("locale", { length: 5 }).notNull().default("ar"),
  birthDate: date("birth_date"),
  status: userStatus("status").notNull().default("active"),
  statusReason: text("status_reason"),
  suspendedUntil: ts("suspended_until"),
  /** تقييد إداري للحساب حتى تاريخ: لا نشر ولا تعليقات ولا محادثات جديدة ولا بث (التصفح والمحادثات القائمة مسموحة) */
  limitedUntil: ts("limited_until"),
  limitedReason: varchar("limited_reason", { length: 500 }),
  adminRole: adminRole("admin_role"),
  // مفتاح نوع التوثيق من verification_types (كان enum ثابتاً؛ صار قابلاً للإدارة)
  verifiedType: varchar("verified_type", { length: 32 }),
  verifiedAt: ts("verified_at"),
  // انتهاء التوثيق المؤقت (فارغ = دائم)؛ تنظّفه مهمة دورية
  verifiedUntil: ts("verified_until"),
  isPrivate: boolean("is_private").notNull().default(false),
  isVip: boolean("is_vip").notNull().default(false),
  vipUntil: ts("vip_until"),
  // باقة الاشتراك الفعّالة (نسخة مختصرة من user_subscriptions لعرض الشارة بلا ربط إضافي)؛ تنظّفها مهمة الاشتراكات
  planKey: varchar("plan_key", { length: 32 }),
  planUntil: ts("plan_until"),
  emailVerifiedAt: ts("email_verified_at"),
  phoneVerifiedAt: ts("phone_verified_at"),
  totpSecretEnc: text("totp_secret_enc"),
  totpEnabled: boolean("totp_enabled").notNull().default(false),
  recoveryCodesHash: jsonb("recovery_codes_hash").$type<string[]>(),
  xp: integer("xp").notNull().default(0),
  level: integer("level").notNull().default(1),
  followerCount: integer("follower_count").notNull().default(0),
  /** زيادة إدارية مُدقَّقة تُضاف عند العرض فقط (العدد الحقيقي يبقى في follower_count) */
  followerBoost: integer("follower_boost").notNull().default(0),
  followingCount: integer("following_count").notNull().default(0),
  postCount: integer("post_count").notNull().default(0),
  /** زيادات إدارية مُدقَّقة أخرى تُضاف عند العرض فقط (الأعداد الحقيقية لا تُمس) */
  followingBoost: integer("following_boost").notNull().default(0),
  postBoost: integer("post_boost").notNull().default(0),
  /** نقاط إدارية: تُضاف إلى النقاط المعروضة والمستوى المعروض، ولا تدخل في الترتيب أو المكافآت */
  xpBoost: integer("xp_boost").notNull().default(0),
  lastSeenAt: ts("last_seen_at"),
  /** آخر تغيير مُطبَّق لاسم المستخدم (لحساب مدة الانتظار) */
  usernameChangedAt: ts("username_changed_at"),
  /** الجنس كما يختاره المستخدم فقط (لا يُستنتج): male|female|unspecified */
  gender: varchar("gender", { length: 12 }),
  genderChangedAt: ts("gender_changed_at"),
  /** الدولة الأساسية (ISO-3166 alpha-2) تُحدد عند التسجيل ولا تتغير إلا بموافقة الإدارة */
  country: varchar("country", { length: 2 }),
  countrySource: varchar("country_source", { length: 12 }), // ip|device|locale|admin
  // بلد/منطقة إنشاء الحساب كما سُجّل عند التسجيل (رمز بلد فقط، بلا GPS ولا عنوان)؛ ثابت لا يتغير (قاعدة بيانات تمنع تعديله)
  signupCountry: varchar("signup_country", { length: 2 }),
  /** صورة WHSTO الافتراضية المخصصة للحساب (يُعاد إليها عند حذف الصورة الشخصية) */
  avatarAssetId: uuid("avatar_asset_id"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: ts("deleted_at"),
}, (t) => [
  index("users_country_idx").on(t.country),
  uniqueIndex("users_email_uq").on(sql`lower(${t.email})`),
  uniqueIndex("users_phone_uq").on(t.phone),
  uniqueIndex("users_username_uq").on(sql`lower(${t.username})`),
  uniqueIndex("users_google_uq").on(t.googleSub),
  index("users_created_idx").on(t.createdAt),
  check("users_contact_ck", sql`${t.email} IS NOT NULL OR ${t.phone} IS NOT NULL OR ${t.status} = 'deleted'`),
]);

export const userSettings = pgTable("user_settings", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  showOnline: boolean("show_online").notNull().default(true),
  // إخفاء بلد إنشاء الحساب عن الجميع (صفحة «حول الحساب» وغيرها)
  hideSignupCountry: boolean("hide_signup_country").notNull().default(false),
  // سجل زوار الملف الشخصي: عند الإيقاف لا تظهر زياراتي لغيري ولا أرى زواري
  profileVisits: boolean("profile_visits").notNull().default(true),
  // نص الرسالة والتعليق داخل إشعار الهاتف: اختياري ومعطّل افتراضياً (المحادثات المقفلة والمؤقتة لا تظهر أبداً)
  pushPreviews: boolean("push_previews").notNull().default(false),
  showLastSeen: boolean("show_last_seen").notNull().default(true),
  readReceipts: boolean("read_receipts").notNull().default(true),
  messagesFrom: varchar("messages_from", { length: 16 }).notNull().default("everyone"), // everyone|following|friends|none
  /** من يعلّق على منشوراتي: everyone|followers|following|friends|none */
  commentsFrom: varchar("comments_from", { length: 16 }).notNull().default("everyone"),
  /** من يشير إليّ @: everyone|following (من أتابعهم)|none */
  mentionsFrom: varchar("mentions_from", { length: 16 }).notNull().default("everyone"),
  personalization: boolean("personalization").notNull().default(true),
  sensitiveContentFilter: boolean("sensitive_content_filter").notNull().default(true),
  shareFriendActivity: boolean("share_friend_activity").notNull().default(true),
  notificationPrefs: jsonb("notification_prefs").$type<Record<string, boolean>>().notNull().default({}),
  adPersonalization: boolean("ad_personalization").notNull().default(false),
  interests: jsonb("interests").$type<string[]>().notNull().default([]),
  /** نغمات: المكالمات الواردة، الرسائل، والاهتزاز */
  ringtone: varchar("ringtone", { length: 24 }).notNull().default("whsto"),
  messageTone: varchar("message_tone", { length: 24 }).notNull().default("pop"),
  /** نغمة الإشعارات داخل التطبيق والموقع (إعجاب، تعليق، متابعة…) */
  notificationTone: varchar("notification_tone", { length: 24 }).notNull().default("glass"),
  vibrate: boolean("vibrate").notNull().default(true),
  /** نطاق المحتوى: بلدي، دولي (الدول القريبة)، عالمي، وأولوية لغتي */
  feedScope: jsonb("feed_scope").$type<FeedScope>().notNull().default({ local: true, regional: true, global: true, language: true }),
  suggestNotifications: boolean("suggest_notifications").notNull().default(true),
  contactsSync: boolean("contacts_sync").notNull().default(false),
  contactsSyncedAt: ts("contacts_synced_at"),
  /** إظهار «يكتب الآن» للآخرين */
  showTyping: boolean("show_typing").notNull().default(true),
  /** حالة التوفر: auto (حسب الاتصال) | busy | dnd (لا إشعارات هاتف للرسائل)، ونص حالة اختياري حتى presenceUntil */
  presenceStatus: varchar("presence_status", { length: 8 }).notNull().default("auto"),
  presenceText: varchar("presence_text", { length: 80 }),
  presenceUntil: ts("presence_until"),
  /** مؤقت الرسائل المؤقتة الافتراضي للمحادثات الجديدة التي يبدؤها المستخدم (ثوانٍ؛ null = إيقاف) */
  defaultDisappearingSeconds: integer("default_disappearing_seconds"),
  /** قفل المحادثات الخاصة: رمز PIN مجزّأ (argon2)، ومحاولات خاطئة متتالية، وحظر مؤقت بعدها */
  chatLockHash: varchar("chat_lock_hash", { length: 200 }),
  chatLockFails: integer("chat_lock_fails").notNull().default(0),
  chatLockUntil: ts("chat_lock_until"),
  updatedAt: updatedAt(),
});
export type FeedScope = { local: boolean; regional: boolean; global: boolean; language: boolean };

export const sessions = pgTable("sessions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  refreshTokenHash: varchar("refresh_token_hash", { length: 128 }).notNull(),
  // الرمز السابق مقبول لدقيقتين بعد التدوير: إن ضاع رد التجديد على شبكة ضعيفة لا يُطرد المستخدم
  prevRefreshTokenHash: varchar("prev_refresh_token_hash", { length: 128 }),
  rotatedAt: ts("rotated_at"),
  deviceName: varchar("device_name", { length: 120 }),
  userAgent: text("user_agent"),
  ip: varchar("ip", { length: 64 }),
  createdAt: createdAt(),
  lastUsedAt: ts("last_used_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  revokedAt: ts("revoked_at"),
}, (t) => [
  uniqueIndex("sessions_token_uq").on(t.refreshTokenHash),
  index("sessions_prev_token_idx").on(t.prevRefreshTokenHash),
  index("sessions_user_idx").on(t.userId),
]);

export const otpCodes = pgTable("otp_codes", {
  id: id(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  target: varchar("target", { length: 254 }).notNull(),
  purpose: otpPurpose("purpose").notNull(),
  codeHash: varchar("code_hash", { length: 128 }).notNull(),
  attempts: smallint("attempts").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
  consumedAt: ts("consumed_at"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index("otp_target_idx").on(t.target, t.purpose, t.createdAt)]);

export const securityEvents = pgTable("security_events", {
  id: id(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 48 }).notNull(),
  ip: varchar("ip", { length: 64 }),
  userAgent: text("user_agent"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index("secev_user_idx").on(t.userId, t.createdAt)]);

export const outboundEmails = pgTable("outbound_emails", {
  id: id(),
  to: varchar("to", { length: 254 }).notNull(),
  subject: text("subject").notNull(),
  template: varchar("template", { length: 48 }).notNull(),
  provider: varchar("provider", { length: 24 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(), // sent|failed|logged
  error: text("error"),
  createdAt: createdAt(),
});

export const pushTokens = pgTable("push_tokens", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull(),
  platform: varchar("platform", { length: 16 }).notNull(), // android|ios|web
  callChannel: varchar("call_channel", { length: 24 }), // قناة الرنين التي أنشأها التطبيق على الجهاز
  createdAt: createdAt(),
}, (t) => [uniqueIndex("push_token_uq").on(t.token)]);

// ───────────────────────── Media ─────────────────────────
export const media = pgTable("media", {
  id: id(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: mediaKind("kind").notNull(),
  status: mediaStatus("status").notNull().default("uploaded"),
  mime: varchar("mime", { length: 100 }).notNull(),
  size: big("size").notNull(),
  width: integer("width"),
  height: integer("height"),
  durationMs: integer("duration_ms"),
  storageKey: text("storage_key").notNull(),
  isPrivate: boolean("is_private").notNull().default(false),
  variants: jsonb("variants").$type<Record<string, string>>().notNull().default({}),
  blurhash: varchar("blurhash", { length: 64 }),
  error: text("error"),
  // غرض الرفع (post|reel|story|message|...): يسمح بحذف الملفات المتروكة بأمان؛ فارغ للوسائط القديمة فلا تُمس
  purpose: varchar("purpose", { length: 20 }),
  // خيارات المعالجة التي يختارها المستخدم قبل الرفع (مثل قص الصورة المتحركة)
  processOpts: jsonb("process_opts").$type<{ cx?: number; cy?: number; cs?: number } | null>(),
  createdAt: createdAt(),
}, (t) => [index("media_owner_idx").on(t.ownerId, t.createdAt)]);

// ───────────────────────── Profile perks (منح الإدارة) ─────────────────────────
/** صلاحيات تمنحها الإدارة لحساب: خلفية متحركة (بأنواع محددة) أو صورة شخصية متحركة، مؤقتة أو دائمة */
export const profilePerks = pgTable("profile_perks", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  perk: varchar("perk", { length: 24 }).notNull(), // animated_background | animated_avatar
  kinds: jsonb("kinds").$type<string[]>().notNull().default([]),
  expiresAt: ts("expires_at"),
  note: varchar("note", { length: 300 }),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  revokedAt: ts("revoked_at"),
  revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("profile_perks_user_idx").on(t.userId, t.perk)]);

/** مشاهدات الملف الشخصي: مشاهدة واحدة لكل زائر في اليوم */
export const profileViewLog = pgTable("profile_view_log", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  viewerId: uuid("viewer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  // آخر وقت زيارة في ذلك اليوم (تكرار الزيارة في اليوم نفسه يحدّث الوقت ولا يُحتسب مرة أخرى)
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  // الزائر أوقف سجل الزيارات وقت الزيارة: تُحتسب المشاهدة دون كشف هويته
  hidden: boolean("hidden").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.userId, t.viewerId, t.day] }), index("profile_view_recent_idx").on(t.userId, t.seenAt)]);

// ───────────────────────── Social graph ─────────────────────────
export const follows = pgTable("follows", {
  followerId: uuid("follower_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  followeeId: uuid("followee_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("accepted"), // accepted|pending
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.followerId, t.followeeId] }),
  index("follows_followee_idx").on(t.followeeId, t.status),
  check("follows_self_ck", sql`${t.followerId} <> ${t.followeeId}`),
]);

export const blocks = pgTable("blocks", {
  blockerId: uuid("blocker_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  blockedId: uuid("blocked_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] }), index("blocks_blocked_idx").on(t.blockedId)]);

/** الكتم لا يُخطر الطرف الآخر: منشوراته و/أو قصصه لا تظهر لي (الافتراضي كلاهما كما في الإصدارات السابقة) */
export const mutes = pgTable("mutes", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mutedId: uuid("muted_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mutePosts: boolean("mute_posts").notNull().default(true),
  muteStories: boolean("mute_stories").notNull().default(true),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.mutedId] })]);

/**
 * التقييد (أخف من الحظر ولا يُخطر الطرف الآخر): تعليقاته على منشوراتي تظهر له وحده حتى أوافق عليها،
 * لا تصلني إشعاراته، لا يستطيع الإشارة إليّ، رسائله تصل كطلبات، ولا يرى حالة اتصالي أو قراءتي.
 */
export const restricts = pgTable("restricts", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  restrictedId: uuid("restricted_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.restrictedId] }), index("restricts_restricted_idx").on(t.restrictedId)]);

/** صداقة: userA < userB دائماً لضمان سجل واحد لكل زوج */
export const friendships = pgTable("friendships", {
  userA: uuid("user_a").notNull().references(() => users.id, { onDelete: "cascade" }),
  userB: uuid("user_b").notNull().references(() => users.id, { onDelete: "cascade" }),
  requestedBy: uuid("requested_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|accepted
  createdAt: createdAt(),
  acceptedAt: ts("accepted_at"),
}, (t) => [
  primaryKey({ columns: [t.userA, t.userB] }),
  index("friend_b_idx").on(t.userB),
  check("friend_order_ck", sql`${t.userA} < ${t.userB}`),
]);

export const friendGroups = pgTable("friend_groups", {
  id: id(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 60 }).notNull(),
  createdAt: createdAt(),
});
export const friendGroupMembers = pgTable("friend_group_members", {
  groupId: uuid("group_id").notNull().references(() => friendGroups.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.groupId, t.userId] })]);

export const closeFriends = pgTable("close_friends", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  friendId: uuid("friend_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.userId, t.friendId] })]);

// ───────────────────────── Communities (declared early: posts reference) ─────────────────────────
export const communities = pgTable("communities", {
  id: id(),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  description: varchar("description", { length: 1000 }).notNull().default(""),
  iconUrl: text("icon_url"),
  bannerUrl: text("banner_url"),
  isPrivate: boolean("is_private").notNull().default(false),
  ownerId: uuid("owner_id").notNull().references(() => users.id),
  memberCount: integer("member_count").notNull().default(0),
  topics: jsonb("topics").$type<string[]>().notNull().default([]),
  status: varchar("status", { length: 12 }).notNull().default("active"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("community_slug_uq").on(sql`lower(${t.slug})`)]);

// ───────────────────────── Posts / Reels ─────────────────────────
export const posts = pgTable("posts", {
  id: id(),
  authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: postType("type").notNull(),
  body: varchar("body", { length: 5000 }).notNull().default(""),
  visibility: visibility("visibility").notNull().default("public"),
  status: postStatus("status").notNull().default("published"),
  repostOfId: uuid("repost_of_id"),
  quoteOfId: uuid("quote_of_id"),
  communityId: uuid("community_id").references(() => communities.id, { onDelete: "cascade" }),
  scheduledAt: ts("scheduled_at"),
  publishedAt: ts("published_at"),
  allowComments: boolean("allow_comments").notNull().default(true),
  allowDownload: boolean("allow_download").notNull().default(true),
  allowDuet: boolean("allow_duet").notNull().default(true),
  audioTitle: varchar("audio_title", { length: 120 }),
  captionsVtt: text("captions_vtt"),
  coverMediaId: uuid("cover_media_id"),
  // رابط على الريلز/الفيديو (ميزة التوثيق المدفوع videoLinks)
  linkUrl: varchar("link_url", { length: 500 }),
  linkLabel: varchar("link_label", { length: 40 }),
  location: varchar("location", { length: 120 }),
  isSensitive: boolean("is_sensitive").notNull().default(false),
  likeCount: integer("like_count").notNull().default(0),
  commentCount: integer("comment_count").notNull().default(0),
  repostCount: integer("repost_count").notNull().default(0),
  saveCount: integer("save_count").notNull().default(0),
  shareCount: integer("share_count").notNull().default(0),
  viewCount: integer("view_count").notNull().default(0),
  viewBoost: integer("view_boost").notNull().default(0),
  watchTimeMs: big("watch_time_ms").notNull().default(0),
  removedReason: text("removed_reason"),
  isFeatured: boolean("is_featured").notNull().default(false),
  /** تثبيت المنشور أعلى الملف الشخصي لصاحبه (حتى 3 منشورات) */
  pinnedAt: ts("pinned_at"),
  /** تعليق مثبّت أعلى التعليقات يختاره صاحب المنشور */
  pinnedCommentId: uuid("pinned_comment_id"),
  /** تحرير الريلز (نفس صيغة محرر القصص): نصوص بتوقيت، ملصقات، رسم، موسيقى، قص، سرعة، فلتر، نسبة العرض */
  edit: jsonb("edit").$type<Record<string, unknown>>().notNull().default({}),
  /** مقطع من مكتبة موسيقى WHSTO المرخّصة (يُحسب استخدامه) */
  musicTrackId: uuid("music_track_id"),
  /** مفتاح من العميل لكل مسودة: إعادة الإرسال (نقرتان أو انقطاع بعد الحفظ) تعيد المنشور نفسه بدل نسخة ثانية */
  clientKey: varchar("client_key", { length: 64 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  deletedAt: ts("deleted_at"),
}, (t) => [
  uniqueIndex("posts_client_key_uq").on(t.authorId, t.clientKey).where(sql`${t.clientKey} is not null`),
  index("posts_author_idx").on(t.authorId, t.createdAt),
  index("posts_feed_idx").on(t.status, t.visibility, t.publishedAt),
  index("posts_type_idx").on(t.type, t.publishedAt),
  index("posts_community_idx").on(t.communityId, t.publishedAt),
  index("posts_repost_idx").on(t.repostOfId),
  index("posts_pinned_idx").on(t.authorId, t.pinnedAt).where(sql`${t.pinnedAt} is not null`),
]);

export const postMedia = pgTable("post_media", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  mediaId: uuid("media_id").notNull().references(() => media.id, { onDelete: "cascade" }),
  position: smallint("position").notNull().default(0),
  altText: varchar("alt_text", { length: 300 }),
}, (t) => [primaryKey({ columns: [t.postId, t.mediaId] })]);

export const pollOptions = pgTable("poll_options", {
  id: id(),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  text: varchar("text", { length: 100 }).notNull(),
  position: smallint("position").notNull(),
  voteCount: integer("vote_count").notNull().default(0),
}, (t) => [index("poll_opt_post_idx").on(t.postId)]);
export const polls = pgTable("polls", {
  postId: uuid("post_id").primaryKey().references(() => posts.id, { onDelete: "cascade" }),
  question: varchar("question", { length: 300 }).notNull(),
  closesAt: ts("closes_at"),
  multiple: boolean("multiple").notNull().default(false),
});
export const pollVotes = pgTable("poll_votes", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  optionId: uuid("option_id").notNull().references(() => pollOptions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.postId, t.optionId, t.userId] })]);

export const hashtags = pgTable("hashtags", {
  id: id(),
  tag: varchar("tag", { length: 100 }).notNull(),
  postCount: integer("post_count").notNull().default(0),
  isBlocked: boolean("is_blocked").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("hashtag_tag_uq").on(t.tag)]);
export const postHashtags = pgTable("post_hashtags", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  hashtagId: uuid("hashtag_id").notNull().references(() => hashtags.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.postId, t.hashtagId] }), index("ph_tag_idx").on(t.hashtagId, t.createdAt)]);
export const postMentions = pgTable("post_mentions", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  handle: varchar("handle", { length: 32 }),
}, (t) => [primaryKey({ columns: [t.postId, t.userId] })]);

export const comments = pgTable("comments", {
  id: id(),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  parentId: uuid("parent_id"),
  body: varchar("body", { length: 2000 }).notNull(),
  likeCount: integer("like_count").notNull().default(0),
  replyCount: integer("reply_count").notNull().default(0),
  status: varchar("status", { length: 12 }).notNull().default("visible"), // visible|removed
  /** تعليق من حساب قيّده صاحب المنشور: يظهر لكاتبه ولصاحب المنشور فقط حتى الموافقة */
  restricted: boolean("restricted").notNull().default(false),
  createdAt: createdAt(),
  editedAt: ts("edited_at"),
  deletedAt: ts("deleted_at"),
}, (t) => [index("comments_post_idx").on(t.postId, t.parentId, t.createdAt)]);

/** الإشارات @ داخل التعليقات (بمعرّف المستخدم الثابت لا بالنص) */
export const commentMentions = pgTable("comment_mentions", {
  commentId: uuid("comment_id").notNull().references(() => comments.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** النص المكتوب وقت الإشارة (يبقى الرابط صحيحاً حتى لو غيّر الشخص اسم مستخدمه لاحقاً) */
  handle: varchar("handle", { length: 32 }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.commentId, t.userId] }), index("cmention_user_idx").on(t.userId)]);

export const reactions = pgTable("reactions", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  targetType: reactionTarget("target_type").notNull(),
  targetId: uuid("target_id").notNull(),
  type: varchar("type", { length: 16 }).notNull().default("like"),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.targetType, t.targetId] }),
  index("reactions_target_idx").on(t.targetType, t.targetId),
]);

export const collections = pgTable("collections", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 60 }).notNull(),
  createdAt: createdAt(),
});
export const bookmarks = pgTable("bookmarks", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  collectionId: uuid("collection_id").references(() => collections.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.postId] })]);

/** تتبع المشاهدات لكل مستخدم (لحساب الاحتفاظ والتوصيات بدون تضخيم) */
export const postViews = pgTable("post_views", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  watchMs: integer("watch_ms").notNull().default(0),
  completed: boolean("completed").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.postId, t.userId] }), index("pv_user_idx").on(t.userId, t.updatedAt)]);

export const notInterested = pgTable("not_interested", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  /** not_interested: يُخفى ويقلل ظهور هذا النوع/الحساب؛ hidden: إخفاء المنشور فقط */
  kind: varchar("kind", { length: 16 }).notNull().default("not_interested"),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.postId] })]);

// ───────────────────────── Stories ─────────────────────────
export const stories = pgTable("stories", {
  id: id(),
  authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
  type: varchar("type", { length: 8 }).notNull(), // image|video|text
  text: varchar("text", { length: 500 }),
  background: varchar("background", { length: 64 }),
  musicTitle: varchar("music_title", { length: 120 }),
  /** مقطع صوتي يرفعه صاحب القصة ويُشغَّل معها */
  musicMediaId: uuid("music_media_id").references(() => media.id, { onDelete: "set null" }),
  /** بداية المقطع الصوتي بالثواني */
  musicStart: real("music_start").notNull().default(0),
  /** مستوى صوت الموسيقى وصوت الفيديو (0..1) */
  musicVolume: real("music_volume").notNull().default(1),
  videoVolume: real("video_volume").notNull().default(1),
  audience: visibility("audience").notNull().default("followers"),
  customAudience: jsonb("custom_audience").$type<string[]>(),
  stickers: jsonb("stickers").$type<Array<Record<string, unknown>>>().notNull().default([]),
  allowReplies: boolean("allow_replies").notNull().default(true),
  /** يسمح صاحب القصة بإرسالها إلى المحادثات */
  allowShare: boolean("allow_share").notNull().default(true),
  /** أشخاص لا يرون القصة مهما كان الجمهور */
  hiddenFrom: jsonb("hidden_from").$type<string[]>().notNull().default([]),
  /** مدة عرض الصورة أو النص بالثواني (الفيديو حسب طوله أو القص) */
  durationSec: smallint("duration_sec").notNull().default(5),
  /** نصوص ورموز تعبيرية فوق القصة: مواضع نسبية 0..1 */
  overlays: jsonb("overlays").$type<Array<Record<string, unknown>>>().notNull().default([]),
  /** الرسم اليدوي: خطوط بنقاط نسبية 0..1 */
  drawing: jsonb("drawing").$type<Array<Record<string, unknown>>>().notNull().default([]),
  videoMuted: boolean("video_muted").notNull().default(false),
  trimStart: real("trim_start"),
  trimEnd: real("trim_end"),
  viewCount: integer("view_count").notNull().default(0),
  viewBoost: integer("view_boost").notNull().default(0),
  expiresAt: ts("expires_at").notNull(),
  clientKey: varchar("client_key", { length: 64 }),
  createdAt: createdAt(),
  deletedAt: ts("deleted_at"),
}, (t) => [
  index("stories_author_idx").on(t.authorId, t.expiresAt),
  uniqueIndex("stories_client_key_uq").on(t.authorId, t.clientKey).where(sql`${t.clientKey} is not null`),
]);
export const storyViews = pgTable("story_views", {
  storyId: uuid("story_id").notNull().references(() => stories.id, { onDelete: "cascade" }),
  viewerId: uuid("viewer_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reaction: varchar("reaction", { length: 16 }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.storyId, t.viewerId] })]);
export const storyInteractions = pgTable("story_interactions", {
  id: id(),
  storyId: uuid("story_id").notNull().references(() => stories.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stickerIndex: smallint("sticker_index").notNull(),
  kind: varchar("kind", { length: 12 }).notNull(), // poll_vote|answer
  value: varchar("value", { length: 500 }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("si_story_idx").on(t.storyId)]);
export const storyHighlights = pgTable("story_highlights", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 40 }).notNull(),
  coverUrl: text("cover_url"),
  /** الغلاف: صورة مرفوعة أو إحدى قصص المجموعة */
  coverMediaId: uuid("cover_media_id").references(() => media.id, { onDelete: "set null" }),
  coverStoryId: uuid("cover_story_id").references((): AnyPgColumn => stories.id, { onDelete: "set null" }),
  position: smallint("position").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [index("highlights_user_idx").on(t.userId, t.position)]);
export const storyHighlightItems = pgTable("story_highlight_items", {
  highlightId: uuid("highlight_id").notNull().references(() => storyHighlights.id, { onDelete: "cascade" }),
  storyId: uuid("story_id").notNull().references(() => stories.id, { onDelete: "cascade" }),
  position: smallint("position").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.highlightId, t.storyId] })]);

// ───────────────────────── Messaging ─────────────────────────
export const conversations = pgTable("conversations", {
  id: id(),
  type: conversationType("type").notNull(),
  directKey: varchar("direct_key", { length: 80 }), // "<uuidA>:<uuidB>" مرتبة
  title: varchar("title", { length: 80 }),
  avatarUrl: text("avatar_url"),
  createdBy: uuid("created_by").notNull().references(() => users.id),
  theme: varchar("theme", { length: 32 }).notNull().default("default"),
  background: text("background"),
  disappearingSeconds: integer("disappearing_seconds"),
  lastMessageAt: ts("last_message_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("conv_direct_uq").on(t.directKey), index("conv_last_idx").on(t.lastMessageAt)]);

export const conversationMembers = pgTable("conversation_members", {
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 12 }).notNull().default("member"), // owner|admin|member
  lastReadAt: ts("last_read_at"),
  /** آخر وقت وصلت فيه رسائل المحادثة إلى أحد أجهزة العضو (علامة «وصلت») */
  lastDeliveredAt: ts("last_delivered_at"),
  mutedUntil: ts("muted_until"),
  archived: boolean("archived").notNull().default(false),
  pinned: boolean("pinned").notNull().default(false),
  /** خلفية هذه المحادثة لهذا العضو وحده، ونغمة رسائلها (null = الافتراضي) */
  background: text("background"),
  tone: varchar("tone", { length: 24 }),
  isRequest: boolean("is_request").notNull().default(false),
  /** محادثة مقفلة لهذا العضو: تُخفى معاينتها ومحتوى إشعاراتها، وتُفتح برمز PIN */
  locked: boolean("locked").notNull().default(false),
  joinedAt: createdAt(),
  leftAt: ts("left_at"),
}, (t) => [primaryKey({ columns: [t.conversationId, t.userId] }), index("cm_user_idx").on(t.userId)]);

export const messages = pgTable("messages", {
  id: id(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  senderId: uuid("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: messageKind("kind").notNull().default("text"),
  body: varchar("body", { length: 4000 }),
  mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
  stickerId: uuid("sticker_id"),
  replyToId: uuid("reply_to_id"),
  forwardedFromId: uuid("forwarded_from_id"),
  clientId: varchar("client_id", { length: 64 }),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  pinnedAt: ts("pinned_at"),
  editedAt: ts("edited_at"),
  deletedAt: ts("deleted_at"),
  expiresAt: ts("expires_at"),
  /**
   * رسالة محمية (مؤقتة): المحتوى لا يُرسل مع القائمة، ويُفتح عبر POST /messages/:id/open فقط.
   * viewLimit: عدد مرات الفتح لكل مستلم (1 = مرة واحدة)، null = بلا حد.
   * viewSeconds: مدة العرض في كل فتح (العدّاد في العارض).
   * expireAfterOpenSec: تُحذف الرسالة لدى الجميع بعد هذه المدة من أول فتح.
   */
  viewLimit: smallint("view_limit"),
  viewSeconds: smallint("view_seconds"),
  expireAfterOpenSec: integer("expire_after_open_sec"),
  /** رد داخل سلسلة: معرّف الرسالة الأصلية للسلسلة (لا يظهر في المحادثة الرئيسية) */
  threadRootId: uuid("thread_root_id"),
  createdAt: createdAt(),
}, (t) => [
  index("messages_conv_idx").on(t.conversationId, t.createdAt),
  uniqueIndex("messages_client_uq").on(t.senderId, t.clientId),
  index("messages_thread_idx").on(t.threadRootId, t.createdAt).where(sql`${t.threadRootId} IS NOT NULL`),
]);

/** الرسائل المحفوظة (إشارة مرجعية خاصة بكل مستخدم) */
export const messageBookmarks = pgTable("message_bookmarks", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.messageId] }), index("mb_user_idx").on(t.userId, t.createdAt)]);

/** فتح الرسائل المحمية: عدّاد لكل مستلم يُحدَّث ذرّياً في الخادم (لا يُوثق بعدّاد العميل) */
export const messageViews = pgTable("message_views", {
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  opens: smallint("opens").notNull().default(0),
  firstOpenedAt: ts("first_opened_at").notNull().defaultNow(),
  lastOpenedAt: ts("last_opened_at").notNull().defaultNow(),
  /** مفتاح آخر طلب فتح: تكرار الطلب نفسه (شبكة ضعيفة) لا يستهلك مرة ثانية */
  lastOpenKey: varchar("last_open_key", { length: 64 }),
}, (t) => [primaryKey({ columns: [t.messageId, t.userId] }), check("mv_opens_ck", sql`${t.opens} >= 0`)]);

/**
 * مشاركة الموقع المباشر: آخر نقطة فقط (لا سجل مسار). تُمسح الإحداثيات فور الإيقاف أو انتهاء المدة.
 * الوجهة اختيارية يحددها المشارك نفسه لتنبيهات الوصول والمغادرة.
 */
/** استطلاع داخل محادثة: صف واحد لكل رسالة من نوع poll */
export const chatPolls = pgTable("chat_polls", {
  messageId: uuid("message_id").primaryKey().references(() => messages.id, { onDelete: "cascade" }),
  question: varchar("question", { length: 300 }).notNull(),
  options: jsonb("options").$type<string[]>().notNull(),
  multiple: boolean("multiple").notNull().default(false),
  anonymous: boolean("anonymous").notNull().default(false),
  closesAt: ts("closes_at"),
  closedAt: ts("closed_at"),
}, (t) => [check("chat_polls_options_ck", sql`jsonb_array_length(${t.options}) BETWEEN 2 AND 12`)]);
export const chatPollVotes = pgTable("chat_poll_votes", {
  messageId: uuid("message_id").notNull().references(() => chatPolls.messageId, { onDelete: "cascade" }),
  option: smallint("option").notNull(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.messageId, t.option, t.userId] }), index("chat_poll_votes_user_idx").on(t.messageId, t.userId)]);

/** رسائل مجدولة: نصية، يرسلها الخادم في وقتها عبر sendMessage (بنفس فحوص العضوية والحظر) */
export const scheduledMessages = pgTable("scheduled_messages", {
  id: id(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  senderId: uuid("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: varchar("body", { length: 4000 }).notNull(),
  replyToId: uuid("reply_to_id"),
  sendAt: ts("send_at").notNull(),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|sending|sent|failed|cancelled
  sentMessageId: uuid("sent_message_id"),
  error: varchar("error", { length: 64 }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("scheduled_due_idx").on(t.sendAt).where(sql`status = 'pending'`),
  index("scheduled_conv_idx").on(t.conversationId, t.senderId),
  check("scheduled_status_ck", sql`${t.status} IN ('pending','sending','sent','failed','cancelled')`),
]);

export const liveLocations = pgTable("live_locations", {
  messageId: uuid("message_id").primaryKey().references(() => messages.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
  accuracy: real("accuracy"),
  heading: real("heading"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
  expiresAt: ts("expires_at").notNull(),
  stoppedAt: ts("stopped_at"),
  destLat: doublePrecision("dest_lat"),
  destLng: doublePrecision("dest_lng"),
  destRadius: integer("dest_radius"),
  destLabel: varchar("dest_label", { length: 80 }),
  /** null: لم يُعرف بعد، true: داخل نطاق الوجهة، false: خارجه */
  atDest: boolean("at_dest"),
}, (t) => [
  index("ll_conv_active_idx").on(t.conversationId).where(sql`${t.stoppedAt} IS NULL`),
  index("ll_expires_idx").on(t.expiresAt).where(sql`${t.stoppedAt} IS NULL`),
  check("ll_lat_ck", sql`${t.lat} IS NULL OR (${t.lat} BETWEEN -90 AND 90)`),
  check("ll_lng_ck", sql`${t.lng} IS NULL OR (${t.lng} BETWEEN -180 AND 180)`),
  check("ll_radius_ck", sql`${t.destRadius} IS NULL OR (${t.destRadius} BETWEEN 50 AND 5000)`),
]);

/** حذف الرسالة لدى مستخدم واحد فقط */
export const messageHides = pgTable("message_hides", {
  messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.messageId, t.userId] })]);

// ───────────────────────── WHSTO Love ─────────────────────────
export const relationships = pgTable("relationships", {
  id: id(),
  userA: uuid("user_a").notNull().references(() => users.id, { onDelete: "cascade" }),
  userB: uuid("user_b").notNull().references(() => users.id, { onDelete: "cascade" }),
  requestedBy: uuid("requested_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|active|ended|declined
  since: date("since"),
  publicConsentA: boolean("public_consent_a").notNull().default(false),
  publicConsentB: boolean("public_consent_b").notNull().default(false),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  endedAt: ts("ended_at"),
}, (t) => [
  index("rel_a_idx").on(t.userA), index("rel_b_idx").on(t.userB),
  check("rel_order_ck", sql`${t.userA} < ${t.userB}`),
]);
export const loveMemories = pgTable("love_memories", {
  id: id(),
  relationshipId: uuid("relationship_id").notNull().references(() => relationships.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 120 }).notNull(),
  note: varchar("note", { length: 2000 }).notNull().default(""),
  mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
  happenedOn: date("happened_on").notNull(),
  kind: varchar("kind", { length: 16 }).notNull().default("memory"), // memory|anniversary|occasion
  remind: boolean("remind").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("lm_rel_idx").on(t.relationshipId, t.happenedOn)]);

// ───────────────────────── Calls & Rooms ─────────────────────────
export const calls = pgTable("calls", {
  id: id(),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  channelId: uuid("channel_id"),
  initiatorId: uuid("initiator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  media: varchar("media", { length: 8 }).notNull(), // voice|video
  status: callStatus("status").notNull().default("ringing"),
  roomName: varchar("room_name", { length: 80 }).notNull(),
  startedAt: ts("started_at"),
  endedAt: ts("ended_at"),
  /** سبب الانتهاء: hangup|no_answer|declined|disconnected|cancelled */
  endReason: varchar("end_reason", { length: 16 }),
  createdAt: createdAt(),
}, (t) => [index("calls_conv_idx").on(t.conversationId, t.createdAt)]);
export const callParticipants = pgTable("call_participants", {
  callId: uuid("call_id").notNull().references(() => calls.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  state: varchar("state", { length: 12 }).notNull().default("invited"), // invited|joined|left|declined
  // وصلت الدعوة إلى جهاز المدعو وبدأ يرن فعلاً (تأكيد من الجهاز)؛ قبلها يرى المتصل «جارٍ الاتصال…» لا «يرن»
  ringingAt: ts("ringing_at"),
  joinedAt: ts("joined_at"),
  leftAt: ts("left_at"),
  screenSharing: boolean("screen_sharing").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.callId, t.userId] }), index("cp_user_idx").on(t.userId)]);

// ───────────────────────── Live ─────────────────────────
export const liveStreams = pgTable("live_streams", {
  id: id(),
  hostId: uuid("host_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 140 }).notNull(),
  status: liveStatus("status").notNull().default("scheduled"),
  isPrivate: boolean("is_private").notNull().default(false),
  minAge: smallint("min_age").notNull().default(13),
  allowReplay: boolean("allow_replay").notNull().default(false),
  allowGifts: boolean("allow_gifts").notNull().default(true),
  roomName: varchar("room_name", { length: 80 }).notNull(),
  scheduledAt: ts("scheduled_at"),
  startedAt: ts("started_at"),
  endedAt: ts("ended_at"),
  viewerPeak: integer("viewer_peak").notNull().default(0),
  totalViewers: integer("total_viewers").notNull().default(0),
  giftCoins: big("gift_coins").notNull().default(0),
  likeCount: integer("like_count").notNull().default(0),
  announcement: varchar("announcement", { length: 300 }),
  // تعليق مثبّت أعلى البث (ميزة liveExclusive للمضيف)
  pinnedComment: jsonb("pinned_comment").$type<{ id: string; body: string; user: { id: string; username: string; displayName: string } } | null>(),
  battleWithId: uuid("battle_with_id"),
  endedReason: varchar("ended_reason", { length: 32 }),
  createdAt: createdAt(),
}, (t) => [index("live_status_idx").on(t.status, t.startedAt), index("live_host_idx").on(t.hostId)]);
export const liveMembers = pgTable("live_members", {
  liveId: uuid("live_id").notNull().references(() => liveStreams.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 12 }).notNull().default("viewer"), // viewer|guest|moderator|banned|invited
  joinedAt: createdAt(),
  leftAt: ts("left_at"),
}, (t) => [primaryKey({ columns: [t.liveId, t.userId] })]);
export const liveComments = pgTable("live_comments", {
  id: id(),
  liveId: uuid("live_id").notNull().references(() => liveStreams.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: varchar("body", { length: 300 }).notNull(),
  removed: boolean("removed").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("lc_live_idx").on(t.liveId, t.createdAt)]);

// ───────────────────────── Voice rooms ─────────────────────────
/** غرف صوتية جماعية: مقاعد متحدثين، رفع يد، كتم، مشرفون، عامة أو خاصة */
export const voiceRooms = pgTable("voice_rooms", {
  id: id(),
  hostId: uuid("host_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 120 }).notNull(),
  topic: varchar("topic", { length: 300 }),
  isPrivate: boolean("is_private").notNull().default(false),
  status: varchar("status", { length: 12 }).notNull().default("open"), // open|closed
  seatCount: smallint("seat_count").notNull().default(8),
  seatMode: varchar("seat_mode", { length: 12 }).notNull().default("request"), // request: رفع يد وموافقة مشرف | free: أي حاضر يجلس على مقعد فارغ
  roomName: varchar("room_name", { length: 80 }).notNull(),
  peakListeners: integer("peak_listeners").notNull().default(0),
  totalJoins: integer("total_joins").notNull().default(0),
  giftCoins: big("gift_coins").notNull().default(0),
  closedReason: varchar("closed_reason", { length: 32 }),
  closedAt: ts("closed_at"),
  createdAt: createdAt(),
}, (t) => [index("vroom_status_idx").on(t.status, t.createdAt), index("vroom_host_idx").on(t.hostId)]);
export const voiceRoomMembers = pgTable("voice_room_members", {
  roomId: uuid("room_id").notNull().references(() => voiceRooms.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 12 }).notNull().default("member"), // host|moderator|member|invited|banned
  seat: smallint("seat"), // غير فارغ = على المنصة (متحدث)
  handRaisedAt: ts("hand_raised_at"),
  mutedByMod: boolean("muted_by_mod").notNull().default(false),
  joinedAt: ts("joined_at"),
  leftAt: ts("left_at"),
  createdAt: createdAt(),
}, (t) => [
  primaryKey({ columns: [t.roomId, t.userId] }), index("vroom_member_user_idx").on(t.userId),
  // مقعد واحد لكل شخص: القيم الفارغة لا تتعارض في Postgres، فالمستمعون غير مقيّدين
  uniqueIndex("vroom_seat_uq").on(t.roomId, t.seat),
]);

// ───────────────────────── Economy ─────────────────────────
export const wallets = pgTable("wallets", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  coins: big("coins").notNull().default(0),
  promoCoins: big("promo_coins").notNull().default(0),
  diamonds: big("diamonds").notNull().default(0),
  frozen: boolean("frozen").notNull().default(false),
  updatedAt: updatedAt(),
}, (t) => [
  check("wallet_coins_ck", sql`${t.coins} >= 0`),
  check("wallet_promo_ck", sql`${t.promoCoins} >= 0`),
  check("wallet_diamonds_ck", sql`${t.diamonds} >= 0`),
]);

export const walletTransactions = pgTable("wallet_transactions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: txType("type").notNull(),
  currency: walletCurrency("currency").notNull(),
  amount: big("amount").notNull(), // موجب = إيداع، سالب = خصم
  balanceAfter: big("balance_after").notNull(),
  refType: varchar("ref_type", { length: 32 }),
  refId: uuid("ref_id"),
  idempotencyKey: varchar("idempotency_key", { length: 100 }),
  note: text("note"),
  createdAt: createdAt(),
}, (t) => [
  index("wtx_user_idx").on(t.userId, t.createdAt),
  uniqueIndex("wtx_idem_uq").on(t.userId, t.type, t.currency, t.idempotencyKey),
  check("wtx_nonzero_ck", sql`${t.amount} <> 0`),
]);

export const gifts = pgTable("gifts", {
  id: id(),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: jsonb("name").$type<{ ar: string; en: string; fr: string }>().notNull(),
  category: varchar("category", { length: 24 }).notNull(), // roses|bouquets|hearts|stars|premium|animated|rare|seasonal|exclusive
  priceCoins: integer("price_coins").notNull(),
  diamondsValue: integer("diamonds_value").notNull(),
  iconUrl: text("icon_url").notNull(),
  animationUrl: text("animation_url"),
  /** صيغة الحركة: svga (سينمائية) أو none (أيقونة متحركة بسيطة) */
  animFormat: varchar("anim_format", { length: 8 }).notNull().default("none"),
  soundUrl: text("sound_url"),
  /** الهدايا الكبيرة تُعرض بملء الشاشة لكل الحاضرين */
  fullscreen: boolean("fullscreen").notNull().default(false),
  durationMs: integer("duration_ms"),
  rarity: varchar("rarity", { length: 12 }).notNull().default("common"),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  availableFrom: ts("available_from"),
  availableUntil: ts("available_until"),
  /** مصدر الأصول وحالة ترخيصها (whsto = أصلية؛ غيرها يحتاج تأكيد ترخيص قبل التفعيل) */
  source: varchar("source", { length: 24 }).notNull().default("whsto"),
  licenseNote: text("license_note"),
  /** حذف ناعم: الهدايا المرتبطة بمعاملات لا تُحذف نهائياً */
  archivedAt: ts("archived_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("gift_slug_uq").on(t.slug), check("gift_price_ck", sql`${t.priceCoins} > 0`)]);

export const giftTransactions = pgTable("gift_transactions", {
  id: id(),
  giftId: uuid("gift_id").notNull().references(() => gifts.id),
  senderId: uuid("sender_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  receiverId: uuid("receiver_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  liveId: uuid("live_id").references(() => liveStreams.id, { onDelete: "set null" }),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
  storyId: uuid("story_id").references((): AnyPgColumn => stories.id, { onDelete: "set null" }),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  voiceRoomId: uuid("voice_room_id").references(() => voiceRooms.id, { onDelete: "set null" }),
  gameRoomId: uuid("game_room_id").references((): AnyPgColumn => gameRooms.id, { onDelete: "set null" }),
  quantity: integer("quantity").notNull(),
  coinsSpent: big("coins_spent").notNull(),
  diamondsCredited: big("diamonds_credited").notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 100 }).notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("gtx_idem_uq").on(t.senderId, t.idempotencyKey),
  index("gtx_receiver_idx").on(t.receiverId, t.createdAt),
  index("gtx_live_idx").on(t.liveId),
  index("gtx_vroom_idx").on(t.voiceRoomId),
  check("gtx_qty_ck", sql`${t.quantity} > 0 AND ${t.quantity} <= 999`),
  check("gtx_self_ck", sql`${t.senderId} <> ${t.receiverId}`),
]);

export const rechargePackages = pgTable("recharge_packages", {
  id: id(),
  sku: varchar("sku", { length: 64 }).notNull(),
  coins: integer("coins").notNull(),
  bonusCoins: integer("bonus_coins").notNull().default(0),
  priceCents: integer("price_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  googleProductId: varchar("google_product_id", { length: 100 }),
  appleProductId: varchar("apple_product_id", { length: 100 }),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("pkg_sku_uq").on(t.sku), check("pkg_ck", sql`${t.coins} > 0 AND ${t.priceCents} > 0`)]);

export const payments = pgTable("payments", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  packageId: uuid("package_id").references(() => rechargePackages.id),
  campaignId: uuid("campaign_id").references((): AnyPgColumn => campaigns.id, { onDelete: "set null" }), // دفعة تمويل حملة إعلانية
  provider: paymentProvider("provider").notNull(),
  providerRef: varchar("provider_ref", { length: 255 }).notNull(),
  status: paymentStatus("status").notNull().default("pending"),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  coinsCredited: integer("coins_credited").notNull().default(0),
  raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
  failureReason: text("failure_reason"),
  verifiedAt: ts("verified_at"),
  refundedAt: ts("refunded_at"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("pay_ref_uq").on(t.provider, t.providerRef), index("pay_user_idx").on(t.userId, t.createdAt)]);

export const webhookEvents = pgTable("webhook_events", {
  id: varchar("id", { length: 255 }).primaryKey(), // provider event id (replay protection)
  provider: varchar("provider", { length: 24 }).notNull(),
  type: varchar("type", { length: 100 }).notNull(),
  processedAt: ts("processed_at").notNull().defaultNow(),
});

export const payoutRequests = pgTable("payout_requests", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  diamonds: big("diamonds").notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  status: varchar("status", { length: 16 }).notNull().default("requested"), // requested|approved|paid|rejected
  method: jsonb("method").$type<Record<string, unknown>>().notNull().default({}),
  reviewerId: uuid("reviewer_id").references(() => users.id),
  reason: text("reason"),
  createdAt: createdAt(),
  decidedAt: ts("decided_at"),
});

// ───────────────────────── Verification ─────────────────────────
export const verificationRequests = pgTable("verification_requests", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  category: varchar("category", { length: 32 }).notNull(),
  legalName: varchar("legal_name", { length: 140 }).notNull(),
  country: varchar("country", { length: 2 }).notNull(),
  links: jsonb("links").$type<string[]>().notNull().default([]),
  notes: varchar("notes", { length: 2000 }).notNull().default(""),
  status: verificationStatus("status").notNull().default("pending"),
  reviewerId: uuid("reviewer_id").references(() => users.id),
  decisionReason: text("decision_reason"),
  createdAt: createdAt(),
  decidedAt: ts("decided_at"),
  expiresAt: ts("expires_at"),
}, (t) => [index("vr_status_idx").on(t.status, t.createdAt), index("vr_user_idx").on(t.userId)]);
/** أنواع التوثيق التي تديرها الإدارة: الشارة واللون والوصف والشروط والمزايا لكل نوع */
export type VerificationBenefits = {
  avatarFrame?: boolean; // إطار ملوّن حول الصورة في الملف الشخصي
  animatedAvatar?: boolean; // صورة شخصية متحركة دون منح منفصل
  backgroundKinds?: string[]; // أنواع خلفيات الملف المتاحة لهذا النوع (BG_KINDS)
  searchBoost?: boolean; // أولوية معتدلة في نتائج البحث عن الحسابات
  reachBoost?: boolean; // انتشار أوسع: وزن أعلى لمنشورات الحساب في «لك» والاستكشاف والريلز
  videoLinks?: boolean; // رابط قابل للنقر على الريلز والفيديو
  liveExclusive?: boolean; // في البث: ظهور مميز في القائمة، تثبيت تعليق، وتمييز التعليقات
  prioritySupport?: boolean; // دعم مباشر عبر البريد بأولوية
};
export type I18nText = { ar?: string; en?: string; fr?: string };
export const verificationTypes = pgTable("verification_types", {
  key: varchar("key", { length: 32 }).primaryKey(),
  name: jsonb("name").$type<I18nText>().notNull().default({}),
  description: jsonb("description").$type<I18nText>().notNull().default({}),
  requirements: jsonb("requirements").$type<I18nText>().notNull().default({}),
  color: varchar("color", { length: 9 }).notNull().default("#3B82F6"),
  icon: varchar("icon", { length: 16 }).notNull().default("check"), // check|star|crown|shield|building|mic|flame|diamond
  benefits: jsonb("benefits").$type<VerificationBenefits>().notNull().default({}),
  defaultMonths: integer("default_months"),
  // سعر الشهر بالعملات؛ فارغ = لا يُشترى (يُمنح بالمراجعة أو من الإدارة فقط)
  priceCoins: integer("price_coins"),
  // سعر الاشتراك الشهري بالسنت الأمريكي (السنوي = 10 أشهر)، وأيام التجربة المجانية لأول اشتراك
  priceCents: integer("price_cents"),
  trialDays: integer("trial_days").notNull().default(0),
  requestable: boolean("requestable").notNull().default(true),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});
/** سجل التوثيق: كل منح أو تغيير أو تمديد أو سحب أو انتهاء، مع المنفّذ والسبب الداخلي */
export const verificationLog = pgTable("verification_log", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  action: varchar("action", { length: 12 }).notNull(), // grant|change|extend|revoke|expire
  typeKey: varchar("type_key", { length: 32 }),
  prevTypeKey: varchar("prev_type_key", { length: 32 }),
  source: varchar("source", { length: 12 }).notNull(), // request|admin|system|legacy
  requestId: uuid("request_id").references(() => verificationRequests.id, { onDelete: "set null" }),
  reason: text("reason"),
  expiresAt: ts("expires_at"),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("vlog_user_idx").on(t.userId, t.createdAt)]);
export const verificationDocuments = pgTable("verification_documents", {
  id: id(),
  requestId: uuid("request_id").notNull().references(() => verificationRequests.id, { onDelete: "cascade" }),
  mediaId: uuid("media_id").notNull().references(() => media.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 32 }).notNull(), // id_card|passport|business_registration|other
  createdAt: createdAt(),
});

/** اشتراكات التوثيق المدفوعة بالبطاقة (Stripe): الحالة مصدرها أحداث المزوّد الموقّعة فقط */
export const verificationSubscriptions = pgTable("verification_subscriptions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  typeKey: varchar("type_key", { length: 32 }).notNull(),
  provider: varchar("provider", { length: 16 }).notNull().default("stripe"),
  providerRef: varchar("provider_ref", { length: 255 }).notNull(),
  customerRef: varchar("customer_ref", { length: 255 }),
  status: varchar("status", { length: 24 }).notNull(), // trialing|active|past_due|canceled|unpaid|incomplete...
  interval: varchar("interval", { length: 8 }).notNull().default("month"),
  amountCents: integer("amount_cents").notNull().default(0),
  currentPeriodEnd: ts("current_period_end"),
  trialEnd: ts("trial_end"),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  lastEventAt: ts("last_event_at"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("vsub_ref_uq").on(t.provider, t.providerRef), index("vsub_user_idx").on(t.userId, t.createdAt)]);

/** طلبات الدعم المباشر عبر البريد (ميزة prioritySupport) */
export const supportRequests = pgTable("support_requests", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subject: varchar("subject", { length: 140 }).notNull(),
  body: text("body").notNull(),
  priority: boolean("priority").notNull().default(false),
  status: varchar("status", { length: 16 }).notNull().default("open"), // open|answered|closed
  emailed: boolean("emailed").notNull().default(false),
  reply: text("reply"),
  repliedAt: timestamp("replied_at", { withTimezone: true }),
  repliedBy: uuid("replied_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("support_user_idx").on(t.userId, t.createdAt), index("support_status_idx").on(t.status, t.createdAt)]);

// ───────────────────────── Communities / Rooms ─────────────────────────
export const communityRoles = pgTable("community_roles", {
  id: id(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 40 }).notNull(),
  color: varchar("color", { length: 9 }),
  permissions: jsonb("permissions").$type<string[]>().notNull().default([]),
  position: integer("position").notNull().default(0),
  isDefault: boolean("is_default").notNull().default(false),
});
export const communityMembers = pgTable("community_members", {
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  roleId: uuid("role_id").references(() => communityRoles.id, { onDelete: "set null" }),
  status: varchar("status", { length: 12 }).notNull().default("member"), // member|pending|banned
  nickname: varchar("nickname", { length: 40 }),
  joinedAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.communityId, t.userId] }), index("cmem_user_idx").on(t.userId)]);
export const channels = pgTable("channels", {
  id: id(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 60 }).notNull(),
  type: channelType("type").notNull(),
  purpose: roomPurpose("purpose").notNull().default("general"),
  category: varchar("category", { length: 40 }),
  topic: varchar("topic", { length: 300 }),
  position: integer("position").notNull().default(0),
  allowedRoleIds: jsonb("allowed_role_ids").$type<string[]>(),
  userLimit: integer("user_limit"),
  createdAt: createdAt(),
}, (t) => [index("chan_comm_idx").on(t.communityId, t.position)]);
export const channelMessages = pgTable("channel_messages", {
  id: id(),
  channelId: uuid("channel_id").notNull().references(() => channels.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  body: varchar("body", { length: 4000 }),
  mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
  replyToId: uuid("reply_to_id"),
  pinned: boolean("pinned").notNull().default(false),
  editedAt: ts("edited_at"),
  deletedAt: ts("deleted_at"),
  createdAt: createdAt(),
}, (t) => [index("chmsg_chan_idx").on(t.channelId, t.createdAt)]);
export const communityInvites = pgTable("community_invites", {
  code: varchar("code", { length: 16 }).primaryKey(),
  communityId: uuid("community_id").notNull().references(() => communities.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  maxUses: integer("max_uses"),
  uses: integer("uses").notNull().default(0),
  expiresAt: ts("expires_at"),
  createdAt: createdAt(),
});
export const communityEvents = pgTable("community_events", {
  id: id(),
  communityId: uuid("community_id").references(() => communities.id, { onDelete: "cascade" }),
  friendGroupId: uuid("friend_group_id").references(() => friendGroups.id, { onDelete: "cascade" }),
  channelId: uuid("channel_id").references(() => channels.id, { onDelete: "set null" }),
  creatorId: uuid("creator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 120 }).notNull(),
  description: varchar("description", { length: 2000 }).notNull().default(""),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at"),
  createdAt: createdAt(),
});
export const eventRsvps = pgTable("event_rsvps", {
  eventId: uuid("event_id").notNull().references(() => communityEvents.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 10 }).notNull(), // going|interested|no
}, (t) => [primaryKey({ columns: [t.eventId, t.userId] })]);

// ───────────────────────── Competitions / Games / Rewards ─────────────────────────
export const competitions = pgTable("competitions", {
  id: id(),
  title: jsonb("title").$type<{ ar: string; en: string; fr: string }>().notNull(),
  description: jsonb("description").$type<{ ar: string; en: string; fr: string }>().notNull(),
  period: varchar("period", { length: 10 }).notNull(), // daily|weekly|monthly|global|custom
  metric: varchar("metric", { length: 24 }).notNull(), // post_likes|gifts_received|game_score|hashtag_posts
  hashtag: varchar("hashtag", { length: 100 }),
  gameSlug: varchar("game_slug", { length: 48 }),
  rules: text("rules").notNull(),
  prize: text("prize").notNull(),
  rewardXp: integer("reward_xp").notNull().default(0),
  rewardCoins: integer("reward_coins").notNull().default(0),
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  status: varchar("status", { length: 12 }).notNull().default("scheduled"), // scheduled|running|finalized|cancelled
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: createdAt(),
});
export const competitionEntries = pgTable("competition_entries", {
  competitionId: uuid("competition_id").notNull().references(() => competitions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  score: big("score").notNull().default(0),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "set null" }),
  disqualified: boolean("disqualified").notNull().default(false),
  rank: integer("rank"),
  joinedAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.competitionId, t.userId] }), index("ce_score_idx").on(t.competitionId, t.score)]);

export const games = pgTable("games", {
  id: id(),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: jsonb("name").$type<{ ar: string; en: string; fr: string }>().notNull(),
  minPlayers: smallint("min_players").notNull().default(1),
  maxPlayers: smallint("max_players").notNull().default(2),
  maxScorePerSecond: integer("max_score_per_second").notNull().default(100), // anti-cheat
  active: boolean("active").notNull().default(true),
  /** إعدادات الإدارة لكل لعبة: مستويات AI المسموحة، الدردشة والصوت والهدايا، مهلة العودة الافتراضية... */
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
}, (t) => [uniqueIndex("game_slug_uq").on(t.slug)]);
export const gameSessions = pgTable("game_sessions", {
  id: id(),
  gameId: uuid("game_id").notNull().references(() => games.id),
  hostId: uuid("host_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("waiting"), // waiting|playing|finished|abandoned
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  winnerId: uuid("winner_id").references(() => users.id),
  conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
  voiceRoomId: uuid("voice_room_id").references(() => voiceRooms.id, { onDelete: "set null" }),
  /** غرفة اللعب الدائمة التي جرت فيها المباراة (إن وُجدت) */
  roomId: uuid("room_id").references((): AnyPgColumn => gameRooms.id, { onDelete: "set null" }),
  mode: varchar("mode", { length: 8 }).notNull().default("1v1"), // 1v1|2v2|ffa
  kind: varchar("kind", { length: 10 }).notNull().default("friend"), // friend|voice|room|match|ai|solo
  /** المقاعد التي يلعبها الذكاء الاصطناعي: { "1": "hard" } */
  aiSeats: jsonb("ai_seats").$type<Record<string, string>>().notNull().default({}),
  moveSeq: integer("move_seq").notNull().default(0),
  pausedAt: ts("paused_at"),
  pauseReason: varchar("pause_reason", { length: 24 }),
  /** المباريات بين بشر فقط تدخل التصنيف؛ مباريات AI تُحفظ منفصلة */
  rated: boolean("rated").notNull().default(true),
  statsAt: ts("stats_at"),
  startedAt: ts("started_at"),
  finishedAt: ts("finished_at"),
  createdAt: createdAt(),
}, (t) => [index("gsess_room_idx").on(t.roomId, t.createdAt), index("gsess_status_idx").on(t.status, t.createdAt)]);
export const gamePlayers = pgTable("game_players", {
  sessionId: uuid("session_id").notNull().references(() => gameSessions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  seat: smallint("seat").notNull(),
  score: integer("score").notNull().default(0),
  state: varchar("state", { length: 12 }).notNull().default("invited"), // invited|joined|left
  team: smallint("team"),
  /** لاعب بديل يتحكم مؤقتاً بهذا المقعد بموافقة المالك (متحكم واحد فقط في أي لحظة) */
  controllerId: uuid("controller_id").references(() => users.id, { onDelete: "set null" }),
  /** AI يلعب مكان اللاعب الغائب حتى يعود (سياسة الغرفة) */
  aiTakeover: boolean("ai_takeover").notNull().default(false),
  disconnectedAt: ts("disconnected_at"),
  absentDeadline: ts("absent_deadline"),
  result: varchar("result", { length: 6 }), // win|loss|draw
}, (t) => [primaryKey({ columns: [t.sessionId, t.userId] }), index("gplayer_user_idx").on(t.userId)]);
export const gameScores = pgTable("game_scores", {
  id: id(),
  gameId: uuid("game_id").notNull().references(() => games.id),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  score: integer("score").notNull(),
  durationMs: integer("duration_ms").notNull(),
  flagged: boolean("flagged").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [index("gs_game_idx").on(t.gameId, t.score)]);

// ───────────────────────── Game rooms (persistent) ─────────────────────────
/** غرفة لعب دائمة: تبقى مفتوحة حتى يغلقها مالكها، ولا تُحذف بانتهاء المباراة */
export const gameRooms = pgTable("game_rooms", {
  id: id(),
  code: varchar("code", { length: 12 }).notNull(),
  gameId: uuid("game_id").notNull().references(() => games.id),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 80 }).notNull(),
  isPublic: boolean("is_public").notNull().default(false),
  status: varchar("status", { length: 10 }).notNull().default("open"), // open|locked|closed
  settings: jsonb("settings").$type<Record<string, unknown>>().notNull().default({}),
  /** اسم غرفة LiveKit الداخلي (gr_<uuid>) — لا يُرسل للعملاء */
  rtcRoom: varchar("rtc_room", { length: 80 }).notNull(),
  matchesPlayed: integer("matches_played").notNull().default(0),
  closedReason: varchar("closed_reason", { length: 40 }),
  closedAt: ts("closed_at"),
  lastActivityAt: ts("last_activity_at").notNull().defaultNow(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("groom_code_uq").on(t.code), index("groom_list_idx").on(t.status, t.isPublic, t.lastActivityAt), index("groom_owner_idx").on(t.ownerId)]);

/** العضوية الدائمة وصلاحيات المشرفين محفوظة على الخادم */
export const gameRoomMembers = pgTable("game_room_members", {
  roomId: uuid("room_id").notNull().references(() => gameRooms.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: varchar("role", { length: 12 }).notNull().default("member"), // owner|moderator|member
  state: varchar("state", { length: 12 }).notNull().default("member"), // member|invited|requested|banned
  /** صلاحيات المشرف المنفصلة: requests|spectators|queue|mute|kick|mic|manage */
  perms: jsonb("perms").$type<string[]>().notNull().default([]),
  chatMutedUntil: ts("chat_muted_until"),
  mic: varchar("mic", { length: 10 }).notNull().default("none"), // none|requested|granted
  micMuted: boolean("mic_muted").notNull().default(false),
  wins: integer("wins").notNull().default(0),
  invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
  lastSeenAt: ts("last_seen_at"),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.roomId, t.userId] }), index("groom_member_user_idx").on(t.userId, t.state)]);

/** طابور المباريات القادمة: ترتيب ثابت ووقت دخول، وشريك اختياري للعب الثنائي */
export const gameRoomQueue = pgTable("game_room_queue", {
  roomId: uuid("room_id").notNull().references(() => gameRooms.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  partnerId: uuid("partner_id").references(() => users.id, { onDelete: "set null" }),
  partnerAccepted: boolean("partner_accepted").notNull().default(false),
  pos: integer("pos").notNull(),
  enqueuedAt: ts("enqueued_at").notNull().defaultNow(),
  notifiedAt: ts("notified_at"),
}, (t) => [primaryKey({ columns: [t.roomId, t.userId] }), index("groom_queue_idx").on(t.roomId, t.pos)]);

export const gameRoomMessages = pgTable("game_room_messages", {
  id: id(),
  roomId: uuid("room_id").notNull().references(() => gameRooms.id, { onDelete: "cascade" }),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }), // null = رسالة نظام
  kind: varchar("kind", { length: 10 }).notNull().default("text"), // text|quick|emoji|system|gift
  body: text("body"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  reactions: jsonb("reactions").$type<Record<string, string[]>>().notNull().default({}),
  deletedAt: ts("deleted_at"),
  createdAt: createdAt(),
}, (t) => [index("groom_msg_idx").on(t.roomId, t.createdAt)]);

/** سجل أحداث لكل غرفة ومباراة (دخول، طرد، بدء، انقطاع، عودة، بديل...) */
export const gameRoomEvents = pgTable("game_room_events", {
  id: id(),
  roomId: uuid("room_id").references(() => gameRooms.id, { onDelete: "cascade" }),
  sessionId: uuid("session_id").references(() => gameSessions.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  type: varchar("type", { length: 40 }).notNull(),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
}, (t) => [index("groom_ev_room_idx").on(t.roomId, t.createdAt), index("groom_ev_session_idx").on(t.sessionId), index("groom_ev_type_idx").on(t.type, t.createdAt)]);

/** سجل الحركات: تسلسل فريد لكل مباراة، ومعرّف العميل يمنع تنفيذ الحركة نفسها مرتين */
export const gameMoves = pgTable("game_moves", {
  sessionId: uuid("session_id").notNull().references(() => gameSessions.id, { onDelete: "cascade" }),
  seq: integer("seq").notNull(),
  seat: smallint("seat").notNull(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }), // null = AI
  move: jsonb("move").$type<Record<string, unknown>>().notNull(),
  clientMoveId: varchar("client_move_id", { length: 64 }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.sessionId, t.seq] }), uniqueIndex("gmove_client_uq").on(t.sessionId, t.clientMoveId).where(sql`${t.clientMoveId} is not null`)]);

/** إحصائيات كل لاعب لكل لعبة؛ مباريات AI منفصلة ولا تدخل التصنيف */
export const gameStats = pgTable("game_stats", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  matches: integer("matches").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  draws: integer("draws").notNull().default(0),
  points: integer("points").notNull().default(0),
  streak: integer("streak").notNull().default(0),
  lossStreak: integer("loss_streak").notNull().default(0),
  bestStreak: integer("best_streak").notNull().default(0),
  playSeconds: integer("play_seconds").notNull().default(0),
  rating: integer("rating").notNull().default(1000),
  aiMatches: integer("ai_matches").notNull().default(0),
  aiWins: integer("ai_wins").notNull().default(0),
  lastPlayedAt: ts("last_played_at"),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.gameId] }), index("gstats_rating_idx").on(t.gameId, t.rating), index("gstats_wins_idx").on(t.gameId, t.wins)]);

/** المطابقة العشوائية: طلب بحث نشط واحد لكل مستخدم */
export const matchmakingTickets = pgTable("matchmaking_tickets", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  gameId: uuid("game_id").notNull().references(() => games.id, { onDelete: "cascade" }),
  mode: varchar("mode", { length: 8 }).notNull().default("1v1"),
  partnerId: uuid("partner_id").references(() => users.id, { onDelete: "set null" }),
  rating: integer("rating").notNull().default(1000),
  status: varchar("status", { length: 10 }).notNull().default("searching"), // searching|matched|cancelled|expired
  sessionId: uuid("session_id").references(() => gameSessions.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("mm_search_idx").on(t.gameId, t.mode, t.status, t.createdAt), uniqueIndex("mm_active_uq").on(t.userId).where(sql`${t.status} = 'searching'`)]);

/** حظر من الألعاب تفرضه الإدارة (until فارغ = دائم) */
export const gameBans = pgTable("game_bans", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  until: ts("until"),
  reason: text("reason").notNull(),
  bannedBy: uuid("banned_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const achievements = pgTable("achievements", {
  id: id(),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: jsonb("name").$type<{ ar: string; en: string; fr: string }>().notNull(),
  description: jsonb("description").$type<{ ar: string; en: string; fr: string }>().notNull(),
  icon: varchar("icon", { length: 48 }).notNull(),
  xp: integer("xp").notNull().default(0),
}, (t) => [uniqueIndex("ach_slug_uq").on(t.slug)]);
export const userAchievements = pgTable("user_achievements", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  achievementId: uuid("achievement_id").notNull().references(() => achievements.id, { onDelete: "cascade" }),
  earnedAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.achievementId] })]);
export const xpEvents = pgTable("xp_events", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),
  reason: varchar("reason", { length: 48 }).notNull(),
  refId: uuid("ref_id"),
  createdAt: createdAt(),
}, (t) => [index("xp_user_idx").on(t.userId, t.createdAt), uniqueIndex("xp_ref_uq").on(t.userId, t.reason, t.refId)]);

// ───────────────────────── Stickers ─────────────────────────
export const stickerPacks = pgTable("sticker_packs", {
  id: id(),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: jsonb("name").$type<{ ar: string; en: string; fr: string }>().notNull(),
  creatorId: uuid("creator_id").references(() => users.id, { onDelete: "set null" }),
  isAnimated: boolean("is_animated").notNull().default(false),
  isPremium: boolean("is_premium").notNull().default(false),
  priceCoins: integer("price_coins").notNull().default(0),
  season: varchar("season", { length: 24 }),
  status: varchar("status", { length: 12 }).notNull().default("published"), // draft|pending|published|rejected
  sort: integer("sort").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("sp_slug_uq").on(t.slug)]);
export const stickers = pgTable("stickers", {
  id: id(),
  packId: uuid("pack_id").notNull().references(() => stickerPacks.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  emoji: varchar("emoji", { length: 16 }),
  position: integer("position").notNull().default(0),
});
export const userStickerPacks = pgTable("user_sticker_packs", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  packId: uuid("pack_id").notNull().references(() => stickerPacks.id, { onDelete: "cascade" }),
  acquiredAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.packId] })]);
export const stickerUsage = pgTable("sticker_usage", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stickerId: uuid("sticker_id").notNull().references(() => stickers.id, { onDelete: "cascade" }),
  favorite: boolean("favorite").notNull().default(false),
  lastUsedAt: ts("last_used_at").notNull().defaultNow(),
  uses: integer("uses").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.userId, t.stickerId] })]);

// ───────────────────────── Notifications & Reports ─────────────────────────
export const notifications = pgTable("notifications", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: varchar("type", { length: 40 }).notNull(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "cascade" }),
  entityType: varchar("entity_type", { length: 32 }),
  entityId: uuid("entity_id"),
  data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
  readAt: ts("read_at"),
  createdAt: createdAt(),
}, (t) => [index("notif_user_idx").on(t.userId, t.createdAt)]);

export const reports = pgTable("reports", {
  id: id(),
  reporterId: uuid("reporter_id").references(() => users.id, { onDelete: "cascade" }), // NULL = بلاغ آلي (AI)
  targetType: varchar("target_type", { length: 24 }).notNull(), // user|post|comment|message|story|live|community|ad
  targetId: uuid("target_id").notNull(),
  reason: varchar("reason", { length: 32 }).notNull(),
  details: varchar("details", { length: 2000 }).notNull().default(""),
  /** 1 عادي، 2 مهم، 3 عاجل (سلامة القاصرين، إيذاء النفس، التهديد...) ويرتفع مع تعدد المبلّغين */
  priority: smallint("priority").notNull().default(1),
  /** صاحب المحتوى وقت البلاغ، ولقطة من المحتوى تبقى للمراجعة حتى لو حُذف */
  ownerId: uuid("owner_id").references(() => users.id, { onDelete: "set null" }),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull().default({}),
  status: reportStatus("status").notNull().default("open"),
  handledBy: uuid("handled_by").references(() => users.id),
  resolution: text("resolution"),
  createdAt: createdAt(),
  handledAt: ts("handled_at"),
}, (t) => [index("reports_status_idx").on(t.status, t.createdAt), index("reports_target_idx").on(t.targetType, t.targetId)]);

/**
 * سجل قرارات الإشراف على حساب (تحذير، إزالة محتوى، تقييد، إيقاف، حظر) مع الاستئناف.
 * يُعرض لصاحب الحساب في «حالة حسابي» ويُراجع في مركز البلاغات.
 */
export const moderationActions = pgTable("moderation_actions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reportId: uuid("report_id").references(() => reports.id, { onDelete: "set null" }),
  targetType: varchar("target_type", { length: 24 }),
  targetId: uuid("target_id"),
  action: varchar("action", { length: 24 }).notNull(), // warn|remove_content|limit|suspend|ban
  reason: varchar("reason", { length: 32 }),
  note: varchar("note", { length: 1000 }).notNull().default(""),
  until: ts("until"),
  byId: uuid("by_id").references(() => users.id, { onDelete: "set null" }),
  reversedAt: ts("reversed_at"),
  appealStatus: varchar("appeal_status", { length: 12 }).notNull().default("none"), // none|pending|accepted|rejected
  appealText: varchar("appeal_text", { length: 2000 }),
  appealedAt: ts("appealed_at"),
  appealNote: varchar("appeal_note", { length: 1000 }),
  appealHandledBy: uuid("appeal_handled_by").references(() => users.id, { onDelete: "set null" }),
  appealHandledAt: ts("appeal_handled_at"),
  createdAt: createdAt(),
}, (t) => [index("modact_user_idx").on(t.userId, t.createdAt), index("modact_appeal_idx").on(t.appealStatus, t.appealedAt), index("modact_target_idx").on(t.targetType, t.targetId)]);

// ───────────────────────── Promotion & Ads ─────────────────────────
export const advertisers = pgTable("advertisers", {
  id: id(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  businessName: varchar("business_name", { length: 120 }).notNull(),
  website: varchar("website", { length: 200 }),
  country: varchar("country", { length: 2 }).notNull(),
  billingEmail: varchar("billing_email", { length: 254 }).notNull(),
  taxId: varchar("tax_id", { length: 64 }),
  status: varchar("status", { length: 12 }).notNull().default("pending"), // pending|approved|suspended
  createdAt: createdAt(),
}, (t) => [uniqueIndex("adv_owner_uq").on(t.ownerId)]);

/** حملة موحدة: ترويج منشور (boost) أو إعلان معلن */
export const campaigns = pgTable("campaigns", {
  id: id(),
  kind: varchar("kind", { length: 10 }).notNull(), // boost|ad
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  advertiserId: uuid("advertiser_id").references(() => advertisers.id, { onDelete: "cascade" }),
  postId: uuid("post_id").references(() => posts.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  objective: varchar("objective", { length: 20 }).notNull(), // reach|video_views|profile_visits|engagement|traffic
  format: varchar("format", { length: 16 }).notNull().default("sponsored_post"), // sponsored_post|image|video
  creative: jsonb("creative").$type<{ headline?: string; body?: string; mediaId?: string; ctaUrl?: string; ctaLabel?: string }>().notNull().default({}),
  targeting: jsonb("targeting").$type<{ countries?: string[]; ageMin?: number; ageMax?: number; interests?: string[]; languages?: string[] }>().notNull().default({}),
  placements: jsonb("placements").$type<string[]>().notNull().default(["feed"]),
  budgetMinor: big("budget_minor").notNull(), // boosts: coins ; ads: cents
  spentMinor: big("spent_minor").notNull().default(0),
  spentMicros: big("spent_micros").notNull().default(0), // دقة أعلى: مليون جزء من الوحدة
  cpmMinor: integer("cpm_minor").notNull(), // تكلفة 1000 ظهور
  cpcMinor: integer("cpc_minor").notNull().default(0),
  frequencyCap: smallint("frequency_cap").notNull().default(3), // ظهورات/مستخدم/يوم
  startsAt: ts("starts_at").notNull(),
  endsAt: ts("ends_at").notNull(),
  status: campaignStatus("status").notNull().default("pending_review"),
  reviewerId: uuid("reviewer_id").references(() => users.id),
  reviewReason: text("review_reason"),
  impressions: big("impressions").notNull().default(0),
  reach: big("reach").notNull().default(0),
  clicks: big("clicks").notNull().default(0),
  videoViews: big("video_views").notNull().default(0),
  engagements: big("engagements").notNull().default(0),
  profileVisits: big("profile_visits").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("camp_status_idx").on(t.status, t.startsAt, t.endsAt),
  index("camp_owner_idx").on(t.ownerId),
  check("camp_budget_ck", sql`${t.budgetMinor} > 0 AND ${t.spentMinor} >= 0 AND ${t.spentMinor} <= ${t.budgetMinor}`),
]);
export const adEvents = pgTable("ad_events", {
  id: id(),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  type: adEventType("type").notNull(),
  placement: varchar("placement", { length: 16 }).notNull(),
  costMicros: big("cost_micros").notNull().default(0),
  token: varchar("token", { length: 64 }).notNull(), // رمز موقّع لمنع التزوير والتكرار
  valid: boolean("valid").notNull().default(true),
  invalidReason: varchar("invalid_reason", { length: 32 }),
  day: date("day").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("adev_token_type_uq").on(t.token, t.type),
  index("adev_campaign_idx").on(t.campaignId, t.createdAt),
  index("adev_freq_idx").on(t.campaignId, t.userId, t.day),
]);
export const adFeedback = pgTable("ad_feedback", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  campaignId: uuid("campaign_id").notNull().references(() => campaigns.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 24 }).notNull(), // irrelevant|repetitive|offensive|misleading
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.campaignId] })]);
export const invoices = pgTable("invoices", {
  id: id(),
  advertiserId: uuid("advertiser_id").notNull().references(() => advertisers.id, { onDelete: "cascade" }),
  number: varchar("number", { length: 32 }).notNull(),
  amountCents: integer("amount_cents").notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("USD"),
  status: varchar("status", { length: 12 }).notNull().default("open"), // open|paid|void
  periodStart: date("period_start").notNull(),
  periodEnd: date("period_end").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("inv_number_uq").on(t.number)]);

// ───────────────────────── Creators ─────────────────────────
export const creatorProfiles = pgTable("creator_profiles", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  status: varchar("status", { length: 12 }).notNull().default("applied"), // applied|active|suspended|revoked
  applicationId: uuid("application_id"),
  decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
  decidedAt: ts("decided_at"),
  category: varchar("category", { length: 40 }),
  subscriptionPriceCoins: integer("subscription_price_coins"),
  payoutEligible: boolean("payout_eligible").notNull().default(false),
  kycStatus: varchar("kyc_status", { length: 16 }).notNull().default("none"), // none|pending|verified|rejected
  createdAt: createdAt(),
});
export const creatorSubscriptions = pgTable("creator_subscriptions", {
  creatorId: uuid("creator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  subscriberId: uuid("subscriber_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  priceCoins: integer("price_coins").notNull(),
  currentPeriodEnd: ts("current_period_end").notNull(),
  cancelled: boolean("cancelled").notNull().default(false),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.creatorId, t.subscriberId] })]);

/** طلبات الانضمام إلى استوديو المبدعين: لا عضوية قبل تسجيل قرار القبول هنا */
export const creatorApplications = pgTable("creator_applications", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  displayName: varchar("display_name", { length: 64 }).notNull(),
  country: varchar("country", { length: 2 }),
  profileUrl: varchar("profile_url", { length: 300 }).notNull(),
  category: varchar("category", { length: 40 }).notNull(),
  activity: varchar("activity", { length: 1000 }).notNull(),
  description: varchar("description", { length: 600 }).notNull(),
  followerCount: integer("follower_count").notNull().default(0),
  viewCount: big("view_count").notNull().default(0),
  acceptedTerms: boolean("accepted_terms").notNull().default(false),
  status: varchar("status", { length: 12 }).notNull().default("new"), // new|in_review|approved|rejected|needs_info|withdrawn
  eligibility: jsonb("eligibility").$type<Record<string, unknown>>().notNull().default({}),
  infoRequest: varchar("info_request", { length: 1000 }),
  infoResponse: varchar("info_response", { length: 2000 }),
  adminNote: varchar("admin_note", { length: 2000 }),
  decisionReason: varchar("decision_reason", { length: 1000 }),
  autoDecided: boolean("auto_decided").notNull().default(false),
  reviewerId: uuid("reviewer_id").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
  decidedAt: ts("decided_at"),
}, (t) => [
  index("capp_status_idx").on(t.status, t.createdAt),
  index("capp_user_idx").on(t.userId, t.createdAt),
  uniqueIndex("capp_open_uq").on(t.userId).where(sql`${t.status} IN ('new','in_review','needs_info')`),
]);

// ───────────────────────── Identity & discovery ─────────────────────────
/** مكتبة صور WHSTO: صور البروفايل (ذكور/إناث/عامة) وصور حالات الحساب منفصلة بالنوع */
export const avatarAssets = pgTable("avatar_assets", {
  id: id(),
  kind: varchar("kind", { length: 8 }).notNull(), // avatar|status
  category: varchar("category", { length: 24 }).notNull(), // avatar: male|female|neutral — status: banned|suspended|...
  key: varchar("key", { length: 120 }).notNull(), // builtin:avatars/m/m01.webp أو upload:<name>
  url: text("url").notNull(),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  usageCount: integer("usage_count").notNull().default(0),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("avatar_key_uq").on(t.key), index("avatar_pick_idx").on(t.kind, t.category, t.active, t.usageCount)]);

export const countryChangeRequests = pgTable("country_change_requests", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fromCountry: varchar("from_country", { length: 2 }),
  toCountry: varchar("to_country", { length: 2 }).notNull(),
  reason: varchar("reason", { length: 1000 }).notNull(),
  status: varchar("status", { length: 10 }).notNull().default("pending"), // pending|approved|rejected|cancelled
  reviewerId: uuid("reviewer_id").references(() => users.id, { onDelete: "set null" }),
  reviewNote: varchar("review_note", { length: 1000 }),
  createdAt: createdAt(),
  decidedAt: ts("decided_at"),
}, (t) => [
  index("ccr_status_idx").on(t.status, t.createdAt),
  index("ccr_user_idx").on(t.userId, t.createdAt),
  uniqueIndex("ccr_pending_uq").on(t.userId).where(sql`${t.status} = 'pending'`),
]);

/** اقتراحات أخفاها المستخدم فلا تعود للظهور */
export const suggestionDismissals = pgTable("suggestion_dismissals", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  targetId: uuid("target_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.targetId] })]);

/** مزامنة جهات الاتصال (اختيارية): تُحفظ بصمات HMAC للأرقام فقط، لا الأرقام نفسها */
export const contactHashes = pgTable("contact_hashes", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  hash: varchar("hash", { length: 64 }).notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.hash] }), index("chash_hash_idx").on(t.hash)]);
export const contactMatches = pgTable("contact_matches", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  matchId: uuid("match_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.matchId] })]);

// ───────────────────────── AI ─────────────────────────
export const aiSettings = pgTable("ai_settings", {
  feature: varchar("feature", { length: 32 }).primaryKey(), // assistant|caption|hashtags|translate|moderation|image|...
  provider: varchar("provider", { length: 16 }).notNull(), // anthropic|openai
  model: varchar("model", { length: 64 }).notNull(),
  enabled: boolean("enabled").notNull().default(true),
  dailyUserLimit: integer("daily_user_limit").notNull().default(50),
  maxOutputTokens: integer("max_output_tokens").notNull().default(1024),
  systemPrompt: text("system_prompt"),
  updatedAt: updatedAt(),
});
export const aiUsage = pgTable("ai_usage", {
  id: id(),
  userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
  feature: varchar("feature", { length: 32 }).notNull(),
  provider: varchar("provider", { length: 16 }).notNull(),
  model: varchar("model", { length: 64 }).notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costMicros: big("cost_micros").notNull().default(0),
  status: varchar("status", { length: 12 }).notNull(), // ok|error|blocked|limited
  error: text("error"),
  latencyMs: integer("latency_ms"),
  createdAt: createdAt(),
}, (t) => [index("ai_user_idx").on(t.userId, t.createdAt), index("ai_created_idx").on(t.createdAt)]);
export const aiConversations = pgTable("ai_conversations", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 120 }).notNull().default(""),
  messages: jsonb("messages").$type<Array<{ role: "user" | "assistant"; content: string; at: string }>>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

// ───────────────────────── Admin, CMS, Audit ─────────────────────────
export const auditLogs = pgTable("audit_logs", {
  id: big("id").primaryKey().generatedAlwaysAsIdentity(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  actorRole: varchar("actor_role", { length: 32 }),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("target_type", { length: 32 }),
  targetId: varchar("target_id", { length: 64 }),
  before: jsonb("before"),
  after: jsonb("after"),
  /** سبب الإجراء كما كتبه المدير (يُستخرج من after.reason إن لم يُمرَّر) */
  reason: text("reason"),
  /** نتيجة التنفيذ: ok | denied | failed */
  result: varchar("result", { length: 12 }).notNull().default("ok"),
  ip: varchar("ip", { length: 64 }),
  createdAt: createdAt(),
}, (t) => [index("audit_created_idx").on(t.createdAt), index("audit_target_idx").on(t.targetType, t.targetId), index("audit_actor_idx").on(t.actorId, t.createdAt)]);

/** صلاحية إدارية إضافية لحساب معين (فوق صلاحيات دوره) حتى تاريخ انتهاء؛ يمنحها المدير العام وحده */
export const adminGrants = pgTable("admin_grants", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  permission: varchar("permission", { length: 48 }).notNull(),
  expiresAt: ts("expires_at"),
  reason: varchar("reason", { length: 500 }).notNull(),
  grantedBy: uuid("granted_by").references(() => users.id, { onDelete: "set null" }),
  revokedAt: ts("revoked_at"),
  revokedBy: uuid("revoked_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("admin_grants_user_idx").on(t.userId)]);

/** تفاعل المشاهدين مع ملصقات الريلز (تصويت أو إجابة سؤال) — بنفس طريقة ملصقات القصص */
export const postInteractions = pgTable("post_interactions", {
  postId: uuid("post_id").notNull().references(() => posts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  stickerIndex: smallint("sticker_index").notNull(),
  kind: varchar("kind", { length: 12 }).notNull(), // poll_vote|answer
  value: varchar("value", { length: 500 }).notNull(),
  createdAt: createdAt(),
}, (t) => [index("pint_post_idx").on(t.postId, t.stickerIndex), uniqueIndex("pint_vote_uq").on(t.postId, t.userId, t.stickerIndex).where(sql`${t.kind} = 'poll_vote'`)]);

/** طلبات وسجل تغيير اسم المستخدم: الروابط والمحتوى مرتبطة بمعرّف المستخدم الثابت */
export const usernameChanges = pgTable("username_changes", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  oldUsername: varchar("old_username", { length: 32 }).notNull(),
  newUsername: varchar("new_username", { length: 32 }).notNull(),
  /** pending|applied|rejected|cancelled */
  status: varchar("status", { length: 12 }).notNull().default("pending"),
  reason: varchar("reason", { length: 300 }),
  /** user|admin */
  source: varchar("source", { length: 8 }).notNull().default("user"),
  adminId: uuid("admin_id").references(() => users.id, { onDelete: "set null" }),
  adminNote: varchar("admin_note", { length: 300 }),
  createdAt: createdAt(),
  decidedAt: ts("decided_at"),
}, (t) => [
  index("uchg_user_idx").on(t.userId, t.createdAt),
  index("uchg_status_idx").on(t.status, t.createdAt),
  uniqueIndex("uchg_pending_name_uq").on(sql`lower(${t.newUsername})`).where(sql`${t.status} = 'pending'`),
]);

/** مكتبة موسيقى WHSTO: مقاطع ترفعها الإدارة مع بيانات الترخيص */
export const musicTracks = pgTable("music_tracks", {
  id: id(),
  title: varchar("title", { length: 120 }).notNull(),
  artist: varchar("artist", { length: 120 }),
  /** ملف مرفوع من الإدارة؛ فارغ للمقاطع المدمجة في الخادم (srcPath) */
  mediaId: uuid("media_id").references(() => media.id, { onDelete: "cascade" }),
  /** مسار مقطع مدمج تحت /static (music/<file>) بترخيص موثّق في static/music/tracks.json */
  srcPath: varchar("src_path", { length: 200 }).unique(),
  durationMs: integer("duration_ms").notNull().default(0),
  coverUrl: text("cover_url"),
  genre: varchar("genre", { length: 32 }),
  /** نوع الترخيص: owned|royalty_free|licensed|cc_by */
  license: varchar("license", { length: 24 }).notNull(),
  licenseNote: varchar("license_note", { length: 300 }),
  active: boolean("active").notNull().default(true),
  sort: integer("sort").notNull().default(0),
  usageCount: integer("usage_count").notNull().default(0),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [index("music_active_idx").on(t.active, t.sort)]);

/** مسودات الريلز: حالة المحرر كاملة لاستكمالها لاحقاً (على أي جهاز) */
export const postDrafts = pgTable("post_drafts", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 8 }).notNull().default("reel"),
  mediaId: uuid("media_id").references(() => media.id, { onDelete: "set null" }),
  coverMediaId: uuid("cover_media_id").references(() => media.id, { onDelete: "set null" }),
  body: varchar("body", { length: 5000 }).notNull().default(""),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("drafts_user_idx").on(t.userId, t.updatedAt)]);

export const siteSettings = pgTable("site_settings", {
  key: varchar("key", { length: 64 }).primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: updatedAt(),
});
export const sitePages = pgTable("site_pages", {
  slug: varchar("slug", { length: 48 }).notNull(),
  locale: varchar("locale", { length: 2 }).notNull(),
  title: varchar("title", { length: 160 }).notNull(),
  body: text("body").notNull(), // Markdown
  published: boolean("published").notNull().default(true),
  updatedBy: uuid("updated_by").references(() => users.id),
  updatedAt: updatedAt(),
}, (t) => [primaryKey({ columns: [t.slug, t.locale] })]);
export const announcements = pgTable("announcements", {
  id: id(),
  title: jsonb("title").$type<{ ar: string; en: string; fr: string }>().notNull(),
  body: jsonb("body").$type<{ ar: string; en: string; fr: string }>().notNull(),
  placement: varchar("placement", { length: 16 }).notNull().default("app"), // app|site|both
  active: boolean("active").notNull().default(true),
  startsAt: ts("starts_at"),
  endsAt: ts("ends_at"),
  createdAt: createdAt(),
});
export const featureFlags = pgTable("feature_flags", {
  key: varchar("key", { length: 48 }).primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  description: text("description").notNull().default(""),
  updatedAt: updatedAt(),
});

/** ملاحظات مشتركة داخل المحادثة: تحرير جماعي بنسخة (تحكم تفاؤلي بالتعارض) وسجل تعديلات كامل */
export const conversationNotes = pgTable("conversation_notes", {
  id: id(),
  conversationId: uuid("conversation_id").notNull().references(() => conversations.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 120 }).notNull(),
  body: text("body").notNull().default(""),
  /** من يعدّل: all (كل الأعضاء) | creator (المنشئ وحده) | admins (المنشئ ومشرفو المجموعة) */
  editPolicy: varchar("edit_policy", { length: 8 }).notNull().default("all"),
  version: integer("version").notNull().default(1),
  createdBy: uuid("created_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("cnotes_conv_idx").on(t.conversationId, t.updatedAt)]);

export const conversationNoteRevisions = pgTable("conversation_note_revisions", {
  id: id(),
  noteId: uuid("note_id").notNull().references(() => conversationNotes.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  body: text("body").notNull(),
  editedBy: uuid("edited_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("cnrev_note_ver_uq").on(t.noteId, t.version)]);

// ───────────────────────── بنك أسئلة لعبة الاختبار ─────────────────────────
type QLoc = { ar?: string; en?: string; fr?: string };
/** تصنيفات الأسئلة (الاسم بثلاث لغات) */
export const quizCategories = pgTable("quiz_categories", {
  id: id(),
  slug: varchar("slug", { length: 40 }).notNull().unique(),
  name: jsonb("name").$type<QLoc>().notNull(),
  icon: varchar("icon", { length: 16 }),
  sort: integer("sort").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

/**
 * سؤال: نصه وخياراته بلغة أو أكثر (ar/en/fr)، ونوعه (اختيار من متعدد 4 خيارات، صح وخطأ خياران، لغز 4 خيارات)،
 * والإجابة الصحيحة رقم الخيار ولا تصل للعميل قبل كشفها. الحالة تمر بالمراجعة قبل الظهور في اللعب (approved فقط).
 * hash يمنع تكرار السؤال نفسه في البنك.
 */
export const quizQuestions = pgTable("quiz_questions", {
  id: id(),
  categoryId: uuid("category_id").notNull().references(() => quizCategories.id, { onDelete: "restrict" }),
  type: varchar("type", { length: 12 }).notNull().default("mcq"),
  difficulty: varchar("difficulty", { length: 8 }).notNull().default("medium"),
  question: jsonb("question").$type<QLoc>().notNull(),
  answers: jsonb("answers").$type<QLoc[]>().notNull(),
  correct: smallint("correct").notNull(),
  explanation: jsonb("explanation").$type<QLoc>(),
  /** اللغات المكتملة (السؤال وكل الخيارات) لتصفية اللعب حسب لغة الغرفة */
  langs: varchar("langs", { length: 12 }).notNull().default("ar"),
  status: varchar("status", { length: 12 }).notNull().default("pending"),
  source: varchar("source", { length: 12 }).notNull().default("admin"),
  hash: varchar("hash", { length: 64 }).notNull().unique(),
  /** مفتاح ثابت لأسئلة البنك المدمج: يبقى بعد تعديل السؤال فلا يعيد البذر إدخاله، ولا يعيد اعتماد ما رفضته الإدارة */
  seedKey: varchar("seed_key", { length: 80 }).unique(),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewNote: varchar("review_note", { length: 300 }),
  shownCount: integer("shown_count").notNull().default(0),
  correctCount: integer("correct_count").notNull().default(0),
  answeredCount: integer("answered_count").notNull().default(0),
  openReports: integer("open_reports").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  index("quizq_pick_idx").on(t.status, t.categoryId, t.difficulty),
  index("quizq_review_idx").on(t.status, t.createdAt),
  check("quizq_type_chk", sql`${t.type} in ('mcq','tf','riddle')`),
  check("quizq_diff_chk", sql`${t.difficulty} in ('easy','medium','hard')`),
  check("quizq_status_chk", sql`${t.status} in ('pending','approved','rejected','archived')`),
]);

/** ما شاهده كل لاعب من أسئلة: لا يتكرر السؤال على اللاعب قبل أن يستنفد ما لم يره */
export const quizSeen = pgTable("quiz_seen", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  questionId: uuid("question_id").notNull().references(() => quizQuestions.id, { onDelete: "cascade" }),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.questionId] }), index("quizseen_user_idx").on(t.userId, t.seenAt)]);

/** بلاغ لاعب عن سؤال (إجابة خاطئة، صياغة، ترجمة...) يذهب إلى مراجعة الإدارة */
export const quizReports = pgTable("quiz_reports", {
  id: id(),
  questionId: uuid("question_id").notNull().references(() => quizQuestions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  reason: varchar("reason", { length: 20 }).notNull(),
  note: varchar("note", { length: 300 }),
  status: varchar("status", { length: 12 }).notNull().default("open"),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("quizrep_user_q_uq").on(t.questionId, t.userId), index("quizrep_status_idx").on(t.status, t.createdAt)]);

// ───────────────────────── باقات الاشتراك (منفصلة عن التوثيق) ─────────────────────────
/** مزايا الباقة: مفاتيح مزايا التوثيق نفسها (تُطبَّق في المكان نفسه) + مزايا خاصة بالاشتراك */
export type PlanBenefits = VerificationBenefits & {
  badge?: boolean; // شارة الاشتراك بجوار الاسم (منفصلة عن شارة التوثيق)
  advancedAnalytics?: boolean; // لوحة إحصائيات متقدمة للحساب (30/90 يوماً)
  video4k?: boolean; // رفع الفيديو بدقة حتى 4K و60 إطاراً دون تصغيره إلى 1080p
  noWatermark?: boolean; // تنزيل الفيديو دون العلامة المائية المتحركة
  custom?: I18nText[]; // مزايا وصفية إضافية يحددها المدير (تُعرض فقط)
};
/** حدود الاستخدام: كل قيمة لها سقف على الخادم مهما كتب المدير */
export type PlanLimits = { storyDurationSec?: number; storyStickers?: number };
export const subscriptionPlans = pgTable("subscription_plans", {
  key: varchar("key", { length: 32 }).primaryKey(),
  name: jsonb("name").$type<I18nText>().notNull().default({}),
  description: jsonb("description").$type<I18nText>().notNull().default({}),
  color: varchar("color", { length: 9 }).notNull().default("#7C3AED"),
  icon: varchar("icon", { length: 16 }).notNull().default("star"),
  // سعر المدة بالعملات؛ فارغ = غير قابلة للشراء (مثل Free أو باقة تمنحها الإدارة فقط)
  priceCoins: integer("price_coins"),
  periodDays: integer("period_days").notNull().default(30),
  benefits: jsonb("benefits").$type<PlanBenefits>().notNull().default({}),
  limits: jsonb("limits").$type<PlanLimits>().notNull().default({}),
  // auto = يتجدد تلقائياً من الرصيد ما لم يلغِ المشترك؛ manual = ينتهي في آخر المدة ويجدده المشترك بنفسه
  renewal: varchar("renewal", { length: 8 }).notNull().default("auto"),
  graceDays: integer("grace_days").notNull().default(3),
  notifyDaysBefore: integer("notify_days_before").notNull().default(3),
  // معرّف منتج Google Play للاشتراك المباشر (لاحقاً؛ لا يُفعَّل دون تحقق الخادم)
  googleProductId: varchar("google_product_id", { length: 100 }),
  active: boolean("active").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [check("plan_price_ck", sql`${t.priceCoins} IS NULL OR ${t.priceCoins} > 0`), check("plan_period_ck", sql`${t.periodDays} BETWEEN 1 AND 366`),
  check("plan_renewal_ck", sql`${t.renewal} IN ('auto', 'manual')`), check("plan_grace_ck", sql`${t.graceDays} BETWEEN 0 AND 30`)]);

/** اشتراك حساب في باقة. حالة واحدة فعّالة (active/grace) لكل حساب يفرضها فهرس جزئي فريد */
export const userSubscriptions = pgTable("user_subscriptions", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  planKey: varchar("plan_key", { length: 32 }).notNull().references(() => subscriptionPlans.key),
  provider: varchar("provider", { length: 16 }).notNull().default("coins"), // coins|admin|google_play
  providerRef: varchar("provider_ref", { length: 255 }),
  status: varchar("status", { length: 12 }).notNull().default("active"), // active|grace|expired|canceled
  autoRenew: boolean("auto_renew").notNull().default(true),
  startedAt: ts("started_at").notNull().defaultNow(),
  currentPeriodEnd: ts("current_period_end").notNull(),
  lastChargeCoins: integer("last_charge_coins").notNull().default(0),
  notifiedAt: ts("notified_at"),
  endedAt: ts("ended_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  uniqueIndex("usub_live_uq").on(t.userId).where(sql`${t.status} IN ('active', 'grace')`),
  index("usub_user_idx").on(t.userId, t.createdAt),
  index("usub_due_idx").on(t.status, t.currentPeriodEnd),
  check("usub_status_ck", sql`${t.status} IN ('active', 'grace', 'expired', 'canceled')`),
]);

/** سجل الاشتراك: كل شراء وتجديد وإلغاء وانتهاء ومنح وسحب، بلا تعديل ولا حذف */
export const subscriptionEvents = pgTable("subscription_events", {
  id: id(),
  subscriptionId: uuid("subscription_id").references(() => userSubscriptions.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  planKey: varchar("plan_key", { length: 32 }).notNull(),
  action: varchar("action", { length: 20 }).notNull(), // purchase|renew|change|cancel_renewal|resume|renew_failed|grace|expire|admin_grant|admin_extend|admin_revoke|refund|restore
  coins: integer("coins").notNull().default(0),
  walletTxId: uuid("wallet_tx_id").references(() => walletTransactions.id, { onDelete: "set null" }),
  periodEnd: ts("period_end"),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  reason: text("reason"),
  createdAt: createdAt(),
}, (t) => [index("subev_user_idx").on(t.userId, t.createdAt), index("subev_sub_idx").on(t.subscriptionId, t.createdAt)]);

/** اعتراض المستخدم على عملية مالية (شحن أو حركة محفظة)؛ تسويته من الإدارة مسجّلة */
export const walletDisputes = pgTable("wallet_disputes", {
  id: id(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
  walletTxId: uuid("wallet_tx_id").references(() => walletTransactions.id, { onDelete: "set null" }),
  reason: varchar("reason", { length: 24 }).notNull(), // not_received|wrong_amount|unauthorized|duplicate|gift_issue|subscription_issue|other
  details: varchar("details", { length: 2000 }).notNull(),
  status: varchar("status", { length: 12 }).notNull().default("open"), // open|reviewing|resolved|rejected
  resolution: varchar("resolution", { length: 2000 }),
  adjustCoins: integer("adjust_coins"),
  adjustTxId: uuid("adjust_tx_id").references(() => walletTransactions.id, { onDelete: "set null" }),
  resolvedBy: uuid("resolved_by").references(() => users.id, { onDelete: "set null" }),
  resolvedAt: ts("resolved_at"),
  createdAt: createdAt(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [
  index("wdisp_user_idx").on(t.userId, t.createdAt), index("wdisp_status_idx").on(t.status, t.createdAt),
  uniqueIndex("wdisp_open_pay_uq").on(t.paymentId).where(sql`${t.status} IN ('open', 'reviewing') AND ${t.paymentId} IS NOT NULL`),
  uniqueIndex("wdisp_open_tx_uq").on(t.walletTxId).where(sql`${t.status} IN ('open', 'reviewing') AND ${t.walletTxId} IS NOT NULL`),
  check("wdisp_target_ck", sql`${t.paymentId} IS NOT NULL OR ${t.walletTxId} IS NOT NULL`),
  check("wdisp_status_ck", sql`${t.status} IN ('open', 'reviewing', 'resolved', 'rejected')`),
]);
