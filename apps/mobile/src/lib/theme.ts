/** ألوان الهوية وشبكة 8 نقاط — مطابقة لنظام تصميم الويب */
export const C = {
  bg: "#101114",
  surface: "#1B1C22",
  surface2: "#24252D",
  border: "#2E2F38",
  purple: "#7652D6",
  blue: "#4285E8",
  text: "#FFFFFF",
  muted: "#A7A9B4",
  faint: "#6E7080",
  danger: "#E5484D",
  success: "#30A46C",
} as const;
export const S = (n: number) => n * 8;
export const R = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
export const F = { xs: 12, sm: 14, md: 16, lg: 18, xl: 24, xxl: 32 } as const;
