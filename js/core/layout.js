// Distribución interior de un mueble: árbol de celdas.
// Cada nodo es una celda; si tiene `split` se divide en dos (a, b):
//   split 'v' -> divisor vertical; `pos` = ancho libre de la celda izquierda (a)
//   split 'h' -> entrepaño fijo;   `pos` = alto libre de la celda inferior (a)

export const EPS = 0.01;
const MIN_CELL = 20;

export function newId(piece, prefix = 'n') {
  piece.nextId = (piece.nextId || 1) + 1;
  return `${prefix}${piece.nextId}`;
}

export function leaf(id) {
  return { id, split: null, pos: 0, a: null, b: null, rail: false, shelves: 0 };
}

/** Altura donde empieza el casco (cara inferior del piso). */
export function bottomY(piece) {
  return piece.wallUnit ? 0 : Math.max(0, piece.base || 0);
}

/** Rectángulo libre interior (entre laterales, techo y piso). */
export function rootRect(piece, t) {
  return { x0: t, x1: piece.W - t, y0: bottomY(piece) + t, y1: piece.H - t };
}

export function walk(node, fn, parent = null) {
  if (!node) return;
  fn(node, parent);
  if (node.split) {
    walk(node.a, fn, node);
    walk(node.b, fn, node);
  }
}

export function findNode(root, id) {
  let found = null;
  walk(root, (n, p) => {
    if (n.id === id) found = { node: n, parent: p };
  });
  return found;
}

function clampPos(pos, size, t) {
  const max = size - t - MIN_CELL;
  if (max < MIN_CELL) return Math.max(0, (size - t) / 2);
  return Math.min(Math.max(pos, MIN_CELL), max);
}

/**
 * Calcula celdas y tableros de la distribución.
 * Coordenadas del alzado: x hacia la derecha, y hacia arriba, origen en la
 * esquina inferior izquierda del mueble (suelo).
 */
export function computeLayout(piece, t) {
  const by = bottomY(piece);
  const sideY0 = !piece.wallUnit && piece.kickboard ? 0 : by;
  const panels = [
    { id: 'sideL', kind: 'side', orient: 'v', x0: 0, x1: t, y0: sideY0, y1: piece.H },
    { id: 'sideR', kind: 'side', orient: 'v', x0: piece.W - t, x1: piece.W, y0: sideY0, y1: piece.H },
    { id: 'bottom', kind: 'bottom', orient: 'h', x0: t, x1: piece.W - t, y0: by, y1: by + t },
    { id: 'top', kind: 'top', orient: 'h', x0: t, x1: piece.W - t, y0: piece.H - t, y1: piece.H },
  ];
  const cells = [];

  function rec(node, r) {
    if (!node.split) {
      cells.push({ id: node.id, node, ...r, w: r.x1 - r.x0, h: r.y1 - r.y0 });
      return;
    }
    if (node.split === 'v') {
      const pos = clampPos(node.pos, r.x1 - r.x0, t);
      const xd = r.x0 + pos;
      panels.push({ id: node.id, kind: 'divider', orient: 'v', x0: xd, x1: xd + t, y0: r.y0, y1: r.y1 });
      rec(node.a, { ...r, x1: xd });
      rec(node.b, { ...r, x0: xd + t });
    } else {
      const pos = clampPos(node.pos, r.y1 - r.y0, t);
      const ys = r.y0 + pos;
      panels.push({ id: node.id, kind: 'shelf', orient: 'h', x0: r.x0, x1: r.x1, y0: ys, y1: ys + t });
      rec(node.a, { ...r, y1: ys });
      rec(node.b, { ...r, y0: ys + t });
    }
  }
  rec(piece.root, rootRect(piece, t));
  return { cells, panels, t, by, root: rootRect(piece, t) };
}

/** Tablero vertical cuya cara toca x (por el lado `side`) y cubre la altura y. */
export function verticalAt(layout, x, y, side) {
  return layout.panels.find((p) => p.orient === 'v'
    && Math.abs((side === 'left' ? p.x1 : p.x0) - x) < EPS
    && y >= p.y0 - EPS && y <= p.y1 + EPS);
}

/** Tablero horizontal cuya cara toca y (por debajo o encima) y cubre x. */
export function horizontalAt(layout, x, y, side) {
  return layout.panels.find((p) => p.orient === 'h'
    && Math.abs((side === 'below' ? p.y1 : p.y0) - y) < EPS
    && x >= p.x0 - EPS && x <= p.x1 + EPS);
}

/** Rectángulo envolvente de un grupo de celdas; null si no es rectangular. */
export function groupRect(layout, cellIds) {
  const cs = layout.cells.filter((c) => cellIds.includes(c.id));
  if (!cs.length) return null;
  const r = {
    x0: Math.min(...cs.map((c) => c.x0)), x1: Math.max(...cs.map((c) => c.x1)),
    y0: Math.min(...cs.map((c) => c.y0)), y1: Math.max(...cs.map((c) => c.y1)),
  };
  // Es rectangular si ninguna otra celda invade el rectángulo envolvente.
  const intruder = layout.cells.some((c) => !cellIds.includes(c.id)
    && c.x0 < r.x1 - EPS && c.x1 > r.x0 + EPS && c.y0 < r.y1 - EPS && c.y1 > r.y0 + EPS);
  if (intruder) return null;
  return { ...r, w: r.x1 - r.x0, h: r.y1 - r.y0, cells: cs };
}

/** Divide una celda hoja. `at` es la coordenada absoluta del alzado. */
export function splitCell(piece, layout, cellId, dir, at) {
  const cell = layout.cells.find((c) => c.id === cellId);
  if (!cell) return false;
  const t = layout.t;
  const node = cell.node;
  const size = dir === 'v' ? cell.w : cell.h;
  if (size < 2 * MIN_CELL + t) return false;
  const start = dir === 'v' ? cell.x0 : cell.y0;
  const pos = clampPos(Math.round(at - start - t / 2), size, t);
  const a = leaf(newId(piece));
  const b = leaf(newId(piece));
  // La celda dividida conserva barra y repisas en la parte que corresponda
  if (dir === 'h') {
    b.rail = node.rail;
    a.shelves = 0;
  } else {
    a.rail = b.rail = node.rail;
    a.shelves = b.shelves = node.shelves;
  }
  node.split = dir;
  node.pos = pos;
  node.a = a;
  node.b = b;
  node.rail = false;
  node.shelves = 0;
  // Los frentes que usaban la celda pasan a usar las dos mitades
  for (const f of piece.fronts) {
    if (f.cells.includes(node.id)) f.cells = f.cells.filter((c) => c !== node.id).concat([a.id, b.id]);
  }
  return true;
}

/** Elimina un divisor/entrepaño fijo (une sus dos celdas). */
export function removeSplit(piece, nodeId) {
  const hit = findNode(piece.root, nodeId);
  if (!hit || !hit.node.split) return false;
  const node = hit.node;
  const removed = [];
  walk(node.a, (n) => removed.push(n.id));
  walk(node.b, (n) => removed.push(n.id));
  const keepRail = (node.a && !node.a.split && node.a.rail) || (node.b && !node.b.split && node.b.rail);
  node.split = null;
  node.a = node.b = null;
  node.rail = !!keepRail;
  node.shelves = 0;
  const seen = new Set();
  piece.fronts = piece.fronts.filter((f) => {
    const had = f.cells.some((c) => removed.includes(c));
    if (had) f.cells = [...new Set(f.cells.map((c) => (removed.includes(c) ? node.id : c)))];
    if (f.cells.includes(node.id)) {
      if (seen.has(node.id)) return false;
      seen.add(node.id);
    }
    return true;
  });
  return true;
}

/** Fija la posición de un divisor como medida libre de la celda a. */
export function setSplitPos(piece, nodeId, pos) {
  const hit = findNode(piece.root, nodeId);
  if (!hit || !hit.node.split) return false;
  hit.node.pos = Math.max(MIN_CELL, Math.round(pos));
  return true;
}

/** Celdas hoja (ids) en orden. */
export function leafIds(root) {
  const out = [];
  walk(root, (n) => {
    if (!n.split) out.push(n.id);
  });
  return out;
}
