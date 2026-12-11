"""Turns a render (light-group passes, linear 16-bit) into the runtime assets the game loads.
Usage: python export_runtime.py <render dir> <layout.json> <avatar render dir> <out dir> [--states night,dusk,day] [--quality 90]
Output: <out>/<state>/<id>.webp (tone-mapped, graded, no dither: the game's finishing shader adds dither, grain and vignette),
        <out>/avatar.webp (8 directions x 17 frames, lossless), <out>/scene.json (sprites, depth, hit areas, collision, lights,
        window, clock, light maps for tinting the avatar).
Runtime weights per state mirror composite.py. Everything here is derived: nothing in <out> is edited by hand."""
import sys, os, json, math, numpy as np, cv2
a = sys.argv[1:]; D, LAYOUT, AV, OUT = a[:4]
STAGE_DIRS = dict((int(x.split("=")[0]), x.split("=", 1)[1]) for x in a[a.index("--stage-dirs") + 1].split(",")) if "--stage-dirs" in a else {}
STATES = (a[a.index("--states") + 1] if "--states" in a else "night,dusk,day").split(","); Q = int(a[a.index("--quality") + 1]) if "--quality" in a else 90
M = json.load(open(os.path.join(D, "meta.json"))); L = json.load(open(LAYOUT, encoding="utf-8"))
K, SS = M["exposureK"], M["ss"]; W, H = M["frame"]; CELL = M["cellPx"]; TX, TY, TZ = M["target"]
WEIGHTS = {"night": dict(world=1.0, window=0.26, lamp=0.72, screens=3.0, spill=2.4, signal=1.0), "dusk": dict(world=1.3, window=1.5, lamp=0.9, screens=2.2, spill=1.4, signal=0.9),
           "day": dict(world=2.0, window=2.5, lamp=0.35, screens=1.6, spill=0.8, signal=0.5), "lampoff": dict(world=1.0, window=0.55, lamp=0.0, screens=2.4, spill=1.8, signal=1.0)}
def proj(x, y, z):  # game metres -> frame pixels (true 2:1 dimetric, same as the render camera)
    return (W / 2 + ((x - TX) - (y - TY)) * CELL / 2, H / 2 + ((x - TX) + (y - TY)) * CELL / 4 - (z - TZ) * 0.61237 * CELL)
def load(p):
    im = cv2.imread(p, cv2.IMREAD_UNCHANGED).astype(np.float32) / 65535.0; return im[..., [2, 1, 0, 3]]
def tonemap(x):
    x = 1.0 - np.exp(-1.15 * x); x = np.where(x <= 0.0031308, 12.92 * x, 1.055 * np.power(np.clip(x, 0, 1), 1 / 2.4) - 0.055); return np.clip(x, 0, 1)
def grade(im):  # split toning (teal shadows, warm highlights) and a small saturation lift: identical for every layer
    lum = (im * [0.2126, 0.7152, 0.0722]).sum(-1, keepdims=True); sh = np.clip(1 - lum * 2.2, 0, 1); hi = np.clip(lum * 1.6 - 0.35, 0, 1)
    im = im + sh * np.array([-0.008, 0.012, 0.02]) + hi * np.array([0.05, 0.022, -0.03]); g = im.mean(-1, keepdims=True)
    return np.clip(g + (im - g) * 1.18, 0, 1)
def layer(name, weights, src=None):
    acc, alpha = None, None
    for ps in M["passes"]:
        t = load(os.path.join(src or D, ps, name + ".png")); rgb = t[..., :3] * t[..., 3:4]
        acc = rgb * weights[ps] if acc is None else acc + rgb * weights[ps]
        if ps == "world": alpha = t[..., 3:4]
    acc = acc / K
    if SS > 1:
        h, w = acc.shape[0] // SS, acc.shape[1] // SS; acc = cv2.resize(acc, (w, h), interpolation=cv2.INTER_AREA); alpha = cv2.resize(alpha, (w, h), interpolation=cv2.INTER_AREA).reshape(h, w, 1)
    return grade(tonemap(acc)), np.clip(alpha, 0, 1)
def save_webp(path, rgb, a):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bgra = np.concatenate([rgb[..., ::-1], a], -1); cv2.imwrite(path, (np.clip(bgra, 0, 1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, Q])
# Depth bands by layer. Occlusion between props is baked into the renders (holdouts), so the bands only have to be right
# against the avatar: floor and wall things are always under it, objects are sorted against it by their footprint box,
# overhead things are always over it. The seated sequence (drawn instead of chair + avatar) sits at 900, above every object.
BAND = {"wall": -800, "floor": -500, "object": 0, "overhead": 1000}
def sprite(pid, s, stage, src=None):
    fx, fy, fw, fh = s["frame"]; x, y, z = s["pos"]; fpx, fpy = s["footprint"]; lay = s.get("layer") or ("overhead" if s["overhead"] else "object")
    q = {"id": pid, "x": fx, "y": fy, "w": fw, "h": fh, "depth": round(BAND[lay] + x + y + (fpx + fpy) / 2, 3), "layer": lay, "overhead": lay == "overhead", "stage": stage,
         "rect": [round(x - fpx / 2, 3), round(y - fpy / 2, 3), round(x + fpx / 2, 3), round(y + fpy / 2, 3)] if fpx * fpy > 0 and lay == "object" else None}
    if src: q["src"] = src
    for f in ("earned", "trophy", "attach", "until", "variantOf", "variant"):
        if f in s: q[f] = s[f]
    return q
sprites = [{"id": "shell", "x": 0, "y": 0, "depth": -1000.0, "layer": "shell", "overhead": False}]
for pid, s in M["sprites"].items(): sprites.append(sprite(pid, s, 1))
for k, sd in sorted(STAGE_DIRS.items()):
    SM = json.load(open(os.path.join(sd, "meta.json")))
    for pid, s in SM["sprites"].items(): sprites.append(sprite(pid, s, k, sd))
# attached sprites (screen contents, earned books) are drawn just above the prop they belong to and sort with its footprint
byid = {q["id"]: q for q in sprites}
for i, q in enumerate(sprites):
    par = byid.get(q.get("attach"))
    if par: q["depth"] = round(par["depth"] + 0.001 + 0.00001 * i, 6); q["rect"] = par["rect"]; q["layer"] = par["layer"]
PREV = OUT.rstrip("/\\") + "_preview"; os.makedirs(PREV, exist_ok=True)   # previews are for review only and are never shipped
light = {}
# ---- V2.1 atmosphere: a baked, additive layer per workstation stage (no volumetrics, no real-time cost beyond one blended image per stage).
# It holds (1) a faint cool teal haze that thickens toward the rear corners and the window and is almost zero over the focal desk and the foreground,
# (2) a restrained bloom around everything bright in that stage's composite (screens, lamp, the red tube, LEDs) and (3) a stage-aware cyan spill of every
# monitor on the desk top and on the wall behind it. Stored at quarter resolution (it is smooth) and drawn at full size with the ADD blend, above the objects
# (and the seated avatar) and below the overhead cutaway walls. Each stage's sprite only holds what that stage adds to the previous one.
ATMO_W = {"night": 1.0, "dusk": 0.75, "day": 0.3}; CYAN_SPILL = np.array([0.55, 0.78, 0.86], np.float32); HAZE_RGB = np.array([0.42, 0.76, 0.82], np.float32)
yy_, xx_ = np.mgrid[0:H, 0:W].astype(np.float32); ATMO_BOX = {}
def gauss_at(px, py, sx, sy): return np.exp(-(((xx_ - px) / sx) ** 2 + ((yy_ - py) / sy) ** 2)).astype(np.float32)
def disc_on_plane(pts, sigma):
    m = np.zeros((H, W), np.float32); cv2.fillPoly(m, [np.array([proj(*p) for p in pts], np.int32)], 1.0); return cv2.GaussianBlur(m, (0, 0), sigma)
def monitors_upto(k):
    out = [p for p in L.get("scripted", []) if p["kind"] == "monitor"]
    for j in range(2, k + 1): out += [p for p in L.get("stages", {}).get(str(j), {}).get("scripted", []) if p["kind"] == "monitor"]
    return out
_nz = np.random.default_rng(5).normal(0, 1, (H // 8, W // 8)).astype(np.float32); _nz = cv2.resize(cv2.GaussianBlur(_nz, (0, 0), 5), (W, H)); TEXN = 1 + 0.30 * np.clip(_nz / (np.abs(_nz).max() + 1e-6) * 2.2, -1, 1)      # a slow, low-frequency texture in the haze (baked, quarter-res)
def build_atmosphere(st, canvases, shell_a):
    wgt = ATMO_W[st]; inroom = cv2.GaussianBlur(np.clip(cv2.resize(shell_a.reshape(shell_a.shape[:2]), (W, H)), 0, 1), (0, 0), 3)[..., None]
    dfl = ((yy_ - H / 2 - TZ * 0.61237 * CELL) * 4 / CELL + TX + TY)               # x + y of the floor point under each pixel: small = far from the viewer
    far = np.clip((9.0 - dfl) / 9.0, 0, 1) ** 1.25
    fx_, fy_ = proj(5.6, 0.9, 1.0); wx_, wy_ = proj(1.8, 0.0, 1.7)
    haze = (0.23 * far * (1 - 0.90 * gauss_at(fx_, fy_, CELL * 1.6, CELL * 1.3)) * TEXN + 0.12 * gauss_at(wx_, wy_, CELL * 1.1, CELL * 0.95))[..., None] * HAZE_RGB * inroom
    cum, prev = {}, np.zeros((H, W, 3), np.float32)
    for k, cv_ in canvases.items():
        lum = (cv_ * np.array([0.2126, 0.7152, 0.0722], np.float32)).sum(-1, keepdims=True); hi = cv_ * np.clip((lum - 0.72) / 0.2, 0, 1) * np.clip((cv_[..., 2:3] - cv_[..., 0:1]) / 0.12, 0, 1)      # glare comes from cool emissive surfaces (screens, window), not from lamp-lit paper
        bloom = (cv2.GaussianBlur(hi, (0, 0), 9) * 0.60 + cv2.GaussianBlur(hi, (0, 0), 30) * 1.0) * inroom * np.array([0.62, 0.9, 1.0], np.float32)     # cool glare, never white
        spill = np.zeros((H, W, 3), np.float32)
        for m in monitors_upto(k):
            x, y, z = m["pos"]; w_, h_ = m["size"]; g = m.get("gain", 0.8); lift = m.get("lift", 0.11)
            th = np.linspace(0, 2 * math.pi, 40, endpoint=False)
            desk = disc_on_plane([(x + w_ * 0.8 * math.cos(t), y + 0.34 + 0.3 * math.sin(t), z + 0.004) for t in th], 16)
            wall = disc_on_plane([(x + w_ * 1.0 * math.cos(t), 0.03, z + lift + h_ * 0.5 + 0.5 * h_ * 1.3 * math.sin(t)) for t in th], 22)
            spill += (desk[..., None] * 0.26 + wall[..., None] * 0.13) * g * CYAN_SPILL
        spill = spill * (1.0 - np.clip((lum - 0.30) / 0.45, 0, 1))      # spill lifts shadows and dark surfaces; surfaces that are already bright get none (no white patches)
        a = haze + bloom + spill * inroom
        cum[k] = a * wgt                       # what the room looks like with everything up to stage k added
        prev = cum[k]
    return {"cum": cum}
def atmo_sprites(st, atmo):
    """Differential sprites: stage k holds max(cum[k] - cum[k-1], 0), so stage visibility stays cumulative."""
    out = []; prev = np.zeros((H, W, 3), np.float32)
    for k in sorted(atmo["cum"]):
        d = np.clip(atmo["cum"][k] - prev, 0, 1); prev = np.maximum(prev, atmo["cum"][k])
        if st == STATES[0]:
            nz = np.argwhere(d.max(-1) > 0.004); y0, x0 = nz.min(0); y1, x1 = nz.max(0) + 1
            x0, y0, x1, y1 = (int(x0) // 4) * 4, (int(y0) // 4) * 4, min(((int(x1) + 3) // 4) * 4, W), min(((int(y1) + 3) // 4) * 4, H); ATMO_BOX[k] = (x0, y0, x1, y1)
        x0, y0, x1, y1 = ATMO_BOX[k]; sub = d[y0:y1, x0:x1]; half = cv2.resize(sub, ((x1 - x0) // 4, (y1 - y0) // 4), interpolation=cv2.INTER_AREA)
        save_webp(os.path.join(OUT, st, f"atmo{k}.webp"), half, np.ones(half.shape[:2] + (1,), np.float32))
        out.append({"id": f"atmo{k}", "x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0, "depth": 950.0 + k * 0.01, "layer": "overlay", "overhead": False, "stage": k, "rect": None, "blend": "add"})
    return out
SPLIT = {"shell": 6, "cutaway": 6}; STRIPS = {}
for st in STATES:
    MAXST = max([1] + list(STAGE_DIRS)); canvases = {k: np.zeros((H, W, 3), np.float32) for k in range(1, MAXST + 1)}
    for sp in sorted(sprites, key=lambda q: q["depth"]):
        if sp.get("blend"): continue      # V2.1 atmosphere sprites are additive overlays built from the composites below, never part of them
        rgb, al = layer(sp["id"], WEIGHTS[st], sp.get("src")); h, w = rgb.shape[:2]
        if sp["id"] == "shell": sp["w"], sp["h"] = w, h; SHELL_A = al
        sp["w"], sp["h"] = w, h
        if sp["id"] in SPLIT:
            # V2.1 GPU: a wide, mostly diagonal image (the shell, the front cutaway walls) is stored as vertical strips, each cropped to its own
            # opaque rows, so the empty triangles around the room cost no texture memory. Geometry comes from the first state and is reused.
            if sp["id"] not in STRIPS:
                xs_ = np.linspace(0, w, SPLIT[sp["id"]] + 1).astype(int); STRIPS[sp["id"]] = []
                for xa, xb in zip(xs_[:-1], xs_[1:]):
                    rows = np.where((al[:, xa:xb, 0] > 0.004).any(1))[0]
                    if rows.size: STRIPS[sp["id"]].append((int(xa), int(xb), int(rows[0]), int(rows[-1]) + 1))
            for i_, (xa, xb, ya, yb) in enumerate(STRIPS[sp["id"]]): save_webp(os.path.join(OUT, st, f"{sp['id']}_{i_}.webp"), rgb[ya:yb, xa:xb], al[ya:yb, xa:xb])
        else: save_webp(os.path.join(OUT, st, sp["id"] + ".webp"), rgb, al)
        x0, y0 = max(sp["x"], 0), max(sp["y"], 0); x1, y1 = min(sp["x"] + w, W), min(sp["y"] + h, H)
        sub = rgb[y0 - sp["y"]:y1 - sp["y"], x0 - sp["x"]:x1 - sp["x"]]; aa = al[y0 - sp["y"]:y1 - sp["y"], x0 - sp["x"]:x1 - sp["x"]]
        for k, cv_ in canvases.items():
            if sp.get("variantOf") and sp.get("variant") != "scr_os": continue      # previews show the desktop on the main monitor
            if sp.get("until") and k > sp["until"]: continue
            if k >= sp.get("stage", 1): cv_[y0:y1, x0:x1] = cv_[y0:y1, x0:x1] * (1 - aa) + sub * aa
    if "seat" in M:   # the seated sequence: one horizontal strip of equally sized frames per lighting state
        frames = [layer(f"seat_{i}", WEIGHTS[st]) for i in range(len(M["seat"]["frames"]))]
        save_webp(os.path.join(OUT, st, "seat.webp"), np.concatenate([f[0] for f in frames], 1), np.concatenate([f[1] for f in frames], 1))
        seat_wh = frames[0][0].shape[1], frames[0][0].shape[0]
    canvas = canvases[1]   # the light maps describe the starter room
    atmo = build_atmosphere(st, canvases, SHELL_A)
    asp = atmo_sprites(st, atmo)
    if st == STATES[0]: sprites.extend(asp)
    for k, cv_ in canvases.items():
        cv2.imwrite(os.path.join(PREV, f"preview_{st}_noatmo.png" if k == 1 else f"preview_{st}_stage{k}_noatmo.png"), (cv_[..., ::-1] * 255).astype(np.uint8))
        cv2.imwrite(os.path.join(PREV, f"preview_{st}.png" if k == 1 else f"preview_{st}_stage{k}.png"), (np.clip(cv_ + atmo["cum"][k], 0, 1)[..., ::-1] * 255).astype(np.uint8))
    gx, gy = L["room"]["size"]; grid = []
    for cy in range(int(gy * 2)):
        row = []
        for cx in range(int(gx * 2)):
            px_, py_ = proj((cx + 0.5) / 2, (cy + 0.5) / 2, 0.0); r = int(CELL * 0.16)
            patch = canvas[max(int(py_) - r // 2, 0):int(py_) + r // 2 + 1, max(int(px_) - r, 0):int(px_) + r + 1]
            row.append(patch.reshape(-1, 3).mean(0) if patch.size else np.zeros(3))
        grid.append(row)
    g = np.array(grid); mx = float(max(g.max(), 1e-3)); light[st] = [[[round(float(c) / mx, 3) for c in px] for px in row] for row in g]
# avatar sheet: rows = directions, columns = idle(4) walk(8) sit(1) type(4)
am = json.load(open(os.path.join(AV, "avatar_meta.json"))); FW, FH = am["frame"]; DIRS = ["S", "SW", "W", "NW", "N", "NE", "E", "SE"]; ORDER = [("idle", 4), ("walk", 8), ("sit", 1), ("type", 4), ("interact", 4)]
cols = sum(n for _, n in ORDER); sheet = np.zeros((FH * len(DIRS), FW * cols, 4), np.float32)
for r_, dn in enumerate(DIRS):
    c_ = 0
    for anim, n in ORDER:
        for f in range(n):
            p = os.path.join(AV, f"{anim}_{dn}_{f}.png")
            if not os.path.exists(p): c_ += 1; continue
            t = load(p); rgb = t[..., :3] * t[..., 3:4] / am["exposureK"]
            ss = am["ss"]
            if ss > 1: rgb = cv2.resize(rgb, (FW, FH), interpolation=cv2.INTER_AREA); al = cv2.resize(t[..., 3:4], (FW, FH), interpolation=cv2.INTER_AREA).reshape(FH, FW, 1)
            else: al = t[..., 3:4]
            col = grade(tonemap(rgb)); sheet[r_ * FH:(r_ + 1) * FH, c_ * FW:(c_ + 1) * FW] = np.concatenate([col, al], -1); c_ += 1
# V2-R5 texture memory: crop every cell to the union of the drawn pixels (same crop for all cells, so frames stay aligned).
# Horizontally the crop is kept symmetric about the frame centre, so the sprite's x origin (0.5) is unchanged; the feet row
# moves up by the rows cut from the top. No pixel changes, about a third less decoded texture memory.
def avatar_crop(sheet, fw, fh, rows, cols, feet):
    a = sheet[..., 3].reshape(rows, fh, cols, fw).max(axis=(0, 2)) > 0
    ys, xs = np.nonzero(a); y0, y1 = int(ys.min()), int(ys.max()) + 1
    half = int(max(fw / 2 - xs.min(), xs.max() + 1 - fw / 2) + 0.999); x0, x1 = int(fw / 2 - half), int(fw / 2 + half)
    x0, x1 = max(x0, 0), min(x1, fw)
    cut = sheet.reshape(rows, fh, cols, fw, 4)[:, y0:y1, :, x0:x1].reshape(rows * (y1 - y0), cols * (x1 - x0), 4)
    return cut, x1 - x0, y1 - y0, feet - y0
sheet, FW, FH, FEET = avatar_crop(sheet, FW, FH, len(DIRS), cols, am["feetRow"])
cv2.imwrite(os.path.join(OUT, "avatar.webp"), (np.concatenate([sheet[..., 2::-1], sheet[..., 3:4]], -1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_WEBP_QUALITY, 101])
# hit areas: project the eight corners of each 3D box
def rect(b):
    x0, x1, y0, y1, z0, z1 = b; pts = [proj(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    return [round(min(p[0] for p in pts)), round(min(p[1] for p in pts)), round(max(p[0] for p in pts)), round(max(p[1] for p in pts))]
G = L["game"]
_ns = []
for q in sprites:      # swap each split sprite for its strips (same depth, layer, stage and attachments)
    if q["id"] in STRIPS:
        for i_, (xa, xb, ya, yb) in enumerate(STRIPS[q["id"]]): _ns.append({**q, "id": f"{q['id']}_{i_}", "x": q["x"] + xa, "y": q["y"] + ya, "w": xb - xa, "h": yb - ya})
    else: _ns.append(q)
sprites = _ns
scene = {"frame": [W, H], "cellPx": CELL, "target": [TX, TY, TZ], "room": L["room"]["size"], "wallHeight": L["room"]["wallHeight"], "states": STATES, "stages": 1 + len(STAGE_DIRS), "sprites": [{k: v for k, v in q.items() if k != "src"} for q in sprites],
         "grid": G["cells"], "spawn": G["spawn"], "chairCell": G["chairCell"], "standCell": G["standCell"], "seat": G.get("seat", [G["chairCell"][0] + .5, G["chairCell"][1] + .5]), "blocked": G["blocked"],
         "interactables": [{"id": i["id"], "label": i["label"], "approach": i["approach"], "hit": rect(i["hit"])} for i in G["interactables"]],
         "window": {"x": L["window"]["x"], "z": L["window"]["z"]}, "lamp": L["lampPos"],
         "screens": [{"id": p["id"], "at": [p["pos"][0], p["pos"][1], round(p["pos"][2] + p.get("lift", 0.11) + p["size"][1] / 2 + 0.009, 3)]} for p in L.get("scripted", []) if p["kind"] == "monitor"],
         "clock": next(({"at": q["pos"], "radius": q["size"][0] / 2 * 0.86} for q in L["primitives"] if q["kind"] == "clock"), None),
         "avatar": {"frame": [FW, FH], "feetRow": FEET, "dirs": DIRS, "columns": {"idle": [0, 4], "walk": [4, 8], "sit": [12, 1], "type": [13, 4], "interact": [17, 4]}, "cell": am.get("cell", CELL)},
         "light": light}
if "seat" in M:
    SQ = G["seatSeq"]; fx, fy, _, _ = M["seat"]["frame"]
    scene["seatSeq"] = {"x": fx, "y": fy, "w": seat_wh[0], "h": seat_wh[1], "frames": M["seat"]["frames"], "chair": SQ["chair"], "entry": SQ["entry"], "depth": 900}
json.dump(scene, open(os.path.join(OUT, "scene.json"), "w"), separators=(",", ":"))
tot = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs if f.endswith((".webp", ".json")))
print("exported", len(sprites), "sprites x", len(STATES), "states;", round(tot / 1e6, 2), "MB")
