"""Original screen textures (abstract 'code' bars and a blueprint grid). No real text, no third-party art."""
import os, random
from PIL import Image, ImageDraw
OUT = r"C:\Journey\My Journey Data\art-src\generated"; os.makedirs(OUT, exist_ok=True)
def code(path, w=512, h=384, bg=(14, 30, 78), seed=3):
    r = random.Random(seed); im = Image.new("RGB", (w, h), bg); d = ImageDraw.Draw(im)
    cols = [(120, 200, 235), (235, 190, 110), (150, 220, 150), (210, 210, 220), (225, 110, 90)]
    y = 14
    while y < h - 14:
        x = 18 + 14 * r.choice([0, 0, 1, 1, 2, 3]); 
        for _ in range(r.randint(2, 6)):
            L = r.randint(14, 90); c = r.choice(cols[:4] if r.random() > .1 else cols)
            d.rectangle([x, y, x + L, y + 6], fill=c); x += L + 8
            if x > w - 40: break
        y += 14
    d.rectangle([0, 0, w, 8], fill=(26, 50, 110)); im.save(path)
def blueprint(path, w=512, h=384, seed=5):
    r = random.Random(seed); im = Image.new("RGB", (w, h), (18, 40, 70)); d = ImageDraw.Draw(im)
    for x in range(0, w, 32): d.line([x, 0, x, h], fill=(30, 66, 104))
    for y in range(0, h, 32): d.line([0, y, w, y], fill=(30, 66, 104))
    for _ in range(14):
        x0, y0 = r.randint(10, w - 140), r.randint(10, h - 100); x1, y1 = x0 + r.randint(40, 130), y0 + r.randint(30, 90)
        d.rectangle([x0, y0, x1, y1], outline=(170, 215, 235), width=2)
        d.line([x1, y1, x1 + r.randint(-40, 60), y1 + r.randint(-30, 50)], fill=(230, 150, 90), width=2)
    im.save(path)
code(os.path.join(OUT, "screen_code.png")); blueprint(os.path.join(OUT, "screen_blueprint.png")); print("ok")
def keyboard(path, w=512, h=180, seed=9):
    r = random.Random(seed); im = Image.new("RGB", (w, h), (14, 15, 18)); d = ImageDraw.Draw(im)
    for row in range(5):
        x = 10 + (row % 2) * 8
        while x < w - 30:
            kw = 28 if r.random() > 0.08 else 60
            d.rectangle([x, 10 + row * 31, x + kw - 4, 10 + row * 31 + 25], fill=(34, 36, 42), outline=(52, 55, 62)); x += kw
    im.save(path)
keyboard(os.path.join(OUT, "keyboard.png"))

# ---- v2 additions: brighter, readable code screens; roadmap board; clock face; rug
def code2(path, w=640, h=400, bg=(10, 24, 40), seed=3, accent=(120, 210, 240)):
    r = random.Random(seed); im = Image.new("RGB", (w, h), bg); d = ImageDraw.Draw(im)
    pal = [accent, (250, 205, 120), (160, 235, 170), (225, 230, 235), (240, 120, 100)]
    d.rectangle([0, 0, w, 22], fill=(22, 52, 84)); d.rectangle([0, 22, 46, h], fill=(14, 34, 54))
    for i in range(3): d.ellipse([8 + i * 16, 6, 18 + i * 16, 16], fill=[(240, 110, 100), (240, 200, 90), (120, 220, 140)][i])
    y = 36; n = 0
    while y < h - 16:
        x = 62 + 22 * r.choice([0, 0, 1, 1, 2, 3]); d.text((14, y - 2), str(n + 1), fill=(70, 100, 130))
        for _ in range(r.randint(2, 6)):
            L = r.randint(20, 120); c = r.choice(pal[:4] if r.random() > .12 else pal)
            d.rectangle([x, y, x + L, y + 9], fill=c); x += L + 10
            if x > w - 40: break
        y += 20; n += 1
    d.rectangle([w - 130, 22, w, h], fill=(12, 30, 48)); im.save(path)
code2(os.path.join(OUT, "screen_code2.png")); code2(os.path.join(OUT, "screen_code3.png"), seed=11, accent=(250, 205, 120), bg=(18, 22, 30))
def board(path, w=768, h=512, seed=2):
    r = random.Random(seed); im = Image.new("RGB", (w, h), (214, 218, 214)); d = ImageDraw.Draw(im)
    # a 24-week roadmap as seven phase blocks (colour only, no text) and a progress strip
    cols = [(60, 150, 190), (200, 140, 60), (120, 170, 110), (170, 90, 80), (120, 110, 170), (80, 150, 150), (190, 170, 80)]
    x = 24
    for i, wk in enumerate([6, 4, 3, 3, 3, 3, 2]):
        bw = int((w - 48) * wk / 24); d.rectangle([x, 70, x + bw - 6, 190], fill=cols[i]); d.rectangle([x, 70, x + bw - 6, 84], fill=tuple(int(c * 0.7) for c in cols[i])); x += bw
    for k in range(5):
        y = 230 + k * 46; d.line([24, y, w - 24, y], fill=(150, 156, 150), width=2)
        d.rectangle([24, y - 16, 24 + r.randint(80, 300), y - 6], fill=(60, 66, 70))
    d.rectangle([2, 2, w - 3, h - 3], outline=(120, 124, 120), width=4); im.save(path)
board(os.path.join(OUT, "screen_board.png"))
def clock(path, s=512):
    im = Image.new("RGB", (s, s), (226, 222, 208)); d = ImageDraw.Draw(im); import math
    for i in range(60):
        a = i / 60 * math.tau; r0 = s * (0.40 if i % 5 else 0.36); r1 = s * 0.44
        d.line([s / 2 + r0 * math.sin(a), s / 2 - r0 * math.cos(a), s / 2 + r1 * math.sin(a), s / 2 - r1 * math.cos(a)], fill=(30, 30, 34), width=6 if i % 5 == 0 else 2)
    d.ellipse([s / 2 - 9, s / 2 - 9, s / 2 + 9, s / 2 + 9], fill=(30, 30, 34)); im.save(path)
clock(os.path.join(OUT, "clock_face.png"))
def rug(path, w=1024, h=720, seed=4):
    r = random.Random(seed); im = Image.new("RGB", (w, h), (60, 40, 34)); d = ImageDraw.Draw(im)
    for y in range(0, h, 6): d.line([0, y, w, y], fill=(66 + r.randint(-6, 6), 44 + r.randint(-5, 5), 36 + r.randint(-4, 4)), width=4)
    for k, c in enumerate([(120, 62, 44), (30, 70, 78), (150, 112, 70)]):
        m = 34 + k * 26; d.rectangle([m, m, w - m, h - m], outline=c, width=10)
    for i in range(7):
        cx = 150 + i * 120; d.polygon([(cx, h / 2 - 50), (cx + 40, h / 2), (cx, h / 2 + 50), (cx - 40, h / 2)], outline=(160, 120, 72), width=6)
    px = im.load()
    for _ in range(9000): x, y = r.randrange(w), r.randrange(h); px[x, y] = tuple(max(0, v - r.randint(8, 26)) for v in px[x, y])
    im.save(path)
rug(os.path.join(OUT, "rug.png"))
print("v2 textures ok")

# ---- V2-R: activity screens for the hero monitor (16:9, Journey OS palette). Big shapes only, so they still read at ~90 px wide
# in the room. Abstract bars stand for text: no real text, no third-party UI. Shown by the game according to what the player does.
G0, G1, G2, AMB, TXT, CY, GRN = (38, 44, 50), (56, 64, 72), (82, 94, 104), (226, 162, 74), (233, 229, 219), (140, 200, 220), (120, 200, 140)
def _bars(d, r, x0, y0, x1, y1, step, pal, h=7, indent=True):
    y = y0
    while y < y1 - h:
        x = x0 + (18 * r.choice([0, 0, 1, 1, 2]) if indent else 0)
        for _ in range(r.randint(1, 4)):
            L = r.randint(18, 90); d.rectangle([x, y, min(x + L, x1), y + h], fill=r.choice(pal)); x += L + 8
            if x > x1 - 30: break
        y += step
def scr_os(path, w=640, h=360, seed=21):   # Journey OS desktop: wallpaper, icon column, objective card with an amber progress bar, taskbar
    r = random.Random(seed); im = Image.new("RGB", (w, h), G0); d = ImageDraw.Draw(im)
    for y in range(h): d.line([0, y, w, y], fill=(30 + y * 20 // h, 74 + y * 14 // h, 86 + y * 10 // h))
    for i in range(5): d.rectangle([18, 20 + i * 54, 58, 60 + i * 54], fill=G2 if i else AMB); d.rectangle([24, 26 + i * 54, 52, 32 + i * 54], fill=TXT if i else G0)
    d.rectangle([150, 70, 520, 250], fill=G1, outline=AMB, width=3); d.rectangle([150, 70, 520, 96], fill=G2)
    d.rectangle([170, 116, 420, 134], fill=TXT); d.rectangle([170, 148, 360, 158], fill=CY)
    d.rectangle([170, 200, 500, 216], fill=G2); d.rectangle([170, 200, 380, 216], fill=AMB)
    d.rectangle([0, h - 30, w, h], fill=G1); d.rectangle([8, h - 24, 40, h - 6], fill=AMB); d.rectangle([60, h - 24, 330, h - 6], fill=G2); d.rectangle([66, h - 19, 250, h - 11], fill=TXT)
    im.save(path)
def scr_editor(path, w=640, h=360, seed=23):   # Code Studio: file tree, tabs (amber active), code, terminal with a green "pass" line
    r = random.Random(seed); im = Image.new("RGB", (w, h), G0); d = ImageDraw.Draw(im)
    d.rectangle([0, 0, 110, h], fill=G1); _bars(d, r, 12, 30, 100, 240, 20, [G2, (90, 100, 108)], 8, False)
    d.rectangle([110, 0, w, 26], fill=G1); d.rectangle([116, 4, 220, 26], fill=G0); d.rectangle([116, 4, 220, 8], fill=AMB); d.rectangle([226, 6, 320, 24], fill=G2)
    _bars(d, r, 140, 40, w - 20, 250, 15, [CY, (240, 200, 120), TXT, (170, 150, 220), (130, 190, 140)], 8)
    d.rectangle([110, 258, w, h], fill=(13, 15, 17)); d.rectangle([110, 258, w, 274], fill=G1)
    _bars(d, r, 126, 284, w - 40, h - 26, 14, [(150, 160, 165)], 6, False); d.rectangle([126, h - 22, 300, h - 14], fill=GRN)
    im.save(path)
def scr_reader(path, w=640, h=360, seed=25):   # Reader: a white page with grey lines between dark chrome, amber quest bar on top
    r = random.Random(seed); im = Image.new("RGB", (w, h), G0); d = ImageDraw.Draw(im)
    d.rectangle([0, 0, w, 30], fill=G1); d.rectangle([10, 9, 200, 21], fill=AMB); d.rectangle([w - 120, 9, w - 12, 21], fill=G2)
    d.rectangle([170, 40, 470, h - 8], fill=(236, 233, 226)); _bars(d, r, 192, 64, 450, h - 24, 13, [(120, 120, 124), (150, 150, 154)], 6, False)
    d.rectangle([192, 52, 330, 60], fill=(40, 40, 44)); im.save(path)
def scr_video(path, w=640, h=360, seed=27):   # Video Academy: a dark player with a play mark and a progress line, lesson list on the right
    r = random.Random(seed); im = Image.new("RGB", (w, h), G0); d = ImageDraw.Draw(im)
    d.rectangle([14, 14, 440, 260], fill=(44, 78, 100)); d.polygon([(205, 105), (205, 175), (262, 140)], fill=TXT)
    d.rectangle([14, 268, 440, 276], fill=G2); d.rectangle([14, 268, 210, 276], fill=AMB)
    for i in range(6): d.rectangle([456, 14 + i * 50, w - 14, 54 + i * 50], fill=G1 if i != 1 else G2); d.rectangle([466, 26 + i * 50, 560, 34 + i * 50], fill=TXT if i != 1 else AMB)
    im.save(path)
def scr_idle(path, w=640, h=360):   # locked / screensaver: near black with a dim amber emblem (the screen is on but asleep)
    im = Image.new("RGB", (w, h), (8, 10, 12)); d = ImageDraw.Draw(im)
    d.ellipse([w / 2 - 34, h / 2 - 34, w / 2 + 34, h / 2 + 34], outline=(120, 86, 40), width=6); d.rectangle([w / 2 - 4, h / 2 - 50, w / 2 + 4, h / 2 - 10], fill=(120, 86, 40))
    im.save(path)
for fn, name in ((scr_os, "scr_os"), (scr_editor, "scr_editor"), (scr_reader, "scr_reader"), (scr_video, "scr_video"), (scr_idle, "scr_idle")): fn(os.path.join(OUT, name + ".png"))
print("v2r screens ok")
def photo(path, w=300, h=400, seed=31):   # an abstract "holiday photo": dusk sky, sea line, two hills (no person, no place)
    im = Image.new("RGB", (w, h)); d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / h; d.line([0, y, w, y], fill=(int(230 - 120 * t), int(150 - 60 * t), int(110 + 40 * t)) if t < 0.6 else (40, 70, 90))
    d.ellipse([w * 0.55, h * 0.32, w * 0.75, h * 0.47], fill=(250, 210, 150)); d.polygon([(0, h * 0.62), (w * 0.35, h * 0.45), (w * 0.7, h * 0.62)], fill=(60, 50, 60))
    d.rectangle([0, 0, w - 1, h - 1], outline=(240, 236, 228), width=14); im.save(path)
photo(os.path.join(OUT, "photo.png")); print("photo ok")

# ---- V2.1 art polish: original paper textures (notebook pages, pinned cards, labels). Abstract strokes only: no text, no course material.
def page(path, w=300, h=400, seed=1, kind="lined"):
    r = random.Random(seed); im = Image.new("RGB", (w, h), (226, 222, 208)); d = ImageDraw.Draw(im)
    for y in range(40, h - 10, 22): d.line([14, y, w - 14, y], fill=(176, 190, 204), width=1)
    if kind == "lined":
        for _ in range(7):
            y = r.randint(2, 15) * 22 + 18; x = 22; 
            for _ in range(r.randint(2, 5)): L = r.randint(18, 70); d.line([x, y, x + L, y + r.randint(-2, 2)], fill=(52, 58, 78), width=2); x += L + 10
    else:   # a block diagram: boxes, arrows, a small graph
        for _ in range(5):
            x0, y0 = r.randint(20, w - 120), r.randint(30, h - 120); x1, y1 = x0 + r.randint(50, 100), y0 + r.randint(28, 60)
            d.rectangle([x0, y0, x1, y1], outline=(48, 56, 90), width=2); d.line([x1, (y0 + y1) // 2, x1 + r.randint(10, 40), (y0 + y1) // 2 + r.randint(-30, 30)], fill=(150, 60, 40), width=2)
        pts = [(24 + i * 38, h - 40 - r.randint(0, 60)) for i in range(7)]; d.line(pts, fill=(40, 100, 120), width=2)
    im.save(path)
def card(path, w=256, h=192, seed=1, kind="circuit"):
    r = random.Random(seed); bg = {"circuit": (20, 50, 62), "timeline": (214, 206, 186), "flow": (226, 222, 208), "sketch": (232, 228, 214)}[kind]; im = Image.new("RGB", (w, h), bg); d = ImageDraw.Draw(im)
    ink = (200, 226, 232) if kind == "circuit" else (46, 52, 74); acc = (232, 120, 70) if kind != "timeline" else (150, 70, 50)
    if kind == "circuit":
        for _ in range(9):
            x, y = r.randint(10, w - 10), r.randint(10, h - 10); d.line([x, y, x + r.choice([-1, 1]) * r.randint(20, 80), y], fill=ink, width=2); d.line([x, y, x, y + r.choice([-1, 1]) * r.randint(15, 60)], fill=ink, width=2); d.ellipse([x - 3, y - 3, x + 3, y + 3], outline=acc, width=2)
        d.rectangle([w * .4, h * .35, w * .62, h * .6], outline=acc, width=2)
    elif kind == "timeline":
        d.line([16, h // 2, w - 16, h // 2], fill=ink, width=3)
        for i in range(6):
            x = 22 + i * 40; d.line([x, h // 2 - 12, x, h // 2 + 12], fill=ink, width=2); d.rectangle([x - 12, h // 2 - 40 - (i % 2) * 26, x + 14, h // 2 - 22 - (i % 2) * 26], outline=acc, width=2)
    elif kind == "flow":
        for i in range(4):
            x = 18 + i * 58; d.rectangle([x, 70, x + 44, 110], outline=ink, width=2); 
            if i < 3: d.line([x + 44, 90, x + 58, 90], fill=acc, width=2)
        d.rectangle([60, 130, 190, 168], outline=ink, width=2); d.line([40, 110, 40, 150, 60, 150], fill=acc, width=2)
    else:
        for _ in range(4):
            x0, y0 = r.randint(20, 120), r.randint(20, 80); d.ellipse([x0, y0, x0 + r.randint(40, 100), y0 + r.randint(30, 80)], outline=ink, width=2)
        d.line([20, h - 24, w - 20, h - 40], fill=acc, width=3)
    d.rectangle([0, 0, w - 1, h - 1], outline=(max(bg[0] - 40, 0), max(bg[1] - 40, 0), max(bg[2] - 40, 0)), width=3); im.save(path)
page(os.path.join(OUT, "page_a.png"), seed=3); page(os.path.join(OUT, "page_b.png"), seed=5, kind="diagram")
for nm, kd, sd in (("card_circuit", "circuit", 2), ("card_timeline", "timeline", 3), ("card_flow", "flow", 4), ("card_sketch", "sketch", 5), ("card_circuit2", "circuit", 9)): card(os.path.join(OUT, nm + ".png"), seed=sd, kind=kd)
def pinboard(path, w=768, h=512, seed=6):   # cork-less dark pinboard with pinned cards (colour blocks and strokes only)
    r = random.Random(seed); im = Image.new("RGB", (w, h), (44, 48, 52)); d = ImageDraw.Draw(im)
    for x in range(0, w, 8): d.line([x, 0, x, h], fill=(48, 52, 56))
    kinds = [("circuit", (20, 50, 62)), ("timeline", (214, 206, 186)), ("flow", (226, 222, 208)), ("sketch", (232, 228, 214))]
    pos = [(28, 30), (300, 22), (540, 40), (60, 270), (330, 250), (560, 290)]
    for i, (x, y) in enumerate(pos):
        cw, ch = r.randint(170, 210), r.randint(130, 160); k = kinds[i % 4]; d.rectangle([x, y, x + cw, y + ch], fill=k[1], outline=(18, 20, 24), width=2)
        for j in range(r.randint(3, 6)): yy = y + 18 + j * 20; d.line([x + 14, yy, x + 14 + r.randint(40, cw - 40), yy], fill=(46, 52, 74) if k[0] != "circuit" else (190, 220, 226), width=2)
        d.ellipse([x + cw / 2 - 5, y + 4, x + cw / 2 + 5, y + 14], fill=(210, 80, 50))
    d.line([140, 160, 330, 130, 560, 170], fill=(200, 60, 44), width=2); im.save(path)
pinboard(os.path.join(OUT, "screen_pinboard.png"))
def decal(path, kind, w=256, h=128):   # original generic wall labels: hazard stripe tag and a plain asset tag (no real brand, no text)
    im = Image.new("RGB", (w, h), (210, 186, 90) if kind == "hazard" else (206, 202, 190)); d = ImageDraw.Draw(im)
    if kind == "hazard":
        for i in range(-h, w + h, 34): d.polygon([(i, h), (i + 17, h), (i + 17 + h, 0), (i + h, 0)], fill=(28, 28, 30))
        d.rectangle([0, 0, w - 1, h - 1], outline=(28, 28, 30), width=5)
    else:
        for j in range(4): d.line([18, 24 + j * 22, 18 + (150 if j % 2 == 0 else 100), 24 + j * 22], fill=(60, 64, 70), width=5)
        for i in range(10): d.rectangle([190 + (i % 2) * 24, 22 + i * 8, 200 + (i % 2) * 24 + (i % 3) * 8, 26 + i * 8], fill=(40, 42, 46))
        d.rectangle([0, 0, w - 1, h - 1], outline=(120, 124, 130), width=3)
    im.save(path)
decal(os.path.join(OUT, "decal_hazard.png"), "hazard"); decal(os.path.join(OUT, "decal_tag.png"), "tag"); 
# ---- V2.1 printed sheets: original fictional diagrams, tables and text blocks on varied paper (no real text, no private content)
def sheet(path, kind, tone, seed, w=256, h=360, fold=False):
    r = random.Random(seed); im = Image.new("RGB", (w, h), tone); d = ImageDraw.Draw(im); ink = (46, 52, 66); acc = (150, 70, 52); blue = (50, 90, 130)
    for _ in range(900): x, y = r.randrange(w), r.randrange(h); c = r.randint(-7, 7); im.putpixel((x, y), tuple(max(0, min(255, v + c)) for v in tone))
    if kind == "diagram":
        for i in range(3):
            x0, y0 = 24 + (i % 2) * 90 + r.randint(0, 14), 30 + i * 80 + r.randint(0, 10); d.rectangle([x0, y0, x0 + 70, y0 + 44], outline=ink, width=3); d.line([x0 + 70, y0 + 22, x0 + 110, y0 + 22], fill=acc, width=3); d.polygon([(x0 + 110, y0 + 22), (x0 + 100, y0 + 16), (x0 + 100, y0 + 28)], fill=acc)
        d.line([40, 300, 220, 300], fill=ink, width=2); d.line([40, 300, 40, 270], fill=ink, width=2)
    elif kind == "text":
        d.rectangle([20, 20, 150, 38], fill=ink)
        for j in range(18): y = 60 + j * 16; d.line([20, y, 20 + r.randint(120, 216), y], fill=(88, 94, 106), width=3)
    elif kind == "table":
        for j in range(9): d.line([20, 40 + j * 30, 236, 40 + j * 30], fill=ink, width=2)
        for i in range(5): d.line([20 + i * 54, 40, 20 + i * 54, 280], fill=ink, width=2)
        for j in range(8): cx = 24 + r.randint(0, 3) * 54; d.rectangle([cx, 46 + j * 30, cx + r.randint(14, 36), 52 + j * 30], fill=(120, 126, 138))
    elif kind == "sketch":
        for _ in range(3): x0, y0 = r.randint(30, 120), r.randint(40, 200); d.arc([x0, y0, x0 + r.randint(60, 120), y0 + r.randint(50, 100)], r.randint(0, 90), r.randint(180, 340), fill=ink, width=3)
        d.line([30, 310, 226, 290], fill=acc, width=3)
    elif kind == "circuit":
        for j in range(7): y = 50 + j * 36; d.line([24, y, 24 + r.randint(80, 200), y], fill=blue, width=2); bx = 24 + r.randint(20, 150); d.rectangle([bx, y - 8, bx + r.randint(20, 50), y + 8], outline=blue, width=2)
        d.ellipse([196, 40, 224, 68], outline=acc, width=3)
    elif kind == "note":
        for j in range(12): y = 40 + j * 26; d.line([16, y, 240, y], fill=(150, 190, 215), width=2)
        d.line([40, 0, 40, h], fill=(210, 120, 120), width=2)
        for j in range(5): d.line([50, 46 + j * 52, 50 + r.randint(70, 170), 46 + j * 52], fill=(70, 76, 90), width=3)
    if fold: d.line([0, h // 2, w, h // 2 + 2], fill=tuple(max(0, v - 26) for v in tone), width=3)
    im.save(path)
SH = [("sheet_diag1", "diagram", (232, 230, 220), 1), ("sheet_diag2", "diagram", (214, 222, 232), 2), ("sheet_text1", "text", (238, 236, 228), 3), ("sheet_text2", "text", (226, 220, 200), 4),
      ("sheet_table", "table", (236, 238, 238), 5), ("sheet_sketch", "sketch", (230, 226, 210), 6), ("sheet_circuit", "circuit", (222, 232, 238), 7), ("sheet_note", "note", (240, 232, 170), 8),
      ("sheet_diag3", "diagram", (205, 205, 196), 9), ("sheet_text3", "text", (214, 214, 214), 10)]
for nm, kd, tn, sd in SH: sheet(os.path.join(OUT, nm + ".png"), kd, tn, sd, fold=(sd % 3 == 0))
print("v21 textures ok")
