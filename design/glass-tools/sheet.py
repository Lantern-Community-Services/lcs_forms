"""Contact sheets of screenshots, for looking over many screens at once.

  python design/glass-tools/sheet.py <shots-dir> <out-dir> [--match app-] [--cols 3] [--scale 0.5] [--per 6] [--tall]

Each sheet is a grid of pictures, scaled down, with the file's name above it.
"""
import os, sys, glob
from PIL import Image, ImageDraw, ImageFont

args = sys.argv[1:]
src, out = args[0], args[1]
opt = {"--match": "", "--cols": "3", "--scale": "0.5", "--per": "6", "--skip": "", "--names": "", "--tag": ""}
flags = set()
i = 2
while i < len(args):
    if args[i] in opt:
        opt[args[i]] = args[i + 1]
        i += 2
    else:
        flags.add(args[i])
        i += 1
cols, scale, per = int(opt["--cols"]), float(opt["--scale"]), int(opt["--per"])
tall = "--tall" in flags
os.makedirs(out, exist_ok=True)
files = sorted(f for f in glob.glob(os.path.join(src, "*.jpg")) if opt["--match"] in os.path.basename(f) and (f.endswith("__tall.jpg") == tall))
if opt["--skip"]:
    files = [f for f in files if opt["--skip"] not in os.path.basename(f)]
if opt["--names"]:
    # An explicit list, in the order given (names without .jpg).
    want = [n for n in opt["--names"].split(",") if n]
    files = [os.path.join(src, n + ("__tall" if tall else "") + ".jpg") for n in want]
    files = [f for f in files if os.path.exists(f)]
try:
    font = ImageFont.truetype("arial.ttf", 15)
except Exception:
    font = ImageFont.load_default()
LABEL, GAP, MAXH = 24, 10, 1400
n = 0
for start in range(0, len(files), per):
    batch = [Image.open(f).convert("RGB") for f in files[start:start + per]]
    thumbs = []
    for im in batch:
        t = im.resize((max(1, int(im.width * scale)), max(1, int(im.height * scale))), Image.LANCZOS)
        if t.height > MAXH:
            t = t.crop((0, 0, t.width, MAXH))
        thumbs.append(t)
    cw = max(t.width for t in thumbs)
    rows = [thumbs[r:r + cols] for r in range(0, len(thumbs), cols)]
    heights = [max(t.height for t in row) + LABEL for row in rows]
    W = cols * cw + (cols + 1) * GAP
    H = sum(heights) + (len(rows) + 1) * GAP
    sheet = Image.new("RGB", (W, H), (60, 64, 72))
    d = ImageDraw.Draw(sheet)
    y = GAP
    k = start
    for row, h in zip(rows, heights):
        x = GAP
        for t in row:
            d.text((x + 2, y + 3), os.path.basename(files[k]).replace(".jpg", ""), fill=(255, 255, 255), font=font)
            sheet.paste(t, (x, y + LABEL))
            x += cw + GAP
            k += 1
        y += h + GAP
    n += 1
    label = opt["--tag"] or opt["--match"].strip("-")
    name = os.path.join(out, "%s%s-%02d.jpg" % (os.path.basename(os.path.normpath(src)), ("-" + label) if label else "", n))
    sheet.save(name, quality=82)
    print(name, sheet.size)
