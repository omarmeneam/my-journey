"""V2-R4.7: turns CC0 / public-domain field recordings (downloaded once from Wikimedia Commons into the data folder, never into
the repo) into seamless ambience loops for the prototype's audition list. Each loop: a clean excerpt, an equal-power crossfade of
its tail into its head (so the seam is inaudible), loudness matched to the synthesised rain (-30 LUFS integrated), Opus.
Sources and licences: docs/LICENSES.md and tools/audio/field_sources.json.
Usage: python tools/audio/field_recordings.py <source dir> <out dir>"""
import json, os, subprocess, sys, tempfile
import numpy as np
SRC, OUT = sys.argv[1], sys.argv[2]
SR, XF, TARGET = 48000, 3.0, -31.1   # lands at about -30 LUFS after the limiter and Opus, like the synthesised rain
HERE = os.path.dirname(os.path.abspath(__file__))
SOURCES = json.load(open(os.path.join(HERE, "field_sources.json"), encoding="utf-8"))

def load(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "2", "-ar", str(SR), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).copy()

def quietest(x, seconds):
    """The excerpt of the given length with the steadiest level (no door slams, sirens or close voices)."""
    n = int(seconds * SR); hop = SR // 2
    e = np.sqrt(np.mean(x[: len(x) // hop * hop].reshape(-1, hop, 2) ** 2, axis=(1, 2)) + 1e-12)
    db = 20 * np.log10(e); w = n // hop
    best, at = 1e9, 0
    for i in range(0, len(db) - w, 2):
        seg = db[i:i + w]; score = seg.std() + 0.5 * max(0, seg.max() - np.median(seg) - 6)
        if score < best: best, at = score, i
    return x[at * hop: at * hop + n], at * hop / SR

def loop(x):
    n = int(XF * SR); t = np.linspace(0, np.pi / 2, n)[:, None]
    head, tail = x[:n], x[-n:]
    body = x[n:-n].copy() if len(x) > 3 * n else x[n:].copy()
    joined = tail * np.cos(t) + head * np.sin(t)   # the end fades into the beginning: playing body then joined then body again is seamless
    return np.concatenate([joined, body])

def lufs(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-nostats", "-i", path, "-af", "ebur128", "-f", "null", "-"], capture_output=True, text=True).stderr
    return float([l for l in r.splitlines() if l.strip().startswith("I:")][-1].split()[1])

os.makedirs(OUT, exist_ok=True)
for s in SOURCES:
    x = load(os.path.join(SRC, s["file"]))
    trim = int(1.0 * SR); x = x[trim:-trim]   # handling noise at the very start and end of a take
    at = 0.0
    if s.get("excerpt"): x, at = quietest(x, s["excerpt"])
    y = loop(x)
    y = y - y.mean(axis=0)                     # remove any DC offset
    with tempfile.TemporaryDirectory() as td:
        wav = os.path.join(td, "a.wav")
        subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(SR), "-ac", "2", "-i", "-", "-y", wav], input=y.astype(np.float32).tobytes(), check=True)
        gain = TARGET - lufs(wav)
        out = os.path.join(OUT, s["out"] + ".opus")
        subprocess.run(["ffmpeg", "-v", "error", "-i", wav, "-af", f"volume={gain:.2f}dB,alimiter=limit=0.89", "-c:a", "libopus", "-b:a", "64k", "-y", out], check=True)
    print(f'{s["out"]}: {len(y) / SR:.1f} s from {at:.0f} s, gain {gain:+.1f} dB, {lufs(out):.1f} LUFS, {os.path.getsize(out) // 1024} KB')
