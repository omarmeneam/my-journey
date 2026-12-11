"""Journey OS wallpaper (V2.1 final): "The Last Light". The same original, procedural industrial district (layered brick and steel rooftops, pipes,
tanks, fine rain and haze), now a sleeping city: every window is dark glass with only a faint reflection, exterior safety lights are barely lit, and
ONE window in one prominent centre-right building is lit: a curly-haired figure seated at a computer, seen from outside, in cyan monitor glow with a
little warm lamp light and haze around the window. Quiet left side (icon groups) and top-right (objective card). No other people, no UI, no text,
no learning imagery, no third-party pixels.   Usage: python gen_wallpaper_night_shift.py <out.webp> [seed] [--png]"""
import sys, numpy as np, cv2
out = sys.argv[1]; seed = int(sys.argv[2]) if len(sys.argv) > 2 and sys.argv[2].isdigit() else 11
W, H = 1920, 1080; rng = np.random.default_rng(seed)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32); u, v = xx / W, yy / H
def sstep(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
AMBER, CYAN, RED = np.array([1.0, 0.70, 0.36], np.float32), np.array([0.55, 0.82, 0.92], np.float32), np.array([0.95, 0.36, 0.17], np.float32)
# detail budget: dark and calm on the left (icons) and top-right (objective card); richest centre-right, lower-middle
interest = sstep(0.28, 0.62, u) * (1 - 0.65 * sstep(0.62, 0.0, v) * sstep(0.7, 1.0, u)) * (1 - 0.5 * sstep(0.18, 0.0, v))
# ---- sky: deep teal to a hazy horizon glow
sky_top, sky_mid, sky_low = np.array([0.012, 0.028, 0.036]), np.array([0.040, 0.078, 0.092]), np.array([0.130, 0.185, 0.200])
t = np.clip(v / 0.58, 0, 1)[..., None]
img = np.where(t < 0.55, sky_top + (sky_mid - sky_top) * (t / 0.55), sky_mid + (sky_low - sky_mid) * ((t - 0.55) / 0.45)).astype(np.float32)
img += (np.exp(-(((u - 0.68) / 0.30) ** 2 + ((v - 0.58) / 0.10) ** 2)) * 0.028)[..., None] * np.array([0.9, 0.8, 0.6], np.float32)   # a very faint district glow on the horizon
haze_col = np.array([0.075, 0.115, 0.128], np.float32)
bright = np.zeros((H, W, 3), np.float32)      # emissive layer, bloomed at the end
def facade(layer, x0, x1, ytop, ybase, col, depth, lit, win=(14, 20), brick=True, seed_=0):
    r = np.random.default_rng(seed_ + x0 + ytop); xa, xb, ya, yb = max(int(x0), 0), min(int(x1), W), max(int(ytop), 0), min(int(ybase), H)
    if xb <= xa or yb <= ya: return
    h_, w_ = yb - ya, xb - xa; c = np.array(col, np.float32)
    g = np.linspace(1.12, 0.72, h_, dtype=np.float32)[:, None, None]
    block = np.broadcast_to(c, (h_, w_, 3)).astype(np.float32) * g
    if brick:
        rows = ((np.arange(h_)[:, None] % 9) < 1).astype(np.float32); cols = (((np.arange(w_)[None, :] + (np.arange(h_)[:, None] // 9) * 12) % 24) < 1).astype(np.float32)
        block = block * (1 - 0.38 * np.clip(rows + cols, 0, 1)[..., None]) * (1 + 0.10 * r.normal(0, 1, (h_, w_, 1)).astype(np.float32) * 0.5)
    layer[ya:yb, xa:xb] = block
    # a sleeping city: windows are dark glass with a faint cool reflection (a diagonal sky sheen); a rare pane carries a hint of a dim curtain; nothing is lit
    ww, wh = win; sx, sy = ww + int(ww * 0.8), wh + int(wh * 0.7)
    gx_ = np.linspace(0, 1, ww, dtype=np.float32)[None, :]; gy_ = np.linspace(0, 1, wh, dtype=np.float32)[:, None]; sheen = np.clip(1.0 - (gx_ * 0.7 + gy_ * 0.9), 0, 1)[..., None]
    for wy in range(ya + 14, min(yb, int(H * 0.90)) - wh - 6, sy):
        for wx in range(xa + 10, xb - ww - 8, sx):
            k = r.random(); refl = np.array([0.030, 0.062, 0.074], np.float32) if k < 0.88 else np.array([0.040, 0.034, 0.028], np.float32)
            amt = float(r.uniform(0.45, 1.0)) * (1.0 - depth * 0.55) * (0.45 + 0.9 * float(interest[min(wy, H - 1), min(wx, W - 1)]))
            pane = layer[wy:wy + wh, wx:wx + ww] * 0.30 + refl * (0.25 + 0.75 * sheen) * amt
            layer[wy:wy + wh, wx:wx + ww] = pane
            cv2.rectangle(layer, (wx, wy), (wx + ww - 1, wy + wh - 1), (c * 1.25).tolist(), 1)       # a lighter sill/frame line keeps the grid legible
def roof_clutter(layer, x0, x1, ytop, col, scale, seed_):
    r = np.random.default_rng(seed_); c = tuple(float(a) for a in col)
    for _ in range(int((x1 - x0) / (90 * scale)) + 1):
        kind = r.choice(["tank", "vent", "pipe", "stack", "box"]); bx = int(r.uniform(x0 + 10, x1 - 40))
        if kind == "tank":
            w_, h_ = int(46 * scale), int(52 * scale); cv2.rectangle(layer, (bx, ytop - h_), (bx + w_, ytop), c, -1); cv2.ellipse(layer, (bx + w_ // 2, ytop - h_), (w_ // 2, int(9 * scale)), 0, 180, 360, c, -1)
            for lx in (bx + 4, bx + w_ - 4): cv2.line(layer, (lx, ytop), (lx, ytop + int(10 * scale)), c, max(1, int(3 * scale)))
        elif kind == "vent": cv2.rectangle(layer, (bx, ytop - int(24 * scale)), (bx + int(30 * scale), ytop), c, -1); cv2.rectangle(layer, (bx - 3, ytop - int(28 * scale)), (bx + int(33 * scale), ytop - int(22 * scale)), c, -1)
        elif kind == "pipe": cv2.line(layer, (bx, ytop - int(8 * scale)), (bx + int(120 * scale), ytop - int(8 * scale)), c, max(2, int(6 * scale))); cv2.line(layer, (bx + int(60 * scale), ytop - int(8 * scale)), (bx + int(60 * scale), ytop), c, max(2, int(5 * scale)))
        elif kind == "stack": cv2.rectangle(layer, (bx, ytop - int(90 * scale)), (bx + int(16 * scale), ytop), c, -1); cv2.rectangle(layer, (bx - 2, ytop - int(94 * scale)), (bx + int(18 * scale), ytop - int(88 * scale)), c, -1)
        else: cv2.rectangle(layer, (bx, ytop - int(18 * scale)), (bx + int(40 * scale), ytop), c, -1)
def band(base_y, depth, hmin, hmax, col, lit, win, x_from=-40, scale=1.0, seed_=0, brick=True, gaps=(0, 28), widths=(90, 230)):
    r = np.random.default_rng(seed_); layer = np.zeros((H, W, 3), np.float32); mask = np.zeros((H, W), np.float32); x = x_from
    while x < W + 40:
        w = int(r.uniform(*widths)); h = int(r.uniform(hmin, hmax)); ytop = base_y - h
        facade(layer, x, x + w, ytop, H, col, depth, lit, win, brick, seed_)
        mask[max(ytop, 0):H, max(x, 0):min(x + w, W)] = 1; roof_clutter(layer, x, x + w, ytop, np.array(col) * 0.8, scale, seed_ + x)
        x += w + int(r.uniform(*gaps))
    # roof clutter was drawn straight into the layer: rebuild the mask from non-zero pixels so clutter silhouettes count
    m2 = (layer.sum(-1) > 0).astype(np.float32)
    return layer, m2
def comp(img, layer, mask, depth, haze_amt, soft=0.0):
    top = np.clip(mask - np.roll(mask, 3, 0), 0, 1); layer = layer + top[..., None] * np.array([0.10, 0.17, 0.19], np.float32) * (1 - depth * 0.6) * (0.3 + interest[..., None])
    if soft > 0: layer = cv2.GaussianBlur(layer, (0, 0), soft); mask = cv2.GaussianBlur(mask, (0, 0), soft)
    hz = haze_col * haze_amt + img * 0.0
    colr = layer * (1 - haze_amt) + hz   # aerial perspective: the further, the more it takes the haze colour
    return img * (1 - mask[..., None]) + colr * mask[..., None]
# ---- far to near. Each band is hazier and softer the further away it is.
L0, M0 = band(int(H * 0.60), 0.9, 90, 250, (0.052, 0.085, 0.098), 0.10, (6, 8), x_from=int(W * 0.22), scale=0.35, seed_=1, brick=False, widths=(50, 120))
img = comp(img, L0, M0, 0.9, 0.55, 1.2)
L1, M1 = band(int(H * 0.70), 0.7, 120, 330, (0.07, 0.085, 0.095), 0.15, (9, 12), x_from=int(W * 0.18), scale=0.55, seed_=2, brick=True, widths=(80, 200))
img = comp(img, L1, M1, 0.7, 0.34, 0.9)
# a soft fog band between the far and mid ranks
img += (np.exp(-((v - 0.66) / 0.07) ** 2) * 0.05)[..., None] * haze_col * 2.0
L2, M2 = band(int(H * 0.80), 0.45, 150, 400, (0.088, 0.072, 0.066), 0.20, (13, 18), x_from=int(W * 0.30), scale=0.8, seed_=3, brick=True, widths=(110, 260))
img = comp(img, L2, M2, 0.45, 0.17, 0.5)

# ---- the one lit window: a prominent centre-right building (an old brick loft). Dark everywhere except one wide bay on one floor.
HX0, HX1, HTOP = int(W * 0.640), int(W * 0.640) + 420, int(H * 0.30)
LH = np.zeros((H, W, 3), np.float32); facade(LH, HX0, HX1, HTOP, H, (0.080, 0.070, 0.066), 0.32, 0.0, (52, 74), True, seed_=77)
cv2.rectangle(LH, (HX0 - 8, HTOP - 10), (HX1 + 8, HTOP + 4), (0.060, 0.056, 0.056), -1)                                   # cornice
roof_clutter(LH, HX0, HX1, HTOP - 10, np.array([0.06, 0.056, 0.056]), 0.7, 5)
HM = (LH.sum(-1) > 0).astype(np.float32)
img = comp(img, LH, HM, 0.32, 0.10, 0.0)
BW, BH, ZS = 196, 122, 1.3; OW, OH = int(BW * ZS), int(BH * ZS); BX, BY = HX0 + 92, int(H * 0.435)                                                                         # the bay (window opening)
img[BY - 7:BY + OH + 7, BX - 7:BX + OW + 7] = np.array([0.026, 0.028, 0.032], np.float32)                                   # frame
S4 = 4; gx4 = np.linspace(0, 1, BW * S4, dtype=np.float32)[None, :]; gy4 = np.linspace(0, 1, BH * S4, dtype=np.float32)[:, None]
CY, WARM = np.array([0.42, 0.78, 0.90], np.float32), np.array([1.0, 0.62, 0.28], np.float32)
room = np.zeros((BH * S4, BW * S4, 3), np.float32) + np.array([0.040, 0.058, 0.066], np.float32) * (0.55 + 0.45 * (1 - gy4))[..., None]
room += (np.exp(-(((gx4 - 0.80) / 0.30) ** 2 + ((gy4 - 0.50) / 0.55) ** 2)) * 0.34)[..., None] * CY                          # monitor light fills the room from the right
room += (np.exp(-(((gx4 - 0.07) / 0.20) ** 2 + ((gy4 - 0.62) / 0.38) ** 2)) * 0.30)[..., None] * WARM                        # a little warm lamp light on the left
room += (np.exp(-(((gx4 - 0.35) / 0.35) ** 2 + ((gy4 - 0.0) / 0.25) ** 2)) * 0.05)[..., None] * np.array([0.8, 0.9, 1.0], np.float32)
def P(x, y): return (int(x * S4), int(y * S4))
def poly(buf, pts, col): cv2.fillPoly(buf, [np.array([P(*q) for q in pts], np.int32)], col, cv2.LINE_AA)
def circ(buf, x, y, r_, col): cv2.circle(buf, P(x, y), int(r_ * S4), col, -1, cv2.LINE_AA)
dark = (0.016, 0.022, 0.026)
# desk, chair, lamp (dark silhouettes in front of the lit wall)
poly(room, [(0, 86), (BW, 83), (BW, BH), (0, BH)], dark)                                                                     # desk mass
poly(room, [(66, 52), (74, 50), (76, 90), (64, 90)], (0.02, 0.026, 0.03))                                                    # chair back
cv2.line(room, P(26, 86), P(32, 64), dark, 2 * S4 // 2, cv2.LINE_AA); cv2.line(room, P(32, 64), P(44, 56), dark, 2 * S4 // 2, cv2.LINE_AA); poly(room, [(40, 54), (50, 54), (48, 60), (42, 60)], dark)   # lamp arm + shade
circ(room, 45, 60, 2.2, (1.0, 0.72, 0.36)); room += (np.exp(-(((gx4 - 0.25) / 0.10) ** 2 + ((gy4 - 0.55) / 0.12) ** 2)) * 0.5)[..., None] * WARM
# monitor: a three-quarter view, bright cool face with a few lines of text, thin dark bezel, small stand
poly(room, [(124, 30), (170, 25), (170, 74), (124, 70)], (0.020, 0.026, 0.030))
face = [(127, 33), (167, 28.5), (167, 71), (127, 67)]
poly(room, face, (0.36, 0.70, 0.82))
for i, (yy0, ln) in enumerate(((38, 24), (44, 30), (50, 18), (56, 27), (62, 20))): cv2.line(room, P(131, yy0 + i * 0.1), P(131 + ln, yy0 - 0.9 + i * 0.1), (0.72, 0.90, 0.96), S4, cv2.LINE_AA)
poly(room, [(144, 70), (150, 70), (152, 83), (142, 83)], dark)
# the figure, seated, facing the monitor: curly voluminous top with shorter sides, slim, an oversized dark tee
M = np.zeros(room.shape[:2], np.float32)
def fill(f):
    t = np.zeros_like(M); f(t); return t
def body(t):
    poly(t, [(78, 54), (92, 51), (101, 58), (99, 88), (80, 90)], 1.0)                                                         # torso (loose tee)
    poly(t, [(80, 86), (110, 84), (112, 92), (80, 94)], 1.0)                                                                  # thighs
    cv2.line(t, P(92, 56), P(106, 70), 1.0, int(5.5 * S4), cv2.LINE_AA); cv2.line(t, P(106, 70), P(120, 80), 1.0, int(4.2 * S4), cv2.LINE_AA)     # arm to the keyboard
    cv2.line(t, P(92, 41), P(94, 52), 1.0, int(4.5 * S4), cv2.LINE_AA)                                                          # neck
    circ(t, 99, 36, 8.2, 1.0)                                                                                                 # head (profile, facing right)
    poly(t, [(105, 37), (108.5, 39.5), (105.5, 42)], 1.0)                                                                       # nose
    for hx, hy, hr in ((92, 29, 6.5), (98, 26, 7.0), (104, 29, 6.2), (89, 34, 5.2), (95, 22.5, 5.6), (102, 23.5, 5.6), (107, 31, 4.2), (88, 27.5, 4.8), (93, 33, 5.4)): circ(t, hx, hy, hr, 1.0)   # the curly top
    cv2.line(t, P(120, 82), P(146, 83), 1.0, int(1.8 * S4), cv2.LINE_AA)                                                        # keyboard edge
M = fill(body)
rim_c = cv2.warpAffine(M, np.float32([[1, 0, 6], [0, 1, 0]]), (M.shape[1], M.shape[0])) * (1 - M)
rim_w = cv2.warpAffine(M, np.float32([[1, 0, -5], [0, 1, 0]]), (M.shape[1], M.shape[0])) * (1 - M)
room = room * (1 - rim_c[..., None]) + rim_c[..., None] * CY * 0.62
room = room * (1 - rim_w[..., None]) + rim_w[..., None] * WARM * 0.20
room = room * (1 - M[..., None]) + M[..., None] * np.array([0.015, 0.021, 0.025], np.float32)
# a hint of cyan on the face side and on the keyboard-side forearm
facelit = cv2.warpAffine(M, np.float32([[1, 0, -4], [0, 1, 0]]), (M.shape[1], M.shape[0])); facelit = np.clip(M - facelit, 0, 1) * (gx4 > 0.45)
room += facelit[..., None] * CY * 0.20
# glass: a faint diagonal sheen and a transom
room += (np.clip(1 - np.abs((gx4 * 1.0 - gy4 * 0.7) - 0.25) / 0.10, 0, 1) * 0.020)[..., None]
cv2.line(room, P(0, 4), P(BW, 4), (0.02, 0.022, 0.026), 2 * S4, cv2.LINE_AA)
bay = cv2.GaussianBlur(cv2.resize(room, (OW, OH), interpolation=cv2.INTER_AREA), (0, 0), 0.7)
img[BY:BY + OH, BX:BX + OW] = bay
bright_bay = np.zeros((H, W, 3), np.float32); bright_bay[BY:BY + OH, BX:BX + OW] = np.clip(bay - 0.04, 0, None)
# a gantry with cyan work lights and a muted red practical on a mast: the centre-right focal accent
gx, gy = int(W * 0.57), int(H * 0.52)
cv2.line(img, (gx, gy), (gx, int(H * 0.80)), (0.02, 0.025, 0.03), 5, cv2.LINE_AA); cv2.line(img, (gx - 46, gy + 26), (gx + 46, gy + 26), (0.02, 0.025, 0.03), 4, cv2.LINE_AA)
for lx, col, s in ((gx - 40, CYAN, 0.22), (gx + 40, CYAN, 0.18), (gx, RED, 0.28)):
    ly = gy + 28 if col is CYAN else gy - 2; cv2.circle(bright, (lx, ly), 5, (col * s * 1.6).tolist(), -1, cv2.LINE_AA)
cv2.circle(bright, (int(W * 0.835), int(H * 0.36)), 4, (RED * 0.30).tolist(), -1, cv2.LINE_AA)           # a second, extremely faint red practical on a far stack
for _ in range(12):   # a few extremely faint exterior safety lights along the far ranks
    px, py = int(rng.uniform(W * 0.3, W * 0.97)), int(rng.uniform(H * 0.40, H * 0.66)); c = CYAN if rng.random() < 0.55 else AMBER
    cv2.circle(bright, (px, py), int(rng.integers(1, 3)), (c * float(rng.uniform(0.10, 0.22)) * float(interest[py, px] + 0.15)).tolist(), -1, cv2.LINE_AA)
L3, M3 = band(int(H * 0.93), 0.15, 110, 240, (0.045, 0.040, 0.038), 0.05, (16, 22), x_from=int(W * 0.40), scale=1.15, seed_=4, brick=True, widths=(160, 330), gaps=(10, 60))
img = comp(img, L3, M3, 0.15, 0.05, 0.0)
# a wet street canyon below the mid buildings: soft cyan and amber reflections, matte and dark
street = np.exp(-((v - 0.955) / 0.05) ** 2) * sstep(0.3, 0.7, u)
img += street[..., None] * (np.array([0.020, 0.045, 0.052], np.float32) + 0.015 * np.sin(u * 90)[..., None])
# foreground: the dark parapet and pipework of the nearest roof, left to right, with a lit sliver of the centre-right
fg = np.zeros((H, W), np.float32); fg[int(H * 0.965):, :] = 1
for px in range(0, W, 7): fg[int(H * 0.945 - 6 * np.sin(px * 0.01) - (px > W * 0.5) * 6):, px:px + 7] = 1
pipe_y = int(H * 0.915)
img = img * (1 - fg[..., None]) + np.array([0.012, 0.014, 0.016], np.float32) * fg[..., None]
cv2.line(img, (0, pipe_y), (int(W * 0.55), pipe_y - 8), (0.022, 0.026, 0.030), 11, cv2.LINE_AA); cv2.line(img, (0, pipe_y + 22), (int(W * 0.5), pipe_y + 16), (0.018, 0.02, 0.024), 7, cv2.LINE_AA)
for bx in range(60, int(W * 0.55), 170): cv2.line(img, (bx, pipe_y + 4), (bx, int(H * 0.965)), (0.016, 0.018, 0.02), 6, cv2.LINE_AA)
# ---- atmosphere: bloom from the emissive layer, rain, mist, a soft edge fade into teal, grain
bl = cv2.GaussianBlur(bright, (0, 0), 6) * 1.4 + cv2.GaussianBlur(bright, (0, 0), 22) * 1.8
img = img + bright * 0.40 + bl * 0.55
bw_ = cv2.GaussianBlur(bright_bay, (0, 0), 14) * 1.25 + cv2.GaussianBlur(bright_bay, (0, 0), 46) * 1.9 + cv2.GaussianBlur(bright_bay, (0, 0), 120) * 1.5
img = img + bw_ * np.array([0.62, 0.90, 1.0], np.float32) * 0.70
rain = np.zeros((H, W), np.float32)
for _ in range(520):
    sx, sy = int(rng.integers(0, W)), int(rng.integers(-60, H)); ln = int(rng.integers(26, 120)); cv2.line(rain, (sx, sy), (sx - ln // 12, sy + ln), float(rng.uniform(0.015, 0.05)) * (0.35 + float(interest[min(max(sy, 0), H - 1), sx])), 1, cv2.LINE_AA)
img += rain[..., None] * np.array([0.65, 0.85, 0.95], np.float32)
img += (np.exp(-((v - 0.78) / 0.16) ** 2) * 0.03 * (0.4 + interest))[..., None] * haze_col * 3.0        # low mist
vig = 1.0 - 0.45 * np.clip(((u - 0.55) / 0.75) ** 2 + ((v - 0.58) / 0.8) ** 2, 0, 1)
img *= vig[..., None]
img *= (1 - 0.32 * sstep(0.45, 0.0, u) - 0.22 * sstep(0.7, 1.0, u) * sstep(0.35, 0.0, v))[..., None]       # quiet where the icon groups and the objective card sit
img += (rng.normal(0, 1, (H, W, 1)).astype(np.float32) * 0.005)
img = np.clip(img, 0, 1) ** (1 / 1.02)
im8 = (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)
cv2.imwrite(out if out.endswith(".png") else out, im8[..., ::-1], [cv2.IMWRITE_WEBP_QUALITY, 86] if out.endswith(".webp") else [])
print("wallpaper written", out)
