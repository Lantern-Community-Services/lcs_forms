"""The "what was checked" tables for the report, from the capture and flow logs.

  python design/glass-tools/checked.py glass-shots > checked.md

Reads glass-shots/report*.json (shoot.mjs: one entry per screen and set, with
console errors and sideways scroll) and flows*.json / appflows*.json (the
click-through runs), and prints Markdown.
"""
import glob, json, os, sys

src = sys.argv[1] if len(sys.argv) > 1 else "glass-shots"
SETS = [(d, t) for d in ("desktop", "ipad-land", "ipad-port", "phone") for t in ("light", "dark")]
HEAD = {"desktop": "Computer", "ipad-land": "iPad wide", "ipad-port": "iPad tall", "phone": "Phone"}

screens = {}  # name -> {"path": ..., (device, theme): entry}
for f in sorted(glob.glob(os.path.join(src, "report*.json")), key=os.path.getmtime):  # the newest run of a screen wins
    for key, v in json.load(open(f, encoding="utf-8")).items():
        combo, name = key.split("/", 1)
        device, theme = combo.rsplit("-", 1)
        # Only what is on disk now counts as checked.
        if not os.path.exists(os.path.join(src, combo, name + ".jpg")):
            continue
        row = screens.setdefault(name, {"path": v.get("path", "")})
        row[(device, theme)] = v

def mark(v):
    if v is None:
        return "–"
    if v.get("errors"):
        return "error"
    if v.get("sideways"):
        return "scrolls sideways"
    return "✓"

GROUPS = [
    ("Everyday screens", lambda n: not n.startswith(("admin", "app-", "f-", "public-", "shared-", "x-", "flow-", "signin", "welcome", "connect"))),
    ("Signing in and the public pages", lambda n: n.startswith(("signin", "welcome", "connect", "public-", "shared-"))),
    ("Basic forms (form builder)", lambda n: n.startswith("f-")),
    ("Code forms", lambda n: n.startswith("app-")),
    ("Admin", lambda n: n.startswith("admin")),
]
total = sum(1 for r in screens.values() for k in r if k != "path")
bad = sum(1 for r in screens.values() for k, v in r.items() if k != "path" and (v.get("errors") or v.get("sideways")))
print(f"**{len(screens)} screens, {total} pictures across the eight sets; {bad} with a console error or sideways scroll.**\n")
print("Each ✓ is a picture at `glass-shots/<set>/<screen>.jpg` (and `<screen>__tall.jpg` for the whole of a long page), taken with no console error and no sideways scroll. Sets: `desktop`, `ipad-land`, `ipad-port`, `phone`, each `-light` and `-dark`. A dash means the screen doesn't exist at that size (the editors are computer-only).\n")
for title, test in GROUPS:
    names = sorted(n for n in screens if test(n))
    if not names:
        continue
    print(f"### {title}\n")
    print("| Screen (file name) | Address | " + " | ".join(HEAD[d] for d in ("desktop", "ipad-land", "ipad-port", "phone")) + " |")
    print("|---|---|---|---|---|---|")
    for n in names:
        r = screens[n]
        cells = []
        for d in ("desktop", "ipad-land", "ipad-port", "phone"):
            l, k = mark(r.get((d, "light"))), mark(r.get((d, "dark")))
            cells.append("✓ light, dark" if l == k == "✓" else "–" if l == k == "–" else f"light {l}, dark {k}")
        print(f"| `{n}` | `{r['path']}` | " + " | ".join(cells) + " |")
    print()

# The click-through runs.
runs = {}  # (flow, device, theme) -> entry; the newest file wins
for f in sorted(glob.glob(os.path.join(src, "flows*.json")) + glob.glob(os.path.join(src, "appflows*.json")), key=os.path.getmtime):
    kind = "form" if os.path.basename(f).startswith("appflows") else "site"
    for e in json.load(open(f, encoding="utf-8")):
        runs[(kind, e.get("flow") or e.get("name"), e["device"], e["theme"])] = e
if runs:
    print("### Click-throughs (the tools fill each form in and send it)\n")
    print("`flow-<form>-<n>-<step>.jpg` in each set's folder is a picture of each step; `x-<state>.jpg` are popups, menus and status states.\n")
    for kind, title in (("form", "Code forms, filled in and sent through their own pages"), ("site", "Site states and a basic form")):
        names = sorted({k[1] for k in runs if k[0] == kind})
        if not names:
            continue
        print(f"**{title}**\n")
        print("| Flow | " + " | ".join(f"{HEAD[d]} {t}" for d, t in SETS) + " |")
        print("|---|" + "---|" * len(SETS))
        for n in names:
            cells = []
            for d, t in SETS:
                e = runs.get((kind, n, d, t))
                if e is None:
                    cells.append("–")
                elif e.get("ok", True) and not str(e.get("note", "")).startswith("STOPPED"):
                    note = str(e.get("note") or "")
                    skip = note.endswith("only") or note.startswith("no ")
                    cells.append("n/a" if skip else "✓" + (f" {e['steps']} steps" if e.get("steps") else ""))
                else:
                    cells.append("stopped")
            print(f"| {n} | " + " | ".join(cells) + " |")
        print()
