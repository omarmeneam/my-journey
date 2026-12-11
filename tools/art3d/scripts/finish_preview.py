"""Stylise a composited frame: split-tone grade, glow, ordered dither to a reduced palette, fine grain, vignette.
Usage: python finish_preview.py in.png out.png [levels]  (preview of the in-game look; layers get the same treatment at build time)"""
import sys, numpy as np, cv2
src, dst = sys.argv[1], sys.argv[2]; levels = int(sys.argv[3]) if len(sys.argv) > 3 else 20
im = cv2.imread(src).astype(np.float32)[..., ::-1] / 255.0; h, w = im.shape[:2]
lum = (im * [0.2126, 0.7152, 0.0722]).sum(-1, keepdims=True)
# split toning: teal into shadows, warm into highlights, slight saturation lift
sh = np.clip(1 - lum * 2.2, 0, 1); hi = np.clip(lum * 1.6 - 0.35, 0, 1)
im = im + sh * np.array([-0.008, 0.012, 0.02]) + hi * np.array([0.05, 0.022, -0.03])
g = im.mean(-1, keepdims=True); im = np.clip(g + (im - g) * 1.18, 0, 1)
# glow: blurred bright parts added back
bright = np.clip(im - 0.55, 0, 1); glow = cv2.GaussianBlur(bright, (0, 0), 7) * 1.1 + cv2.GaussianBlur(bright, (0, 0), 2.2) * 0.5
im = np.clip(im + glow, 0, 1)
# vignette toward a dark teal shadow (not black)
yy, xx = np.mgrid[0:h, 0:w]; d = np.sqrt(((xx - w / 2) / (w / 2)) ** 2 + ((yy - h / 2) / (h / 2)) ** 2); v = np.clip(1 - 0.28 * np.clip(d - 0.55, 0, 1) ** 1.4, 0, 1)[..., None]
im = im * v + (1 - v) * np.array([0.02, 0.04, 0.05])
# ordered dither (4x4 Bayer) to N levels per channel
B = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]], np.float32) / 16.0 - 0.5
t = np.tile(B, (h // 4 + 1, w // 4 + 1))[:h, :w, None]
rng = np.random.default_rng(4); grain = rng.normal(0, 0.012, (h, w, 1)).astype(np.float32)
q = np.floor(np.clip(im + grain, 0, 1) * (levels - 1) + 0.5 + t * 0.9) / (levels - 1)
cv2.imwrite(dst, (np.clip(q, 0, 1)[..., ::-1] * 255).astype(np.uint8)); print("wrote", dst)
