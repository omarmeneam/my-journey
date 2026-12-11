"""Original generative score for the v0.2 prototype: three room tracks, three focus tracks, rain and a room tone, rendered offline.
Everything is synthesised here (oscillators, FM bells, plucked strings, noise, convolution reverb, echo): no samples, nothing downloaded.
Usage: python gen_score.py <out dir>      (writes 16-bit stereo WAVs; encode_score.py turns them into loudness-normalised Opus)

HONEST LIMIT: the author of this script cannot hear. Level, spectrum, loop seams and note density are checked by measurement
(see encode_score.py); whether the music is *good* is for the owner to judge by ear. Each track is deterministic (seeded)."""
import sys, os, numpy as np
from scipy import signal
from scipy.io import wavfile
SR = 32000
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
DUR, XF = 96.0, 10.0               # seamless loop length and the cross-fold used to make the loop seam inaudible
N = int(DUR * SR)

def mtof(m): return 440.0 * 2 ** ((m - 69) / 12)
def env(n, a, d, s, r, hold):      # ADSR-ish with exponential decay, n samples total
    t = np.arange(n) / SR; e = np.ones(n)
    e = np.where(t < a, t / max(a, 1e-4), 1.0)
    e = np.where(t >= a, s + (1 - s) * np.exp(-(t - a) / max(d, 1e-4)), e)
    rel = np.clip((t - hold) / max(r, 1e-4), 0, 1); return e * (1 - rel)
def lp(x, fc, order=2):
    b, a = signal.butter(order, min(fc, SR * 0.45) / (SR / 2), "low"); return signal.lfilter(b, a, x)
def hp(x, fc, order=2):
    b, a = signal.butter(order, fc / (SR / 2), "high"); return signal.lfilter(b, a, x)
def stereo(x, pan=0.0):
    l, r = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4); return np.stack([x * l, x * r], 1)
def place(buf, snd, at):
    i = int(at * SR)
    if i >= len(buf): return
    j = min(len(buf), i + len(snd)); buf[i:j] += snd[:j - i]

def pad_voice(freq, dur, bright, rng, detune=0.0045, voices=4):
    n = int(dur * SR); t = np.arange(n) / SR; out = np.zeros(n)
    for k in range(voices):
        f = freq * (1 + detune * (k - (voices - 1) / 2) * 2 / max(voices - 1, 1)); ph = rng.uniform(0, 6.28)
        vib = 1 + 0.0012 * np.sin(2 * np.pi * rng.uniform(0.18, 0.4) * t + rng.uniform(0, 6.28))
        out += signal.sawtooth(2 * np.pi * f * vib * t + ph) * 0.5 + np.sin(2 * np.pi * f * t + ph) * 0.5
    out = lp(out / voices, bright)
    return out * env(n, 3.0, 5.0, 0.8, 4.0, dur - 4.0)
def sub(freq, dur):
    n = int(dur * SR); t = np.arange(n) / SR; return np.sin(2 * np.pi * freq * t) * env(n, 1.5, 6.0, 0.8, 3.0, dur - 3.0)
def bell(freq, dur=4.0, bright=1.0):
    n = int(dur * SR); t = np.arange(n) / SR; idx = 2.2 * bright * np.exp(-t * 1.6)
    x = np.sin(2 * np.pi * freq * t + idx * np.sin(2 * np.pi * freq * 3.5 * t)) * np.exp(-t * 1.1) + 0.3 * np.sin(2 * np.pi * freq * 2.0 * t) * np.exp(-t * 2.2)
    return x * np.minimum(1, t / 0.004)
def pluck(freq, dur=3.0, damp=0.996):  # Karplus-Strong string, softened
    n = int(dur * SR); p = max(2, int(SR / freq)); buf = np.random.default_rng(int(freq)).uniform(-1, 1, p); buf = lp(buf, 3000, 1); out = np.zeros(n)
    for i in range(n):
        out[i] = buf[i % p]; buf[i % p] = damp * 0.5 * (buf[i % p] + buf[(i + 1) % p])
    return lp(out, 4200) * np.minimum(1, np.arange(n) / (0.003 * SR))
def reverb_ir(sec, seed, damp):
    rng = np.random.default_rng(seed); n = int(sec * SR); t = np.arange(n) / SR
    ir = np.stack([rng.standard_normal(n) * np.exp(-t * (6.9 / sec)) for _ in range(2)], 1)
    for c in range(2): ir[:, c] = lp(ir[:, c], damp, 2)
    ir[: int(0.02 * SR)] *= np.linspace(0, 1, int(0.02 * SR))[:, None]; return ir / np.sqrt((ir ** 2).sum(0).mean())
def reverb(x, sec, wet, seed=1, damp=3800):
    ir = reverb_ir(sec, seed, damp); y = np.stack([signal.fftconvolve(x[:, c], ir[:, c], mode="full")[: len(x)] for c in range(2)], 1)
    return x * (1 - wet) + y * wet * 0.35
def echo(x, delay, fb, mix, tone=2600):
    d = int(delay * SR); y = x.copy(); wet = np.zeros_like(x)
    for rep in range(1, 6):
        tmp = np.zeros_like(x); k = d * rep
        if k < len(x): tmp[k:] = x[: len(x) - k] * (fb ** rep); tmp = np.stack([lp(tmp[:, 0], tone, 1), lp(tmp[:, 1], tone, 1)], 1)
        wet += tmp[:, ::-1] if rep % 2 else tmp
    return y + wet * mix
def fold(x, n, xf):   # make the end flow into the start: fold the tail (rendered xf samples past n) over the head
    head = x[:xf]; tail = x[n:n + xf]; out = x[:n].copy()
    out[:xf] = head * np.sin(np.linspace(0, np.pi / 2, xf))[:, None] + tail * np.cos(np.linspace(0, np.pi / 2, xf))[:, None]; return out
def finish(x, name, gain=1.0, n=None, xf=None):
    x = x - x.mean(0); x = hp(x.T, 28).T          # filter the long render first, so the loop point carries no filter start-up transient
    if n: x = fold(x, n, xf)
    peak = np.abs(x).max() + 1e-9; x = x / peak * 0.5 * gain
    wavfile.write(os.path.join(OUT, name + ".wav"), SR, (np.clip(x, -1, 1) * 32767).astype(np.int16)); print("wrote", name)

def music(name, seed, root, chords, scale, pad_bright, motif, motif_density, motif_kind, bass, hiss, rev, echo_t=0.0, pad_gain=1.0, pulse=None, chord_len=12.0):
    rng = np.random.default_rng(seed); L = N + int(XF * SR); buf = np.zeros((L, 2))
    nch = int(np.ceil((DUR + XF) / chord_len))
    for ci in range(nch + 1):
        ch = chords[ci % len(chords)]; at = ci * chord_len - 1.5
        for m in ch:
            v = pad_voice(mtof(root + 12 + m), chord_len + 5.5, pad_bright, rng) * 0.15 * pad_gain; place(buf, stereo(v, rng.uniform(-0.6, 0.6)), max(at, 0))
            if m == ch[0]: place(buf, stereo(pad_voice(mtof(root + 24 + m), chord_len + 5.5, pad_bright * 1.4, rng) * 0.05 * pad_gain, rng.uniform(-0.6, 0.6)), max(at, 0))
        if bass: place(buf, stereo(sub(mtof(root + ch[0]), chord_len + 3) * 0.10), max(at, 0))
    t = 4.0
    while motif and t < DUR + XF - 4:     # sparse motifs drawn from the scale, on a loose grid so nothing sounds mechanical
        ch = chords[int(t // chord_len) % len(chords)]; deg = rng.choice(scale) + 12 * rng.choice([0, 0, 1, 1, 2]); note = root + deg
        snd = (bell(mtof(note + 12), 4.5, rng.uniform(0.6, 1.1)) * 0.16) if motif_kind == "bell" else (pluck(mtof(note + 12)) * 0.30)
        place(buf, stereo(snd, rng.uniform(-0.7, 0.7)), t)
        t += rng.choice([1.0, 1.5, 2.0, 3.0, 4.5, 6.0]) * (1.0 / max(motif_density, 0.05)) * rng.uniform(0.9, 1.4)
    if pulse:      # slow filtered arpeggio (steady, soft)
        step = 60.0 / pulse[0] / 2; k = 0; t = 2.0
        while t < DUR + XF - 2:
            ch = chords[int(t // chord_len) % len(chords)]; note = root + ch[k % len(ch)] + 12 * ((k // len(ch)) % 2)
            snd = lp(signal.sawtooth(2 * np.pi * mtof(note) * np.arange(int(1.6 * SR)) / SR), 900 + 500 * np.sin(t / 7)) * np.exp(-np.arange(int(1.6 * SR)) / SR * 3.5) * pulse[1]
            place(buf, stereo(snd, np.sin(k) * 0.5), t); t += step; k += 1
    if echo_t: buf = echo(buf, echo_t, 0.5, 0.35)
    buf = reverb(buf, rev, 0.55, seed)
    if hiss: buf += stereo(hp(lp(rng.standard_normal(L), 7000, 1), 1500, 1) * hiss)
    buf *= (1 + 0.06 * np.sin(2 * np.pi * np.arange(L) / SR / 23.0))[:, None]    # very slow swell
    finish(buf, name, n=N, xf=int(XF * SR))

DOR = [0, 2, 3, 5, 7, 9, 10]; LYD = [0, 2, 4, 6, 7, 9, 11]; MINP = [0, 3, 5, 7, 10]; PENT = [0, 2, 4, 7, 9]
# ---- room tracks (warmer, with a little melody)
music("room1", 11, 50, [[0, 7, 10, 14], [-5, 2, 5, 9], [-3, 4, 7, 10], [-2, 5, 9, 12]], DOR, 1500, True, 0.55, "pluck", True, 0.0008, 3.8, echo_t=0.62)
music("room2", 23, 53, [[0, 7, 11, 16], [2, 9, 12, 16], [-1, 7, 11, 14], [4, 11, 14, 19]], LYD, 2100, True, 0.7, "bell", True, 0.0006, 4.6, echo_t=0.75, pad_gain=0.9)
music("room3", 37, 45, [[0, 7, 10, 15], [-4, 3, 7, 10], [-2, 5, 8, 12], [-5, 2, 7, 10]], MINP, 1100, True, 0.3, "bell", True, 0.001, 4.2, echo_t=0.5, pulse=(62, 0.05))
# ---- focus tracks (very sparse: drones, no hooks)
music("focus1", 51, 38, [[0, 7, 12], [0, 7, 14], [0, 5, 12], [0, 7, 12]], PENT, 700, False, 0.0, "bell", True, 0.0005, 5.5, pad_gain=1.1, chord_len=16.0)
music("focus2", 61, 41, [[0, 7, 10], [0, 7, 10], [-2, 5, 10], [0, 7, 12]], DOR, 600, True, 0.12, "bell", True, 0.0007, 5.0, pad_gain=0.9, chord_len=16.0, pulse=(50, 0.035))
music("focus3", 71, 36, [[0, 7], [0, 7], [0, 5], [0, 7]], PENT, 520, True, 0.09, "bell", True, 0.0004, 6.0, pad_gain=1.0, chord_len=20.0)

# ---- ambience: rain on glass and a quiet room tone (synthesised; replaceable by licensed field recordings)
def ambience_rain(seed=5, dur=40.0):
    rng = np.random.default_rng(seed); n = int((dur + 4) * SR); out = np.zeros((n, 2))
    for c in range(2):
        w = rng.standard_normal(n); bed = lp(hp(w, 700), 7500) * 0.35; bed *= 1 + 0.25 * lp(rng.standard_normal(n), 0.4, 1) * 6
        drops = np.zeros(n)
        for _ in range(int(dur * 70)):
            i = int(rng.uniform(0, n - 400)); a = rng.uniform(0.05, 0.4); k = np.exp(-np.arange(400) / rng.uniform(15, 60)) * rng.standard_normal(400); drops[i:i + 400] += a * k
        out[:, c] = bed + hp(drops, 1800) * 0.9 + lp(w, 220) * 0.1
    x = out; xf = int(4 * SR); n0 = int(dur * SR); y = x[:n0].copy(); y[:xf] = x[:xf] * np.sin(np.linspace(0, np.pi / 2, xf))[:, None] + x[n0:n0 + xf] * np.cos(np.linspace(0, np.pi / 2, xf))[:, None]
    finish(y, "rain", gain=0.9)
def ambience_room(seed=6, dur=40.0):
    rng = np.random.default_rng(seed); n = int((dur + 4) * SR); t = np.arange(n) / SR
    hum = 0.5 * np.sin(2 * np.pi * 50 * t) + 0.25 * np.sin(2 * np.pi * 100 * t) + 0.12 * np.sin(2 * np.pi * 150 * t)
    fan = lp(rng.standard_normal(n), 380) * (0.7 + 0.3 * np.sin(2 * np.pi * t / 13.0)); x = np.stack([hum * 0.3 + fan * 0.5, hum * 0.3 + np.roll(fan, 700) * 0.5], 1)
    finish(x, "roomtone", gain=0.8, n=int(dur * SR), xf=int(4 * SR))
ambience_rain(); ambience_room()
print("done")
