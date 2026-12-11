"""Sum the light-group passes with state weights, tone-map, downsample and composite sprites over the shell.
Usage: python composite.py <render dir> <out.png> [state]   state: night | dusk | day | lampoff
This mirrors what the game does at runtime (weights per time of day / activity), so it doubles as the visual check."""
import sys, os, json, numpy as np, cv2
D, OUT = sys.argv[1], sys.argv[2]; STATE = sys.argv[3] if len(sys.argv) > 3 else "night"
M = json.load(open(os.path.join(D, "meta.json"))); K, SS = M["exposureK"], M["ss"]; W, H = M["frame"]
STATES = {"night": dict(world=1.0, window=0.55, lamp=1.0, screens=1.0, signal=1.0),
          "dusk":  dict(world=1.3, window=1.5, lamp=0.9, screens=1.0, signal=0.9),
          "day":   dict(world=2.0, window=3.2, lamp=0.35, screens=0.9, signal=0.5),
          "lampoff": dict(world=1.0, window=0.55, lamp=0.0, screens=1.0, signal=1.0)}[STATE]
def load(p): 
    a = cv2.imread(p, cv2.IMREAD_UNCHANGED).astype(np.float32) / 65535.0
    return a[..., [2, 1, 0, 3]]  # BGRA -> RGBA
def layer(name):
    acc, alpha = None, None
    for ps in M["passes"]:
        p = os.path.join(D, ps, name + ".png")
        a = load(p); rgb = a[..., :3] * a[..., 3:4]  # premultiply so passes add correctly
        acc = rgb * STATES[ps] if acc is None else acc + rgb * STATES[ps]
        if ps == "world": alpha = a[..., 3:4]
    return acc / K, alpha
def tonemap(x):  # filmic-ish shoulder, then sRGB
    x = 1.0 - np.exp(-1.15 * x); x = np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(np.clip(x, 0, 1), 1 / 2.4) - 0.055); return np.clip(x, 0, 1)
def finish(rgb, alpha):
    if SS > 1:
        rgb = cv2.resize(rgb, (rgb.shape[1] // SS, rgb.shape[0] // SS), interpolation=cv2.INTER_AREA); alpha = cv2.resize(alpha, (alpha.shape[1] // SS, alpha.shape[0] // SS), interpolation=cv2.INTER_AREA)[..., None] if alpha.ndim == 2 else cv2.resize(alpha, (alpha.shape[1] // SS, alpha.shape[0] // SS), interpolation=cv2.INTER_AREA).reshape(rgb.shape[0], rgb.shape[1], 1)
    return rgb, alpha
canvas = np.zeros((H, W, 3), np.float32); canvas[:] = (0.035, 0.05, 0.06)  # base colour outside the room (not pure black)
rgb, a = layer("shell"); rgb, a = finish(rgb, a)
canvas = canvas * (1 - a) + tonemap(rgb) * 1.0 * (a > 0)  # shell already carries its own coverage
canvas = np.where(a > 0.02, tonemap(rgb), canvas)
def key(item):
    s = item[1]; x, y, z = s["pos"]; fx, fy = s["footprint"]
    return (1 if s["overhead"] else 0, x + y + (fx + fy) / 2)
for pid, s in sorted(M["sprites"].items(), key=key):
    rgb, a = layer(pid); rgb, a = finish(rgb, a)
    fx, fy, fw, fh = s["frame"]; h, w = rgb.shape[:2]
    y0, x0 = max(fy, 0), max(fx, 0); y1, x1 = min(fy + h, H), min(fx + w, W)
    sub = tonemap(rgb)[y0 - fy:y1 - fy, x0 - fx:x1 - fx]; al = np.clip(a[y0 - fy:y1 - fy, x0 - fx:x1 - fx], 0, 1)
    canvas[y0:y1, x0:x1] = canvas[y0:y1, x0:x1] * (1 - al) + sub * al
out = (np.clip(canvas, 0, 1) * 255).astype(np.uint8)[..., ::-1]
cv2.imwrite(OUT, out); print("wrote", OUT, out.shape)
