/**
 * تحويل روابط موقع WHSTO SOCIAL (https://www.whsto.com/WHSTO.SOCIAL/…) إلى شاشات التطبيق.
 * الموقع والتطبيق يتشاركان معظم المسارات، والباقي له مقابل باسم مختلف هنا.
 * ما لا مقابل له يفتح الصفحة الرئيسية للتطبيق بدل شاشة "غير موجود".
 */
const PREFIX = /^\/WHSTO\.SOCIAL(?=\/|$)/i;
const WEB_HOSTS = new Set(["www.whsto.com", "whsto.com"]);

/** مسارات الموقع التي لها الاسم نفسه في التطبيق (أول جزء من المسار) */
const SAME = new Set(["post", "u", "invite", "c", "tag", "live", "rooms", "games", "stories", "wallet", "notifications", "settings", "saved", "communities", "love", "ai", "creator", "ads", "reels", "messages"]);

export function webPathToApp(input: string): string {
  let path = input;
  try {
    if (/^https?:\/\//i.test(input)) {
      const u = new URL(input);
      if (!WEB_HOSTS.has(u.hostname.toLowerCase())) return input;
      path = u.pathname + u.search;
    }
  } catch {
    return input;
  }
  if (!PREFIX.test(path)) return input; // رابط ليس من الموقع: نتركه لـ expo-router كما هو (whsto://…)
  const [p0, query = ""] = path.replace(PREFIX, "").split("?");
  const parts = p0.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  const q = query ? `?${query}` : "";
  const enc = (s: string) => encodeURIComponent(s);
  const [head, a, b] = parts;
  if (!head || head === "home") return "/";
  if (head === "explore") return "/search";
  if (head === "messages" && a) return `/chat/${enc(a)}`;
  if (head === "games" && a === "session" && b) return `/games/${enc(b)}`;
  if (head === "games" && a === "play") return "/games";
  if (SAME.has(head)) return `/${parts.map(enc).join("/")}${q}`;
  return "/";
}
