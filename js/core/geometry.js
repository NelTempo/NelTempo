// Utilidades geométricas: convierte una pieza 3D (caja + operaciones en
// coordenadas del mueble) en su representación plana 2D para despiece y CNC.

const AXIS = { x: 0, y: 1, z: 2 };
const AXIS_NAMES = ['x', 'y', 'z'];

export const EPS = 1e-6;

export function round(v, d = 2) {
  const f = 10 ** d;
  return Math.round(v * f) / f;
}

/** '+x' -> [1,0,0] */
export function dirVec(dir) {
  const v = [0, 0, 0];
  v[AXIS[dir[1]]] = dir[0] === '-' ? -1 : 1;
  return v;
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function vecToDir(v) {
  for (let i = 0; i < 3; i++) {
    if (Math.abs(v[i]) > 0.5) return (v[i] > 0 ? '+' : '-') + AXIS_NAMES[i];
  }
  throw new Error('Vector nulo');
}

/**
 * Sistema de ejes plano de una pieza.
 *  u = dirección de la veta (largo, eje X del plano)
 *  n = normal de la cara mecanizada (mirando hacia el operario en la CNC)
 *  v = n × u (eje Y del plano)
 * Vista desde n: u apunta a la derecha y v hacia arriba (u × v = n).
 */
export function partFrame(part) {
  const u = dirVec('+' + part.grain);
  const n = dirVec(part.face);
  const v = cross(n, u);
  const vDir = vecToDir(v);
  if (part.face[1] === part.grain) throw new Error(`Pieza ${part.name}: veta y normal coinciden`);
  return {
    uAxis: AXIS[part.grain],
    vAxis: AXIS[vDir[1]],
    vSign: vDir[0] === '+' ? 1 : -1,
    nAxis: AXIS[part.face[1]],
  };
}

function sizeArr(box) {
  return [box.w, box.h, box.d];
}
function minArr(box) {
  return [box.x, box.y, box.z];
}

/** Proyecta un punto 3D del mueble a coordenadas 2D de la pieza. */
export function projectPoint(part, frame, p) {
  const s = sizeArr(part.box);
  const m = minArr(part.box);
  const q = [p[0] - m[0], p[1] - m[1], p[2] - m[2]];
  const x = q[frame.uAxis];
  const y = frame.vSign > 0 ? q[frame.vAxis] : s[frame.vAxis] - q[frame.vAxis];
  return [round(x, 3), round(y, 3)];
}

/**
 * Convierte una pieza 3D en pieza plana:
 * { L (largo, veta), W (ancho), T (espesor), ops:[...], edges:{x0,x1,y0,y1} }
 */
export function flattenPart(part) {
  const f = partFrame(part);
  const s = sizeArr(part.box);
  const L = round(s[f.uAxis], 2);
  const W = round(s[f.vAxis], 2);
  const T = round(s[f.nAxis], 2);

  const ops = [];
  const warnings = [];
  for (const op of part.ops || []) {
    // Una CNC de 3 ejes solo mecaniza la cara superior. Si la operación está
    // en la cara opuesta, un taladro se convierte en pasante.
    const opposite = op.face && op.face[1] === part.face[1] && op.face[0] !== part.face[0];
    if (opposite && op.optional) continue;
    if (op.type === 'hole') {
      const [x, y] = projectPoint(part, f, op.p);
      let depth = Math.min(op.depth, T);
      if (opposite && depth < T - EPS) {
        depth = T;
        warnings.push(`${op.note || 'Taladro'} en cara opuesta: se hace pasante`);
      }
      const dup = ops.find((o) => o.type === 'hole' && Math.abs(o.x - x) < 0.5 && Math.abs(o.y - y) < 0.5 && Math.abs(o.dia - op.dia) < 0.01);
      if (dup) {
        dup.depth = Math.max(dup.depth, depth);
        dup.through = dup.depth >= T - EPS;
        continue;
      }
      ops.push({ type: 'hole', x, y, dia: op.dia, depth, through: depth >= T - EPS, note: op.note || '' });
    } else if (op.type === 'groove') {
      if (opposite) {
        warnings.push(`${op.note || 'Ranura'} en cara opuesta: hacer a mano`);
        continue;
      }
      const [x1, y1] = projectPoint(part, f, op.a);
      const [x2, y2] = projectPoint(part, f, op.b);
      const onEdge = (x, y) => x <= EPS || y <= EPS || x >= L - EPS || y >= W - EPS;
      ops.push({
        type: 'groove', x1, y1, x2, y2, width: op.width, depth: op.depth,
        open1: onEdge(x1, y1), open2: onEdge(x2, y2), note: op.note || '',
      });
    }
  }

  // Cantos: direcciones del mundo -> lados del rectángulo plano
  const edges = { x0: false, x1: false, y0: false, y1: false };
  for (const dir of part.banding || []) {
    const axis = AXIS[dir[1]];
    const sign = dir[0] === '+' ? 1 : -1;
    if (axis === f.uAxis) edges[sign > 0 ? 'x1' : 'x0'] = true;
    else if (axis === f.vAxis) edges[sign * f.vSign > 0 ? 'y1' : 'y0'] = true;
  }

  return { L, W, T, ops, edges, warnings };
}

/** Longitud de canto (mm) de una pieza plana. */
export function bandingLength(flat) {
  let len = 0;
  if (flat.edges.x0) len += flat.W;
  if (flat.edges.x1) len += flat.W;
  if (flat.edges.y0) len += flat.L;
  if (flat.edges.y1) len += flat.L;
  return len;
}
