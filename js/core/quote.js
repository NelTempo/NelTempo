// Presupuesto: tableros, canto, herrajes, horas de CNC y armado, margen e impuestos.

import { generateSheetGcode } from './gcode.js';

export function cncMinutes(result, project) {
  let min = 0;
  for (const g of result.groups) {
    for (const s of g.sheets) {
      try {
        for (const p of generateSheetGcode(s, project).programs) min += p.time;
      } catch {
        /* sin herramienta: se ignora */
      }
      min += 5; // carga y descarga de tablero
    }
  }
  return min;
}

export function assemblyHours(piece) {
  let h = 0.75;
  const countFronts = (type) => piece.fronts.filter((f) => f.type === type);
  h += countFronts('drawers').reduce((s, f) => s + 0.35 * (f.drawers || 1), 0);
  h += 0.15 * (countFronts('doorL').length + countFronts('doorR').length + countFronts('flapUp').length + countFronts('flapDown').length);
  h += 0.3 * countFronts('doors2').length;
  return h;
}

export function computeQuote(result, project) {
  const pr = project.prices;
  const lines = [];
  for (const g of result.groups) {
    const qty = g.sheets.length;
    lines.push({ cat: 'Tableros', name: `${g.mat.name} (${g.mat.sheetL}×${g.mat.sheetW})`, qty, unit: 'tablero', price: g.mat.price, total: qty * g.mat.price });
    if (g.bandMM > 0 && g.mat.bandPrice > 0) {
      const m = Math.ceil((g.bandMM / 1000) * (1 + pr.waste / 100) * 10) / 10;
      lines.push({ cat: 'Canto', name: `Canto ${g.mat.name}`, qty: m, unit: 'm', price: g.mat.bandPrice, total: m * g.mat.bandPrice });
    }
  }
  for (const h of result.hardware) {
    const price = pr.hardware[h.name] ?? 0;
    lines.push({ cat: 'Herrajes', name: h.label, qty: h.qty, unit: 'pza', price, total: h.qty * price });
  }
  const cnc = cncMinutes(result, project) / 60;
  lines.push({ cat: 'Mano de obra', name: 'Tiempo de CNC (estimado)', qty: Math.round(cnc * 100) / 100, unit: 'h', price: pr.machineRate, total: cnc * pr.machineRate });
  const asm = project.pieces.reduce((s, p) => s + assemblyHours(p), 0);
  lines.push({ cat: 'Mano de obra', name: 'Enchapado, armado e instalación', qty: Math.round(asm * 100) / 100, unit: 'h', price: pr.laborRate, total: asm * pr.laborRate });

  const cost = lines.reduce((s, l) => s + l.total, 0);
  const margin = (cost * pr.margin) / 100;
  const subtotal = cost + margin;
  const tax = (subtotal * pr.tax) / 100;
  return { lines, cost, margin, subtotal, tax, total: subtotal + tax, cncHours: cnc, asmHours: asm };
}
