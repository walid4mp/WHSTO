import { z } from "zod";
import { badRequest } from "./errors.js";
export function parse<T extends z.ZodType>(s: T, data: unknown): z.infer<T> {
  const r = s.safeParse(data);
  if (!r.success) throw badRequest("validation_error", "Invalid input", r.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })));
  return r.data;
}
export const zUuid = z.string().uuid();
export const zUsername = z.string().regex(/^[a-zA-Z0-9_.]{3,32}$/, "username_format");
export const zPassword = z.string().min(8).max(128)
  .refine((p) => /[A-Za-z]/.test(p) && /\d/.test(p), "password_needs_letter_and_digit");
export const zLocale = z.enum(["ar", "en", "fr"]);
export const zPhone = z.string().regex(/^\+[1-9]\d{6,14}$/, "phone_e164");
export const idParam = z.object({ id: z.string().uuid() });

/** يهرّب محارف LIKE (‏% و _ و \) حتى تُبحث حرفياً؛ أسماء المستخدمين قد تحتوي على _ */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
