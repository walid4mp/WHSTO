// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", "dist-check/*", ".expo/*"] },
  {
    rules: {
      // TypeScript يتحقق من أسماء التصدير بدقة أكبر؛ هذه القاعدة لا ترى `export *` في expo-notifications
      "import/namespace": "off",
      // جلب البيانات عند التركيب (load داخل useEffect) يحدّث الحالة بعد استجابة الشبكة؛ نُبقيها تحذيراً مرئياً لا خطأً
      "react-hooks/set-state-in-effect": "warn",
    },
  },
]);
