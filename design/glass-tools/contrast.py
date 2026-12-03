"""WCAG AA contrast, measured on the screenshot.

  python design/glass-tools/contrast.py glass-shots/contrast [--min 4.5]

For each piece of text contrast.mjs found, the background is the colour most of
the pixels around its box have (glyphs are the minority), and the text colour is
its computed colour, blended over that background by its own alpha and any
opacity above it. Lists what falls under 4.5:1 (3:1 for large text: 24px, or
18.66px bold), worst first, grouped so one repeated style shows once.
"""
import json, os, re, sys, glob
from collections import Counter, defaultdict
from PIL import Image

root = sys.argv[1]
MIN = 4.5


def lum(c):
    def ch(v):
        v /= 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = c
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)


def ratio(a, b):
    la, lb = lum(a), lum(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def parse(color):
    m = re.match(r"rgba?\(([^)]+)\)", color)
    if not m:
        return (0, 0, 0), 1.0
    parts = [p.strip() for p in re.split(r"[,/ ]+", m.group(1)) if p.strip()]
    rgb = tuple(float(p) for p in parts[:3])
    a = float(parts[3]) if len(parts) > 3 else 1.0
    return rgb, a


def background(img, x, y, w, h):
    """The commonest colour in the text's box, quantised a little so anti-aliasing doesn't split it."""
    x0, y0 = max(0, int(x) - 1), max(0, int(y) - 1)
    x1, y1 = min(img.width, int(x + w) + 2), min(img.height, int(y + h) + 2)
    if x1 <= x0 or y1 <= y0:
        return None
    crop = img.crop((x0, y0, x1, y1))
    px = list(crop.getdata())
    q = Counter((r // 6, g // 6, b // 6) for r, g, b in px)
    top = q.most_common(1)[0][0]
    members = [p for p in px if (p[0] // 6, p[1] // 6, p[2] // 6) == top]
    n = len(members)
    return tuple(sum(p[i] for p in members) / n for i in range(3))


total = 0
fails = []
for jf in sorted(glob.glob(os.path.join(root, "*", "*.json"))):
    png = jf[:-5] + ".png"
    if not os.path.exists(png):
        continue
    try:
        img = Image.open(png).convert("RGB")
    except Exception:
        print("unreadable picture, skipped:", png, file=sys.stderr)
        continue
    screen = os.path.relpath(jf, root).replace("\\", "/")[:-5]
    for t in json.load(open(jf, encoding="utf-8")):
        if t.get("disabled"):
            continue  # disabled controls are exempt (WCAG 1.4.3)
        bg = background(img, t["x"], t["y"], t["w"], t["h"])
        if bg is None:
            continue
        fg, a = parse(t["color"])
        a *= t.get("alpha", 1)
        if a < 0.05:
            continue
        col = tuple(fg[i] * a + bg[i] * (1 - a) for i in range(3))
        r = ratio(col, bg)
        total += 1
        large = t["size"] >= 24 or (t["size"] >= 18.66 and t["weight"] >= 700)
        need = 3.0 if large else MIN
        if r < need:
            fails.append((r, need, screen, t, bg, col))

print("%d pieces of text measured, %d under AA" % (total, len(fails)))
groups = defaultdict(list)
for f in fails:
    r, need, screen, t, bg, col = f
    key = ("%d,%d,%d" % tuple(round(v / 8) * 8 for v in col), "%d,%d,%d" % tuple(round(v / 12) * 12 for v in bg), t["cls"][:50])
    groups[key].append(f)
for key, items in sorted(groups.items(), key=lambda kv: min(i[0] for i in kv[1])):
    worst = min(items, key=lambda i: i[0])
    r, need, screen, t, bg, col = worst
    screens = sorted(set(i[2] for i in items))
    print("\n%.2f:1 (needs %.1f)  text rgb(%d,%d,%d) on rgb(%d,%d,%d)  %dpx/%d  x%d" % (r, need, *col, *bg, t["size"], t["weight"], len(items)))
    print("   \"%s\"   class: %s" % (t["text"], t["cls"][:80]))
    print("   on: %s%s" % (", ".join(screens[:6]), " …" if len(screens) > 6 else ""))
