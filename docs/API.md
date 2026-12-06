# مرجع واجهة برمجة التطبيقات (API)

> هذا المرجع مولَّد من الشيفرة المصدرية مباشرة (`apps/api/src/modules`) — كل مسار مذكور هنا موجود فعلاً.

## أساسيات

- **العنوان الأساسي:** `https://api.whsto.com/v1` (محلياً: `http://localhost:4000/v1`).
- **الصيغة:** JSON في الطلب والرد. رفع الملفات عبر `multipart/form-data` إلى `POST /v1/media`.
- **المصادقة:** ترويسة `Authorization: Bearer <accessToken>`. رمز الوصول قصير العمر (15 دقيقة افتراضياً) ويُجدَّد عبر `POST /v1/auth/refresh` برمز تجديد يُدوَّر في كل استخدام؛ إعادة استخدام رمز قديم تُبطل الجلسة كاملة.
- **الأخطاء:** شكل موحد `{"error": {"code", "message", "details"}}`. أهم الرموز: `validation_error` (400)، `unauthorized` (401)، `forbidden` (403)، `not_found` (404)، `duplicate` (409)، `rate_limited` (429)، و `*_not_configured` (503) عندما تتطلب الميزة مفاتيح مزود غير مهيأة.
- **عدم التكرار (Idempotency):** كل عملية مالية (إرسال هدية، شراء ملصقات، ترويج، اشتراك، تعديل إداري للرصيد) تتطلب `idempotencyKey`؛ تكرار الطلب بنفس المفتاح يعيد النتيجة الأصلية دون خصم ثانٍ.
- **الترقيم:** المسارات الطويلة تستخدم `cursor` و `nextCursor`.
- **حدود المعدل:** مطبقة لكل مسار حساس (OTP، الدخول، الرسائل، الهدايا…) وتعتمد Redis عند توفره.

## الاتصال اللحظي (Socket.IO)

المسار: `/realtime` مع `auth: { token: accessToken }`. أهم الأحداث:

| الاتجاه | الحدث | الغرض |
|---|---|---|
| خادم → عميل | `message:new`, `message:updated`, `message:deleted`, `typing` | الرسائل الخاصة |
| خادم → عميل | `notification` | إشعار جديد |
| عميل → خادم | `channel:subscribe` / `channel:unsubscribe` | الاشتراك في قناة مجتمع (بعد التحقق من الصلاحية) |
| خادم → عميل | `channel:message`, `channel:message-updated`, `channel:message-deleted`, `voice:state` | قنوات المجتمعات والغرف الصوتية |
| عميل → خادم | `live:subscribe` / `live:unsubscribe` | متابعة بث (للأعضاء غير المحظورين فقط) |
| خادم → عميل | `live:comment`, `live:gift`, `live:likes`, `live:viewers`, `live:ended`, `live:announcement`, `live:battle` | أحداث البث |
| خادم → عميل | `game:invite`, `game:update` | الألعاب الجماعية (الحالة محسوبة على الخادم) |

## Webhooks (خادم إلى خادم)

- `POST /v1/webhooks/stripe` — يتحقق من توقيع `Stripe-Signature`، ويُسجَّل كل حدث مرة واحدة فقط (`webhook_events`).
- `POST /v1/webhooks/google-play` — إشعارات RTDN من Google Play (محمية بـ `GOOGLE_RTDN_TOKEN`).
- `POST /v1/webhooks/apple` — App Store Server Notifications v2 (توقيع JWS).

## المسارات حسب الوحدة

عمود **الوصول**: `عام` بلا مصادقة، `مستخدم` يتطلب تسجيل الدخول، `مستخدم مؤكَّد` يتطلب بريداً أو هاتفاً مؤكداً، `صلاحية x` يتطلب دوراً إدارياً يملك الصلاحية.

### المصادقة والجلسات (`auth.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/auth/register` | عام |
| POST | `/v1/auth/verify-contact` | مستخدم |
| POST | `/v1/auth/resend-verification` | مستخدم |
| POST | `/v1/auth/login` | عام |
| POST | `/v1/auth/login/2fa` | عام |
| POST | `/v1/auth/google` | عام |
| POST | `/v1/auth/refresh` | عام |
| GET | `/v1/auth/me` | مستخدم |
| GET | `/v1/auth/sessions` | مستخدم |
| DELETE | `/v1/auth/sessions/:id` | مستخدم |
| POST | `/v1/auth/logout` | مستخدم |
| POST | `/v1/auth/logout-all` | مستخدم |
| POST | `/v1/auth/password/forgot` | عام |
| POST | `/v1/auth/password/reset` | عام |
| POST | `/v1/auth/password/change` | مستخدم |
| POST | `/v1/auth/2fa/setup` | مستخدم |
| POST | `/v1/auth/2fa/enable` | مستخدم |
| POST | `/v1/auth/2fa/disable` | مستخدم |
| POST | `/v1/auth/contact/change` | مستخدم |
| POST | `/v1/auth/contact/confirm` | مستخدم |
| POST | `/v1/auth/account/delete/request` | مستخدم |
| POST | `/v1/auth/account/delete` | مستخدم |

### المستخدمون والعلاقات (`users.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/users/:username` | عام (اختياري) |
| PATCH | `/v1/me/profile` | مستخدم |
| GET | `/v1/me/settings` | مستخدم |
| PATCH | `/v1/me/settings` | مستخدم |
| POST | `/v1/users/:id/follow` | مستخدم مؤكَّد |
| DELETE | `/v1/users/:id/follow` | مستخدم |
| DELETE | `/v1/users/:id/follower` | مستخدم |
| GET | `/v1/me/follow-requests` | مستخدم |
| POST | `/v1/me/follow-requests/:id/:action` | مستخدم |
| GET | `/v1/users/:id/followers` | عام (اختياري) |
| GET | `/v1/users/:id/following` | عام (اختياري) |
| POST | `/v1/users/:id/block` | مستخدم |
| DELETE | `/v1/users/:id/block` | مستخدم |
| GET | `/v1/me/blocks` | مستخدم |
| POST | `/v1/users/:id/mute` | مستخدم |
| DELETE | `/v1/users/:id/mute` | مستخدم |
| POST | `/v1/friends/:id/request` | مستخدم مؤكَّد |
| POST | `/v1/friends/:id/accept` | مستخدم |
| DELETE | `/v1/friends/:id` | مستخدم |
| GET | `/v1/friends` | مستخدم |
| GET | `/v1/friends/requests` | مستخدم |
| GET | `/v1/friends/birthdays` | مستخدم |
| GET | `/v1/friend-groups` | مستخدم |
| POST | `/v1/friend-groups` | مستخدم |
| DELETE | `/v1/friend-groups/:id` | مستخدم |
| GET | `/v1/me/close-friends` | مستخدم |
| PUT | `/v1/me/close-friends/:id` | مستخدم |
| DELETE | `/v1/me/close-friends/:id` | مستخدم |
| GET | `/v1/search/users` | عام (اختياري) |
| GET | `/v1/suggestions/users` | مستخدم |
| POST | `/v1/reports` | مستخدم |
| POST | `/v1/me/push-tokens` | مستخدم |
| DELETE | `/v1/me/push-tokens` | مستخدم (يحذف الرمز فقط إن كان لنفس الحساب) |
| GET | `/v1/me/export` | مستخدم |

### الوسائط (`media.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/media` | مستخدم مؤكَّد |
| GET | `/v1/media/:id` | عام (اختياري) |
| GET | `/v1/media/:id/:variant` | عام |
| DELETE | `/v1/media/:id` | مستخدم مؤكَّد |

### المنشورات والخلاصات (`posts.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/posts` | مستخدم مؤكَّد |
| GET | `/v1/posts/:id` | عام (اختياري) |
| PATCH | `/v1/posts/:id` | مستخدم مؤكَّد |
| DELETE | `/v1/posts/:id` | مستخدم |
| GET | `/v1/me/drafts` | مستخدم |
| GET | `/v1/feed/following` | مستخدم |
| GET | `/v1/feed/discover` | عام (اختياري) |
| GET | `/v1/feed/reels` | عام (اختياري) |
| GET | `/v1/feed/trending` | عام (اختياري) |
| GET | `/v1/users/:id/posts` | عام (اختياري) |
| GET | `/v1/hashtags/:tag/posts` | عام (اختياري) |
| GET | `/v1/hashtags/trending` | عام |
| GET | `/v1/search/posts` | عام (اختياري) |
| POST | `/v1/posts/:id/react` | مستخدم مؤكَّد |
| DELETE | `/v1/posts/:id/react` | مستخدم |
| GET | `/v1/posts/:id/reactions` | عام (اختياري) |
| POST | `/v1/posts/:id/repost` | مستخدم مؤكَّد |
| DELETE | `/v1/posts/:id/repost` | مستخدم |
| POST | `/v1/posts/:id/bookmark` | مستخدم |
| DELETE | `/v1/posts/:id/bookmark` | مستخدم |
| GET | `/v1/me/bookmarks` | مستخدم |
| GET | `/v1/me/collections` | مستخدم |
| POST | `/v1/me/collections` | مستخدم |
| DELETE | `/v1/me/collections/:id` | مستخدم |
| POST | `/v1/posts/:id/poll/vote` | مستخدم مؤكَّد |
| POST | `/v1/posts/:id/view` | مستخدم |
| POST | `/v1/posts/:id/share` | مستخدم |
| POST | `/v1/posts/:id/not-interested` | مستخدم |
| GET | `/v1/posts/:id/analytics` | مستخدم |
| GET | `/v1/posts/:id/comments` | عام (اختياري) |
| POST | `/v1/posts/:id/comments` | مستخدم مؤكَّد |
| PATCH | `/v1/comments/:id` | مستخدم مؤكَّد |
| DELETE | `/v1/comments/:id` | مستخدم |
| POST | `/v1/comments/:id/react` | مستخدم مؤكَّد |
| DELETE | `/v1/comments/:id/react` | مستخدم |

### القصص (`stories.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/stories` | مستخدم مؤكَّد |
| GET | `/v1/stories/feed` | مستخدم |
| POST | `/v1/stories/:id/view` | مستخدم |
| POST | `/v1/stories/:id/react` | مستخدم مؤكَّد |
| POST | `/v1/stories/:id/reply` | مستخدم مؤكَّد |
| POST | `/v1/stories/:id/interact` | مستخدم مؤكَّد |
| GET | `/v1/stories/:id/insights` | مستخدم |
| DELETE | `/v1/stories/:id` | مستخدم |
| GET | `/v1/me/stories/archive` | مستخدم |
| POST | `/v1/highlights` | مستخدم مؤكَّد |
| GET | `/v1/users/:id/highlights` | مستخدم |
| DELETE | `/v1/highlights/:id` | مستخدم |

### الرسائل (`messages.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/conversations` | مستخدم مؤكَّد |
| GET | `/v1/conversations` | مستخدم |
| GET | `/v1/conversations/:id` | مستخدم |
| PATCH | `/v1/conversations/:id` | مستخدم |
| PATCH | `/v1/conversations/:id/me` | مستخدم |
| POST | `/v1/conversations/:id/members` | مستخدم مؤكَّد |
| DELETE | `/v1/conversations/:id/members/:userId` | مستخدم |
| POST | `/v1/conversations/:id/members/:userId/role` | مستخدم |
| GET | `/v1/conversations/:id/messages` | مستخدم |
| POST | `/v1/conversations/:id/messages` | مستخدم مؤكَّد |
| POST | `/v1/conversations/:id/read` | مستخدم |
| PATCH | `/v1/messages/:id` | مستخدم مؤكَّد |
| DELETE | `/v1/messages/:id` | مستخدم |
| POST | `/v1/messages/:id/forward` | مستخدم مؤكَّد |
| POST | `/v1/messages/:id/react` | مستخدم مؤكَّد |
| DELETE | `/v1/messages/:id/react` | مستخدم |
| POST | `/v1/messages/:id/pin` | مستخدم |
| GET | `/v1/messages/search` | مستخدم |

### المكالمات (`calls.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/calls` | مستخدم مؤكَّد |
| POST | `/v1/calls/:id/join` | مستخدم مؤكَّد |
| POST | `/v1/calls/:id/decline` | مستخدم |
| POST | `/v1/calls/:id/leave` | مستخدم |
| POST | `/v1/calls/:id/screen-share` | مستخدم |
| GET | `/v1/calls/history` | مستخدم |

### الإشعارات (`notifications.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/notifications` | مستخدم |
| GET | `/v1/notifications/unread-count` | مستخدم |
| POST | `/v1/notifications/read` | مستخدم |
| GET | `/v1/notifications/categories` | عام |

### WHSTO Love (`love.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/love` | مستخدم |
| POST | `/v1/love/requests` | مستخدم مؤكَّد |
| POST | `/v1/love/:id/:action` | مستخدم مؤكَّد |
| PATCH | `/v1/love/:id` | مستخدم |
| GET | `/v1/love/:id/memories` | مستخدم |
| POST | `/v1/love/:id/memories` | مستخدم مؤكَّد |
| DELETE | `/v1/love/:id/memories/:memoryId` | مستخدم |

### المحفظة والهدايا والمدفوعات (`economy.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/wallet` | مستخدم |
| GET | `/v1/wallet/transactions` | مستخدم |
| GET | `/v1/wallet/payments` | مستخدم |
| GET | `/v1/wallet/payments/:id/receipt` | مستخدم |
| GET | `/v1/wallet/packages` | عام |
| POST | `/v1/wallet/recharge/stripe` | مستخدم مؤكَّد |
| POST | `/v1/webhooks/stripe` | عام |
| POST | `/v1/wallet/recharge/google` | مستخدم مؤكَّد |
| POST | `/v1/wallet/recharge/apple` | مستخدم مؤكَّد |
| POST | `/v1/webhooks/apple` | عام |
| POST | `/v1/webhooks/google-play` | عام |
| GET | `/v1/gifts` | عام |
| POST | `/v1/gifts/send` | مستخدم مؤكَّد |
| GET | `/v1/gifts/history` | مستخدم |
| GET | `/v1/users/:id/top-supporters` | عام |
| POST | `/v1/creator/payouts` | مستخدم مؤكَّد |
| GET | `/v1/creator/payouts` | مستخدم |

### البث المباشر (`live.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/live` | مستخدم مؤكَّد |
| POST | `/v1/live/:id/start` | مستخدم مؤكَّد |
| GET | `/v1/live` | عام (اختياري) |
| GET | `/v1/live/:id` | عام (اختياري) |
| POST | `/v1/live/:id/join` | مستخدم |
| POST | `/v1/live/:id/leave` | مستخدم |
| POST | `/v1/live/:id/end` | مستخدم |
| PATCH | `/v1/live/:id` | مستخدم |
| GET | `/v1/live/:id/comments` | مستخدم |
| POST | `/v1/live/:id/comments` | مستخدم مؤكَّد |
| DELETE | `/v1/live/:id/comments/:commentId` | مستخدم |
| POST | `/v1/live/:id/like` | مستخدم |
| POST | `/v1/live/:id/members/:userId/:action` | مستخدم |
| POST | `/v1/live/:id/guest/accept` | مستخدم مؤكَّد |
| GET | `/v1/live/:id/viewers` | مستخدم |
| GET | `/v1/live/:id/ranking` | عام |
| POST | `/v1/live/:id/battle` | مستخدم مؤكَّد |
| POST | `/v1/live/:id/battle/accept` | مستخدم مؤكَّد |
| GET | `/v1/live/:id/battle` | عام |
| POST | `/v1/live/:id/battle/end` | مستخدم |
| GET | `/v1/live/:id/analytics` | مستخدم |

### المجتمعات والغرف (`communities.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/communities` | مستخدم مؤكَّد |
| GET | `/v1/communities` | عام (اختياري) |
| GET | `/v1/communities/:id` | عام (اختياري) |
| PATCH | `/v1/communities/:id` | مستخدم مؤكَّد |
| DELETE | `/v1/communities/:id` | مستخدم |
| POST | `/v1/communities/:id/join` | مستخدم مؤكَّد |
| POST | `/v1/communities/:id/leave` | مستخدم |
| POST | `/v1/communities/:id/invites` | مستخدم مؤكَّد |
| POST | `/v1/invites/:code/accept` | مستخدم مؤكَّد |
| GET | `/v1/communities/:id/members` | مستخدم |
| POST | `/v1/communities/:id/members/:userId/:action` | مستخدم مؤكَّد |
| POST | `/v1/communities/:id/roles` | مستخدم مؤكَّد |
| PATCH | `/v1/communities/:id/roles/:roleId` | مستخدم مؤكَّد |
| POST | `/v1/communities/:id/channels` | مستخدم مؤكَّد |
| PATCH | `/v1/channels/:id` | مستخدم مؤكَّد |
| DELETE | `/v1/channels/:id` | مستخدم مؤكَّد |
| GET | `/v1/channels/:id/messages` | مستخدم |
| POST | `/v1/channels/:id/messages` | مستخدم مؤكَّد |
| PATCH | `/v1/channel-messages/:id` | مستخدم مؤكَّد |
| DELETE | `/v1/channel-messages/:id` | مستخدم |
| POST | `/v1/channels/:id/voice/join` | مستخدم مؤكَّد |
| POST | `/v1/channels/:id/voice/state` | مستخدم |
| POST | `/v1/channels/:id/voice/leave` | مستخدم |
| POST | `/v1/channels/:id/voice/kick/:userId` | مستخدم |
| POST | `/v1/events` | مستخدم مؤكَّد |
| GET | `/v1/events` | مستخدم |
| POST | `/v1/events/:id/rsvp` | مستخدم |

### الألعاب والمسابقات والملصقات (`games.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/games` | عام |
| POST | `/v1/games/:slug/play` | مستخدم مؤكَّد |
| POST | `/v1/game-sessions/:id/finish` | مستخدم مؤكَّد |
| POST | `/v1/games/:slug/sessions` | مستخدم مؤكَّد |
| GET | `/v1/game-sessions/:id` | مستخدم |
| POST | `/v1/game-sessions/:id/accept` | مستخدم مؤكَّد |
| POST | `/v1/game-sessions/:id/move` | مستخدم مؤكَّد |
| POST | `/v1/game-sessions/:id/resign` | مستخدم |
| GET | `/v1/game-sessions` | مستخدم |
| GET | `/v1/leaderboards` | عام (اختياري) |
| GET | `/v1/achievements` | مستخدم |
| GET | `/v1/me/xp` | مستخدم |
| GET | `/v1/competitions` | عام (اختياري) |
| GET | `/v1/competitions/:id` | عام (اختياري) |
| POST | `/v1/competitions/:id/join` | مستخدم مؤكَّد |
| POST | `/v1/admin/competitions` | صلاحية competitions.manage |
| POST | `/v1/admin/competitions/:id/:action` | صلاحية competitions.manage |
| POST | `/v1/admin/competitions/:id/disqualify/:userId` | صلاحية competitions.manage |
| GET | `/v1/sticker-packs` | عام (اختياري) |
| GET | `/v1/sticker-packs/:id` | عام (اختياري) |
| POST | `/v1/sticker-packs/:id/acquire` | مستخدم مؤكَّد |
| GET | `/v1/me/stickers` | مستخدم |
| POST | `/v1/stickers/:id/use` | مستخدم |
| POST | `/v1/sticker-packs` | مستخدم مؤكَّد |

### الترويج والإعلانات (`ads.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/advertisers` | مستخدم مؤكَّد |
| GET | `/v1/advertisers/me` | مستخدم |
| POST | `/v1/campaigns` | مستخدم مؤكَّد |
| POST | `/v1/campaigns/:id/pay` | مستخدم مؤكَّد |
| GET | `/v1/campaigns` | مستخدم |
| GET | `/v1/campaigns/:id` | مستخدم |
| POST | `/v1/campaigns/:id/:action` | مستخدم مؤكَّد |
| POST | `/v1/ads/events` | مستخدم |
| POST | `/v1/ads/:id/feedback` | مستخدم |
| GET | `/v1/ads/:id/why` | مستخدم |
| GET | `/v1/admin/advertisers` | صلاحية ads.view |
| POST | `/v1/admin/advertisers/:id/:action` | صلاحية ads.manage |
| GET | `/v1/admin/campaigns` | صلاحية ads.view |
| POST | `/v1/admin/campaigns/:id/:action` | صلاحية ads.review |

### برنامج المبدعين (`creator.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/creator/eligibility` | مستخدم |
| POST | `/v1/creator/apply` | مستخدم مؤكَّد |
| PATCH | `/v1/creator/settings` | مستخدم مؤكَّد |
| GET | `/v1/creator/dashboard` | مستخدم |
| POST | `/v1/creators/:id/subscribe` | مستخدم مؤكَّد |
| POST | `/v1/creators/:id/unsubscribe` | مستخدم |
| GET | `/v1/me/subscriptions` | مستخدم |

### التوثيق (`verification.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| POST | `/v1/verification` | مستخدم مؤكَّد |
| GET | `/v1/verification/me` | مستخدم |
| POST | `/v1/verification/:id/respond` | مستخدم مؤكَّد |

### المساعد الذكي (`ai.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/ai/status` | مستخدم |
| GET | `/v1/ai/conversations` | مستخدم |
| GET | `/v1/ai/conversations/:id` | مستخدم |
| DELETE | `/v1/ai/conversations/:id` | مستخدم |
| POST | `/v1/ai/chat` | مستخدم مؤكَّد |
| POST | `/v1/ai/caption` | مستخدم مؤكَّد |
| POST | `/v1/ai/hashtags` | مستخدم مؤكَّد |
| POST | `/v1/ai/translate` | مستخدم مؤكَّد |
| POST | `/v1/ai/writing` | مستخدم مؤكَّد |
| POST | `/v1/ai/search` | مستخدم |
| POST | `/v1/ai/creator-insights` | مستخدم مؤكَّد |

### الموقع الرسمي (`site.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/site/config` | عام |
| GET | `/v1/site/pages/:slug` | عام |
| GET | `/v1/site/announcements` | عام |

### لوحة الإدارة (`admin.ts`)

| الطريقة | المسار | الوصول |
|---|---|---|
| GET | `/v1/admin/me` | مستخدم |
| GET | `/v1/admin/dashboard` | صلاحية dashboard.view |
| GET | `/v1/admin/users` | صلاحية users.view |
| GET | `/v1/admin/users/:id` | صلاحية users.view |
| POST | `/v1/admin/users/:id/status` | صلاحية users.ban |
| POST | `/v1/admin/users/:id/role` | صلاحية users.roles |
| POST | `/v1/admin/users/:id/vip` | صلاحية users.vip |
| POST | `/v1/admin/users/:id/revoke-sessions` | صلاحية users.manage |
| GET | `/v1/admin/reports` | صلاحية reports.handle |
| POST | `/v1/admin/reports/:id/resolve` | صلاحية reports.handle |
| POST | `/v1/admin/posts/:id/:action` | صلاحية content.moderate |
| GET | `/v1/admin/live` | صلاحية live.monitor |
| POST | `/v1/admin/live/:id/end` | صلاحية live.moderate |
| GET | `/v1/admin/finance/packages` | صلاحية finance.view |
| POST | `/v1/admin/finance/packages` | صلاحية finance.manage |
| PATCH | `/v1/admin/finance/packages/:id` | صلاحية finance.manage |
| POST | `/v1/admin/gifts` | صلاحية gifts.manage |
| PATCH | `/v1/admin/gifts/:id` | صلاحية gifts.manage |
| GET | `/v1/admin/finance/payments` | صلاحية finance.view |
| POST | `/v1/admin/finance/payments/:id/refund` | صلاحية finance.refund |
| POST | `/v1/admin/finance/wallets/:userId/adjust` | صلاحية finance.manage |
| POST | `/v1/admin/finance/wallets/:userId/freeze` | صلاحية finance.manage |
| GET | `/v1/admin/finance/reconciliation` | صلاحية finance.view |
| GET | `/v1/admin/payouts` | صلاحية payouts.manage |
| POST | `/v1/admin/payouts/:id/:action` | صلاحية payouts.manage |
| POST | `/v1/admin/creators/:userId` | صلاحية payouts.manage |
| GET | `/v1/admin/verifications` | صلاحية verification.view |
| GET | `/v1/admin/verifications/:id` | صلاحية verification.view |
| POST | `/v1/admin/verifications/:id/decide` | صلاحية verification.decide |
| GET | `/v1/admin/sticker-packs` | صلاحية stickers.manage |
| PATCH | `/v1/admin/sticker-packs/:id` | صلاحية stickers.manage |
| GET | `/v1/admin/ai/settings` | صلاحية ai.view |
| PUT | `/v1/admin/ai/settings/:feature` | صلاحية ai.manage |
| GET | `/v1/admin/ai/usage` | صلاحية ai.view |
| GET | `/v1/admin/site/settings` | صلاحية site.manage |
| PUT | `/v1/admin/site/settings/:key` | صلاحية site.manage |
| GET | `/v1/admin/site/pages` | صلاحية site.manage |
| PUT | `/v1/admin/site/pages/:slug/:locale` | صلاحية site.manage |
| GET | `/v1/admin/announcements` | صلاحية announcements.manage |
| POST | `/v1/admin/announcements` | صلاحية announcements.manage |
| PATCH | `/v1/admin/announcements/:id` | صلاحية announcements.manage |
| GET | `/v1/admin/flags` | صلاحية flags.manage |
| PUT | `/v1/admin/flags/:key` | صلاحية flags.manage |
| GET | `/v1/admin/audit` | صلاحية audit.view |

**إجمالي المسارات:** 313
