import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newProject, addPiece, computeProject } from '../js/core/project.js';
import { TEMPLATES, makePiece } from '../js/core/templates.js';
import { computeLayout, splitCell, removeSplit, groupRect } from '../js/core/layout.js';
import { flattenPart } from '../js/core/geometry.js';
import { nest } from '../js/core/nesting.js';
import { generateSheetGcode, parseToolpath } from '../js/core/gcode.js';
import { sheetToDxf } from '../js/core/dxf.js';
import { computeQuote } from '../js/core/quote.js';

function projectWithAll() {
  const p = newProject();
  for (const t of TEMPLATES.slice(1)) addPiece(p, t.id);
  return p;
}

test('todas las plantillas se construyen sin avisos', () => {
  const r = computeProject(projectWithAll());
  const serious = r.warnings.filter((w) => !w.includes('se hace pasante'));
  assert.deepEqual(serious, []);
  assert.ok(r.parts.length > 50);
});

test('ropero: medidas de laterales, puertas y fondo', () => {
  const r = computeProject(newProject());
  const parts = r.parts.filter((p) => p.pieceId === 'M1');
  const byName = (n) => parts.find((p) => p.name === n);
  assert.equal(byName('Lateral izquierdo').flat.L, 2100);
  assert.equal(byName('Lateral izquierdo').flat.W, 580);
  assert.equal(byName('Piso').flat.L, 1400 - 36);
  // Puerta izquierda: cubre lateral y medio divisor, menos holgura
  assert.equal(byName('Puerta 1').flat.L, 2100 - 100 - 3);
  assert.equal(byName('Puerta 1').flat.W, 682 + 18 + 9 - 3);
  // Fondo entra 7 mm en cada ranura
  const back = byName('Fondo');
  assert.equal(back.flat.W, 1400 - 36 + 2 * 7);
  // Cazoletas de 35 mm en la puerta: 4 bisagras para ~2 m
  const cups = byName('Puerta 1').flat.ops.filter((o) => o.dia === 35);
  assert.equal(cups.length, 4);
  assert.ok(cups.every((c) => !c.through && c.depth === 13));
});

test('laterales izquierdo y derecho salen en espejo', () => {
  const r = computeProject(newProject());
  const L = r.parts.find((p) => p.name === 'Lateral izquierdo').flat;
  const R = r.parts.find((p) => p.name === 'Lateral derecho').flat;
  const gL = L.ops.find((o) => o.type === 'groove');
  const gR = R.ops.find((o) => o.type === 'groove');
  // La ranura del fondo queda en lados opuestos del ancho de la pieza
  assert.ok(Math.abs(gL.y1 + gR.y1 - L.W) < 0.01);
  assert.ok(L.edges.y1 !== R.edges.y1);
});

test('dividir y unir celdas actualiza los frentes', () => {
  const piece = makePiece('vacio', 'X1');
  let lay = computeLayout(piece, 18);
  const id = lay.cells[0].id;
  piece.fronts.push({ id: 'f', type: 'doorL', cells: [id] });
  assert.ok(splitCell(piece, lay, id, 'h', 900));
  lay = computeLayout(piece, 18);
  assert.equal(lay.cells.length, 2);
  assert.equal(piece.fronts[0].cells.length, 2);
  assert.ok(groupRect(lay, piece.fronts[0].cells));
  assert.ok(removeSplit(piece, id));
  lay = computeLayout(piece, 18);
  assert.equal(lay.cells.length, 1);
  assert.deepEqual(piece.fronts[0].cells, [id]);
});

test('una pieza plana conserva el espesor del material', () => {
  const part = { name: 'x', box: { x: 0, y: 0, z: 0, w: 18, h: 700, d: 400 }, grain: 'y', face: '+x', ops: [] };
  const f = flattenPart(part);
  assert.deepEqual([f.L, f.W, f.T], [700, 400, 18]);
});

test('nesting: piezas dentro del tablero y sin traslapes', () => {
  const items = [];
  for (let i = 0; i < 40; i++) items.push({ ref: i, L: 200 + ((i * 97) % 600), W: 100 + ((i * 53) % 400) });
  const res = nest(items, { L: 2440, W: 1830 }, { trim: 10, spacing: 12, grain: false });
  assert.equal(res.unplaced.length, 0);
  let count = 0;
  for (const s of res.sheets) {
    const pl = s.placements;
    count += pl.length;
    for (const a of pl) {
      assert.ok(a.x >= 10 && a.y >= 10 && a.x + a.w <= 2430 + 1e-6 && a.y + a.h <= 1820 + 1e-6);
      for (const b of pl) {
        if (a === b) continue;
        const sep = a.x + a.w + 12 <= b.x + 1e-6 || b.x + b.w + 12 <= a.x + 1e-6 || a.y + a.h + 12 <= b.y + 1e-6 || b.y + b.h + 12 <= a.y + 1e-6;
        assert.ok(sep, 'piezas traslapadas o sin separación');
      }
    }
  }
  assert.equal(count, 40);
});

test('nesting con veta no gira piezas', () => {
  const res = nest([{ ref: 1, L: 300, W: 1500 }], { L: 2440, W: 1830 }, { grain: true });
  assert.equal(res.sheets[0].placements[0].rotated, false);
});

test('G-code: dentro del tablero, profundidad correcta y con puentes', () => {
  const p = newProject();
  const r = computeProject(p);
  for (const g of r.groups) {
    for (const s of g.sheets) {
      const { programs, warnings } = generateSheetGcode(s, p);
      assert.deepEqual(warnings, []);
      for (const prog of programs) {
        assert.match(prog.gcode, /G21 G90/);
        assert.match(prog.gcode, /M30\s*$/);
        const segs = parseToolpath(prog.gcode);
        const T = s.mat.T;
        for (const seg of segs) {
          assert.ok(seg.b.z >= -(T + p.machine.overcut) - 1e-6, `demasiado hondo: ${seg.b.z}`);
          assert.ok(seg.b.x >= -0.01 && seg.b.x <= s.mat.sheetL && seg.b.y >= -0.01 && seg.b.y <= s.mat.sheetW, 'fuera del tablero');
        }
      }
      const mill = programs.find((x) => x.tools[0].type === 'endmill');
      const zs = parseToolpath(mill.gcode).map((q) => q.b.z);
      assert.ok(zs.some((z) => Math.abs(z + (s.mat.T - p.machine.tabHeight)) < 1e-6), 'faltan puentes');
    }
  }
});

test('G-code con cero en la cama de sacrificio nunca baja de -sobrecorte', () => {
  const p = newProject();
  p.machine.zZero = 'bed';
  p.machine.toolChange = 'manual';
  const r = computeProject(p);
  const s = r.groups[0].sheets[0];
  const { programs } = generateSheetGcode(s, p);
  assert.equal(programs.length, 1);
  assert.match(programs[0].gcode, /M0/);
  const zs = parseToolpath(programs[0].gcode).map((q) => q.b.z);
  assert.ok(Math.min(...zs) >= -p.machine.overcut - 1e-6);
});

test('DXF válido con capas de operación', () => {
  const r = computeProject(newProject());
  const dxf = sheetToDxf(r.groups[0].sheets[0]);
  assert.match(dxf, /^0\nSECTION/);
  assert.match(dxf, /CORTE_PASANTE/);
  assert.match(dxf, /TALADRO_D5_P12/);
  assert.match(dxf, /EOF\n$/);
});

test('presupuesto suma sus líneas', () => {
  const p = newProject();
  const r = computeProject(p);
  const q = computeQuote(r, p);
  const sum = q.lines.reduce((s, l) => s + l.total, 0);
  assert.ok(Math.abs(sum - q.cost) < 1e-6);
  assert.ok(q.total > q.cost);
});

test('perfil gola: el frente deja libre el canal y no lleva jaladera', () => {
  const p = newProject();
  p.pieces = [];
  addPiece(p, 'despensa_gola');
  addPiece(p, 'cajonera_gola');
  const r = computeProject(p);
  const serious = r.warnings.filter((w) => !w.includes('se hace pasante'));
  assert.deepEqual(serious, []);
  const col = r.pieces[0];
  const door = r.parts.find((q) => q.pieceId === col.piece.id && q.kind === 'door');
  // 600 de ancho: 1.5 de holgura a la izquierda y canal doble de 30 a la derecha
  assert.equal(door.flat.W, 600 - 1.5 - 30);
  assert.ok(!door.flat.ops.some((o) => o.dia === 5), 'no debe tener taladros de jaladera');
  assert.ok(col.built.extras.some((e) => e.type === 'gola' && e.x0 === 570 && e.x1 === 600));
  // Cajonera: canal arriba y 2 canales entre 3 cajones
  const caj = r.pieces[1];
  const golas = caj.built.extras.filter((e) => e.type === 'gola');
  assert.equal(golas.length, 3);
  const fronts = caj.built.parts.filter((q) => q.kind === 'drawerFront');
  assert.equal(fronts.length, 3);
  assert.ok(Math.abs(fronts[2].box.y + fronts[2].box.h - (870 - 37)) < 0.01);
  assert.ok(r.hardware.some((h) => h.name === 'Perfil gola (m)' && h.qty > 0));
});
