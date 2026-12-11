"""Contact sheet of avatar renders for review. Usage: python avatar_sheet.py <avatar dir> <out.png> <anim> <frames comma> <dirs comma> [scale]"""
import sys, os, numpy as np, cv2
d, out, anim = sys.argv[1:4]; frames = [int(x) for x in sys.argv[4].split(",")]; dirs = sys.argv[5].split(","); sc = float(sys.argv[6]) if len(sys.argv) > 6 else 1.0
rows = []
for f in frames:
    row = []
    for dn in dirs:
        a = cv2.imread(os.path.join(d, f"{anim}_{dn}_{f}.png"), cv2.IMREAD_UNCHANGED).astype(np.float32) / 65535
        rgb = np.clip(a[..., :3] / 0.25, 0, 1); rgb = 1 - np.exp(-1.6 * rgb); rgb = np.power(np.clip(rgb, 0, 1), 1 / 2.2); al = a[..., 3:4]
        bg = np.array([0.09, 0.11, 0.13], np.float32); im = rgb * al + bg * (1 - al); row.append(im)
    rows.append(np.hstack(row))
im = np.vstack(rows); im = cv2.resize(im, None, fx=sc, fy=sc, interpolation=cv2.INTER_CUBIC if sc > 1 else cv2.INTER_AREA)
cv2.imwrite(out, (np.clip(im, 0, 1) * 255).astype(np.uint8)); print(im.shape)
