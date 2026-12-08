// Generador de G-code para routers CNC (GRBL y genérico).
// Orden por tablero: taladros con broca -> agujeros grandes y ranuras con fresa
// -> contornos (piezas pequeñas primero) con puentes de sujeción.

import { toSheet } from './nesting.js';

const fmt = (v) => {
  const r = Math.round(v * 1000) / 1000;
  return (Object.is(r, -0) ? 0 : r).toFixed(3).replace(/\.?0+$/, '') || '0';
};

const ascii = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[()]/g, '').replace(/[^\x20-\x7e]/g, '');

/** Reúne las operaciones de un tablero en coordenadas del tablero. */
export function sheetOperations(sheet) {
  const holes = [];
  const grooves = [];
  const profiles = [];
  for (const pl of sheet.placements) {
    const part = pl.ref;
    const f = part.flat;
    for (const op of f.ops) {
      if (op.type === 'hole') {
        const [x, y] = toSheet(pl, f, op.x, op.y);
        holes.push({ x, y, dia: op.dia, depth: op.depth, through: op.through, part });
      } else if (op.type === 'groove') {
        const [x1, y1] = toSheet(pl, f, op.x1, op.y1);
        const [x2, y2] = toSheet(pl, f, op.x2, op.y2);
        grooves.push({ x1, y1, x2, y2, width: op.width, depth: op.depth, open1: op.open1, open2: op.open2, part });
      }
    }
    profiles.push({ x: pl.x, y: pl.y, w: pl.w, h: pl.h, part });
  }
  return { holes, grooves, profiles };
}

function nearestOrder(items, key = (i) => [i.x, i.y]) {
  const rest = [...items];
  const out = [];
  let cur = [0, 0];
  while (rest.length) {
    let bi = 0;
    let bd = Infinity;
    rest.forEach((it, i) => {
      const [x, y] = key(it);
      const d = (x - cur[0]) ** 2 + (y - cur[1]) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    const it = rest.splice(bi, 1)[0];
    out.push(it);
    cur = key(it);
  }
  return out;
}

class Writer {
  constructor(machine, T) {
    this.m = machine;
    this.T = T;
    this.lines = [];
    this.pos = { x: 0, y: 0, z: 0 };
    this.time = 0; // minutos
    this.cutLen = 0;
    this.feed = 1000;
    this.lastF = null;
  }

  z(depth) {
    // depth: mm por debajo de la cara superior del tablero (positivo = más hondo)
    return this.m.zZero === 'bed' ? this.T - depth : -depth;
  }

  get safe() {
    return this.m.zZero === 'bed' ? this.T + this.m.safeZ : this.m.safeZ;
  }

  get clear() {
    return this.z(-2);
  }

  out(s) {
    this.lines.push(s);
  }

  comment(s) {
    this.out(`(${ascii(s)})`);
  }

  rapid(x, y, z) {
    const p = { ...this.pos };
    let s = 'G0';
    if (x !== undefined) {
      s += ` X${fmt(x)}`;
      p.x = x;
    }
    if (y !== undefined) {
      s += ` Y${fmt(y)}`;
      p.y = y;
    }
    if (z !== undefined) {
      s += ` Z${fmt(z)}`;
      p.z = z;
    }
    this.time += Math.hypot(p.x - this.pos.x, p.y - this.pos.y, p.z - this.pos.z) / 6000;
    this.pos = p;
    this.out(s);
  }

  line(x, y, z, feed) {
    const p = { ...this.pos };
    let s = 'G1';
    if (x !== undefined && Math.abs(x - this.pos.x) > 1e-4) {
      s += ` X${fmt(x)}`;
      p.x = x;
    }
    if (y !== undefined && Math.abs(y - this.pos.y) > 1e-4) {
      s += ` Y${fmt(y)}`;
      p.y = y;
    }
    if (z !== undefined && Math.abs(z - this.pos.z) > 1e-4) {
      s += ` Z${fmt(z)}`;
      p.z = z;
    }
    if (s === 'G1') return;
    if (feed !== this.lastF) {
      s += ` F${Math.round(feed)}`;
      this.lastF = feed;
    }
    const d = Math.hypot(p.x - this.pos.x, p.y - this.pos.y, p.z - this.pos.z);
    this.time += d / feed;
    this.cutLen += d;
    this.pos = p;
    this.out(s);
  }

  /** Círculo completo (opcionalmente helicoidal) alrededor de (cx, cy) empezando en (cx+rho, cy). */
  circle(cx, cy, rho, zEnd, feed, ccw) {
    let s = `${ccw ? 'G3' : 'G2'} X${fmt(cx + rho)} Y${fmt(cy)}`;
    if (zEnd !== undefined && Math.abs(zEnd - this.pos.z) > 1e-4) s += ` Z${fmt(zEnd)}`;
    s += ` I${fmt(-rho)} J0`;
    if (feed !== this.lastF) {
      s += ` F${Math.round(feed)}`;
      this.lastF = feed;
    }
    const d = Math.hypot(2 * Math.PI * rho, (zEnd ?? this.pos.z) - this.pos.z);
    this.time += d / feed;
    this.cutLen += d;
    this.pos = { x: cx + rho, y: cy, z: zEnd ?? this.pos.z };
    this.out(s);
  }
}

function levels(total, step) {
  const n = Math.max(1, Math.ceil(total / step - 1e-6));
  return Array.from({ length: n }, (_, i) => (total * (i + 1)) / n);
}

function drillHole(w, tool, h) {
  w.rapid(h.x, h.y);
  w.rapid(undefined, undefined, w.clear);
  let d = 0;
  const peck = tool.stepdown || 6;
  while (d < h.depth - 1e-6) {
    d = Math.min(h.depth, d + peck);
    w.line(undefined, undefined, w.z(d), tool.plunge);
    if (d < h.depth - 1e-6) w.rapid(undefined, undefined, w.clear);
  }
  w.rapid(undefined, undefined, w.safe);
}

function helicalHole(w, tool, h, climb) {
  const r = tool.dia / 2;
  const R = h.dia / 2;
  const outer = R - r;
  if (outer < 0.05) return drillHole(w, tool, h);
  const rings = [outer];
  if (!h.through) {
    const step = tool.dia * 0.45;
    while (rings[rings.length - 1] > r * 0.95) rings.push(Math.max(rings[rings.length - 1] - step, 0.5));
    rings.reverse();
  }
  const inner = rings[0];
  const ccw = climb; // dentro de un agujero, G3 = trepado con husillo M3
  w.rapid(h.x + inner, h.y);
  w.rapid(undefined, undefined, w.clear);
  w.line(undefined, undefined, w.z(0), tool.plunge);
  for (const d of levels(h.depth, Math.min(tool.stepdown, tool.dia * 0.5))) {
    w.circle(h.x, h.y, inner, w.z(d), tool.plunge, ccw);
    w.circle(h.x, h.y, inner, undefined, tool.feed, ccw);
    for (let i = 1; i < rings.length; i++) {
      w.line(h.x + rings[i], h.y, undefined, tool.feed);
      w.circle(h.x, h.y, rings[i], undefined, tool.feed, ccw);
    }
    if (rings.length > 1) w.line(h.x + inner, h.y, undefined, tool.feed);
  }
  w.rapid(undefined, undefined, w.safe);
}

function cutGroove(w, tool, g, warnings) {
  const r = tool.dia / 2;
  if (tool.dia > g.width + 0.01) {
    warnings.push(`Ranura de ${g.width} mm más angosta que la fresa (${tool.dia} mm) en ${g.part.name}`);
    return;
  }
  const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
  const ux = (g.x2 - g.x1) / len;
  const uy = (g.y2 - g.y1) / len;
  const nx = -uy;
  const ny = ux;
  const s0 = g.open1 ? -(r + 2) : r;
  const s1 = len - (g.open2 ? -(r + 2) : r);
  const span = g.width - tool.dia;
  const count = span < 0.01 ? 1 : Math.ceil(span / (tool.dia * 0.8)) + 1;
  const offsets = count === 1 ? [0] : Array.from({ length: count }, (_, i) => -span / 2 + (span * i) / (count - 1));
  const pt = (s, o) => [g.x1 + ux * s + nx * o, g.y1 + uy * s + ny * o];
  let fwd = true;
  const [sx, sy] = pt(s0, offsets[0]);
  w.rapid(sx, sy);
  w.rapid(undefined, undefined, w.clear);
  for (const d of levels(g.depth, tool.stepdown)) {
    w.line(undefined, undefined, w.z(d), tool.plunge);
    offsets.forEach((o, i) => {
      if (i > 0) {
        const [lx, ly] = pt(fwd ? s0 : s1, o);
        w.line(lx, ly, undefined, tool.feed);
      }
      const [ex, ey] = pt(fwd ? s1 : s0, o);
      w.line(ex, ey, undefined, tool.feed);
      fwd = !fwd;
    });
    offsets.reverse();
  }
  w.rapid(undefined, undefined, w.safe);
}

function cutProfile(w, tool, pr, T, m) {
  const r = tool.dia / 2;
  const x0 = pr.x - r;
  const y0 = pr.y - r;
  const x1 = pr.x + pr.w + r;
  const y1 = pr.y + pr.h + r;
  // Exterior: convencional = antihorario, trepado = horario (husillo M3)
  let pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  if (m.climb) pts = [[x0, y0], [x0, y1], [x1, y1], [x1, y0], [x0, y0]];
  const segLen = [];
  for (let i = 0; i < 4; i++) segLen.push(Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  const perim = segLen.reduce((a, b) => a + b, 0);
  const cum = [0];
  for (const l of segLen) cum.push(cum[cum.length - 1] + l);
  const at = (s) => {
    s = ((s % perim) + perim) % perim;
    let i = 0;
    while (i < 3 && s > cum[i + 1]) i++;
    const k = segLen[i] ? (s - cum[i]) / segLen[i] : 0;
    return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k];
  };

  const full = T + m.overcut;
  const tabDepth = T - m.tabHeight; // profundidad máxima dentro de un puente
  const tabs = [];
  if (m.tabs) {
    const n = perim < 800 ? 2 : perim < 2400 ? 4 : 6;
    const tl = m.tabLength + tool.dia;
    for (let i = 0; i < n; i++) {
      const c = ((i + 0.5) * perim) / n;
      tabs.push([c - tl / 2, c + tl / 2]);
    }
  }
  const inTab = (s) => tabs.some(([a, b]) => s > a + 1e-6 && s < b - 1e-6);

  w.rapid(pts[0][0], pts[0][1]);
  w.rapid(undefined, undefined, w.clear);
  let prevDepth = 0;
  let start = 0; // posición (a lo largo del perímetro) donde empieza cada nivel
  const mod = (v) => ((v % perim) + perim) % perim;
  const inTabU = (u) => inTab(mod(start + u));
  w.line(undefined, undefined, w.z(0), tool.plunge);
  for (const d of levels(full, tool.stepdown)) {
    const ramp = m.rampEntry ? Math.min(perim * 0.9, (d - prevDepth) / Math.tan((4 * Math.PI) / 180)) : 0;
    // u = distancia recorrida en este nivel: vuelta completa + repaso de la rampa
    const depthAt = (u) => (ramp > 0 && u < ramp ? prevDepth + ((d - prevDepth) * u) / ramp : d);
    const end = perim + ramp;
    const bps = new Set([0, end, ramp]);
    const addBp = (s) => {
      const u = mod(s - start);
      for (const v of [u, u + perim]) if (v > 0 && v < end) bps.add(v);
    };
    for (const c of cum) addBp(c);
    for (const [a, b] of tabs) {
      addBp(a);
      addBp(b);
    }
    const list = [...bps].sort((a, b) => a - b);
    for (let i = 0; i < list.length - 1; i++) {
      const ua = list[i];
      const ub = list[i + 1];
      if (ub - ua < 1e-6) continue;
      const tab = d > tabDepth && inTabU((ua + ub) / 2);
      const dAt = (u) => {
        const v = u >= perim - 1e-9 ? d : depthAt(u);
        return tab ? Math.min(v, tabDepth) : v;
      };
      const da = dAt(ua);
      if (Math.abs(w.pos.z - w.z(da)) > 1e-4) w.line(undefined, undefined, w.z(da), tool.plunge);
      const [x, y] = at(start + ub);
      w.line(x, y, w.z(dAt(ub)), tool.feed);
    }
    start = mod(start + ramp);
    prevDepth = d;
  }
  w.rapid(undefined, undefined, w.safe);
}

/**
 * Genera los programas de un tablero.
 * Devuelve { programs:[{ name, tools:[...], gcode, time }], warnings }
 */
export function generateSheetGcode(sheet, project, opts = {}) {
  const m = { ...project.machine, ...opts };
  const T = sheet.mat.T;
  const tools = project.tools;
  const warnings = [];
  const ops = sheetOperations(sheet);
  const endmill = tools.find((t) => t.type === 'endmill');
  const jobs = new Map(); // tool.id -> { tool, holes:[], helical:[], grooves:[], profiles:[] }
  const job = (tool) => {
    if (!jobs.has(tool.id)) jobs.set(tool.id, { tool, drills: [], helical: [], grooves: [], profiles: [] });
    return jobs.get(tool.id);
  };

  for (const h of ops.holes) {
    const drill = tools.find((t) => t.type === 'drill' && Math.abs(t.dia - h.dia) < 0.05);
    if (drill) job(drill).drills.push(h);
    else if (endmill && h.dia > endmill.dia + 0.2) job(endmill).helical.push(h);
    else if (endmill && Math.abs(h.dia - endmill.dia) < 0.2) job(endmill).drills.push(h);
    else warnings.push(`Sin herramienta para agujero Ø${h.dia} (${h.part.name}); agrega una broca de ${h.dia} mm`);
  }
  if (!endmill) {
    warnings.push('No hay fresa recta configurada: no se generan ranuras ni contornos');
  } else {
    for (const g of ops.grooves) job(endmill).grooves.push(g);
    job(endmill).profiles.push(...ops.profiles);
  }

  // Orden: brocas primero, fresa al final (los contornos sueltan las piezas)
  const ordered = [...jobs.values()].sort((a, b) => (a.tool.type === 'endmill') - (b.tool.type === 'endmill') || a.tool.number - b.tool.number);
  const base = `H${String(sheet.no).padStart(2, '0')}_${ascii(sheet.mat.name).replace(/\s+/g, '_').slice(0, 24)}`;

  const header = (w, title) => {
    w.comment(`NelTempo Muebles - ${title}`);
    w.comment(`Tablero ${sheet.no}: ${sheet.mat.name} ${sheet.mat.sheetL}x${sheet.mat.sheetW}x${T}`);
    w.comment(`Cero X0 Y0: esquina inferior izquierda del tablero. Z0: ${m.zZero === 'bed' ? 'cama de sacrificio' : 'cara superior del tablero'}`);
    w.out('G21 G90 G17');
    w.out('G94');
    w.rapid(undefined, undefined, w.safe);
  };
  const startTool = (w, tool, first) => {
    w.comment(`T${tool.number} ${tool.name} D${tool.dia}`);
    if (m.toolChange === 'atc') {
      w.out(`T${tool.number} M6`);
    } else if (m.toolChange === 'manual' && !first) {
      w.out('M5');
      w.rapid(undefined, undefined, w.safe);
      w.comment(`CAMBIAR A T${tool.number} ${tool.name} Y AJUSTAR Z, LUEGO REANUDAR`);
      w.out('M0');
    }
    w.out(`S${tool.rpm} M3`);
    w.out(m.post === 'grbl' ? 'G4 P3' : 'G4 P3');
  };
  const runJob = (w, j) => {
    const { tool } = j;
    for (const h of nearestOrder(j.drills)) drillHole(w, tool, h);
    for (const h of nearestOrder(j.helical)) helicalHole(w, tool, h, m.climb);
    for (const g of nearestOrder(j.grooves, (g) => [g.x1, g.y1])) cutGroove(w, tool, g, warnings);
    const profs = [...j.profiles].sort((a, b) => a.w * a.h - b.w * b.h);
    for (const p of profs) {
      w.comment(`Contorno ${p.part.code} ${p.part.name}`);
      cutProfile(w, tool, p, T, m);
    }
  };
  const footer = (w) => {
    w.rapid(undefined, undefined, w.safe);
    w.out('M5');
    w.rapid(0, 0);
    w.out('M30');
  };

  const programs = [];
  if (m.toolChange === 'split') {
    ordered.forEach((j, i) => {
      const w = new Writer(m, T);
      header(w, `Programa ${i + 1}/${ordered.length}`);
      startTool(w, j.tool, true);
      runJob(w, j);
      footer(w);
      programs.push({ name: `${base}_${i + 1}_T${j.tool.number}.nc`, tools: [j.tool], gcode: w.lines.join('\n') + '\n', time: w.time });
    });
  } else {
    const w = new Writer(m, T);
    header(w, 'Programa completo');
    ordered.forEach((j, i) => {
      startTool(w, j.tool, i === 0);
      runJob(w, j);
    });
    footer(w);
    programs.push({ name: `${base}.nc`, tools: ordered.map((j) => j.tool), gcode: w.lines.join('\n') + '\n', time: w.time });
  }
  return { programs, warnings };
}

/** Interpreta nuestro propio G-code para dibujar la trayectoria (vista previa). */
export function parseToolpath(gcode) {
  const segs = [];
  let p = { x: 0, y: 0, z: 0 };
  for (const raw of gcode.split('\n')) {
    const line = raw.replace(/\(.*?\)/g, '').trim();
    if (!line) continue;
    const g = line.match(/^G([0-3])\b/);
    if (!g) continue;
    const v = {};
    for (const m of line.matchAll(/([XYZIJ])(-?[\d.]+)/g)) v[m[1]] = parseFloat(m[2]);
    const n = { x: v.X ?? p.x, y: v.Y ?? p.y, z: v.Z ?? p.z };
    const code = +g[1];
    if (code === 2 || code === 3) {
      const cx = p.x + (v.I || 0);
      const cy = p.y + (v.J || 0);
      const rad = Math.hypot(p.x - cx, p.y - cy);
      const a0 = Math.atan2(p.y - cy, p.x - cx);
      let a1 = Math.atan2(n.y - cy, n.x - cx);
      if (code === 2) { if (a1 >= a0 - 1e-9) a1 -= 2 * Math.PI; } else if (a1 <= a0 + 1e-9) a1 += 2 * Math.PI;
      const steps = 24;
      let prev = p;
      for (let i = 1; i <= steps; i++) {
        const a = a0 + ((a1 - a0) * i) / steps;
        const q = { x: cx + rad * Math.cos(a), y: cy + rad * Math.sin(a), z: p.z + ((n.z - p.z) * i) / steps };
        segs.push({ rapid: false, a: prev, b: q });
        prev = q;
      }
    } else {
      segs.push({ rapid: code === 0, a: p, b: n });
    }
    p = n;
  }
  return segs;
}
