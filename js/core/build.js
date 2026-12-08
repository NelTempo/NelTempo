// Convierte un mueble (medidas + distribución + frentes) en piezas 3D con
// operaciones de mecanizado, herrajes y avisos.
//
// Ejes del mueble: x = ancho (izq->der), y = alto (suelo->arriba),
// z = fondo (0 = trasera, D = cara frontal del casco). Los frentes van de D a D+espesor.

import { computeLayout, groupRect, verticalAt, horizontalAt, EPS } from './layout.js';
import { DEFAULT_CONSTRUCTION } from './defaults.js';

function counter() {
  const m = new Map();
  return {
    add(name, qty = 1, extra) {
      if (qty <= 0) return;
      const cur = m.get(name) || { name, qty: 0, ...(extra || {}) };
      cur.qty += qty;
      m.set(name, cur);
    },
    list: () => [...m.values()],
  };
}

export const GOLA_DEFAULTS = {
  left: 'none', // none | L (sencillo, sólo este mueble) | C (doble, compartido con el vecino)
  right: 'none',
  widthL: 25, // ancho del canal vertical sencillo
  widthC: 30, // ancho del canal vertical doble
  top: false, // canal horizontal bajo la cubierta
  between: false, // canales horizontales entre cajones
  hHeight: 37, // alto del canal horizontal
  depth: 28, // profundidad del perfil
};

export function golaWidth(gola, side) {
  return gola[side] === 'C' ? gola.widthC : gola[side] === 'L' ? gola.widthL : 0;
}

function hingeCount(len) {
  if (len <= 900) return 2;
  if (len <= 1600) return 3;
  if (len <= 2200) return 4;
  return 5;
}

function spread(a, b, n) {
  if (n === 1) return [(a + b) / 2];
  const out = [];
  for (let i = 0; i < n; i++) out.push(a + ((b - a) * i) / (n - 1));
  return out;
}

/** Posiciones de uniones a lo largo del fondo de un tablero. set B desfasa para no chocar. */
function joinDepths(z0, z1, setB) {
  const len = z1 - z0;
  const off = setB ? 32 : 0;
  if (len < 120) return [(z0 + z1) / 2 + (setB ? 15 : 0)];
  const out = [z0 + 50 + off, z1 - 50 - off];
  if (len >= 420) out.splice(1, 0, (z0 + z1) / 2 + off);
  return out;
}

export function buildPiece(piece, matsById, cfgIn = {}) {
  const cfg = { ...DEFAULT_CONSTRUCTION, ...cfgIn };
  const cm = matsById[piece.carcassMat];
  const fm = matsById[piece.frontMat] || cm;
  const bm = matsById[piece.backMat];
  if (!cm) throw new Error(`Material de casco no encontrado: ${piece.carcassMat}`);
  const t = cm.T;
  const ft = fm.T;
  const bt = bm ? bm.T : 3;
  const D = piece.D;
  const W = piece.W;
  const H = piece.H;
  const gap = piece.gap ?? cfg.gap;
  const layout = computeLayout(piece, t);
  const hw = counter();
  const warnings = [];
  const extras = []; // elementos sólo visuales en 3D (barras, jaladeras, patas)
  const parts = [];
  const manual = []; // trabajos que no hace la CNC (taladros de canto, etc.)
  const useBack = !!piece.backboard && !!bm;
  const gw = Math.max(bt + cfg.grooveClear, cfg.minGroove || 0);
  const zIn = useBack ? cfg.grooveOffset + gw : 0; // inicio del espacio útil
  const elev = piece.wallUnit ? piece.posY || 0 : 0;
  let seq = 0;

  const add = (p) => {
    p.id = `${piece.id}-${++seq}`;
    p.pieceId = piece.id;
    p.ops = p.ops || [];
    p.banding = p.banding || [];
    parts.push(p);
    return p;
  };

  // ---------- Casco: laterales, piso, techo, divisores y entrepaños fijos ----------
  const panelPart = new Map();
  let nDiv = 0;
  let nShelf = 0;
  for (const pn of layout.panels) {
    const outer = pn.kind === 'side' || pn.kind === 'top' || pn.kind === 'bottom';
    const z0 = outer ? 0 : zIn;
    let p;
    if (pn.orient === 'v') {
      const name = pn.kind === 'side' ? (pn.id === 'sideL' ? 'Lateral izquierdo' : 'Lateral derecho') : `Divisor ${++nDiv}`;
      p = add({
        name, kind: pn.kind, mat: cm.id,
        box: { x: pn.x0, y: pn.y0, z: z0, w: t, h: pn.y1 - pn.y0, d: D - z0 },
        grain: 'y', face: pn.id === 'sideR' ? '-x' : '+x', banding: ['+z'],
      });
    } else {
      const name = pn.kind === 'top' ? 'Techo' : pn.kind === 'bottom' ? 'Piso' : `Entrepaño fijo ${++nShelf}`;
      p = add({
        name, kind: pn.kind, mat: cm.id,
        box: { x: pn.x0, y: pn.y0, z: z0, w: pn.x1 - pn.x0, h: t, d: D - z0 },
        grain: 'x', face: pn.kind === 'top' ? '-y' : '+y', banding: ['+z'],
      });
    }
    p.panel = pn;
    panelPart.set(pn.id, p);
  }

  const joinHole = (recv, point, note) => {
    recv.ops.push({ type: 'hole', p: point, dia: cfg.joinDia, depth: 999, note });
    hw.add('Confirmat');
  };

  // Uniones: cada tablero horizontal se atornilla a los verticales que lo sujetan
  for (const pn of layout.panels.filter((q) => q.orient === 'h')) {
    const part = panelPart.get(pn.id);
    const yc = (pn.y0 + pn.y1) / 2;
    const left = verticalAt(layout, pn.x0, yc, 'left');
    const right = verticalAt(layout, pn.x1, yc, 'right');
    for (const [recv, setB] of [[left, false], [right, true]]) {
      if (!recv) {
        warnings.push(`${part.name}: no se encontró tablero de apoyo`);
        continue;
      }
      const rp = panelPart.get(recv.id);
      const xc = (recv.x0 + recv.x1) / 2;
      const zs = joinDepths(part.box.z, D, setB);
      for (const z of zs) joinHole(rp, [xc, yc, z], `Unión ${part.name}`);
      manual.push(`${part.name}: ${zs.length} taladros de canto Ø5 en el extremo que toca ${rp.name} (confirmat)`);
    }
  }
  // Divisores verticales se atornillan al tablero de arriba y de abajo
  for (const pn of layout.panels.filter((q) => q.kind === 'divider')) {
    const part = panelPart.get(pn.id);
    const xc = (pn.x0 + pn.x1) / 2;
    const below = horizontalAt(layout, xc, pn.y0, 'below');
    const above = horizontalAt(layout, xc, pn.y1, 'above');
    for (const [recv, setB] of [[below, false], [above, true]]) {
      if (!recv) continue;
      const rp = panelPart.get(recv.id);
      const yc = (recv.y0 + recv.y1) / 2;
      const zs = joinDepths(part.box.z, D, setB);
      for (const z of zs) joinHole(rp, [xc, yc, z], `Unión ${part.name}`);
      manual.push(`${part.name}: ${zs.length} taladros de canto Ø5 en el extremo que toca ${rp.name}`);
    }
  }

  // ---------- Fondo ranurado ----------
  if (useBack) {
    const gd = Math.min(cfg.grooveDepth, t / 2);
    const zc = cfg.grooveOffset + gw / 2;
    const bx0 = t - gd + 1;
    const bx1 = W - t + gd - 1;
    const by0 = layout.by + t - gd + 1;
    const by1 = H - t + gd - 1;
    add({
      name: 'Fondo', kind: 'back', mat: bm.id,
      box: { x: bx0, y: by0, z: cfg.grooveOffset + cfg.grooveClear / 2, w: bx1 - bx0, h: by1 - by0, d: bt },
      grain: 'y', face: '+z',
    });
    const g = { type: 'groove', width: gw, depth: gd, note: 'Ranura fondo' };
    panelPart.get('sideL').ops.push({ ...g, a: [t, by0 - 1, zc], b: [t, by1 + 1, zc] });
    panelPart.get('sideR').ops.push({ ...g, a: [W - t, by0 - 1, zc], b: [W - t, by1 + 1, zc] });
    panelPart.get('bottom').ops.push({ ...g, a: [t, layout.by + t, zc], b: [W - t, layout.by + t, zc] });
    panelPart.get('top').ops.push({ ...g, a: [t, H - t, zc], b: [W - t, H - t, zc] });
  }

  // ---------- Base: zócalo o patas ----------
  if (!piece.wallUnit && piece.base > 0) {
    if (piece.kickboard) {
      const zk = D - cfg.kickSetback - t;
      add({
        name: 'Zócalo', kind: 'kick', mat: cm.id,
        box: { x: t, y: 0, z: zk, w: W - 2 * t, h: piece.base, d: t },
        grain: 'x', face: '+z', banding: [],
      });
      const ys = piece.base >= 80 ? [piece.base * 0.3, piece.base * 0.7] : [piece.base / 2];
      for (const side of ['sideL', 'sideR']) {
        const sp = panelPart.get(side);
        for (const y of ys) joinHole(sp, [sp.box.x + t / 2, y, zk + t / 2], 'Unión zócalo');
      }
      manual.push(`Zócalo: ${ys.length} taladros de canto Ø5 en cada extremo`);
    } else {
      const n = W > 1200 ? 6 : 4;
      hw.add('Pata niveladora', n);
      const xs = n === 6 ? [50, W / 2, W - 50] : [50, W - 50];
      for (const x of xs) for (const z of [60, D - 60]) extras.push({ type: 'leg', x, z, h: piece.base });
    }
  }

  // ---------- Celdas: repisas móviles y barras de colgar ----------
  const frontCells = new Set(piece.fronts.flatMap((f) => f.cells));
  let nMov = 0;
  for (const c of layout.cells) {
    const node = c.node;
    const left = verticalAt(layout, c.x0, (c.y0 + c.y1) / 2, 'left');
    const right = verticalAt(layout, c.x1, (c.y0 + c.y1) / 2, 'right');
    const lp = left && panelPart.get(left.id);
    const rp = right && panelPart.get(right.id);
    const zPins = [zIn + 37, D - 37];
    if (node.shelves > 0) {
      const n = node.shelves;
      const space = (c.h - n * t) / (n + 1);
      if (space < 60) warnings.push(`Celda ${c.id}: demasiadas repisas para su altura`);
      const setback = frontCells.has(c.id) ? cfg.shelfSetback : 5;
      for (let i = 0; i < n; i++) {
        const y = c.y0 + space * (i + 1) + t * i;
        add({
          name: `Repisa móvil ${++nMov}`, kind: 'shelfAdj', mat: cm.id,
          box: { x: c.x0 + 1, y, z: zIn + 2, w: c.w - 2, h: t, d: D - zIn - 2 - setback },
          grain: 'x', face: '+y', banding: ['+z'],
        });
        hw.add('Soporte de repisa', 4);
        if (piece.shelfSupport !== 'sistema32') {
          for (const z of zPins) {
            if (lp) lp.ops.push({ type: 'hole', p: [c.x0, y - 6, z], dia: cfg.pinDia, depth: cfg.pinDepth, face: '+x', note: 'Soporte repisa' });
            if (rp) rp.ops.push({ type: 'hole', p: [c.x1, y - 6, z], dia: cfg.pinDia, depth: cfg.pinDepth, face: '-x', note: 'Soporte repisa' });
          }
        }
      }
      if (piece.shelfSupport === 'sistema32') {
        for (let y = c.y0 + 64; y <= c.y1 - 64; y += 32) {
          for (const z of zPins) {
            if (lp) lp.ops.push({ type: 'hole', p: [c.x0, y, z], dia: cfg.pinDia, depth: cfg.pinDepth, face: '+x', note: 'Sistema 32' });
            if (rp) rp.ops.push({ type: 'hole', p: [c.x1, y, z], dia: cfg.pinDia, depth: cfg.pinDepth, face: '-x', note: 'Sistema 32' });
          }
        }
      }
    }
    if (node.rail) {
      const y = c.y1 - 60;
      const zm = (zIn + D) / 2;
      hw.add('Barra de colgar (m)', Math.round((c.w - 2) / 10) / 100);
      hw.add('Soporte de barra', 2);
      extras.push({ type: 'rail', x0: c.x0, x1: c.x1, y, z: zm });
      for (const dz of [-16, 16]) {
        if (lp) lp.ops.push({ type: 'hole', p: [c.x0, y + 15, zm + dz], dia: 5, depth: 2, face: '+x', note: 'Marca soporte barra', optional: true });
        if (rp) rp.ops.push({ type: 'hole', p: [c.x1, y + 15, zm + dz], dia: 5, depth: 2, face: '-x', note: 'Marca soporte barra', optional: true });
      }
    }
  }

  // ---------- Frentes ----------
  const outerEdge = (r) => ({
    x0: r.x0 <= layout.root.x0 + EPS ? 0 : r.x0 - t / 2,
    x1: r.x1 >= layout.root.x1 - EPS ? W : r.x1 + t / 2,
    y0: r.y0 <= layout.root.y0 + EPS ? layout.by : r.y0 - t / 2,
    y1: r.y1 >= layout.root.y1 - EPS ? H : r.y1 + t / 2,
  });
  const gola = { ...GOLA_DEFAULTS, ...(piece.gola || {}) };
  const useGola = piece.handle === 'gola';
  const hs = piece.handle === 'barra' || piece.handle === undefined ? cfg.handleSpacing : 0;
  const golaDepth = gola.depth;
  const golaLen = { v: 0, h: 0 };
  const golaProfile = (x0, x1, y0, y1, kind) => {
    extras.push({ type: 'gola', x0, x1, y0, y1, z0: D - golaDepth, z1: D + ft - 2, kind });
    if (kind === 'v') golaLen.v += y1 - y0;
    else golaLen.h += x1 - x0;
  };
  const handleH = (p, cx, cy) => {
    if (!hs) return;
    p.ops.push({ type: 'hole', p: [cx - hs / 2, cy, D], dia: 5, depth: 999, note: 'Jaladera' });
    p.ops.push({ type: 'hole', p: [cx + hs / 2, cy, D], dia: 5, depth: 999, note: 'Jaladera' });
    hw.add('Jaladera');
    extras.push({ type: 'handle', orient: 'h', x: cx, y: cy, len: hs + 30, frontId: p.id });
  };
  const handleV = (p, cx, cy) => {
    if (!hs) return;
    p.ops.push({ type: 'hole', p: [cx, cy - hs / 2, D], dia: 5, depth: 999, note: 'Jaladera' });
    p.ops.push({ type: 'hole', p: [cx, cy + hs / 2, D], dia: 5, depth: 999, note: 'Jaladera' });
    hw.add('Jaladera');
    extras.push({ type: 'handle', orient: 'v', x: cx, y: cy, len: hs + 30, frontId: p.id });
  };

  const makeDoor = (name, x0, x1, y0, y1, hingeLeft, r) => {
    if (useGola) {
      if (hingeLeft && gola.left !== 'none' && r.x0 <= layout.root.x0 + EPS && gola.right === 'none') {
        warnings.push(`${name}: la bisagra está del lado del canal gola; ponla del otro lado para poder abrirla`);
      }
      if (!hingeLeft && gola.right !== 'none' && r.x1 >= layout.root.x1 - EPS && gola.left === 'none') {
        warnings.push(`${name}: la bisagra está del lado del canal gola; ponla del otro lado para poder abrirla`);
      }
    }
    const p = add({
      name, kind: 'door', mat: fm.id,
      box: { x: x0, y: y0, z: D, w: x1 - x0, h: y1 - y0, d: ft },
      grain: 'y', face: '-z', banding: ['+x', '-x', '+y', '-y'],
    });
    p.anim = { type: 'door', hingeLeft };
    const n = hingeCount(y1 - y0);
    hw.add('Bisagra', n);
    const hx = hingeLeft ? x0 + cfg.cupOffset : x1 - cfg.cupOffset;
    for (const y of spread(y0 + 100, y1 - 100, n)) {
      p.ops.push({ type: 'hole', p: [hx, y, D], dia: cfg.cupDia, depth: cfg.cupDepth, face: '-z', note: 'Cazoleta bisagra' });
      const recv = hingeLeft ? verticalAt(layout, r.x0, y, 'left') : verticalAt(layout, r.x1, y, 'right');
      if (!recv) {
        warnings.push(`${name}: no hay lateral/divisor donde montar la bisagra a ${Math.round(y)} mm`);
        continue;
      }
      const rp = panelPart.get(recv.id);
      const fx = hingeLeft ? recv.x1 : recv.x0;
      const face = hingeLeft ? '+x' : '-x';
      for (const z of [D - cfg.plateSetback, D - cfg.plateSetback - 32]) {
        rp.ops.push({ type: 'hole', p: [fx, y, z], dia: 5, depth: 12, face, note: 'Base bisagra' });
      }
    }
    // Jaladera vertical en el canto opuesto a la bisagra, a altura cómoda
    const absY0 = elev + y0;
    const absY1 = elev + y1;
    let cy;
    if (absY0 > 1100) cy = y0 + 90 + hs / 2;
    else if (absY1 < 1100) cy = y1 - 90 - hs / 2;
    else cy = Math.min(Math.max(1050 - elev, y0 + 90 + hs / 2), y1 - 90 - hs / 2);
    handleV(p, hingeLeft ? x1 - 35 : x0 + 35, cy);
    return p;
  };

  const makeFlap = (name, fr, r, up) => {
    const p = add({
      name, kind: 'flap', mat: fm.id,
      box: { x: fr.x0, y: fr.y0, z: D, w: fr.x1 - fr.x0, h: fr.y1 - fr.y0, d: ft },
      grain: 'x', face: '-z', banding: ['+x', '-x', '+y', '-y'],
    });
    p.anim = { type: up ? 'flapUp' : 'flapDown' };
    const n = fr.x1 - fr.x0 > 900 ? 3 : 2;
    hw.add('Bisagra', n);
    hw.add(up ? 'Pistón elevable' : 'Compás de caída', 2);
    const hy = up ? fr.y1 - cfg.cupOffset : fr.y0 + cfg.cupOffset;
    for (const x of spread(fr.x0 + 100, fr.x1 - 100, n)) {
      p.ops.push({ type: 'hole', p: [x, hy, D], dia: cfg.cupDia, depth: cfg.cupDepth, face: '-z', note: 'Cazoleta bisagra' });
      const recv = up ? horizontalAt(layout, x, r.y1, 'above') : horizontalAt(layout, x, r.y0, 'below');
      if (recv) {
        const rp = panelPart.get(recv.id);
        const fy = up ? recv.y0 : recv.y1;
        for (const z of [D - cfg.plateSetback, D - cfg.plateSetback - 32]) {
          rp.ops.push({ type: 'hole', p: [x, fy, z], dia: 5, depth: 12, face: up ? '-y' : '+y', note: 'Base bisagra' });
        }
      }
    }
    handleH(p, (fr.x0 + fr.x1) / 2, up ? fr.y0 + 40 : fr.y1 - 40);
    return p;
  };

  let nDoor = 0;
  let nDrawer = 0;
  piece.fronts.forEach((f, fi) => {
    const r = groupRect(layout, f.cells);
    if (!r) {
      warnings.push(`Frente ${fi + 1}: las celdas elegidas no forman un rectángulo`);
      return;
    }
    const o = outerEdge(r);
    const fr = { x0: o.x0 + gap / 2, x1: o.x1 - gap / 2, y0: o.y0 + gap / 2, y1: o.y1 - gap / 2 };
    if (useGola) {
      // Los frentes dejan libre el canal del perfil gola para meter los dedos
      if (gola.left !== 'none' && o.x0 <= EPS) fr.x0 = golaWidth(gola, 'left');
      if (gola.right !== 'none' && o.x1 >= W - EPS) fr.x1 = W - golaWidth(gola, 'right');
      if (gola.top && o.y1 >= H - EPS) fr.y1 = H - gola.hHeight;
    }
    f._rect = fr;
    if (f.type === 'doorL' || f.type === 'doorR') {
      makeDoor(`Puerta ${++nDoor}`, fr.x0, fr.x1, fr.y0, fr.y1, f.type === 'doorL', r);
    } else if (f.type === 'doors2') {
      const xm = (fr.x0 + fr.x1) / 2;
      makeDoor(`Puerta ${++nDoor}`, fr.x0, xm - gap / 2, fr.y0, fr.y1, true, r);
      makeDoor(`Puerta ${++nDoor}`, xm + gap / 2, fr.x1, fr.y0, fr.y1, false, r);
    } else if (f.type === 'flapUp' || f.type === 'flapDown') {
      makeFlap(`Abatible ${++nDoor}`, fr, r, f.type === 'flapUp');
    } else if (f.type === 'drawers') {
      if (r.cells.length > 1) warnings.push(`Frente ${fi + 1}: los cajones ocupan varias celdas; se usa el hueco envolvente`);
      const n = Math.max(1, f.drawers || 2);
      const dGap = useGola && gola.between ? gola.hHeight : gap;
      const fh = (fr.y1 - fr.y0 - (n - 1) * dGap) / n;
      const clearD = D - zIn - 10;
      const slide = [...cfg.slides].reverse().find((s) => s <= clearD);
      if (!slide) {
        warnings.push(`Frente ${fi + 1}: el mueble es poco profundo para correderas (${Math.round(clearD)} mm)`);
        return;
      }
      const bw = r.w - 2 * cfg.slideClear;
      const leftP = (y) => verticalAt(layout, r.x0, y, 'left');
      const rightP = (y) => verticalAt(layout, r.x1, y, 'right');
      for (let i = 0; i < n; i++) {
        const a = fr.y0 + i * (fh + dGap);
        if (useGola && gola.between && i > 0) golaProfile(fr.x0, fr.x1, a - dGap, a, 'h');
        const b = a + fh;
        const k = ++nDrawer;
        const group = `${piece.id}-dr${k}`;
        const front = add({
          name: `Frente cajón ${k}`, kind: 'drawerFront', mat: fm.id,
          box: { x: fr.x0, y: a, z: D, w: fr.x1 - fr.x0, h: fh, d: ft },
          grain: 'x', face: '-z', banding: ['+x', '-x', '+y', '-y'],
        });
        front.anim = { type: 'drawer', group, travel: slide * 0.75 };
        handleH(front, (fr.x0 + fr.x1) / 2, a + fh / 2);
        // Caja del cajón
        const y0 = Math.max(a + 12, r.y0 + 3);
        const top = Math.min(b - 25, r.y1 - 8);
        const bh = Math.min(top - y0 - bt, 220);
        if (bh < 50) {
          warnings.push(`Cajón ${k}: muy poca altura para la caja (${Math.round(bh)} mm)`);
          continue;
        }
        const zb = D - 2 - slide;
        const xL = r.x0 + cfg.slideClear;
        const xR = r.x1 - cfg.slideClear;
        const yb = y0 + bt;
        const box = [
          add({ name: `Cajón ${k} lateral`, kind: 'drawerSide', mat: cm.id, box: { x: xL, y: yb, z: zb, w: t, h: bh, d: slide }, grain: 'z', face: '+x', banding: ['+y'] }),
          add({ name: `Cajón ${k} lateral`, kind: 'drawerSide', mat: cm.id, box: { x: xR - t, y: yb, z: zb, w: t, h: bh, d: slide }, grain: 'z', face: '-x', banding: ['+y'] }),
          add({ name: `Cajón ${k} frente interior`, kind: 'drawerBack', mat: cm.id, box: { x: xL + t, y: yb, z: D - 2 - t, w: bw - 2 * t, h: bh, d: t }, grain: 'x', face: '+z', banding: ['+y'] }),
          add({ name: `Cajón ${k} trasera`, kind: 'drawerBack', mat: cm.id, box: { x: xL + t, y: yb, z: zb, w: bw - 2 * t, h: bh, d: t }, grain: 'x', face: '+z', banding: ['+y'] }),
          add({ name: `Cajón ${k} fondo`, kind: 'drawerBottom', mat: (bm || cm).id, box: { x: xL, y: y0, z: zb, w: bw, h: bt, d: slide }, grain: 'x', face: '+y' }),
        ];
        for (const bp of box) bp.anim = { type: 'drawer', group, travel: slide * 0.75 };
        // Uniones de la caja: taladros pasantes en los laterales
        for (const sp of box.slice(0, 2)) {
          const xc = sp.box.x + t / 2;
          for (const zc of [D - 2 - t / 2, zb + t / 2]) {
            for (const y of [yb + bh * 0.25, yb + bh * 0.75]) joinHole(sp, [xc, y, zc], 'Unión cajón');
          }
        }
        manual.push(`Cajón ${k}: 4 taladros de canto Ø5 en frente interior y trasera; fondo con clavos/tornillos`);
        hw.add('Corredera (par)', 1, { note: `${slide} mm` });
        // Taladros de corredera en los tableros del hueco
        const ys = y0 + bt + 20;
        const zs = [D - 37, D - 37 - 224, D - 37 - 448].filter((z) => z > zb + 10);
        const lp = leftP(ys);
        const rp = rightP(ys);
        for (const z of zs) {
          if (lp) panelPart.get(lp.id).ops.push({ type: 'hole', p: [r.x0, ys, z], dia: 5, depth: 10, face: '+x', note: 'Corredera' });
          if (rp) panelPart.get(rp.id).ops.push({ type: 'hole', p: [r.x1, ys, z], dia: 5, depth: 10, face: '-x', note: 'Corredera' });
        }
      }
    }
  });

  if (useGola && piece.fronts.length) {
    const fy0 = layout.by;
    const fy1 = gola.top ? H - gola.hHeight : H;
    if (gola.left !== 'none') golaProfile(0, golaWidth(gola, 'left'), fy0, fy1, 'v');
    if (gola.right !== 'none') golaProfile(W - golaWidth(gola, 'right'), W, fy0, fy1, 'v');
    if (gola.top) golaProfile(0, W, H - gola.hHeight, H, 'h');
    const m = Math.round((golaLen.v + golaLen.h) / 10) / 100;
    hw.add('Perfil gola (m)', m);
    if (golaLen.v) manual.push(`Perfil gola vertical: atornillar al canto del lateral, ${Math.round(golaLen.v)} mm en total`);
    if (golaLen.h) manual.push(`Perfil gola horizontal: cortar a ${Math.round(W)} mm y fijar con escuadras`);
  }

  return { parts, hardware: hw.list(), warnings, extras, layout, manual };
}
