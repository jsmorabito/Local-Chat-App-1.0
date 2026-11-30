// The five Platonic solids as wireframes: vertices on the unit sphere and the edges between them,
// plus a projection that turns one, at some angle, into 2D lines for an SVG.

export type SolidName = "tetrahedron" | "cube" | "octahedron" | "dodecahedron" | "icosahedron";
export type Vec3 = [number, number, number];
export type Solid = { name: SolidName; vertices: Vec3[]; edges: Array<[number, number]> };
/** One projected edge; `depth` runs from -1 (far side) to 1 (near side). */
export type Edge2D = { x1: number; y1: number; x2: number; y2: number; depth: number };

export const SOLID_NAMES: SolidName[] = [
  "tetrahedron",
  "cube",
  "octahedron",
  "dodecahedron",
  "icosahedron",
];

const PHI = (1 + Math.sqrt(5)) / 2;
const signs = [1, -1];

/** Every arrangement of (a, b, c) with each nonzero part taking both signs, cycled through x, y, z. */
function cyclic(a: number, b: number, c: number): Vec3[] {
  const out: Vec3[] = [];
  for (const sa of a ? signs : [1])
    for (const sb of b ? signs : [1])
      for (const sc of c ? signs : [1]) {
        const p: Vec3 = [a * sa, b * sb, c * sc];
        out.push(p, [p[2], p[0], p[1]], [p[1], p[2], p[0]]);
      }
  return out;
}

const cubeCorners: Vec3[] = signs.flatMap((x) =>
  signs.flatMap((y) => signs.map((z): Vec3 => [x, y, z])),
);

const VERTICES: Record<SolidName, Vec3[]> = {
  tetrahedron: cubeCorners.filter(([x, y, z]) => x * y * z > 0),
  cube: cubeCorners,
  octahedron: cyclic(1, 0, 0),
  dodecahedron: [...cubeCorners, ...cyclic(0, 1 / PHI, PHI)],
  icosahedron: cyclic(0, 1, PHI),
};

/** The edges are the pairs of vertices the shortest distance apart. */
function edgesOf(vertices: Vec3[]): Array<[number, number]> {
  const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  let shortest = Infinity;
  for (let i = 0; i < vertices.length; i++)
    for (let j = i + 1; j < vertices.length; j++)
      shortest = Math.min(shortest, dist(vertices[i]!, vertices[j]!));
  const edges: Array<[number, number]> = [];
  for (let i = 0; i < vertices.length; i++)
    for (let j = i + 1; j < vertices.length; j++)
      if (dist(vertices[i]!, vertices[j]!) < shortest * 1.001) edges.push([i, j]);
  return edges;
}

export function solid(name: SolidName): Solid {
  const raw = VERTICES[name];
  const radius = Math.hypot(...raw[0]!);
  const vertices = raw.map(([x, y, z]): Vec3 => [x / radius, y / radius, z / radius]);
  return { name, vertices, edges: edgesOf(vertices) };
}

/** A solid picked at random; `random` is there for tests. */
export function randomSolid(random: () => number = Math.random): Solid {
  return solid(SOLID_NAMES[Math.floor(random() * SOLID_NAMES.length)] ?? "cube");
}

/**
 * The solid turned `angle` radians about the vertical axis, tipped `tilt` radians toward you,
 * then seen with a little perspective. x and y come out in about -1…1, y pointing down.
 */
export function project(s: Solid, angle: number, tilt: number): Edge2D[] {
  const [ca, sa, ct, st] = [Math.cos(angle), Math.sin(angle), Math.cos(tilt), Math.sin(tilt)];
  const VIEW = 5;
  const points = s.vertices.map(([x, y, z]) => {
    const x1 = x * ca + z * sa;
    const z1 = -x * sa + z * ca;
    const y2 = y * ct - z1 * st;
    const z2 = y * st + z1 * ct;
    const scale = VIEW / (VIEW - z2);
    return { x: x1 * scale, y: -y2 * scale, z: z2 };
  });
  return s.edges.map(([i, j]) => {
    const a = points[i]!;
    const b = points[j]!;
    return { x1: a.x, y1: a.y, x2: b.x, y2: b.y, depth: (a.z + b.z) / 2 };
  });
}
