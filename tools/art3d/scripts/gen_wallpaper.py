"""Journey OS wallpaper (V2-R3): the workshop's window wall at night. A dark graphite wall on the left (where the desktop
icons sit), a tall steel-framed window on the right with the rainy city defocused behind wet glass, warm lamp spill from
the lower left. Procedural and original; no third-party pixels.  Usage: python gen_wallpaper.py <out.webp> [seed]"""
import sys, numpy as np, cv2
out = sys.argv[1]; seed = int(sys.argv[2]) if len(sys.argv) > 2 else 4
W, H = 1920, 1080; rng = np.random.default_rng(seed)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)

# ---- the city behind the glass (rendered full-frame, masked to the window later)
y = (yy / H)[..., None]
top = np.array([0.018, 0.034, 0.046]); mid = np.array([0.040, 0.085, 0.100]); low = np.array([0.075, 0.090, 0.095])
city = np.where(y < 0.6, top + (mid - top) * (y / 0.6), mid + (low - mid) * ((y - 0.6) / 0.4)).astype(np.float32)
def skyline(base, hmax, col, win, lit):
    layer = np.zeros((H, W, 3), np.float32); xs = int(W * 0.35)
    while xs < W:
        w = int(rng.integers(60, 170)); h = int(rng.integers(hmax // 3, hmax)); layer[int(H * base - h):H, xs:xs + w] = col
        for _ in range(int(w * h / win)):
            wx, wy = xs + int(rng.integers(4, max(5, w - 8))), int(H * base - h + rng.integers(8, max(9, h - 8)))
            if rng.random() < lit: layer[wy:wy + 6, wx:wx + 4] = np.array(rng.choice([[1.0, 0.72, 0.38], [0.55, 0.82, 0.95], [1.0, 0.45, 0.25]], p=[.66, .26, .08])) * rng.uniform(.35, 1.0)
        xs += w + int(rng.integers(0, 18))
    return layer
far = cv2.GaussianBlur(skyline(0.66, 420, np.array([0.040, 0.070, 0.086]), 500, .6), (0, 0), 4.5)
near = cv2.GaussianBlur(skyline(0.84, 330, np.array([0.014, 0.026, 0.034]), 1300, .45), (0, 0), 9)
city = np.maximum(city, far * 1.5); city = np.maximum(city * 0.92, near * 1.3)
bok = np.zeros((H, W, 3), np.float32)
for _ in range(46):
    cx, cy = int(rng.integers(int(W * .42), W)), int(H * (0.40 + 0.45 * rng.random() ** 0.7)); r = int(rng.integers(12, 46))
    col = np.array(rng.choice([[1.0, 0.64, 0.30], [0.45, 0.78, 0.92], [0.95, 0.34, 0.18]], p=[.62, .30, .08])) * rng.uniform(.05, .13)
    cv2.circle(bok, (cx, cy), r, col.tolist(), -1, cv2.LINE_AA)
city += cv2.GaussianBlur(bok, (0, 0), 3.0)
rain = np.zeros((H, W), np.float32)
for _ in range(700):
    sx, sy = int(rng.integers(int(W * .4), W)), int(rng.integers(-100, H)); l = int(rng.integers(40, 200)); cv2.line(rain, (sx, sy), (sx - l // 14, sy + l), float(rng.uniform(.025, .09)), 1, cv2.LINE_AA)
city += rain[..., None] * np.array([0.7, 0.9, 1.0], np.float32)
for _ in range(90):   # droplets on the glass
    cx, cy = int(rng.integers(int(W * .42), W - 10)), int(rng.integers(20, H - 20)); r = int(rng.integers(3, 8))
    m = np.zeros((H, W), np.float32); cv2.circle(m, (cx, cy), r, 1.0, -1, cv2.LINE_AA)
    city = city * (1 - m[..., None] * 0.35); cv2.circle(city, (cx - r // 3, cy - r // 3), max(1, r // 3), (0.16, 0.20, 0.22), -1, cv2.LINE_AA)

# ---- the room: graphite wall, faint engineering grid, lamp spill
wall = np.full((H, W, 3), (0.030, 0.036, 0.040), np.float32)
grain = cv2.GaussianBlur(rng.normal(0, 1, (H, W)).astype(np.float32), (0, 0), 1.2) * 0.004
streaks = cv2.GaussianBlur(rng.normal(0, 1, (1, W)).astype(np.float32), (0, 0), 6).repeat(H, 0) * 0.006
wall += (grain + streaks)[..., None]
grid = (((xx % 48) < 1) | ((yy % 48) < 1)).astype(np.float32) * 0.010 + (((xx % 240) < 1.5) | ((yy % 240) < 1.5)).astype(np.float32) * 0.012
wall += grid[..., None] * np.array([0.55, 0.80, 0.86], np.float32) * np.clip(1.4 - xx / (W * 0.45), 0, 1)[..., None]
lamp = np.exp(-(((xx - W * 0.16) / (W * 0.30)) ** 2 + ((yy - H * 1.02) / (H * 0.55)) ** 2))
wall += lamp[..., None] * np.array([0.17, 0.085, 0.025], np.float32)

# ---- window: a steel frame with mullions (3 x 2 panes), a sill; the frame's left edges catch the lamp
x0, x1, y0, y1, t = int(W * .44), int(W * .985), int(H * .07), int(H * .80), 18
inside = np.zeros((H, W), np.float32); inside[y0:y1, x0:x1] = 1
img = wall * (1 - inside[..., None]) + city * inside[..., None]
frame = np.zeros((H, W), np.float32)
cv2.rectangle(frame, (x0, y0), (x1, y1), 1.0, t)
for k in (1, 2): xm = x0 + (x1 - x0) * k // 3; frame[y0:y1, xm - t // 3:xm + t // 3] = 1
ym = y0 + int((y1 - y0) * .42); frame[ym - t // 3:ym + t // 3, x0:x1] = 1
steel = np.array([0.052, 0.060, 0.066], np.float32)
img = img * (1 - frame[..., None]) + steel * frame[..., None]
edge = cv2.Sobel(frame, cv2.CV_32F, 1, 0) < -0.5   # left-facing edges of the frame bars
img[edge] = img[edge] * 0.4 + np.array([0.34, 0.22, 0.11], np.float32) * 0.6
sill = slice(y1 + t // 2, y1 + t // 2 + 22); img[sill, x0 - 30:x1 + 12] = (0.070, 0.074, 0.076); img[y1 + t // 2 + 22:y1 + t // 2 + 30, x0 - 30:x1 + 12] = (0.016, 0.018, 0.020)
img += (lamp * 0.7 * (1 - inside))[..., None] * np.array([0.05, 0.03, 0.012], np.float32)
# the glass reflects a little of the room: a faint warm sheen near the lamp side
img += (inside * np.clip(1 - (xx - x0) / (W * .25), 0, 1) * 0.025)[..., None] * np.array([1.0, 0.7, 0.4], np.float32)

# ---- silhouettes on the sill: a plant and a mug (strong foreground shapes, as in the references)
sil = np.zeros((H, W), np.float32); base = y1 + t // 2
cv2.rectangle(sil, (x0 + 38, base - 60), (x0 + 112, base), 1.0, -1)
for i in range(9):   # a snake plant: upright tapered leaves with a slight lean
    lean = (i - 4) * 0.09 + rng.normal(0, .04); L = int(rng.integers(95, 175)); bx = x0 + 44 + i * 7; wl = int(rng.integers(16, 24))
    tip = (int(bx + np.sin(lean) * L), int(base - 58 - np.cos(lean) * L))
    cv2.fillPoly(sil, [np.array([[bx - wl // 2, base - 58], [bx + wl // 2, base - 58], [tip[0] + 2, tip[1]], [tip[0] - 2, tip[1]]], np.int32)], 1.0, cv2.LINE_AA)
cv2.rectangle(sil, (x0 + 180, base - 34), (x0 + 210, base), 1.0, -1); cv2.ellipse(sil, (x0 + 214, base - 18), (10, 11), 0, -90, 90, 1.0, 4, cv2.LINE_AA)
img = img * (1 - sil[..., None]) + np.array([0.010, 0.012, 0.014], np.float32) * sil[..., None]

# ---- grade: vignette, film grain, gentle curve
d = np.sqrt(((xx - W * .55) / (W * .62)) ** 2 + ((yy - H * .45) / (H * .62)) ** 2); img *= (1 - 0.5 * np.clip(d - 0.45, 0, 1) ** 1.3)[..., None]
img = np.clip(img * 1.12 + rng.normal(0, 0.005, img.shape).astype(np.float32), 0, 1) ** 0.86
cv2.imwrite(out, (img[..., ::-1] * 255).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 82]); print("wrote", out)
