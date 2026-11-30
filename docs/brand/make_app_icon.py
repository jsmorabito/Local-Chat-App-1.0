# The app icon: a simplified, icon-grade version of the logo (make_logo.py).
#
#   python3 make_app_icon.py indigo app-icon.svg       the main icon (indigo tile, white lines)
#   python3 make_app_icon.py light app-icon-light.svg  white tile, indigo lines
#   python3 make_app_icon.py dark  app-icon-dark.svg   for dark appearance
#   python3 make_app_icon.py small app-icon-small.svg  hand-tuned for 32 px
#   python3 make_app_icon.py tiny  app-icon-tiny.svg   hand-tuned for 16 px
#
# Built on Apple's macOS icon grid: a 1024 canvas with the tile inset to 824 (a continuous-curve
# "squircle", not a plain rounded rectangle) and a soft drop shadow under it. The outer solid is
# drawn as indigo lines over faces tinted as if lit from above, with a grainy gradient on the tile
# and the faces (overlay-blended noise), like the pencil grain in the logo.
import math, sys, os

here = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(here, "make_logo.py")).read()
argv = sys.argv
sys.argv = ["make_logo.py", "0", os.devnull, os.devnull]
exec(src[: src.index("out = []")])
sys.argv = argv
variant, target = argv[1], argv[2]

W = 1024
TILE = 824  # Apple's icon body on a 1024 canvas
INSET = (W - TILE) / 2

def hexc(c): return "#%02x%02x%02x" % c
def mix(a, b, k): return tuple(int(x + (y - x) * k) for x, y in zip(a, b))

# The continuous-corner tile: a superellipse, which is what macOS's icon shape approximates.
def squircle(x0, y0, size, n=5.0, steps=240):
    r = size / 2; cx, cy = x0 + r, y0 + r
    pts = []
    for i in range(steps):
        t = 2 * math.pi * i / steps
        c, s = math.cos(t), math.sin(t)
        pts.append((cx + r * math.copysign(abs(c) ** (2 / n), c), cy + r * math.copysign(abs(s) ** (2 / n), s)))
    return "M" + " L".join("%.2f %.2f" % p for p in pts) + " Z"

tile = squircle(INSET, INSET, TILE)

# The solid sits a touch above true centre and fills about 68% of the tile.
width = 0.68 * TILE
k = (width / 2) / (R * S)
cy0 = W / 2 - 14
def at(p):
    x, y = xy(p)
    return (W / 2 + (x - C) * k, cy0 + (y - C) * k)

# The outline is the convex hull of the projected vertices.
def hull(points):
    pts = sorted(set(points))
    def half(seq):
        h = []
        for q in seq:
            while len(h) >= 2 and (h[-1][0]-h[-2][0])*(q[1]-h[-2][1]) - (h[-1][1]-h[-2][1])*(q[0]-h[-2][0]) <= 0:
                h.pop()
            h.append(q)
        return h
    lo, up = half(pts), half(pts[::-1])
    return lo[:-1] + up[:-1]

def edge_faces(e): return [t for t in F if e[0] in t and e[1] in t]

# The solid's outline with rounded corners: each corner is cut back `r` along both edges and
# joined with a curve through the corner.
def rounded(points, r):
    d = ""
    n = len(points)
    for i in range(n):
        p0, p1, p2 = points[i - 1], points[i], points[(i + 1) % n]
        def toward(a, b):
            l = math.hypot(b[0] - a[0], b[1] - a[1])
            return (a[0] + (b[0] - a[0]) * r / l, a[1] + (b[1] - a[1]) * r / l)
        a, b = toward(p1, p0), toward(p1, p2)
        d += ("M" if i == 0 else " L") + "%.1f %.1f Q%.1f %.1f %.1f %.1f" % (a[0], a[1], p1[0], p1[1], b[0], b[1])
    return d + " Z"

CORNER = 58  # how far each outer corner is rounded back, on the 1024 canvas
front_faces = [t for t in F if facing(t)]
front_edges = [e for e in E if any(facing(t) for t in edge_faces(e))]

themes = {
    "light": dict(
        tile=("#ffffff", "#f1f0fb"), rim="#000000", rim_op=0.08,
        lit=(236, 235, 255), shade=(167, 163, 245),
        ink=("#6366f1", "#3730a3"), highlight=0.7, grain=0.12, face_grain=0.4,
        shadow="#312e81", shadow_op=0.22,
        wash="#4f46e5", wash_k=1.0, speck=0.45,
    ),
    "indigo": dict(
        tile=("#6366f1", "#4338ca"), rim="#ffffff", rim_op=0.12,
        lit=(255, 255, 255), shade=(199, 210, 254),
        ink=("#ffffff", "#e0e7ff"), highlight=0.22, grain=0.14, face_grain=0.3,
        shadow="#1e1b4b", shadow_op=0.3,
        wash="#ffffff", wash_k=1.1, speck=0.3,
    ),
    "dark": dict(
        tile=("#2b2870", "#120f3a"), rim="#ffffff", rim_op=0.10,
        lit=(84, 80, 200), shade=(36, 32, 110),
        ink=("#c7d2fe", "#818cf8"), highlight=0.16, grain=0.16, face_grain=0.28,
        shadow="#000000", shadow_op=0.35,
        wash="#a5b4fc", wash_k=1.4, speck=0.25,
    ),
}
th = dict(themes["indigo" if variant in ("small", "tiny") else variant])
if variant in ("small", "tiny"):
    th["grain"] = 0  # grain turns to dirt at these sizes

defs = [
    f'<linearGradient id="tile" x1="0" y1="{INSET}" x2="0" y2="{INSET + TILE}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="{th["tile"][0]}"/><stop offset="1" stop-color="{th["tile"][1]}"/></linearGradient>',
    f'<linearGradient id="gloss" x1="0" y1="{INSET}" x2="0" y2="{INSET + TILE * 0.5}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffffff" stop-opacity="{th["highlight"]}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>',
    f'<linearGradient id="ink" x1="0" y1="{cy0 - width / 2}" x2="0" y2="{cy0 + width / 2}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="{th["ink"][0]}"/><stop offset="1" stop-color="{th["ink"][1]}"/></linearGradient>',
    f'<clipPath id="tileclip"><path d="{tile}"/></clipPath>',
    # Apple's template shadow: straight down, soft.
    '<filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000000" flood-opacity=".28"/></filter>',
    '<filter id="lift" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="22"/></filter>',
    # Grain: grey noise, laid over with multiply.
    '<filter id="noise" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="3" seed="11" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncR type="linear" slope="2.6" intercept="-.8"/><feFuncG type="linear" slope="2.6" intercept="-.8"/><feFuncB type="linear" slope="2.6" intercept="-.8"/></feComponentTransfer></filter>',
]

body = []
# Tile, its shadow, its grain and gloss, and a hairline rim so it holds its edge on white.
body.append(f'<path d="{tile}" fill="url(#tile)" filter="url(#drop)"/>')
body.append(f'<g clip-path="url(#tileclip)"><rect x="{INSET}" y="{INSET}" width="{TILE}" height="{TILE}" filter="url(#noise)" opacity="{th["grain"]}" style="mix-blend-mode:overlay"/><rect x="{INSET}" y="{INSET}" width="{TILE}" height="{TILE}" fill="url(#gloss)"/></g>')
body.append(f'<path d="{tile}" fill="none" stroke="{th["rim"]}" stroke-opacity="{th["rim_op"]}" stroke-width="2"/>')

if variant in ("small", "tiny"):
    # 16 and 32 px: heavier lines, no tinted faces or grain on the solid.
    front_tri = max(front_faces, key=lambda t: cent(t)[2])
    rim = hull([tuple(round(c, 2) for c in at(P[i])) for i in range(12)])
    hexd = rounded(rim, CORNER)
    trid = "M" + " L".join("%.1f %.1f" % at(P[i]) for i in front_tri) + " Z"
    # Every front edge, so it still reads as the solid (a lone triangle looks like a play button),
    # with the outline heavier than the inner edges.
    inner = "".join(
        f'<line x1="{at(P[i])[0]:.1f}" y1="{at(P[i])[1]:.1f}" x2="{at(P[j])[0]:.1f}" y2="{at(P[j])[1]:.1f}"/>' for i, j in front_edges
    )
    if variant == "tiny":
        # 16 px: only the outline, bold, with a light gem fill.
        body.append(f'<path d="{hexd}" fill="#ffffff" fill-opacity=".28" stroke="url(#ink)" stroke-width="80" stroke-linejoin="round"/>')
    else:
        body.append(f'<g fill="none" stroke="url(#ink)" stroke-linecap="round" stroke-linejoin="round"><g stroke-width="34">{inner}</g><path d="{hexd}" stroke-width="52"/></g>')
else:
    # The logo's pencil shading (make_logo.py), scaled up: each face washed toward its outer edge,
    # far heavier on the lower faces (lit from above), a soft band just inside the outline that
    # gathers in the corners, and white-speck grain like paper showing through the pencil.
    sc = k  # this icon's size relative to the logo's
    tone = th["wash"]
    defs.append('<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="3" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -4 2.1" result="s0"/><feComponentTransfer in="s0" result="speck"><feFuncA type="linear" slope="' + str(th["speck"]) + '"/></feComponentTransfer><feComposite in="speck" in2="SourceGraphic" operator="in" result="s"/><feBlend in="s" in2="SourceGraphic" mode="screen"/></filter>')
    top, bottom = cy0 - width / 2, cy0 + width / 2
    shade = []
    for n, t in enumerate(sorted(F, key=lambda t: cent(t)[2])):
        pts2 = [at(P[i]) for i in t]
        r = [math.hypot(x - W / 2, y - cy0) for x, y in pts2]
        inner_pt = pts2[r.index(min(r))]
        outer = [q for q in pts2 if q is not inner_pt]
        rim_mid = ((outer[0][0] + outer[1][0]) / 2, (outer[0][1] + outer[1][1]) / 2)
        down = min(1, max(0, (sum(q[1] for q in pts2) / 3 - top) / (bottom - top)))
        strength = (0.6 if facing(t) else 0.3) * (max(r) - min(r)) / (width / 2) * (0.25 + 1.2 * down ** 1.4)
        strength = min(0.75, max(0.04, strength)) * th["wash_k"]
        defs.append(f'<linearGradient id="f{n}" gradientUnits="userSpaceOnUse" x1="{rim_mid[0]:.1f}" y1="{rim_mid[1]:.1f}" x2="{inner_pt[0]:.1f}" y2="{inner_pt[1]:.1f}"><stop offset="0" stop-color="{tone}" stop-opacity="{strength:.2f}"/><stop offset="1" stop-color="{tone}" stop-opacity="0"/></linearGradient>')
        shade.append(f'<polygon points="{" ".join("%.1f,%.1f" % q for q in pts2)}" fill="url(#f{n})"/>')
    outline = " ".join("%.1f,%.1f" % q for q in hull([tuple(round(c, 2) for c in at(P[i])) for i in range(12)]))
    defs.append(f'<clipPath id="outer"><polygon points="{outline}"/></clipPath>')
    defs.append(f'<filter id="softer" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="{7 * sc:.1f}"/></filter>')
    defs.append(f'<linearGradient id="fall" gradientUnits="userSpaceOnUse" x1="0" y1="{top:.1f}" x2="0" y2="{bottom:.1f}"><stop offset="0" stop-color="{tone}" stop-opacity="{.12 * th["wash_k"]:.2f}"/><stop offset=".5" stop-color="{tone}" stop-opacity="{.3 * th["wash_k"]:.2f}"/><stop offset="1" stop-color="{tone}" stop-opacity="{.7 * th["wash_k"]:.2f}"/></linearGradient>')
    band = f'<g clip-path="url(#outer)"><polygon points="{outline}" fill="none" stroke="url(#fall)" stroke-width="{34 * sc:.0f}" stroke-linejoin="miter" filter="url(#softer)"/></g>'
    rim = hull([tuple(round(c, 2) for c in at(P[i])) for i in range(12)])
    rimd = rounded(rim, CORNER)
    defs.append(f'<clipPath id="roundrim"><path d="{rimd}"/></clipPath>')
    body.append('<g clip-path="url(#roundrim)"><g filter="url(#grain)">' + "".join(shade) + band + "</g></g>")
    lines = "".join(
        f'<line x1="{at(P[i])[0]:.1f}" y1="{at(P[i])[1]:.1f}" x2="{at(P[j])[0]:.1f}" y2="{at(P[j])[1]:.1f}"/>' for i, j in front_edges
    )
    # Inner edges stop at the rounded outline; the outline itself is one rounded path on top.
    on_rim = {tuple(round(c, 2) for c in q) for q in rim}
    inner_lines = "".join(
        f'<line x1="{at(P[i])[0]:.1f}" y1="{at(P[i])[1]:.1f}" x2="{at(P[j])[0]:.1f}" y2="{at(P[j])[1]:.1f}"/>'
        for i, j in front_edges
        if not (tuple(round(c, 2) for c in at(P[i])) in on_rim and tuple(round(c, 2) for c in at(P[j])) in on_rim
                and abs(math.hypot(at(P[i])[0] - at(P[j])[0], at(P[i])[1] - at(P[j])[1]) - math.dist(rim[0], rim[1])) < 2)
    )
    body.append(f'<g stroke="url(#ink)" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"><g clip-path="url(#roundrim)">{inner_lines}</g><path d="{rimd}" fill="none"/></g>')

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {W}" width="{W}" height="{W}">
  <title>Local Chat</title>
  <defs>{"".join(defs)}</defs>
  {chr(10).join("  " + b for b in body)}
</svg>
'''
open(target, "w").write(svg)
