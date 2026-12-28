/**
 * بيانات الكتالوج الأساسية فقط (هدايا، باقات، إنجازات، ألعاب، ملصقات، إعدادات، صفحات).
 * لا ينشئ مستخدمين وهميين ولا أرقاماً مزيفة. آمن للتشغيل أكثر من مرة.
 */
import { and, eq, sql } from "drizzle-orm";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { db, schema } from "./index.js";
import { config } from "../config.js";
import { coinsToDiamonds } from "../lib/wallet.js";

const L = (ar: string, en: string, fr: string) => ({ ar, en, fr });

const GIFTS: Array<[string, ReturnType<typeof L>, string, number, string]> = [
  ["rose", L("وردة", "Rose", "Rose"), "roses", 1, "common"],
  ["heart", L("قلب", "Heart", "Cœur"), "hearts", 5, "common"],
  ["coffee", L("قهوة", "Coffee", "Café"), "classic", 10, "common"],
  ["star", L("نجمة", "Star", "Étoile"), "stars", 20, "common"],
  ["bouquet", L("باقة ورد", "Bouquet", "Bouquet"), "bouquets", 49, "rare"],
  ["crown", L("تاج", "Crown", "Couronne"), "premium", 199, "epic"],
  ["comet", L("مذنّب", "Comet", "Comète"), "animated", 499, "epic"],
  ["galaxy", L("مجرّة", "Galaxy", "Galaxie"), "exclusive", 1999, "legendary"],
];
/**
 * هدايا سينمائية (SVGA) مدمجة في الخادم تحت /static/gifts.
 * whsto = تصميم أصلي لـ WHSTO (مفعّلة)؛ voltkit = ملفات خارجية لم يُتحقق من ترخيصها التجاري بعد،
 * فتُضاف معطّلة ويفعّلها المدير من لوحة التحكم بعد تأكيد الترخيص.
 */
type FxGift = { slug: string; name: ReturnType<typeof L>; category: string; price: number; rarity: string; fullscreen?: boolean; durationMs: number; source: "whsto" | "voltkit" };
const FX_GIFTS: FxGift[] = [
  { slug: "whsto-galaxy", name: L("مجرّة WHSTO", "WHSTO Galaxy", "Galaxie WHSTO"), category: "exclusive", price: 6999, rarity: "legendary", fullscreen: true, durationMs: 4667, source: "whsto" },
  { slug: "whsto-royal", name: L("WHSTO الملكية", "WHSTO Royal", "WHSTO Royal"), category: "exclusive", price: 9999, rarity: "legendary", fullscreen: true, durationMs: 4667, source: "whsto" },
  { slug: "whsto-legend", name: L("أسطورة WHSTO", "WHSTO Legend", "Légende WHSTO"), category: "exclusive", price: 29999, rarity: "mythic", fullscreen: true, durationMs: 6167, source: "whsto" },
  { slug: "vk-prism-butterfly", name: L("فراشة المنشور", "Prism Butterfly", "Papillon prisme"), category: "animated", price: 49, rarity: "rare", durationMs: 3167, source: "voltkit" },
  { slug: "vk-ice-lotus", name: L("لوتس الياقوت", "Sapphire Lotus", "Lotus saphir"), category: "animated", price: 99, rarity: "rare", durationMs: 3167, source: "voltkit" },
  { slug: "vk-rose-bloom", name: L("وردة متفتحة", "Blooming Rose", "Rose éclose"), category: "roses", price: 99, rarity: "rare", durationMs: 8000, source: "voltkit" },
  { slug: "vk-golden-phoenix", name: L("عنقاء ذهبية", "Golden Phoenix", "Phénix doré"), category: "animated", price: 149, rarity: "rare", durationMs: 3167, source: "voltkit" },
  { slug: "vk-eclipse-crest", name: L("شعار الكسوف", "Eclipse Crest", "Écusson éclipse"), category: "animated", price: 179, rarity: "epic", durationMs: 3167, source: "voltkit" },
  { slug: "vk-kirin-foal", name: L("مهر الكيرين", "Kirin Foal", "Poulain kirin"), category: "animated", price: 199, rarity: "epic", durationMs: 3167, source: "voltkit" },
  { slug: "vk-pearl-ring", name: L("حلقة اللؤلؤ", "Pearl Ring", "Anneau de perles"), category: "rare", price: 199, rarity: "rare", durationMs: 4000, source: "voltkit" },
  { slug: "vk-cosmic-whale", name: L("الحوت الكوني", "Cosmic Whale", "Baleine cosmique"), category: "animated", price: 249, rarity: "epic", durationMs: 3167, source: "voltkit" },
  { slug: "vk-dream-castle", name: L("قلعة الأحلام", "Dream Castle", "Château de rêve"), category: "animated", price: 299, rarity: "epic", durationMs: 3167, source: "voltkit" },
  { slug: "vk-fire-ring", name: L("حلقة نار 2027", "2027 Fire Ring", "Anneau de feu 2027"), category: "seasonal", price: 299, rarity: "epic", durationMs: 5533, source: "voltkit" },
  { slug: "vk-phoenix-blaze", name: L("عنقاء متوهجة", "Blazing Phoenix", "Phénix ardent"), category: "premium", price: 399, rarity: "epic", fullscreen: true, durationMs: 8000, source: "voltkit" },
  { slug: "vk-phoenix-rise", name: L("صعود العنقاء", "Phoenix Rising", "Envol du phénix"), category: "premium", price: 499, rarity: "epic", fullscreen: true, durationMs: 8000, source: "voltkit" },
  { slug: "vk-phoenix-flames", name: L("عنقاء اللهب", "Flame Phoenix", "Phénix de flammes"), category: "premium", price: 699, rarity: "epic", fullscreen: true, durationMs: 8000, source: "voltkit" },
  { slug: "vk-phoenix-queen", name: L("ملكة العنقاء", "Phoenix Queen", "Reine phénix"), category: "premium", price: 1499, rarity: "legendary", fullscreen: true, durationMs: 8000, source: "voltkit" },
  { slug: "vk-fire-ice-palace", name: L("قصر النار والجليد", "Fire & Ice Palace", "Palais de feu et de glace"), category: "exclusive", price: 2499, rarity: "legendary", fullscreen: true, durationMs: 5000, source: "voltkit" },
  { slug: "vk-red-dragon", name: L("تنين النار", "Fire Dragon", "Dragon de feu"), category: "exclusive", price: 2999, rarity: "legendary", fullscreen: true, durationMs: 5500, source: "voltkit" },
  { slug: "vk-golden-throne", name: L("العرش الذهبي", "Golden Throne", "Trône doré"), category: "exclusive", price: 3999, rarity: "legendary", fullscreen: true, durationMs: 6000, source: "voltkit" },
  { slug: "vk-monkey-king", name: L("الملك القرد", "Monkey King", "Roi singe"), category: "exclusive", price: 4999, rarity: "legendary", fullscreen: true, durationMs: 6000, source: "voltkit" },
  { slug: "vk-pegasus", name: L("الحصان المجنّح", "Pegasus", "Pégase"), category: "exclusive", price: 5999, rarity: "legendary", fullscreen: true, durationMs: 4500, source: "voltkit" },
];
/**
 * هدايا متحركة عالية الجودة من Google Noto Emoji Animation (رخصة CC BY 4.0 تسمح بالاستخدام التجاري مع نسب العمل).
 * تُعرض كحركة WebP بدقة 512 على مسرح يتكيّف مع حجم الشاشة. يجب إبقاء النسبة ظاهرة في واجهة الهدايا.
 */
export const NOTO_LICENSE = "Animated emoji from Google Noto Emoji Animation — CC BY 4.0 — https://googlefonts.github.io/noto-emoji-animation/";
type WebpGift = { slug: string; name: ReturnType<typeof L>; category: string; price: number; rarity: string; fullscreen?: boolean; durationMs: number };
const NOTO_GIFTS: WebpGift[] = [
  { slug: "noto-rose", name: L("وردة حمراء", "Red Rose", "Rose rouge"), category: "roses", price: 1, rarity: "common", durationMs: 4800 },
  { slug: "noto-heart", name: L("قلب أحمر", "Red Heart", "Cœur rouge"), category: "hearts", price: 5, rarity: "common", durationMs: 3734 },
  { slug: "noto-applause", name: L("تصفيق", "Applause", "Applaudissements"), category: "classic", price: 5, rarity: "common", durationMs: 2932 },
  { slug: "noto-kiss", name: L("قبلة", "Kiss", "Bisou"), category: "hearts", price: 9, rarity: "common", durationMs: 3734 },
  { slug: "noto-flying-kiss", name: L("قبلة طائرة", "Flying Kiss", "Bisou volant"), category: "hearts", price: 9, rarity: "common", durationMs: 3534 },
  { slug: "noto-star", name: L("نجمة لامعة", "Shining Star", "Étoile brillante"), category: "stars", price: 10, rarity: "common", durationMs: 4866 },
  { slug: "noto-fire", name: L("نار", "Fire", "Feu"), category: "classic", price: 10, rarity: "common", durationMs: 3300 },
  { slug: "noto-hundred", name: L("مئة بالمئة", "100%", "100 %"), category: "classic", price: 15, rarity: "common", durationMs: 3000 },
  { slug: "noto-sparkles", name: L("بريق", "Sparkles", "Étincelles"), category: "stars", price: 15, rarity: "common", durationMs: 4066 },
  { slug: "noto-heartbeat", name: L("قلب نابض", "Beating Heart", "Cœur battant"), category: "hearts", price: 19, rarity: "common", durationMs: 3200 },
  { slug: "noto-in-love", name: L("واقع في الحب", "In Love", "Amoureux"), category: "hearts", price: 29, rarity: "rare", durationMs: 3266 },
  { slug: "noto-adore", name: L("إعجاب", "Adore", "Adoré"), category: "hearts", price: 29, rarity: "rare", durationMs: 3400 },
  { slug: "noto-sparkling-heart", name: L("قلب متلألئ", "Sparkling Heart", "Cœur scintillant"), category: "hearts", price: 39, rarity: "rare", durationMs: 4000 },
  { slug: "noto-cupid", name: L("سهم الحب", "Cupid's Arrow", "Flèche de Cupidon"), category: "hearts", price: 49, rarity: "rare", durationMs: 3934 },
  { slug: "noto-balloon", name: L("بالون", "Balloon", "Ballon"), category: "classic", price: 49, rarity: "rare", durationMs: 3200 },
  { slug: "noto-tulip", name: L("زهرة التوليب", "Tulip", "Tulipe"), category: "roses", price: 59, rarity: "rare", durationMs: 3733 },
  { slug: "noto-blossom", name: L("زهر الكرز", "Cherry Blossom", "Fleur de cerisier"), category: "roses", price: 59, rarity: "rare", durationMs: 3567 },
  { slug: "noto-bouquet", name: L("باقة زهور", "Flower Bouquet", "Bouquet de fleurs"), category: "bouquets", price: 79, rarity: "rare", durationMs: 4466 },
  { slug: "noto-party", name: L("احتفال", "Party", "Fête"), category: "seasonal", price: 99, rarity: "rare", durationMs: 4200 },
  { slug: "noto-cake", name: L("كعكة عيد ميلاد", "Birthday Cake", "Gâteau d'anniversaire"), category: "seasonal", price: 99, rarity: "rare", durationMs: 4599 },
  { slug: "noto-celebrate", name: L("فرحة", "Celebration", "Célébration"), category: "seasonal", price: 149, rarity: "epic", durationMs: 5400 },
  { slug: "noto-confetti", name: L("كونفيتي", "Confetti", "Confettis"), category: "seasonal", price: 149, rarity: "epic", durationMs: 4200 },
  { slug: "noto-gift-box", name: L("صندوق هدية", "Gift Box", "Boîte cadeau"), category: "premium", price: 199, rarity: "epic", durationMs: 4600 },
  { slug: "noto-starstruck", name: L("مبهور", "Starstruck", "Ébloui"), category: "stars", price: 199, rarity: "epic", durationMs: 4000 },
  { slug: "noto-butterfly", name: L("فراشة", "Butterfly", "Papillon"), category: "animated", price: 249, rarity: "epic", durationMs: 5600 },
  { slug: "noto-gold-medal", name: L("ميدالية ذهبية", "Gold Medal", "Médaille d'or"), category: "premium", price: 299, rarity: "epic", durationMs: 4000 },
  { slug: "noto-diamond", name: L("ماسة", "Diamond", "Diamant"), category: "premium", price: 399, rarity: "epic", fullscreen: true, durationMs: 5332 },
  { slug: "noto-dolphin", name: L("دلفين", "Dolphin", "Dauphin"), category: "animated", price: 349, rarity: "epic", durationMs: 5100 },
  { slug: "noto-trophy", name: L("كأس البطل", "Champion's Trophy", "Trophée du champion"), category: "premium", price: 499, rarity: "epic", fullscreen: true, durationMs: 4534 },
  { slug: "noto-ring", name: L("خاتم الماس", "Diamond Ring", "Bague en diamant"), category: "premium", price: 699, rarity: "epic", fullscreen: true, durationMs: 4500 },
  { slug: "noto-crown", name: L("تاج ملكي", "Royal Crown", "Couronne royale"), category: "exclusive", price: 999, rarity: "legendary", fullscreen: true, durationMs: 5400 },
  { slug: "noto-rainbow", name: L("قوس قزح", "Rainbow", "Arc-en-ciel"), category: "animated", price: 999, rarity: "legendary", fullscreen: true, durationMs: 5799 },
  { slug: "noto-rocket", name: L("صاروخ", "Rocket", "Fusée"), category: "exclusive", price: 1499, rarity: "legendary", fullscreen: true, durationMs: 5336 },
  { slug: "noto-ufo", name: L("صحن طائر", "UFO", "Soucoupe volante"), category: "exclusive", price: 1499, rarity: "legendary", fullscreen: true, durationMs: 7000 },
  { slug: "noto-fireworks", name: L("ألعاب نارية", "Fireworks", "Feux d'artifice"), category: "exclusive", price: 1999, rarity: "legendary", fullscreen: true, durationMs: 5601 },
  { slug: "noto-unicorn", name: L("وحيد القرن", "Unicorn", "Licorne"), category: "exclusive", price: 2499, rarity: "legendary", fullscreen: true, durationMs: 6066 },
  { slug: "noto-eagle", name: L("نسر", "Eagle", "Aigle"), category: "exclusive", price: 2499, rarity: "legendary", fullscreen: true, durationMs: 5332 },
  { slug: "noto-lion", name: L("أسد", "Lion", "Lion"), category: "exclusive", price: 2999, rarity: "legendary", fullscreen: true, durationMs: 6099 },
];
const PACKAGES: Array<[string, number, number, number]> = [
  // sku, coins, bonus, priceCents (أسعار افتراضية قابلة للتعديل من لوحة الإدارة)
  ["coins_70", 70, 0, 99], ["coins_350", 350, 0, 499], ["coins_700", 700, 35, 999],
  ["coins_1400", 1400, 105, 1999], ["coins_3500", 3500, 350, 4999], ["coins_7000", 7000, 1050, 9999],
];
const ACHIEVEMENTS: Array<[string, ReturnType<typeof L>, ReturnType<typeof L>, string, number]> = [
  ["first_post", L("أول منشور", "First post", "Première publication"), L("نشرت أول منشور لك", "You published your first post", "Vous avez publié votre première publication"), "pen", 20],
  ["first_game", L("لاعب جديد", "New player", "Nouveau joueur"), L("أنهيت أول لعبة", "Finished your first game", "Première partie terminée"), "gamepad", 10],
  ["first_win", L("أول فوز", "First win", "Première victoire"), L("فزت في أول مباراة", "Won your first match", "Premier match gagné"), "trophy", 50],
  ["streak_5", L("خمسة متتالية", "Five in a row", "Cinq d'affilée"), L("فزت بخمس مباريات متتالية", "Won five matches in a row", "Cinq victoires consécutives"), "flame", 100],
  ["matches_10", L("عشر مباريات", "Ten matches", "Dix matchs"), L("لعبت عشر مباريات ضد لاعبين حقيقيين", "Played ten matches against real players", "Dix matchs contre de vrais joueurs"), "gamepad", 40],
  ["active_player", L("لاعب نشيط", "Active player", "Joueur actif"), L("لعبت 30 مباراة", "Played 30 matches", "30 matchs joués"), "zap", 80],
  ["game_pro", L("محترف اللعبة", "Game pro", "Pro du jeu"), L("25 فوزاً في لعبة واحدة", "25 wins in a single game", "25 victoires dans un même jeu"), "medal", 150],
  ["room_champion", L("بطل الغرفة", "Room champion", "Champion du salon"), L("صاحب أكثر الانتصارات في غرفة (10 على الأقل)", "Most wins in a room (at least 10)", "Le plus de victoires dans un salon (au moins 10)"), "crown", 150],
  ["competition_winner", L("بطل المسابقة", "Champion", "Champion"), L("حصلت على المركز الأول في مسابقة", "Took first place in a competition", "Première place dans un concours"), "crown", 200],
];
const GAMES: Array<[string, ReturnType<typeof L>, number, number, number]> = [
  ["tictactoe", L("إكس-أو", "Tic-Tac-Toe", "Morpion"), 2, 2, 0],
  ["connect4", L("أربعة في صف", "Connect Four", "Puissance 4"), 2, 2, 0],
  ["chess", L("شطرنج", "Chess", "Échecs"), 2, 2, 0],
  ["domino", L("دومينو", "Dominoes", "Dominos"), 2, 2, 0],
  ["ludo", L("لودو", "Ludo", "Ludo"), 2, 4, 0],
  ["reflex", L("ردّة الفعل", "Reflex", "Réflexe"), 1, 1, 50],
  ["quiz", L("اختبار سريع", "Quick Quiz", "Quiz rapide"), 1, 1, 20],
];
const PAGES: Record<string, Record<"ar" | "en" | "fr", [string, string]>> = {
  about: {
    ar: ["عن WHSTO", "WHSTO منصة تواصل اجتماعي تجمع المنشورات والريلز والقصص والرسائل والمجتمعات في مكان واحد.\n\n**Connect. Create. Belong.**\n\nالبريد: whstoofficial@gmail.com"],
    en: ["About WHSTO", "WHSTO is a social platform that brings posts, reels, stories, messaging and communities together.\n\n**Connect. Create. Belong.**\n\nEmail: whstoofficial@gmail.com"],
    fr: ["À propos de WHSTO", "WHSTO est une plateforme sociale qui réunit publications, reels, stories, messagerie et communautés.\n\n**Connect. Create. Belong.**\n\nE-mail : whstoofficial@gmail.com"],
  },
  privacy: {
    ar: ["سياسة الخصوصية", "مسودة — تتطلب مراجعة قانونية قبل الإطلاق.\n\n- نجمع البيانات اللازمة لتشغيل الخدمة فقط.\n- يمكنك تنزيل بياناتك وحذف حسابك من الإعدادات.\n- التخصيص الإعلاني بالاهتمامات معطّل افتراضياً ويتطلب موافقتك.\n- لا نبيع بياناتك الشخصية."],
    en: ["Privacy Policy", "Draft — requires legal review before launch.\n\n- We collect only the data needed to run the service.\n- You can export your data and delete your account from Settings.\n- Interest-based ads are off by default and require your consent.\n- We do not sell your personal data."],
    fr: ["Politique de confidentialité", "Brouillon — nécessite une revue juridique avant le lancement.\n\n- Nous collectons uniquement les données nécessaires au service.\n- Vous pouvez exporter vos données et supprimer votre compte depuis les paramètres.\n- La publicité basée sur les centres d'intérêt est désactivée par défaut.\n- Nous ne vendons pas vos données personnelles."],
  },
  terms: {
    ar: ["شروط الاستخدام", "مسودة — تتطلب مراجعة قانونية.\n\n- الحد الأدنى للعمر 13 عاماً، و18 عاماً لميزات WHSTO Love والبث للبالغين.\n- العملات الافتراضية غير قابلة للاسترداد نقداً إلا وفق القانون وسياسات المتاجر.\n- التوثيق لا يُباع ولا يُمنح مقابل الدفع."],
    en: ["Terms of Service", "Draft — requires legal review.\n\n- Minimum age is 13, and 18 for WHSTO Love.\n- Virtual coins are not redeemable for cash except where required by law or store policy.\n- Verification is never sold or granted for payment."],
    fr: ["Conditions d'utilisation", "Brouillon — nécessite une revue juridique.\n\n- Âge minimum : 13 ans, et 18 ans pour WHSTO Love.\n- Les pièces virtuelles ne sont pas échangeables contre de l'argent, sauf obligation légale.\n- La vérification n'est jamais vendue."],
  },
  "community-guidelines": {
    ar: ["إرشادات المجتمع", "- الاحترام أولاً: لا تحرش ولا خطاب كراهية.\n- لا محتوى جنسي يخص القاصرين إطلاقاً.\n- لا احتيال ولا انتحال شخصية.\n- استخدم زر الإبلاغ وسيراجع فريقنا البلاغ."],
    en: ["Community Guidelines", "- Respect first: no harassment or hate speech.\n- Zero tolerance for any sexual content involving minors.\n- No scams or impersonation.\n- Use Report and our team will review it."],
    fr: ["Règles de la communauté", "- Le respect avant tout : pas de harcèlement ni de discours haineux.\n- Tolérance zéro pour tout contenu sexuel impliquant des mineurs.\n- Pas d'arnaques ni d'usurpation d'identité.\n- Utilisez Signaler et notre équipe examinera."],
  },
};

/** الهدايا الأساسية والسينمائية (SVGA) والمتحركة (WebP) — إدخال الناقص فقط */
export async function seedGifts() {
  for (const [slug, name, category, price, rarity] of GIFTS)
    await db.insert(schema.gifts).values({ slug, name, category, priceCoins: price, diamondsValue: coinsToDiamonds(price, config.DIAMONDS_PER_COIN_PERCENT), iconUrl: `/assets/gifts/${slug}.svg`, rarity, sort: price }).onConflictDoNothing();
  for (const g of FX_GIFTS)
    await db.insert(schema.gifts).values({
      slug: g.slug, name: g.name, category: g.category, priceCoins: g.price, diamondsValue: coinsToDiamonds(g.price, config.DIAMONDS_PER_COIN_PERCENT), rarity: g.rarity, sort: g.price,
      iconUrl: `/static/gifts/icons/${g.slug}.webp`, animationUrl: `/static/gifts/fx/${g.slug}.svga`, animFormat: "svga", fullscreen: !!g.fullscreen, durationMs: g.durationMs,
      source: g.source, active: g.source === "whsto",
      licenseNote: g.source === "voltkit" ? "VoltKit asset — commercial license not verified; enable after confirming the license." : "Original WHSTO design.",
    }).onConflictDoNothing();
  for (const g of NOTO_GIFTS)
    await db.insert(schema.gifts).values({
      slug: g.slug, name: g.name, category: g.category, priceCoins: g.price, diamondsValue: coinsToDiamonds(g.price, config.DIAMONDS_PER_COIN_PERCENT), rarity: g.rarity, sort: g.price,
      iconUrl: `/static/gifts/icons/${g.slug}.webp`, animationUrl: `/static/gifts/fx/${g.slug}-hd.webp`, animFormat: "webp", fullscreen: !!g.fullscreen, durationMs: g.durationMs,
      source: "noto", active: true, licenseNote: NOTO_LICENSE,
    }).onConflictDoNothing();
  // ترقية الحركات القديمة (512px) إلى نسخة HD مرسومة من الأصل المتجه بدقة أعلى؛ فقط إن لم تغيّرها الإدارة
  for (const g of NOTO_GIFTS)
    await db.update(schema.gifts).set({ animationUrl: `/static/gifts/fx/${g.slug}-hd.webp` })
      .where(and(eq(schema.gifts.slug, g.slug), eq(schema.gifts.animationUrl, `/static/gifts/fx/${g.slug}.webp`)));
}

/** يُدخل بيانات الكتالوج الناقصة فقط (لا يعدّل ولا يحذف الموجود)؛ آمن عند كل تشغيل */
export async function seedCatalog(): Promise<number> {
  await seedGifts();
  for (const [i, [sku, coins, bonus, cents]] of PACKAGES.entries())
    await db.insert(schema.rechargePackages).values({ sku, coins, bonusCoins: bonus, priceCents: cents, currency: "USD", googleProductId: `whsto.${sku}`, appleProductId: `com.whsto.app.${sku}`, sort: i }).onConflictDoNothing();
  for (const [slug, name, description, icon, xp] of ACHIEVEMENTS) await db.insert(schema.achievements).values({ slug, name, description, icon, xp }).onConflictDoNothing();
  for (const [slug, name, minPlayers, maxPlayers, mps] of GAMES) await db.insert(schema.games).values({ slug, name, minPlayers, maxPlayers, maxScorePerSecond: mps || 100 }).onConflictDoNothing();
  const [pack] = await db.insert(schema.stickerPacks).values({ slug: "whsto-basics", name: L("أساسيات WHSTO", "WHSTO Basics", "Bases WHSTO"), sort: 0 }).onConflictDoNothing().returning();
  if (pack) await db.insert(schema.stickers).values(["wave", "love", "laugh", "fire", "thanks", "wow"].map((s, i) => ({ packId: pack.id, url: `/assets/stickers/basics/${s}.svg`, position: i })));
  const settings: Record<string, unknown> = {
    brand: { name: "WHSTO", tagline: "Connect. Create. Belong.", website: "https://www.whsto.com" },
    contact: { email: "whstoofficial@gmail.com" },
    social: { instagram: "https://www.instagram.com/whsto.official", tiktok: "https://www.tiktok.com/@whsto.official", facebook: "https://www.facebook.com/whsto.official" },
    apps: { android: { published: false }, ios: { published: false } },
    moderation: { blockedTerms: [] },
  };
  for (const [key, value] of Object.entries(settings)) await db.insert(schema.siteSettings).values({ key, value: value as Record<string, unknown> }).onConflictDoNothing();
  for (const [slug, locs] of Object.entries(PAGES)) for (const [locale, [title, body]] of Object.entries(locs))
    await db.insert(schema.sitePages).values({ slug, locale, title, body }).onConflictDoNothing();
  for (const [key, description] of [["love.enabled", "WHSTO Love"], ["live.enabled", "Live streaming"], ["games.enabled", "Games"], ["ai.enabled", "AI assistant & studio"], ["ads.enabled", "Ads in feeds"]])
    await db.insert(schema.featureFlags).values({ key, enabled: true, description }).onConflictDoNothing();
  const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM gifts`)).rows as Array<{ n: number }>;
  return n;
}

/**
 * مقاطع موسيقى مدمجة في الخادم (static/music) بتراخيص تسمح بالاستخدام التجاري.
 * كل مقطع موثّق في tracks.json بمصدره وترخيصه ونص النسب المطلوب. يُضاف مرة واحدة،
 * وما يعدّله المدير لاحقاً (الإيقاف، الترتيب، العنوان) لا يُستبدل.
 */
type BundledTrack = { file: string; title: string; artist: string; genre: string; durationMs: number; license: "cc_by" | "royalty_free"; licenseNote: string };
export async function seedMusic() {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../static/music");
  let list: BundledTrack[];
  try { list = JSON.parse(await readFile(path.join(dir, "tracks.json"), "utf8")).tracks; } catch { return 0; }
  let added = 0;
  for (const [i, t] of list.entries()) {
    if (t.license === "cc_by" && !t.licenseNote) continue;
    const r = await db.insert(schema.musicTracks).values({ title: t.title, artist: t.artist, genre: t.genre, durationMs: t.durationMs, license: t.license, licenseNote: t.licenseNote, srcPath: `music/${t.file}`, sort: 1000 + i })
      .onConflictDoNothing({ target: schema.musicTracks.srcPath }).returning({ id: schema.musicTracks.id });
    added += r.length;
  }
  return added;
}
