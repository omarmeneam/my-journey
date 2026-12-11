"""Count pixels that differ between two screenshots of the app window (used to prove the avatar moved). Usage: pngdiff.py a.png b.png"""
import sys
from PIL import Image, ImageChops
a, b = Image.open(sys.argv[1]).convert("RGB"), Image.open(sys.argv[2]).convert("RGB")
d = ImageChops.difference(a, b).convert("L").point(lambda v: 255 if v > 24 else 0)
print(sum(1 for v in d.getdata() if v))
