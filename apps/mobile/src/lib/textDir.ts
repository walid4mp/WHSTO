/** اتجاه النص من أول حرف له اتجاه: عربي/عبري → يمين لليسار، لاتيني → يسار لليمين، وإلا لغة الواجهة */
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const LTR = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF]/;
export function textDir(s: string | null | undefined, fallbackRtl: boolean): "rtl" | "ltr" {
  if (s) for (const ch of s) { if (RTL.test(ch)) return "rtl"; if (LTR.test(ch)) return "ltr"; }
  return fallbackRtl ? "rtl" : "ltr";
}
