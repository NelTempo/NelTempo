// Exportación DXF (R12, ASCII) por tablero, para usar con cualquier CAM
// (VCarve, Aspire, Fusion, LightBurn, etc.). Las capas indican la operación:
//   CORTE_PASANTE           contorno exterior de cada pieza
//   TALADRO_D{diam}_P{prof} agujeros (P = profundidad; PASANTE si atraviesa)
//   RANURA_A{ancho}_P{prof} ranuras (rectángulo de la ranura)
//   TABLERO                 borde del tablero (referencia)
//   TEXTO                   códigos de pieza

import { sheetOperations } from './gcode.js';

const n = (v) => (Math.round(v * 1000) / 1000).toString();
const ascii = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7e]/g, '');

class Dxf {
  constructor() {
    this.ents = [];
    this.layers = new Set(['0']);
  }

  pair(code, val) {
    this.ents.push(String(code), String(val));
  }

  poly(layer, pts, closed = true) {
    this.layers.add(layer);
    this.pair(0, 'POLYLINE');
    this.pair(8, layer);
    this.pair(66, 1);
    this.pair(10, 0);
    this.pair(20, 0);
    this.pair(30, 0);
    this.pair(70, closed ? 1 : 0);
    for (const [x, y] of pts) {
      this.pair(0, 'VERTEX');
      this.pair(8, layer);
      this.pair(10, n(x));
      this.pair(20, n(y));
      this.pair(30, 0);
    }
    this.pair(0, 'SEQEND');
    this.pair(8, layer);
  }

  rect(layer, x, y, w, h) {
    this.poly(layer, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
  }

  circle(layer, x, y, r) {
    this.layers.add(layer);
    this.pair(0, 'CIRCLE');
    this.pair(8, layer);
    this.pair(10, n(x));
    this.pair(20, n(y));
    this.pair(30, 0);
    this.pair(40, n(r));
  }

  text(layer, x, y, h, s) {
    this.layers.add(layer);
    this.pair(0, 'TEXT');
    this.pair(8, layer);
    this.pair(10, n(x));
    this.pair(20, n(y));
    this.pair(30, 0);
    this.pair(40, n(h));
    this.pair(1, ascii(s));
  }

  toString() {
    const out = [];
    const p = (c, v) => out.push(String(c), String(v));
    p(0, 'SECTION');
    p(2, 'HEADER');
    p(9, '$ACADVER');
    p(1, 'AC1009');
    p(9, '$INSUNITS');
    p(70, 4);
    p(0, 'ENDSEC');
    p(0, 'SECTION');
    p(2, 'TABLES');
    p(0, 'TABLE');
    p(2, 'LAYER');
    p(70, this.layers.size);
    let color = 1;
    for (const l of this.layers) {
      p(0, 'LAYER');
      p(2, l);
      p(70, 0);
      p(62, l === 'TABLERO' ? 8 : (color++ % 7) + 1);
      p(6, 'CONTINUOUS');
    }
    p(0, 'ENDTAB');
    p(0, 'ENDSEC');
    p(0, 'SECTION');
    p(2, 'ENTITIES');
    out.push(...this.ents);
    p(0, 'ENDSEC');
    p(0, 'EOF');
    return out.join('\n') + '\n';
  }
}

function drawSheet(d, sheet, ox = 0, oy = 0) {
  const T = sheet.mat.T;
  d.rect('TABLERO', ox, oy, sheet.mat.sheetL, sheet.mat.sheetW);
  const ops = sheetOperations(sheet);
  for (const pr of ops.profiles) {
    d.rect('CORTE_PASANTE', ox + pr.x, oy + pr.y, pr.w, pr.h);
    d.text('TEXTO', ox + pr.x + 10, oy + pr.y + 10, Math.min(25, pr.h / 4), `${pr.part.code} ${pr.part.name}`);
  }
  for (const h of ops.holes) {
    const depth = h.depth >= T - 1e-6 ? 'PASANTE' : n(h.depth);
    d.circle(`TALADRO_D${n(h.dia)}_P${depth}`, ox + h.x, oy + h.y, h.dia / 2);
  }
  for (const g of ops.grooves) {
    const len = Math.hypot(g.x2 - g.x1, g.y2 - g.y1);
    const ux = (g.x2 - g.x1) / len;
    const uy = (g.y2 - g.y1) / len;
    const nx = (-uy * g.width) / 2;
    const ny = (ux * g.width) / 2;
    d.poly(`RANURA_A${n(g.width)}_P${n(g.depth)}`, [
      [ox + g.x1 + nx, oy + g.y1 + ny], [ox + g.x2 + nx, oy + g.y2 + ny],
      [ox + g.x2 - nx, oy + g.y2 - ny], [ox + g.x1 - nx, oy + g.y1 - ny],
    ]);
  }
}

export function sheetToDxf(sheet) {
  const d = new Dxf();
  drawSheet(d, sheet);
  return d.toString();
}

/** Todos los tableros en un solo DXF, uno encima de otro con separación. */
export function allSheetsToDxf(sheets) {
  const d = new Dxf();
  let oy = 0;
  for (const s of sheets) {
    drawSheet(d, s, 0, oy);
    d.text('TEXTO', 0, oy + s.mat.sheetW + 30, 40, `Tablero ${s.no} - ${s.mat.name}`);
    oy += s.mat.sheetW + 200;
  }
  return d.toString();
}
