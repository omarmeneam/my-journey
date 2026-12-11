"""V2-R2.11 comparison board: the owner's primary references (R01-R03) above the previous V2 room and the revised room, same size,
labelled. The references are private, so the board is written to the data folder only and never committed.
Usage: python comparison_board.py <out.png> <label=path> ... (first three = top row, the rest = bottom row)"""
import sys
from PIL import Image, ImageDraw, ImageFont
out, items = sys.argv[1], [a.split("=", 1) for a in sys.argv[2:]]
W, H, PAD, LAB = 900, 620, 16, 34
top, bottom = items[:3], items[3:]
cols = max(len(top), len(bottom))
board = Image.new("RGB", (PAD + cols * (W + PAD), PAD + 2 * (H + LAB + PAD)), (12, 15, 17))
d = ImageDraw.Draw(board)
try: font = ImageFont.truetype("arial.ttf", 22)
except OSError: font = ImageFont.load_default()
def put(row, i, label, path, n):
    im = Image.open(path).convert("RGB"); im.thumbnail((W, H), Image.LANCZOS)
    x0 = PAD + i * (W + PAD) + (cols - n) * (W + PAD) // 2; y0 = PAD + row * (H + LAB + PAD)
    board.paste(im, (x0 + (W - im.width) // 2, y0 + LAB + (H - im.height) // 2))
    d.text((x0, y0 + 4), label, fill=(233, 229, 219), font=font)
for i, (l, p) in enumerate(top): put(0, i, l, p, len(top))
for i, (l, p) in enumerate(bottom): put(1, i, l, p, len(bottom))
board.save(out); print("wrote", out, board.size)
