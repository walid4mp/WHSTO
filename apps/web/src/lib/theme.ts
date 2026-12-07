/** المظهر: داكن (افتراضي، هوية WHSTO) أو فاتح أو حسب الجهاز — يُحفظ في المتصفح ويُطبَّق على <html data-theme> */
export type AppearancePref = "dark" | "light" | "system";
const KEY = "whsto.appearance";
const media = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: light)") : undefined;

export function getAppearance(): AppearancePref {
  const v = localStorage.getItem(KEY);
  return v === "light" || v === "system" ? v : "dark";
}
export function applyAppearance(pref: AppearancePref = getAppearance()) {
  const mode = pref === "system" ? (media?.matches ? "light" : "dark") : pref;
  document.documentElement.dataset.theme = mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", mode === "light" ? "#F6F3FD" : "#0D0C12");
}
export function setAppearance(pref: AppearancePref) {
  localStorage.setItem(KEY, pref);
  applyAppearance(pref);
}
media?.addEventListener?.("change", () => { if (getAppearance() === "system") applyAppearance(); });
