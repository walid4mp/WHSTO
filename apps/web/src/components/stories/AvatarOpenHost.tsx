import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { setAvatarOpenHost } from "../../lib/avatarOpen";
import { useToast } from "../ui";
import { StoryViewer, type StoryGroup } from "./StoryViewer";

/** مضيف واحد لفتح قصص مستخدم من أي صورة شخصية (بنفس العارض الحالي) والانتقال إلى البث المباشر */
export function AvatarOpenHost() {
  const nav = useNavigate();
  const { t } = useI18n();
  const toast = useToast();
  const [group, setGroup] = useState<StoryGroup | null>(null);
  useEffect(() => setAvatarOpenHost((r) => {
    if (r.kind === "live") { nav(r.path); return; }
    api<{ group: StoryGroup | null }>(`/users/${r.userId}/stories`)
      .then((x) => { if (x.group) setGroup(x.group); else toast(t("stories.expired")); })
      .catch((e) => toast(errorText(e, t)));
  }), [nav, t, toast]);
  if (!group) return null;
  return <StoryViewer groups={[group]} start={0} onClose={() => setGroup(null)} />;
}
