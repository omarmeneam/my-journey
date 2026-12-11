"""Loudness-normalise the generated WAVs, encode them to Opus and write a measurement report.
Usage: python encode_score.py <wav dir> <out dir> <report.json>
Measured (not heard): integrated loudness, true peak, loudness range, spectral centroid, loop-seam jump, note onset density.
Whether the music is enjoyable cannot be measured: the owner auditions it."""
import sys, os, re, json, subprocess, numpy as np
from scipy.io import wavfile
from scipy import signal
WAV, OUT, REPORT = sys.argv[1:4]; os.makedirs(OUT, exist_ok=True)
TARGET = {"room": -26.0, "focus": -28.0, "rain": -30.0, "roomtone": -36.0}   # LUFS: music sits under speech and effects by default
def ff(*a): return subprocess.run(["ffmpeg", "-hide_banner", "-nostats", *a], capture_output=True, text=True)
def measure(path):
    r = ff("-i", path, "-af", "ebur128=peak=true", "-f", "null", "-").stderr
    tail = r[r.rindex("Summary:"):]
    g = lambda k: float(re.search(k + r":\s+(-?[\d.]+)", tail).group(1))
    return {"lufs": g("I"), "lra": g("LRA"), "tp": float(re.search(r"Peak:\s+(-?[\d.]+) dBFS", tail).group(1))}
rep = {}
for f in sorted(os.listdir(WAV)):
    if not f.endswith(".wav"): continue
    name = f[:-4]; src = os.path.join(WAV, f); kind = "room" if name.startswith("room") and name != "roomtone" else "focus" if name.startswith("focus") else name
    m0 = measure(src); gain = TARGET[kind] - m0["lufs"]
    dst = os.path.join(OUT, name + ".opus")
    r = ff("-y", "-i", src, "-af", f"volume={gain:.2f}dB,alimiter=limit=0.84:level=disabled", "-c:a", "libopus", "-b:a", "72k", "-vbr", "on", dst)
    if r.returncode: raise SystemExit(r.stderr[-400:])
    m1 = measure(dst)
    sr, x = wavfile.read(src); x = x.astype(np.float32) / 32768; mono = x.mean(1)
    f_, p = signal.welch(mono, sr, nperseg=4096); centroid = float((f_ * p).sum() / p.sum())
    seam = float(np.abs(x[-1] - x[0]).max()); step = float(np.abs(np.diff(x, axis=0)).max())      # jump across the loop point vs the largest step inside the file
    env = np.abs(signal.hilbert(mono)); env = signal.savgol_filter(env[:: sr // 50], 9, 2); on = signal.find_peaks(np.diff(env), height=np.percentile(np.diff(env), 99.2), distance=25)[0]
    rep[name] = {"kind": kind, "seconds": round(len(x) / sr, 1), "gainAppliedDb": round(gain, 2), "after": m1, "centroidHz": round(centroid), "loopSeamJump": round(seam, 5), "maxInternalStep": round(step, 5),
                 "onsetsPerMinute": round(len(on) / (len(x) / sr / 60), 1), "opusBytes": os.path.getsize(dst)}
    print(name, rep[name])
json.dump(rep, open(REPORT, "w"), indent=1)
