/**
 * حالات الصور الشخصية (متصل، قصة، مباشر) دفعةً واحدة. الاشتراك اللحظي عبر Socket (avatars:watch) في lib/avatarWatch.ts،
 * وهذا المسار للتحميل الأول أو لمن لا يتصل لحظياً.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { requireAuth, me } from "../lib/auth.js";
import { parse } from "../lib/validate.js";
import { avatarStatuses, MAX_STATUS_IDS } from "../lib/avatarStatus.js";
import { initAvatarWatch } from "../lib/avatarWatch.js";

export default async function avatarRoutes(app: FastifyInstance) {
  initAvatarWatch();
  app.post("/avatars/status", { preHandler: requireAuth, config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.string().uuid()).max(MAX_STATUS_IDS) }), req.body);
    const st = await avatarStatuses(me(req).id, ids);
    return { items: [...new Set(ids)].map((id) => st.get(id)) };
  });
}
