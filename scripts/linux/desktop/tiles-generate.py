#!/usr/bin/env python3
"""Fit app icons into Ladybird's rounded shape. Re-run after installing apps."""
import base64, configparser, glob, re, shutil, struct, subprocess, zlib
from pathlib import Path

home = Path.home()
out = home / ".local/share/icons/tiles"
apps = out / "apps/256"
shutil.rmtree(apps, ignore_errors=True)
apps.mkdir(parents=True)

svg = Path("/usr/share/icons/hicolor/scalable/apps/org.ladybird.Ladybird.svg").read_text()
head = svg[:svg.index("</g>") + 4]                      # opening tag, gradients, drop shadow
shape = re.search(r'<path fill="#cfc9df" d="([^"]+)"', svg).group(1)

def render(data, w, h):
    return subprocess.run(["rsvg-convert", "-w", str(w), "-h", str(h)],
                          input=data, check=True, capture_output=True).stdout

def pixels(png):
    """RGBA rows of an 8-bit non-interlaced PNG, as written by rsvg-convert."""
    pos, idat = 8, b""
    while pos < len(png):
        n, kind = struct.unpack(">I4s", png[pos:pos + 8])
        body = png[pos + 8:pos + 8 + n]
        if kind == b"IHDR":
            w, h, _, ctype = struct.unpack(">IIBB", body[:10])
        if kind == b"IDAT":
            idat += body
        pos += n + 12
    bpp = 4 if ctype == 6 else 3
    raw, prev, rows = zlib.decompress(idat), bytearray(w * bpp), []
    for y in range(h):
        start = y * (w * bpp + 1)
        f, line = raw[start], bytearray(raw[start + 1:start + 1 + w * bpp])
        for i in range(len(line)):
            a = line[i - bpp] if i >= bpp else 0
            b, c = prev[i], prev[i - bpp] if i >= bpp else 0
            p = a + b - c
            paeth = a if abs(p - a) <= abs(p - b) and abs(p - a) <= abs(p - c) else b if abs(p - b) <= abs(p - c) else c
            line[i] = (line[i] + (0, a, b, (a + b) // 2, paeth)[f]) & 255
        prev = line
        rows.append([tuple(line[x:x + bpp]) + ((255,) if bpp == 3 else ()) for x in range(0, w * bpp, bpp)])
    return rows

def image(data, x, y, w, h):
    return (f'<image x="{x}" y="{y}" width="{w}" height="{h}" preserveAspectRatio="none" '
            f'href="data:image/png;base64,{base64.b64encode(data).decode()}"/>')

def as_png(src, size=512):
    """Any source icon, squared up at the given size."""
    kind = "svg+xml" if src.suffix == ".svg" else "png"
    href = f"data:image/{kind};base64," + base64.b64encode(src.read_bytes()).decode()
    if kind == "svg+xml":
        data = subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), "-a", src],
                              check=True, capture_output=True).stdout
        href = "data:image/png;base64," + base64.b64encode(data).decode()
    return render(f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}">'
                  f'<image width="{size}" height="{size}" href="{href}"/></svg>'.encode(), size, size)

def compose(name, src):
    png = as_png(src)
    px = pixels(png)
    solid = [(x, y) for y, row in enumerate(px) for x, p in enumerate(row) if p[3] > 200]
    xs, ys = [x for x, _ in solid], [y for _, y in solid]
    x0, y0, x1, y1 = min(xs), min(ys), max(xs) + 1, max(ys) + 1
    bw, bh = x1 - x0, y1 - y0
    # a square-ish slab (rounded corners allowed) can fill the whole shape
    full = 0.93 < bw / bh < 1.07 and len(solid) / (bw * bh) > 0.9
    rgb = [sum(px[y][x][i] for x, y in solid) / len(solid) for i in range(3)]
    if name in ("org.kde.dolphin", "system-file-manager"):
        # the whole folder, centred on light blue with room around it
        s_ = 600 / max(bw, bh)
        body = ('<rect width="1024" height="1024" fill="#d6ebfa"/>'
                + image(png, 512 - (x0 + x1) / 2 * s_, 507 - (y0 + y1) / 2 * s_, 512 * s_, 512 * s_))
    elif name.startswith("brave-clphkeofiaighjmoflmhebhiibkkkckp"):
        # Penpot's drawing reaches the edges of its white square: shrink it onto white
        body = '<rect width="1024" height="1024" fill="#ffffff"/>' + image(png, 232, 227, 560, 560)
    elif full:
        # crop slightly inside the slab so its own corners and edge lines fall outside
        s = 824 / (min(bw, bh) * 0.94)
        body = image(png, 512 - (x0 + x1) / 2 * s, 507 - (y0 + y1) / 2 * s, 512 * s, 512 * s)
    else:
        # a background tinted from the icon's own colour, so neighbours stay distinct
        lum = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255
        mix, to = (0.72, 0) if lum > 0.4 else (0.82, 255)
        colour = "#" + "".join(f"{int(c * (1 - mix) + to * mix):02x}" for c in rgb)
        body = f'<rect width="1024" height="1024" fill="{colour}"/>' + image(png, 182, 177, 660, 660)
    doc = f'{head}<clipPath id="shape"><path d="{shape}"/></clipPath><g clip-path="url(#shape)">{body}</g></svg>'
    (apps / f"{name}.png").write_bytes(render(doc.encode(), 256, 256))
    return full

# Brave web apps point at their icon by full path, which skips icon themes; use the name
for f in (home / ".local/share/applications").glob("brave-*.desktop"):
    text = f.read_text()
    f.write_text(re.sub(r"(?m)^Icon=/.*/(brave-[^/]+)\.png$", r"Icon=\1", text))

names = {"preferences-system", "system-file-manager"}
for d in ("/usr/share/applications", str(home / ".local/share/applications")):
    for f in glob.glob(d + "/*.desktop"):
        c = configparser.ConfigParser(interpolation=None, strict=False)
        c.read(f, encoding="utf-8")
        e = c["Desktop Entry"] if c.has_section("Desktop Entry") else {}
        if e.get("NoDisplay") != "true" and e.get("Icon"):
            names.add(e["Icon"])
# the trash stays a plain can, and Ladybird is already the right shape
names = {n for n in names if "/" not in n and n != "org.ladybird.Ladybird" and not n.startswith("user-trash")}

themes = [home / ".local/share/icons/hicolor", Path("/usr/share/icons/breeze-dark"),
          Path("/usr/share/icons/breeze"), Path("/usr/share/icons/hicolor")]

def size(p):
    if p.suffix == ".svg" and "scalable" in p.parts:
        return 10000
    n = re.findall(r"/(\d+)(?:x\d+)?(?:@\dx)?/", str(p))
    return int(n[-1]) if n else 0

def find(name):
    for t in themes:
        hits = [p for ext in ("svg", "png") for p in t.rglob(f"{name}.{ext}")]
        if hits:
            return max(hits, key=size)
    for p in [home / f".local/share/icons/{name}.png",
              Path(f"/usr/share/pixmaps/{name}.svg"), Path(f"/usr/share/pixmaps/{name}.png")]:
        if p.exists():
            return p

filled, failed = [], []
for n in sorted(names):
    src = find(n)
    try:
        if compose(n, src):
            filled.append(n)
    except Exception as err:
        failed.append(f"{n} ({type(err).__name__})")
(apps / "org.ladybird.Ladybird.png").write_bytes(render(svg.encode(), 256, 256))

(out / "index.theme").write_text("""[Icon Theme]
Name=Tiles
Comment=Breeze Dark with app icons in rounded shapes
Inherits=breeze-dark,hicolor
Directories=apps/256

[apps/256]
Size=256
MinSize=16
MaxSize=512
Type=Scalable
""")
print("filled:", filled)
print("failed:", failed)
