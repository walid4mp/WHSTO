import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** هل لوحة المفاتيح ظاهرة الآن (أندرويد يرسل Did فقط، وiOS يرسل Will قبل الحركة) */
export function useKeyboardVisible() {
  const [shown, setShown] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const show = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hide = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const a = Keyboard.addListener(show, () => setShown(true));
    const b = Keyboard.addListener(hide, () => setShown(false));
    return () => { a.remove(); b.remove(); };
  }, []);
  return shown;
}

/**
 * المسافة السفلية لمربع الكتابة: التطبيق يُعرض من حافة إلى حافة، فبدونها يختفي المربع خلف شريط
 * أزرار أندرويد (ثلاثة أزرار أو شريط الإيماءات) أو مؤشر iPhone. حين تظهر لوحة المفاتيح تغطي ذلك
 * الشريط، ويرفع KeyboardAvoidingView المحتوى فوقها، فلا نضيف شيئاً حتى لا تظهر فجوة.
 */
export function useComposerInset(extra = 0) {
  const ins = useSafeAreaInsets();
  const kb = useKeyboardVisible();
  return (kb ? 0 : ins.bottom) + extra;
}
