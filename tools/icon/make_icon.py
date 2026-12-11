"""Original My Journey app icon, drawn from scratch as 32x32 pixel art and scaled up with nearest neighbour.
Run: python tools/icon/make_icon.py  (writes tools/icon/icon-1024.png; then `npx tauri icon tools/icon/icon-1024.png`)."""
from PIL import Image, ImageDraw
import math, pathlib

N = 32
INK, NAVY, NAVY2 = (18, 16, 26), (30, 26, 52), (44, 38, 78)
CYAN, CYAN_D = (53, 224, 255), (36, 150, 190)
MAG, MAG_D = (255, 79, 216), (170, 40, 140)
WARM, WARM_D, WOOD = (255, 207, 122), (240, 162, 75), (160, 106, 63)
PAPER, PAPER_D = (233, 228, 214), (201, 193, 172)

img = Image.new("RGBA", (N, N), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
px = lambda x, y, c: d.point((x, y), fill=c + (255,)) if 0 <= x < N and 0 <= y < N else None

# rounded-square background with a vertical gradient
for y in range(N):
    for x in range(N):
        dx = max(2 - x, 0, x - (N - 3)); dy = max(2 - y, 0, y - (N - 3))
        if dx * dx + dy * dy <= 4 + 1:
            t = y / (N - 1)
            c = tuple(int(NAVY2[i] * (1 - t) + INK[i] * t) for i in range(3))
            px(x, y, c)
# stars
for (x, y) in [(5, 5), (24, 4), (9, 11), (27, 12), (4, 17), (21, 8)]:
    px(x, y, PAPER_D)
# the road: a winding dotted path from the book up to the star
path = [(16, 23), (15, 21), (14, 19), (15, 17), (17, 15), (18, 13), (17, 11), (16, 9)]
for i, (x, y) in enumerate(path):
    px(x, y, CYAN); px(x + 1, y, CYAN_D) if i % 2 == 0 else None
# the guiding star (four-point, magenta)
cx, cy = 16, 6
for k in range(-4, 5):
    w = 4 - abs(k)
    if w > 0:
        px(cx + k, cy, MAG); px(cx, cy + k, MAG)
px(cx, cy, PAPER)
for (x, y) in [(cx - 1, cy - 1), (cx + 1, cy - 1), (cx - 1, cy + 1), (cx + 1, cy + 1)]:
    px(x, y, MAG_D)
# open book at the bottom
for x in range(5, 16):
    top = 22 + int(abs(x - 15.5) * 0.25)
    for y in range(top, 28):
        px(x, y, PAPER if y < 26 else PAPER_D)
    px(x, 28, WOOD)
for x in range(16, 27):
    top = 22 + int(abs(x - 15.5) * 0.25)
    for y in range(top, 28):
        px(x, y, PAPER if y < 26 else PAPER_D)
    px(x, 28, WOOD)
for y in range(22, 29):
    px(15, y, WARM_D); px(16, y, WARM_D)
for yy, c in [(23, CYAN_D), (24, CYAN_D)]:
    for x in range(7, 14): px(x, yy, c) if (x % 3) else None
    for x in range(18, 25): px(x, yy, MAG_D) if (x % 3) else None
for x in range(5, 27): px(x, 29, INK)

out = pathlib.Path(__file__).with_name("icon-1024.png")
img.resize((1024, 1024), Image.NEAREST).save(out)
print("wrote", out)
