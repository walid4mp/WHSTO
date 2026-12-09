/**
 * بيانات الكتالوج الأساسية فقط (هدايا، باقات، إنجازات، ألعاب، ملصقات، إعدادات، صفحات).
 * لا ينشئ مستخدمين وهميين ولا أرقاماً مزيفة. آمن للتشغيل أكثر من مرة.
 */
import { sql } from "drizzle-orm";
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

/** يُدخل بيانات الكتالوج الناقصة فقط (لا يعدّل ولا يحذف الموجود)؛ آمن عند كل تشغيل */
export async function seedCatalog(): Promise<number> {
  for (const [slug, name, category, price, rarity] of GIFTS)
    await db.insert(schema.gifts).values({ slug, name, category, priceCoins: price, diamondsValue: coinsToDiamonds(price, config.DIAMONDS_PER_COIN_PERCENT), iconUrl: `/assets/gifts/${slug}.svg`, rarity, sort: price }).onConflictDoNothing();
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
