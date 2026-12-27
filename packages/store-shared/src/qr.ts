import qrcode from "qrcode-generator";

/** رمز QR كمسار SVG واحد. size يشمل الهامش الأبيض الذي تحتاجه الكاميرا */
export function qrPath(text: string) {
  const q = qrcode(0, "M"); q.addData(text); q.make();
  const n = q.getModuleCount(), edge = 4; let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) d += `M${x + edge} ${y + edge}h1v1h-1z`;
  return { d, size: n + edge * 2 };
}
