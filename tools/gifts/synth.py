# مؤثرات صوتية أصلية مُركّبة رياضياً لهدايا WHSTO (لا عينات خارجية)
import numpy as np, subprocess, sys, os
SR = 32000
def t(d): return np.arange(int(SR * d)) / SR
def env(n, a=0.01, r=0.6):
    x = np.arange(n) / SR; e = np.minimum(1, x / max(a, 1e-4)) * np.exp(-x / r); return e
def tone(f, d, a=0.005, r=0.5, harm=(1, 0.5, 0.25), detune=0.0):
    x = t(d); s = sum(h * np.sin(2 * np.pi * f * (k + 1) * (1 + detune) * x) for k, h in enumerate(harm)); return s * env(len(x), a, r)
def bell(f, d, r=1.2):
    x = t(d); ratios = [(1, 1), (2.76, 0.5), (5.4, 0.25), (8.93, 0.12)]
    return sum(g * np.sin(2 * np.pi * f * k * x) * np.exp(-x * (1 + k) / (r * 3)) for k, g in ratios) * np.minimum(1, x / 0.003)
def noise(d, lp=0.2):
    n = np.random.default_rng(1).standard_normal(int(SR * d)); y = np.zeros_like(n); a = lp
    for i in range(1, len(n)): y[i] = y[i - 1] + a * (n[i] - y[i - 1])
    return y
def place(buf, s, at):
    i = int(at * SR); e = min(len(buf), i + len(s)); buf[i:e] += s[: e - i]
def reverb(x, mix=0.3):
    y = x.copy()
    for dl, g in [(0.029, 0.5), (0.037, 0.45), (0.041, 0.4), (0.053, 0.35), (0.079, 0.3), (0.113, 0.25)]:
        d = int(dl * SR); z = np.zeros_like(x)
        for k in range(1, 8):
            if d * k < len(x): z[d * k:] += x[: len(x) - d * k] * (g ** k)
        y += z * mix
    return y
def saw(f, d, a=0.05, r=1.0):
    x = t(d); s = sum(np.sin(2 * np.pi * f * k * x) / k for k in range(1, 9)); return s * env(len(x), a, r)
def write(name, x, br="96k"):
    x = x / (np.max(np.abs(x)) + 1e-9) * 0.89
    pcm = (x * 32767).astype("<i2").tobytes()
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-", "-c:a", "libmp3lame", "-b:a", br, name], input=pcm, check=True)
N = lambda n: 440 * 2 ** ((n - 69) / 12)
out = sys.argv[1]; os.makedirs(out, exist_ok=True)

# GALAXY: وسادة كونية صاعدة + أجراس متلألئة + هسهسة شهب
D = 4.6; b = np.zeros(int(SR * D))
x = t(D); pad = sum(np.sin(2 * np.pi * N(n) * x * (1 + 0.003 * np.sin(2 * np.pi * 0.3 * x + i))) for i, n in enumerate([50, 57, 62, 66, 69]))
pad *= np.minimum(1, x / 1.6) * np.exp(-np.maximum(0, x - 3.2) / 0.6) * 0.18; b += pad
for i, n in enumerate([74, 78, 81, 86, 90, 93, 98]): place(b, bell(N(n), 1.6) * 0.22, 0.35 + i * 0.16)
w = noise(1.2, 0.05) * np.sin(np.linspace(0, np.pi, int(SR * 1.2))) * 0.25; place(b, w, 0.0); place(b, w * 0.7, 2.1)
for i, n in enumerate([86, 90, 93]): place(b, bell(N(n), 1.8) * 0.3, 3.0 + i * 0.05)
write(f"{out}/galaxy.mp3", reverb(b, 0.45))

# ROYAL: فانفار نحاسي + صنج لامع + رنين عملات
D = 4.6; b = np.zeros(int(SR * D))
for at, ns, dur in [(0.15, [60, 64, 67], 0.35), (0.55, [60, 64, 67], 0.2), (0.8, [65, 69, 72], 0.35), (1.25, [67, 71, 74], 0.3), (1.6, [72, 76, 79, 84], 1.6)]:
    for n in ns: place(b, saw(N(n), dur + 0.6, 0.03, dur * 0.9) * 0.13, at)
c = noise(2.4, 0.9) * np.exp(-t(2.4) / 0.7) * 0.35; place(b, c, 1.6)
rg = np.random.default_rng(3)
for i in range(22): place(b, bell(N(rg.integers(88, 100)), 0.5, 0.25) * 0.12, 1.8 + i * 0.09 + rg.random() * 0.05)
write(f"{out}/royal.mp3", reverb(b, 0.35))

# LEGEND: ضربة عميقة + رعد + كورال صاعد + وتر ختامي ملحمي
D = 6.2; b = np.zeros(int(SR * D))
x = t(1.8); boom = np.sin(2 * np.pi * np.cumsum(np.linspace(90, 32, len(x))) / SR) * np.exp(-x / 0.6); place(b, boom * 0.9, 0.05)
place(b, noise(1.5, 0.08) * np.exp(-t(1.5) / 0.35) * 0.7, 0.05)
th = noise(2.0, 0.3) * (np.abs(np.sin(np.linspace(0, 23, int(SR * 2.0)))) ** 6) * np.exp(-t(2.0) / 0.9) * 0.45; place(b, th, 1.2)
x = t(3.6); choir = np.zeros_like(x)
for n in [50, 57, 62, 65, 69]:
    v = np.sin(2 * np.pi * N(n) * x * (1 + 0.004 * np.sin(2 * np.pi * 5 * x))); choir += v + 0.3 * np.sin(2 * np.pi * N(n) * 2 * x)
choir *= np.minimum(1, x / 2.2) * np.exp(-np.maximum(0, x - 3.0) / 0.4) * 0.12; place(b, choir, 1.0)
for n in [38, 50, 57, 62, 66, 69, 74]: place(b, saw(N(n), 2.4, 0.02, 1.2) * 0.09, 3.6)
place(b, noise(2.0, 0.9) * np.exp(-t(2.0) / 0.8) * 0.3, 3.6)
for i, n in enumerate([86, 90, 93, 98]): place(b, bell(N(n), 1.8) * 0.2, 3.7 + i * 0.07)
write(f"{out}/legend.mp3", reverb(b, 0.4))

# أجراس قصيرة للهدايا المتحركة من الصور (3 تنويعات)
for name, ns in [("chime_a", [76, 81, 85, 88]), ("chime_b", [72, 76, 79, 84, 88]), ("chime_c", [79, 83, 86, 91])]:
    D = 3.2; b = np.zeros(int(SR * D)); place(b, noise(0.6, 0.06) * np.sin(np.linspace(0, np.pi, int(SR * 0.6))) * 0.2, 0)
    for i, n in enumerate(ns): place(b, bell(N(n), 1.6) * 0.3, 0.25 + i * 0.12)
    for i, n in enumerate(ns[-2:]): place(b, bell(N(n + 12), 1.2) * 0.15, 1.3 + i * 0.1)
    write(f"{out}/{name}.mp3", reverb(b, 0.4), "64k")
print("ok")
