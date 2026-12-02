"""Screenshot every concept (desktop Home/Roster/Form, iPad Home, phone Home/Form) with headless Edge, then build one contact sheet per concept."""
import subprocess, sys, os
from PIL import Image

EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "shots")
PROFILE = r"C:\Users\CollinFalkowski\AppData\Local\Temp\edge-shots-profile"
BASE = "http://localhost:5233/redesign-concepts.html?v=%s#" % os.getpid()
os.makedirs(OUT, exist_ok=True)

concepts = sys.argv[1:] or ["command", "workspace", "topbar", "glass", "sites", "guided"]
views = [("home", "desktop", 1280, 800), ("roster", "desktop", 1280, 800), ("form", "desktop", 1280, 800),
         ("home", "tablet", 1180, 820), ("home", "phone", 500, 844), ("form", "phone", 500, 844)]

for c in concepts:
    shots = []
    for screen, dev, w, h in views:
        f = os.path.join(OUT, f"{c}-{screen}-{dev}.png")
        try:
            subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={PROFILE}-{c}-{screen}-{dev}",
                            f"--window-size={w},{h}", "--virtual-time-budget=5000", f"--screenshot={f}",
                            f"{BASE}{c}-{screen}-{dev}-full"], capture_output=True, timeout=45)
        except subprocess.TimeoutExpired:
            print("timed out (kept the file if written):", c, screen, dev)
        shots.append((f, dev))
    # Sheet: three desktop shots on top, then iPad + two phones below, all at 55%.
    s = 0.55
    imgs = []
    for f, dev in shots:
        im = Image.open(f).convert("RGB")
        if dev == "phone":  # headless windows are at least 500px wide; the phone column is the middle 390
            x0 = (im.width - 390) // 2
            im = im.crop((x0, 0, x0 + 390, im.height))
        imgs.append(im)
    top = imgs[:3]; bottom = imgs[3:]
    tw = sum(int(i.width * s) for i in top) + 20 * 2
    bw = sum(int(i.width * s) for i in bottom) + 20 * 2
    W = max(tw, bw); H = int(800 * s) + 20 + int(844 * s)
    sheet = Image.new("RGB", (W, H), (200, 204, 212))
    x = 0
    for i in top:
        r = i.resize((int(i.width * s), int(i.height * s)), Image.LANCZOS); sheet.paste(r, (x, 0)); x += r.width + 20
    x = 0
    for i in bottom:
        r = i.resize((int(i.width * s), int(i.height * s)), Image.LANCZOS); sheet.paste(r, (x, int(800 * s) + 20)); x += r.width + 20
    sheet.save(os.path.join(OUT, f"sheet-{c}.png"))
    print("sheet", c)
