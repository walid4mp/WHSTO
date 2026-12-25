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

const RECENT_KEY = "whsto.emoji.recent";
export function recentEmoji(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 24) : []; } catch { return []; }
}
export function pushRecentEmoji(e: string) {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, 24))); } catch { /* التخزين غير متاح */ }
}
