# Icosahedron seen face-on (hexagonal outline) with its dual dodecahedron inside, as in the drawing.
import itertools, math, sys
phi = (1 + 5 ** 0.5) / 2
V = []
for a in (-1, 1):
    for b in (-phi, phi):
        V += [(0, a, b), (a, b, 0), (b, 0, a)]
d = lambda p, q: math.dist(p, q)
E = [(i, j) for i, j in itertools.combinations(range(12), 2) if abs(d(V[i], V[j]) - 2) < 1e-6]
F = [t for t in itertools.combinations(range(12), 3) if all((min(x, y), max(x, y)) in E for x, y in itertools.combinations(t, 2))]

def norm(v):
    n = math.sqrt(sum(c * c for c in v)); return tuple(c / n for c in v)
def cross(a, b): return (a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0])
def dot(a, b): return sum(x * y for x, y in zip(a, b))
# Rotate so a face normal (a 3-fold axis) points at the viewer, then turn slightly about it.
z = norm((1, 1, 1)); x = norm(cross((0, 0, 1), z)); y = cross(z, x)
tilt = math.radians(float(sys.argv[1]) if len(sys.argv) > 1 else 0)
def view(p):
    return (dot(p, x), dot(p, y), dot(p, z))
def rot_x(p, a):  # tip it a little so the inner solid reads as 3D
    return (p[0], p[1]*math.cos(a) - p[2]*math.sin(a), p[1]*math.sin(a) + p[2]*math.cos(a))
P = [view(v) for v in V]
# Roll so an outline corner points straight left, like the drawing (flat top and bottom).
far = max(P, key=lambda p: math.hypot(p[0], p[1]))
roll = math.pi - math.atan2(far[1], far[0])
cr, sr = math.cos(roll), math.sin(roll)
P = [rot_x((p[0]*cr - p[1]*sr, p[0]*sr + p[1]*cr, p[2]), tilt) for p in P]
cent = lambda t: tuple(sum(P[i][k] for i in t) / 3 for k in range(3))
facing = lambda t: dot(norm(cent(t)), (0, 0, 1)) > 0
R = max(math.hypot(p[0], p[1]) for p in P)
S, C = 200 / R * 0.86, 256
def xy(p): return (C + p[0] * S, C - p[1] * S)

# Dual dodecahedron: vertices at the icosahedron's face centres; faces = the 5 faces around each vertex.
D = [cent(t) for t in F]
k = 0.62 / max(math.dist(v, (0, 0, 0)) for v in D) * math.dist(P[0], (0, 0, 0))
D = [tuple(c * k for c in v) for v in D]
# Turn the inner solid on its own, to the book's three-quarter pose: one five-sided face toward
# the viewer, then tipped down and to the left (angles in degrees from the command line).
def onto_z(v):
    v = norm(v); axis = cross(v, (0, 0, 1)); sa = math.sqrt(dot(axis, axis)); ca = v[2]
    if sa < 1e-9: return lambda q: q
    axis = tuple(c / sa for c in axis)
    def r(q):
        kx = cross(axis, q); kd = dot(axis, q)
        return tuple(q[i] * ca + kx[i] * sa + axis[i] * kd * (1 - ca) for i in range(3))
    return r
face_dir = max(P, key=lambda q: q[2])  # an icosahedron vertex = a dodecahedron face direction
to_z = onto_z(face_dir)
def rot_y(q, a): return (q[0]*math.cos(a) + q[2]*math.sin(a), q[1], -q[0]*math.sin(a) + q[2]*math.cos(a))
def rot_z(q, a): return (q[0]*math.cos(a) - q[1]*math.sin(a), q[0]*math.sin(a) + q[1]*math.cos(a), q[2])
ax, ay, az = (math.radians(float(v)) for v in (sys.argv[4:7] if len(sys.argv) > 6 else (-20, 25, 0)))
D = [rot_z(rot_y(rot_x(to_z(v), ax), ay), az) for v in D]
dfaces = []
for vi in range(12):
    around = [fi for fi, t in enumerate(F) if vi in t]
    c = tuple(sum(D[f][j] for f in around) / 5 for j in range(3))
    n = norm(c); u = norm(cross(n, (0.3, 0.5, 0.8))); w = cross(n, u)
    around.sort(key=lambda f: math.atan2(dot(D[f], w), dot(D[f], u)))
    dfaces.append((around, n))

ink, hid = "#1b1b22", "#1b1b22"  # --color-text
clay = (79, 70, 229)  # --color-accent #4f46e5
light = norm((-0.3, 0.8, 0.5))  # from above, a little left and in front, as in the book
out = []
def hull(points):
    pts = sorted(set(points))
    def half(seq):
        h = []
        for q in seq:
            while len(h) >= 2 and (h[-1][0]-h[-2][0])*(q[1]-h[-2][1]) - (h[-1][1]-h[-2][1])*(q[0]-h[-2][0]) <= 0:
                h.pop()
            h.append(q)
        return h
    lower, upper = half(pts), half(pts[::-1])
    return lower[:-1] + upper[:-1]
defs = []
def mix(c, t, k): return tuple(int(a + (b - a) * k) for a, b in zip(c, t))
def hexc(c): return "#%02x%02x%02x" % c
# Pencil grain: specks of paper showing through the shading.
defs.append('<filter id="grain" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency="2.2" numOctaves="3" seed="7" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -4 2.1" result="s0"/><feComponentTransfer in="s0" result="speck"><feFuncA type="linear" slope=".45"/></feComponentTransfer><feComposite in="speck" in2="SourceGraphic" operator="in" result="s"/><feBlend in="s" in2="SourceGraphic" mode="screen"/></filter>')
# Faint circumscribed circle, as on the page.
out.append(f'<circle cx="{C}" cy="{C}" r="{R*S*1.04:.1f}" fill="none" stroke="#8b8b95" stroke-opacity=".5" stroke-width=".5"/>')
def edge_faces(e): return [t for t in F if e[0] in t and e[1] in t]
back = [e for e in E if not any(facing(t) for t in edge_faces(e))]
front = [e for e in E if e not in back]
# Icosahedron faces: shading that deepens toward the rim and fades inward, like the drawing.
shade = []
for n, t in enumerate(sorted(F, key=lambda t: cent(t)[2])):
    pts2 = [xy(P[i]) for i in t]
    r = [math.hypot(x - C, y - C) for x, y in pts2]
    inner = pts2[r.index(min(r))]
    outer = [q for q, rr in zip(pts2, r) if q is not inner]
    rim = ((outer[0][0] + outer[1][0]) / 2, (outer[0][1] + outer[1][1]) / 2)
    cy_face = sum(q[1] for q in pts2) / 3
    down = min(1, max(0, (cy_face - (C - R * S)) / (2 * R * S)))
    strength = (0.6 if facing(t) else 0.3) * (max(r) - min(r)) / (R * S) * (0.25 + 1.2 * down ** 1.4)
    strength = min(0.75, max(0.04, strength))
    defs.append(f'<linearGradient id="f{n}" gradientUnits="userSpaceOnUse" x1="{rim[0]:.1f}" y1="{rim[1]:.1f}" x2="{inner[0]:.1f}" y2="{inner[1]:.1f}"><stop offset="0" stop-color="{hexc(clay)}" stop-opacity="{strength:.2f}"/><stop offset="1" stop-color="{hexc(clay)}" stop-opacity="0"/></linearGradient>')
    shade.append(f'<polygon points="{" ".join("%.1f,%.1f" % q for q in pts2)}" fill="url(#f{n})"/>')
# Back edges, dashed and fine.
lines = []
for i, j in back:
    (a, b), (c, d2) = xy(P[i]), xy(P[j])
    lines.append(f'<line x1="{a:.1f}" y1="{b:.1f}" x2="{c:.1f}" y2="{d2:.1f}" stroke="#8b8b95" stroke-width=".7" stroke-dasharray="9 2.2" stroke-linecap="round"/>')
# Inner dodecahedron, shaded the way the drawing is: faces turned toward you stay close to the
# paper, faces turned toward the outline or away from the light carry the tone, and within each
# face the pencil builds up toward one edge (the one nearest the outline and the shadow side).
solid = []
lx, ly = light[0], -light[1]
ln = math.hypot(lx, ly); lx, ly = lx / ln, ly / ln
paper = (255, 255, 255)
visible = [(around, nv) for around, nv in dfaces if nv[2] > 0]
shape_c = (sum(xy(v)[0] for v in D) / len(D), sum(xy(v)[1] for v in D) / len(D))
tone_of = {}
for n, (around, nv) in enumerate(sorted(visible, key=lambda f: f[1][2])):
    lum = max(0, dot(nv, light))
    tone = min(0.8, 0.04 + 0.95 * (1 - lum) ** 0.9)
    tone_of[tuple(around)] = tone
    pts2 = [xy(D[f]) for f in around]
    cx = sum(q[0] for q in pts2) / 5; cy = sum(q[1] for q in pts2) / 5
    # The edge the tone builds toward: out toward the outline, and away from the light.
    best, mid = -9, None
    for a, b in zip(pts2, pts2[1:] + pts2[:1]):
        m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        ox, oy = m[0] - cx, m[1] - cy
        ol = math.hypot(ox, oy) or 1
        rx, ry = m[0] - shape_c[0], m[1] - shape_c[1]
        rl = math.hypot(rx, ry) or 1
        score = 0.6 * (ox * rx + oy * ry) / (ol * rl) - 1.4 * (ox * lx + oy * ly) / ol
        if score > best: best, mid = score, m
    far = (2 * cx - mid[0], 2 * cy - mid[1])
    dark = mix(clay, paper, 1 - tone)
    light_side = mix(clay, paper, 1 - tone * 0.3)
    defs.append(f'<linearGradient id="d{n}" gradientUnits="userSpaceOnUse" x1="{mid[0]:.1f}" y1="{mid[1]:.1f}" x2="{far[0]:.1f}" y2="{far[1]:.1f}"><stop offset="0" stop-color="{hexc(dark)}"/><stop offset=".95" stop-color="{hexc(light_side)}"/></linearGradient>')
    solid.append(f'<polygon points="{" ".join("%.1f,%.1f" % q for q in pts2)}" fill="url(#d{n})"/>')
# Creases: a soft dark band along each fold between two visible faces, strongest on the shadow side.
creases = []
for (fa, na), (fb, nb) in itertools.combinations(visible, 2):
    shared = set(fa) & set(fb)
    if len(shared) != 2: continue
    (p1, p2) = [xy(D[f]) for f in shared]
    mx, my = (p1[0] + p2[0]) / 2 - shape_c[0], (p1[1] + p2[1]) / 2 - shape_c[1]
    ml = math.hypot(mx, my) or 1
    shadow = max(0, -(mx * lx + my * ly) / ml)
    strength = 1.3 * shadow ** 0.8 * (tone_of[tuple(fa)] + tone_of[tuple(fb)]) / 2 + 0.05
    creases.append(f'<line x1="{p1[0]:.1f}" y1="{p1[1]:.1f}" x2="{p2[0]:.1f}" y2="{p2[1]:.1f}" stroke="{hexc(clay)}" stroke-opacity="{min(.3, strength * .35):.2f}" stroke-width="30" stroke-linecap="round" filter="url(#spread)"/>')

outer_hull = " ".join("%.1f,%.1f" % q for q in hull([tuple(round(c, 2) for c in xy(v)) for v in P]))
defs.append(f'<clipPath id="outer"><polygon points="{outer_hull}"/></clipPath>')
defs.append('<filter id="softer" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="7"/></filter>')
defs.append(f'<linearGradient id="fall" gradientUnits="userSpaceOnUse" x1="0" y1="{C - R*S:.1f}" x2="0" y2="{C + R*S:.1f}"><stop offset="0" stop-color="{hexc(clay)}" stop-opacity=".12"/><stop offset=".5" stop-color="{hexc(clay)}" stop-opacity=".3"/><stop offset="1" stop-color="{hexc(clay)}" stop-opacity=".7"/></linearGradient>')
rim_band = f'<g clip-path="url(#outer)"><polygon points="{outer_hull}" fill="none" stroke="url(#fall)" stroke-width="34" stroke-linejoin="miter" filter="url(#softer)"/></g>'
out.append('<g filter="url(#grain)">' + "".join(shade) + rim_band + "</g>")
out += lines
# A darker band just inside the solid's outline, as in the drawing: a soft wide stroke along
# its silhouette (the convex hull of its points), clipped to the inside.
outline = " ".join("%.1f,%.1f" % q for q in hull([tuple(round(c, 2) for c in xy(v)) for v in D]))
defs.append(f'<clipPath id="inside"><polygon points="{outline}"/></clipPath>')
defs.append('<filter id="spread" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="9"/></filter>')
defs.append('<filter id="soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="3.5"/></filter>')
ys = [xy(v)[1] for v in D]
defs.append(f'<linearGradient id="fall2" gradientUnits="userSpaceOnUse" x1="0" y1="{min(ys):.1f}" x2="0" y2="{max(ys):.1f}"><stop offset="0" stop-color="{hexc(clay)}" stop-opacity=".04"/><stop offset=".55" stop-color="{hexc(clay)}" stop-opacity=".25"/><stop offset="1" stop-color="{hexc(clay)}" stop-opacity=".45"/></linearGradient>')
band = f'<g clip-path="url(#inside)"><polygon points="{outline}" fill="none" stroke="url(#fall2)" stroke-opacity="1" stroke-width="12" stroke-linejoin="round" filter="url(#soft)"/>' + "".join(creases) + '</g>'
out.append('<g filter="url(#grain)">' + "".join(solid) + band + "</g>")
# The book draws the inner shape's leftmost upright edge dashed: find it among the visible edges.
dedges = set()
for around, nv in dfaces:
    if nv[2] <= 0: continue
    for a2, b2 in zip(around, around[1:] + around[:1]):
        dedges.add((min(a2, b2), max(a2, b2)))
def upright(e):
    (x1, y1), (x2, y2) = xy(D[e[0]]), xy(D[e[1]])
    return abs(x2 - x1) < 0.35 * abs(y2 - y1)
uprights = [e for e in dedges if upright(e)]
dashed = min(uprights, key=lambda e: (xy(D[e[0]])[0] + xy(D[e[1]])[0]) / 2) if uprights else None
for e in sorted(dedges):
    (a2, b2), (c2, d3) = xy(D[e[0]]), xy(D[e[1]])
    dash = ' stroke-dasharray="5 2.5"' if e == dashed else ""
    out.append(f'<line x1="{a2:.1f}" y1="{b2:.1f}" x2="{c2:.1f}" y2="{d3:.1f}" stroke="{hexc(clay)}" stroke-opacity=".45" stroke-width=".4"{dash} stroke-linecap="round"/>')
# Pencil lines, as in the book: darkest at the vertices nearest the viewer, going gray toward
# the far ones.
gray, black = (139, 139, 149), (27, 27, 34)
zs = [q[2] for q in P]; z0, z1 = min(zs), max(zs)
def ink_at(q):
    k = (q[2] - z0) / (z1 - z0)
    return hexc(mix(gray, black, k ** 0.8))
for n, (i, j) in enumerate(front):
    (a, b), (c, d2) = xy(P[i]), xy(P[j])
    defs.append(f'<linearGradient id="e{n}" gradientUnits="userSpaceOnUse" x1="{a:.1f}" y1="{b:.1f}" x2="{c:.1f}" y2="{d2:.1f}"><stop offset="0" stop-color="{ink_at(P[i])}"/><stop offset="1" stop-color="{ink_at(P[j])}"/></linearGradient>')
    out.append(f'<line x1="{a:.1f}" y1="{b:.1f}" x2="{c:.1f}" y2="{d2:.1f}" stroke="url(#e{n})" stroke-width=".9" stroke-linecap="round"/>')
out.insert(0, "<defs>" + "".join(defs) + "</defs>")

mark = "\n  ".join(out)
open(sys.argv[2], "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n  <title>Local Chat</title>\n  {mark}\n</svg>\n')
open(sys.argv[3], "w").write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">\n  <title>Local Chat</title>\n  <rect width="512" height="512" rx="112" fill="#fbfbfd"/>\n  <g transform="translate(256 256) scale(.84) translate(-256 -256)">\n  {mark}\n  </g>\n</svg>\n')
print(len(E), len(F), len(front), len(back))
