# نغمات WHSTO الأصلية (رنين المكالمات، تنبيه الرسائل، انتظار الاتصال، الإنهاء، الانشغال)
# مُركّبة رياضياً بالكامل دون أي عينات خارجية؛ تشغيل: python3 synth.py <out-dir>
import numpy as np, subprocess, sys, os
SR = 32000
def t(d): return np.arange(int(SR * d)) / SR
N = lambda n: 440 * 2 ** ((n - 69) / 12)
def bell(f, d, r=1.0):
    x = t(d); ratios = [(1, 1), (2.76, 0.4), (5.4, 0.18), (8.93, 0.08)]
    return sum(g * np.sin(2 * np.pi * f * k * x) * np.exp(-x * (1 + k) / (r * 3)) for k, g in ratios) * np.minimum(1, x / 0.003)
def marimba(f, d):
    x = t(d); return (np.sin(2 * np.pi * f * x) + 0.25 * np.sin(2 * np.pi * f * 4 * x) * np.exp(-x / 0.05)) * np.exp(-x / 0.35) * np.minimum(1, x / 0.002)
def soft(f, d, a=0.02, r=0.3):
    x = t(d); return (np.sin(2 * np.pi * f * x) + 0.3 * np.sin(2 * np.pi * 2 * f * x)) * np.minimum(1, x / a) * np.exp(-x / r)
def place(buf, s, at):
    i = int(at * SR); e = min(len(buf), i + len(s)); buf[i:e] += s[: e - i]
def reverb(x, mix=0.25):
    y = x.copy()
    for dl, g in [(0.029, 0.5), (0.037, 0.45), (0.053, 0.35), (0.079, 0.3)]:
        d = int(dl * SR); z = np.zeros_like(x)
        for k in range(1, 6):
            if d * k < len(x): z[d * k:] += x[: len(x) - d * k] * (g ** k)
        y += z * mix
    return y
def fade(x, ms=12):
    n = int(SR * ms / 1000); x[-n:] *= np.linspace(1, 0, n); return x
def write(name, x, peak=0.85):
    x = fade(x / (np.max(np.abs(x)) + 1e-9) * peak)
    pcm = (x * 32767).astype("<i2").tobytes()
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-", "-c:a", "libmp3lame", "-b:a", "64k", name], input=pcm, check=True)
out = sys.argv[1]; os.makedirs(out, exist_ok=True)

# --- نغمات الرنين (حلقة ~3 ثوانٍ تتكرر أثناء الرنين) ---
D = 3.0; b = np.zeros(int(SR * D))           # whsto: لحن أجراس صاعد بنفسجي الطابع
for i, n in enumerate([76, 79, 83, 88, 83, 86]): place(b, bell(N(n), 1.2) * (0.5 if i < 4 else 0.35), 0.05 + i * 0.17)
write(f"{out}/ring-whsto.mp3", reverb(b, 0.3))
D = 3.0; b = np.zeros(int(SR * D)); x = t(0.9)  # classic: رنين هاتف مكتبي (نغمتان مع تقطيع 20Hz)
burst = (np.sin(2 * np.pi * 440 * x) + np.sin(2 * np.pi * 480 * x)) * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * 20 * x))) * np.minimum(1, x / 0.01)
place(b, burst, 0.0); place(b, burst, 1.1)
write(f"{out}/ring-classic.mp3", b, 0.6)
D = 3.0; b = np.zeros(int(SR * D))           # chime: ماريمبا هادئة
for i, n in enumerate([72, 76, 79, 76, 81, 79]): place(b, marimba(N(n), 0.8), 0.05 + i * 0.22)
write(f"{out}/ring-chime.mp3", reverb(b, 0.2))
D = 3.0; b = np.zeros(int(SR * D))           # pulse: نبضات ناعمة حديثة
for k in range(2):
    for i, n in enumerate([69, 69, 76]): place(b, soft(N(n), 0.4, 0.01, 0.12), k * 1.2 + i * 0.16)
write(f"{out}/ring-pulse.mp3", b, 0.7)

# --- تنبيهات الرسائل (قصيرة جداً) ---
x = t(0.18); f = np.linspace(300, 900, len(x))   # pop
write(f"{out}/msg-pop.mp3", np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-x / 0.04) * np.minimum(1, x / 0.002))
b = np.zeros(int(SR * 0.8)); place(b, bell(N(88), 0.8, 0.6), 0); write(f"{out}/msg-ding.mp3", b)   # ding
b = np.zeros(int(SR * 0.4))                       # bubble: فقاعتان
for at, (a, c) in [(0, (500, 1100)), (0.12, (700, 1500))]:
    x = t(0.12); place(b, np.sin(2 * np.pi * np.cumsum(np.linspace(a, c, len(x))) / SR) * np.exp(-x / 0.03), at)
write(f"{out}/msg-bubble.mp3", b)

# --- أصوات حالة المكالمة ---
D = 4.0; b = np.zeros(int(SR * D)); x = t(1.2)    # ringback: نغمة انتظار المتصل (1.2 ث صوت / 2.8 صمت)
place(b, np.sin(2 * np.pi * 425 * x) * np.minimum(1, x / 0.02) * np.minimum(1, (1.2 - x) / 0.02), 0)
write(f"{out}/call-ringback.mp3", b, 0.45)
b = np.zeros(int(SR * 0.8))                       # end: نغمتان نازلتان
place(b, soft(N(76), 0.4, 0.005, 0.15), 0); place(b, soft(N(69), 0.5, 0.005, 0.2), 0.18)
write(f"{out}/call-end.mp3", b, 0.6)
b = np.zeros(int(SR * 2.0)); x = t(0.35)          # busy: أربع نبضات
for i in range(3): place(b, np.sin(2 * np.pi * 480 * x) * np.minimum(1, x / 0.01) * np.minimum(1, (0.35 - x) / 0.01), i * 0.7)
write(f"{out}/call-busy.mp3", b, 0.45)
b = np.zeros(int(SR * 0.6))                       # connect: نغمة اتصال صاعدة
place(b, soft(N(72), 0.35, 0.005, 0.12), 0); place(b, soft(N(79), 0.45, 0.005, 0.18), 0.12)
write(f"{out}/call-connect.mp3", b, 0.6)

# --- أصوات الألعاب: نقرات خشب/عاج قصيرة ونرد يتدحرج (مولدة رياضياً أيضاً) ---
rng = np.random.default_rng(7)
def click(f=2200, d=0.07, body=420, q=0.012):
    # نقرة صلبة: ضجيج مرشح قصير + رنين جسم القطعة
    x = t(d); n = rng.standard_normal(len(x)) * np.exp(-x / 0.004)
    tone = np.sin(2 * np.pi * f * x) * np.exp(-x / q) * 0.6 + np.sin(2 * np.pi * body * x) * np.exp(-x / 0.03) * 0.8
    return (n * 0.5 + tone) * np.minimum(1, x / 0.0005)
b = np.zeros(int(SR * 0.22)); place(b, click(2600, 0.12, 380), 0); place(b, click(3100, 0.06, 520) * 0.35, 0.045)
write(f"{out}/game-tile.mp3", reverb(b, 0.12))                       # وضع قطعة دومينو على الطاولة
b = np.zeros(int(SR * 0.3))
for i in range(3): place(b, click(1800 + i * 300, 0.05, 300) * (0.5 - i * 0.1), i * 0.06)
write(f"{out}/game-draw.mp3", b, 0.7)                                 # سحب قطعة من المخزون
b = np.zeros(int(SR * 0.75)); at = 0.0                                # نرد يتدحرج ثم يستقر
for i in range(9):
    place(b, click(2400 + rng.integers(-500, 500), 0.05, 260 + rng.integers(0, 200)) * (0.9 - i * 0.07), at); at += 0.035 + i * 0.012
write(f"{out}/game-dice.mp3", reverb(b, 0.1))
b = np.zeros(int(SR * 0.14)); place(b, click(1500, 0.1, 600, 0.008), 0)
write(f"{out}/game-step.mp3", b, 0.6)                                 # خطوة قطعة لودو
b = np.zeros(int(SR * 0.5)); x = t(0.35)                              # أسر قطعة: ضربة + انزلاق نازل
place(b, click(1200, 0.12, 200), 0)
place(b, np.sin(2 * np.pi * np.cumsum(np.linspace(900, 250, len(x))) / SR) * np.exp(-x / 0.12) * 0.6, 0.04)
write(f"{out}/game-capture.mp3", reverb(b, 0.15))
b = np.zeros(int(SR * 0.9))                                           # وصول قطعة إلى البيت: أجراس صاعدة
for i, n in enumerate([79, 83, 86, 91]): place(b, bell(N(n), 0.6) * 0.5, i * 0.08)
write(f"{out}/game-home.mp3", reverb(b, 0.25))

# --- نغمات الإشعارات (المرحلة 11): أقصر من الرنين وأوضح من تنبيه الرسالة ---
b = np.zeros(int(SR * 0.9))                       # glass: نغمتا ماريمبا صاعدتان
for i, n in enumerate([84, 91]): place(b, marimba(N(n), 0.6), i * 0.11)
write(f"{out}/notif-glass.mp3", reverb(b, 0.25))
b = np.zeros(int(SR * 1.1))                       # bell: جرسان متتاليان
for i, n in enumerate([81, 88]): place(b, bell(N(n), 0.9, 0.7) * (1 if i else 0.7), i * 0.14)
write(f"{out}/notif-bell.mp3", b)
b = np.zeros(int(SR * 0.6))                       # spark: ثلاث نبضات صاعدة سريعة
for i, n in enumerate([76, 83, 88]): place(b, soft(N(n), 0.25, 0.005, 0.07), i * 0.07)
write(f"{out}/notif-spark.mp3", reverb(b, 0.2), 0.75)
