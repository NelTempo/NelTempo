// Proyecto: varios muebles, materiales, herramientas y configuración.
// `computeProject` construye todas las piezas, el despiece y el acomodo en tableros.

import { DEFAULT_MATERIALS, DEFAULT_TOOLS, DEFAULT_MACHINE, DEFAULT_CONSTRUCTION, DEFAULT_PRICES } from './defaults.js';
import { buildPiece } from './build.js';
import { flattenPart, bandingLength } from './geometry.js';
import { nest } from './nesting.js';
import { TEMPLATES, makePiece } from './templates.js';

const clone = (o) => JSON.parse(JSON.stringify(o));

export function newProject() {
  const p = {
    version: 1,
    name: 'Proyecto nuevo',
    client: '',
    materials: clone(DEFAULT_MATERIALS),
    tools: clone(DEFAULT_TOOLS),
    machine: clone(DEFAULT_MACHINE),
    construction: clone(DEFAULT_CONSTRUCTION),
    prices: clone(DEFAULT_PRICES),
    room: { width: 3200, height: 2500, depth: 2600 },
    pieces: [],
    nextPiece: 1,
  };
  addPiece(p, TEMPLATES[0].id);
  return p;
}

export function addPiece(project, templateId) {
  const id = `M${project.nextPiece++}`;
  const piece = makePiece(templateId, id);
  // Colocar a la derecha del último mueble del mismo nivel
  const sameLevel = project.pieces.filter((q) => !!q.wallUnit === !!piece.wallUnit);
  piece.posX = sameLevel.reduce((m, q) => Math.max(m, q.posX + q.W), 0);
  project.pieces.push(piece);
  return piece;
}

/** Completa campos que falten al abrir proyectos antiguos. */
export function normalizeProject(p) {
  const base = newProject();
  for (const k of ['materials', 'tools', 'machine', 'construction', 'prices', 'room']) {
    if (!p[k]) p[k] = base[k];
  }
  p.machine = { ...base.machine, ...p.machine };
  p.construction = { ...base.construction, ...p.construction };
  p.prices = { ...base.prices, ...p.prices, hardware: { ...base.prices.hardware, ...(p.prices.hardware || {}) } };
  p.pieces = p.pieces || [];
  p.nextPiece = p.nextPiece || p.pieces.length + 1;
  return p;
}

export function computeProject(project) {
  const mats = Object.fromEntries(project.materials.map((m) => [m.id, m]));
  const pieces = [];
  const parts = [];
  const warnings = [];
  const hardware = new Map();
  const manual = [];

  // La ranura del fondo nunca es más angosta que la fresa más fina
  const mills = project.tools.filter((t) => t.type === 'endmill').map((t) => t.dia);
  const cfg = { ...project.construction, minGroove: mills.length ? Math.min(...mills) : 0 };

  for (const piece of project.pieces) {
    let built;
    try {
      built = buildPiece(piece, mats, cfg);
    } catch (e) {
      warnings.push(`${piece.name}: ${e.message}`);
      continue;
    }
    pieces.push({ piece, built });
    for (const w of built.warnings) warnings.push(`${piece.name}: ${w}`);
    built.parts.forEach((pt) => { pt.pieceName = piece.name; });
    for (const m of built.manual) manual.push({ piece: piece.name, text: m });
    for (const h of built.hardware) {
      const key = h.note ? `${h.name} ${h.note}` : h.name;
      const cur = hardware.get(key) || { name: h.name, label: key, qty: 0 };
      cur.qty = Math.round((cur.qty + h.qty) * 100) / 100;
      hardware.set(key, cur);
    }
    for (const part of built.parts) {
      const flat = flattenPart(part);
      const mat = mats[part.mat];
      if (Math.abs(flat.T - mat.T) > 0.01) warnings.push(`${piece.name} / ${part.name}: espesor ${flat.T} ≠ material ${mat.T}`);
      for (const w of flat.warnings) warnings.push(`${piece.name} / ${part.name}: ${w}`);
      parts.push({ ...part, flat, pieceName: piece.name, code: part.id, mat: mat.id });
    }
  }

  // Acomodo por material
  const byMat = new Map();
  for (const p of parts) {
    if (!byMat.has(p.mat)) byMat.set(p.mat, []);
    byMat.get(p.mat).push(p);
  }
  const groups = [];
  for (const [matId, list] of byMat) {
    const mat = mats[matId];
    const items = list.map((p) => ({ ref: p, L: p.flat.L, W: p.flat.W }));
    const res = nest(items, { L: mat.sheetL, W: mat.sheetW }, {
      trim: project.machine.sheetTrim,
      spacing: project.machine.partSpacing,
      grain: mat.grain,
      allowRotate: project.machine.allowRotate,
    });
    for (const u of res.unplaced) warnings.push(`${u.ref.pieceName} / ${u.ref.name}: no cabe en un tablero de ${mat.sheetL}×${mat.sheetW}`);
    const band = list.reduce((s, p) => s + bandingLength(p.flat), 0);
    const area = list.reduce((s, p) => s + p.flat.L * p.flat.W, 0);
    groups.push({ mat, parts: list, sheets: res.sheets, unplaced: res.unplaced, bandMM: band, areaMM2: area });
  }

  let sheetNo = 0;
  for (const g of groups) {
    g.sheets.forEach((s, i) => {
      s.no = ++sheetNo;
      s.index = i + 1;
      s.mat = g.mat;
      for (const pl of s.placements) {
        pl.ref.sheetNo = s.no;
        pl.ref.placement = pl;
      }
    });
  }

  return { pieces, parts, groups, hardware: [...hardware.values()], warnings, manual, mats };
}
