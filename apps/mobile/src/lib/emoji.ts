/** رموز تعبيرية مختارة مقسّمة بفئات، وآخر ما استخدمه المستخدم (محلياً على الجهاز) */
export const EMOJI_CATS: Array<{ key: string; icon: string; list: string }> = [
  { key: "smileys", icon: "😀", list: "😀 😃 😄 😁 😆 😅 🤣 😂 🙂 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔 🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 🤤 😴 😷 🤒 🤕 🤢 🤮 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁 😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 💀 🤡 👻 👽 🤖 💩" },
  { key: "people", icon: "👋", list: "👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🤝 🙏 ✍️ 💪 🦾 👀 👁️ 👄 🧠 👶 🧒 👦 👧 🧑 👨 👩 🧔 👴 👵 🙋 🙆 🙅 🤷 🤦 💁 🙇 🧕 👰 🤵 👸 🤴 🦸 🧙 🧚 💃 🕺 👯 🧘 🏃 🚶 👪" },
  { key: "hearts", icon: "❤️", list: "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 🤎 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 💟 ♥️ 💌 💋 🌹 🥀 💐 ✨ 🔥 💯 ⭐ 🌟 💫" },
  { key: "animals", icon: "🐱", list: "🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🐤 🦆 🦅 🦉 🐺 🐴 🦄 🐝 🦋 🐌 🐞 🐢 🐍 🦎 🐙 🦑 🦀 🐠 🐟 🐬 🐳 🦈 🐊 🐅 🐆 🦓 🐘 🦒 🐪 🐫 🐎 🐑 🐐 🦌 🐕 🐈 🌵 🌴 🌳 🌲 🍀 🌸 🌼 🌻 🌙 ☀️ 🌈 ⛅ ❄️ 🌊" },
  { key: "food", icon: "🍔", list: "🍏 🍎 🍐 🍊 🍋 🍌 🍉 🍇 🍓 🫐 🍒 🍑 🥭 🍍 🥥 🥝 🍅 🥑 🍆 🥕 🌽 🌶️ 🥒 🥦 🧄 🧅 🥔 🍞 🥐 🥖 🧀 🥚 🍳 🥞 🧇 🥓 🍗 🍖 🌭 🍔 🍟 🍕 🥪 🌮 🌯 🥗 🍝 🍜 🍲 🍛 🍣 🍱 🍤 🍚 🍰 🎂 🧁 🍩 🍪 🍫 🍬 🍭 🍦 ☕ 🍵 🧃 🥤 🧋 🍯" },
  { key: "activities", icon: "⚽", list: "⚽ 🏀 🏈 ⚾ 🎾 🏐 🏉 🎱 🏓 🏸 🥅 🏒 ⛳ 🏹 🎣 🥊 🥋 ⛸️ 🎿 🏆 🥇 🥈 🥉 🏅 🎖️ 🎗️ 🎫 🎟️ 🎪 🎭 🎨 🎬 🎤 🎧 🎼 🎹 🥁 🎷 🎺 🎸 🎻 🎲 ♟️ 🎯 🎳 🎮 🕹️ 🧩 🎁 🎉 🎊 🎈" },
  { key: "travel", icon: "✈️", list: "🚗 🚕 🚙 🚌 🏎️ 🚓 🚑 🚒 🚚 🚜 🛵 🏍️ 🚲 🛴 🚂 🚆 🚇 ✈️ 🛫 🛬 🚀 🛸 🚁 ⛵ 🚤 🚢 ⚓ 🗺️ 🧭 🏔️ ⛰️ 🏕️ 🏖️ 🏜️ 🏝️ 🏟️ 🏛️ 🏠 🏡 🏢 🏥 🏦 🏨 🕌 🕋 ⛪ 🗼 🗽 🌉 🌃 🌆 🌇" },
  { key: "objects", icon: "💡", list: "⌚ 📱 💻 ⌨️ 🖥️ 🖨️ 🖱️ 💾 📷 📸 📹 🎥 📞 ☎️ 📺 📻 ⏰ ⏳ 💡 🔦 🕯️ 💸 💵 💰 💳 💎 ⚖️ 🔧 🔨 🛠️ 🔑 🗝️ 🔒 🔓 🛡️ 💊 🩺 🧸 🎀 📦 📩 📨 📧 📝 📁 📅 📌 📍 ✂️ 🖊️ ✏️ 📚 📖 🔍 🔔" },
  { key: "symbols", icon: "✅", list: "✅ ☑️ ✔️ ❌ ❎ ➕ ➖ ➗ ✖️ ❓ ❔ ❗ ❕ ‼️ ⁉️ ⚠️ 🚫 ⛔ 🔞 ♻️ 💤 🆗 🆕 🆒 🆓 🔝 🔙 🔜 ▶️ ⏸️ ⏹️ ⏺️ ⏭️ ⏮️ 🔀 🔁 🔂 🔊 🔇 📢 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟤 ☪️ ☮️ ♾️ 💲 ©️ ®️ ™️" },
];
export const emojisOf = (list: string) => list.split(" ").filter(Boolean);

import { store } from "./storage";
const RECENT_KEY = "whsto.emoji.recent";
let cache: string[] | null = null;
/** آخر الرموز المستخدمة على هذا الجهاز */
export async function recentEmoji(): Promise<string[]> {
  if (cache) return cache;
  try { const v = JSON.parse((await store.get(RECENT_KEY)) ?? "[]"); cache = Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 24) : []; } catch { cache = []; }
  return cache;
}
export async function pushRecentEmoji(e: string) {
  const next = [e, ...(await recentEmoji()).filter((x) => x !== e)].slice(0, 24);
  cache = next;
  try { await store.set(RECENT_KEY, JSON.stringify(next)); } catch { /* غير متاح */ }
}
