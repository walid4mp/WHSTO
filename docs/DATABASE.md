# قاعدة البيانات — WHSTO

- المحرك: **PostgreSQL 16**، والمخطط معرّف بـ Drizzle ORM في `apps/api/src/db/schema.ts`.
- عدد الجداول: **93** جدولاً.
- الهجرات في `apps/api/drizzle/` وتُطبَّق بالأمر `pnpm --filter @whsto/api db:migrate`.
- لتوليد هجرة جديدة بعد تعديل المخطط: `pnpm --filter @whsto/api db:generate` (ثم راجع ملف SQL الناتج قبل الدمج).

## الهجرات

| الملف | المحتوى |
|---|---|
| `0000_init.sql` | المخطط الكامل: الجداول والأنواع (enums) والفهارس والقيود |
| `0001_audit_immutable.sql` | مشغّلات تمنع `UPDATE`/`DELETE` على `audit_logs` و`wallet_transactions`، وامتداد `pg_trgm` وفهارس بحث نصي للمستخدمين والمنشورات |
| `0002_campaign_spent_micros.sql` | عمود `spent_micros` للحملات (دقة الإنفاق لكل ظهور) |
| `0003_reports_nullable_reporter.sql` | السماح ببلاغ بلا مُبلِّغ (بلاغات النظام/بعد حذف الحساب) |
| `0004_payment_campaign.sql` | ربط الدفعة بحملة إعلانية (`payments.campaign_id`) |
| `0005_creator_subscription_tx.sql` | نوعا معاملة `subscription_spend` و`subscription_earn` لاشتراكات المبدعين |

## الضمانات على مستوى قاعدة البيانات

هذه القواعد تفرضها قاعدة البيانات نفسها، فلا يمكن لخطأ برمجي تجاوزها:

- **لا أرصدة سالبة:** `wallet_coins_ck` و`wallet_promo_ck` و`wallet_diamonds_ck` (`>= 0`). خصم الرصيد يتم بتحديث ذري مشروط، والاختبار يثبت أن 10 طلبات متزامنة برصيد يكفي لطلبين تنجح منها 2 بالضبط.
- **سجل مالي غير قابل للتعديل:** `wallet_transactions` لا يقبل إلا الإضافة، وكل معاملة غير صفرية (`wtx_nonzero_ck`).
- **سجل تدقيق غير قابل للتعديل:** `audit_logs` لا يقبل إلا الإضافة.
- **عدم التكرار (Idempotency):** مفاتيح فريدة على `webhook_events.id` (مثل `stripe:<event id>`) وعلى مفاتيح إرسال الهدايا والترويج، فإعادة الطلب نفسه لا تخصم مرتين.
- **سلامة العلاقات:** لا يتابع المستخدم نفسه (`follows_self_ck`)، ولا يهدي نفسه (`gtx_self_ck`)، والصداقات والعلاقات مخزنة بترتيب ثابت للطرفين (`user_a < user_b`) لمنع التكرار.
- **قيم صحيحة:** سعر الهدية وباقات الشحن موجبة، وكمية الهدية بين 1 و999، وميزانية الحملة موجبة والإنفاق غير سالب.
- **وسيلة تواصل:** لكل مستخدم بريد أو هاتف، إلا إن كان الحساب محذوفاً (`users_contact_ck`).

## الجداول حسب المجال

| المجال | الجداول |
|---|---|
| الحسابات والأمان | `users`, `user_settings`, `sessions`, `otp_codes`, `security_events`, `outbound_emails`, `push_tokens` |
| الوسائط | `media` |
| الرسم الاجتماعي | `follows`, `blocks`, `mutes`, `friendships`, `friend_groups`, `friend_group_members`, `close_friends` |
| المنشورات والخلاصة | `posts`, `post_media`, `polls`, `poll_options`, `poll_votes`, `hashtags`, `post_hashtags`, `post_mentions`, `comments`, `reactions`, `collections`, `bookmarks`, `post_views`, `not_interested` |
| القصص | `stories`, `story_views`, `story_interactions`, `story_highlights`, `story_highlight_items` |
| الرسائل | `conversations`, `conversation_members`, `messages`, `message_hides` |
| WHSTO Love | `relationships`, `love_memories` |
| المكالمات | `calls`, `call_participants` |
| البث المباشر | `live_streams`, `live_members`, `live_comments` |
| الاقتصاد والمدفوعات | `wallets`, `wallet_transactions`, `gifts`, `gift_transactions`, `recharge_packages`, `payments`, `webhook_events`, `payout_requests` |
| التوثيق | `verification_requests`, `verification_documents` |
| المجتمعات | `communities`, `community_roles`, `community_members`, `channels`, `channel_messages`, `community_invites`, `community_events`, `event_rsvps` |
| الألعاب والمسابقات | `games`, `game_sessions`, `game_players`, `game_scores`, `achievements`, `user_achievements`, `xp_events`, `competitions`, `competition_entries` |
| الملصقات | `sticker_packs`, `stickers`, `user_sticker_packs`, `sticker_usage` |
| الإشعارات والبلاغات | `notifications`, `reports` |
| الإعلانات | `advertisers`, `campaigns`, `ad_events`, `ad_feedback`, `invoices` |
| المبدعون | `creator_profiles`, `creator_subscriptions` |
| الذكاء الاصطناعي | `ai_settings`, `ai_usage`, `ai_conversations` |
| الإدارة والموقع | `audit_logs`, `site_settings`, `site_pages`, `announcements`, `feature_flags` |

## ملاحظات تصميمية

- **المبالغ:** العملات والماس أعداد صحيحة. المبالغ النقدية بالوحدة الصغرى (سنت) أو بالميكرو (`*_micros`) لتجنب أخطاء الفاصلة العائمة.
- **العملات الترويجية** (`promo_coins`) منفصلة عن العملات المشحونة: تُمنح كمكافآت مسابقات، ولا تتحول إلى أموال قابلة للسحب.
- **الوسائط الخاصة** (وثائق التوثيق، ذكريات Love) تُخدم فقط بروابط موقعة قصيرة العمر.
- **حذف الحساب** يُخفي الهوية (anonymize) بدل الحذف الكلي للحفاظ على سلامة السجلات المالية وسجل التدقيق. قيد معروف: عدّادات المتابعين لدى الآخرين لا يُعاد حسابها بعد الحذف.
- **البحث** يعتمد على فهارس `pg_trgm` (`users_search_trgm`, `posts_body_trgm`).

## النسخ الاحتياطي

- نسخة كاملة يومية (`pg_dump -Fc`) مع أرشفة WAL للاستعادة لنقطة زمنية.
- انسخ مجلد `STORAGE_DIR` احتياطياً بنفس الجدول الزمني، فالوسائط مرتبطة بسجلات `media`.
- جرّب الاستعادة دورياً في بيئة منفصلة.
