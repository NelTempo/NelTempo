// Utilidades de interfaz: descargas, ZIP sin compresión, escapado y dibujos SVG.

import { toSheet } from '../core/nesting.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function download(name, data, type = 'text/plain') {
  setTimeout(() => notify(`Descargando ${name}… (si no aparece, abre la app desde tu computadora)`), 50);
  const blob = data instanceof Blob ? data : new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** ZIP "store" (sin compresión). files: [{ name, data: string|Uint8Array }] */
export function makeZip(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // nombres UTF-8
    local.setUint16(8, 0, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);
    local.setUint32(22, data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, data);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);
    cen.setUint16(4, 20, true);
    cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true);
    cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const cenSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, cenSize, true);
  end.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
}

export function money(v, cur = '$') {
  return `${cur}${(Math.round(v * 100) / 100).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const mm = (v) => (Math.round(v * 10) / 10).toString();

/** Dibujo de un tablero con sus piezas, taladros y ranuras. */
export function sheetSvg(sheet, { selected = null, labels = true } = {}) {
  const L = sheet.mat.sheetL;
  const W = sheet.mat.sheetW;
  const Y = (y) => W - y;
  let s = `<svg viewBox="-20 -20 ${L + 40} ${W + 40}" class="sheetSvg" xmlns="http://www.w3.org/2000/svg">`;
  s += `<rect x="0" y="0" width="${L}" height="${W}" class="board"/>`;
  for (const pl of sheet.placements) {
    const part = pl.ref;
    const f = part.flat;
    const sel = selected === part.id ? ' sel' : '';
    s += `<g class="pp${sel}" data-part="${esc(part.id)}">`;
    s += `<rect x="${pl.x}" y="${Y(pl.y + pl.h)}" width="${pl.w}" height="${pl.h}" class="part" style="fill:${esc(sheet.mat.color)}"/>`;
    // Cantos
    const edge = (x1, y1, x2, y2) => `<line x1="${x1}" y1="${Y(y1)}" x2="${x2}" y2="${Y(y2)}" class="band"/>`;
    const corners = [[0, 0], [f.L, 0], [f.L, f.W], [0, f.W]].map(([x, y]) => toSheet(pl, f, x, y));
    if (f.edges.y0) s += edge(...corners[0], ...corners[1]);
    if (f.edges.x1) s += edge(...corners[1], ...corners[2]);
    if (f.edges.y1) s += edge(...corners[2], ...corners[3]);
    if (f.edges.x0) s += edge(...corners[3], ...corners[0]);
    for (const op of f.ops) {
      if (op.type === 'hole') {
        const [x, y] = toSheet(pl, f, op.x, op.y);
        s += `<circle cx="${x}" cy="${Y(y)}" r="${op.dia / 2}" class="${op.through ? 'hole through' : 'hole'}"/>`;
      } else {
        const [x1, y1] = toSheet(pl, f, op.x1, op.y1);
        const [x2, y2] = toSheet(pl, f, op.x2, op.y2);
        s += `<line x1="${x1}" y1="${Y(y1)}" x2="${x2}" y2="${Y(y2)}" class="groove" style="stroke-width:${op.width}"/>`;
      }
    }
    if (labels) {
      const fs = Math.max(14, Math.min(40, Math.min(pl.w, pl.h) / 5));
      const cx = pl.x + pl.w / 2;
      const cy = Y(pl.y + pl.h / 2);
      const rot = pl.h > pl.w * 1.4 ? ` transform="rotate(-90 ${cx} ${cy})"` : '';
      s += `<text x="${cx}" y="${cy}" font-size="${fs}" class="plabel"${rot}><tspan x="${cx}" dy="-0.2em">${esc(part.code)}</tspan><tspan x="${cx}" dy="1.15em" font-size="${fs * 0.7}">${mm(f.L)}×${mm(f.W)}</tspan></text>`;
    }
    s += '</g>';
  }
  s += '</svg>';
  return s;
}

/** Dibujo de una pieza sola (para etiquetas y detalle). */
export function partSvg(part, size = 220) {
  const f = part.flat;
  const k = size / Math.max(f.L, f.W);
  const w = f.L * k;
  const h = f.W * k;
  let s = `<svg viewBox="-6 -6 ${w + 12} ${h + 12}" width="${w + 12}" height="${h + 12}" xmlns="http://www.w3.org/2000/svg" class="partSvg">`;
  s += `<rect x="0" y="0" width="${w}" height="${h}" class="part"/>`;
  const Y = (y) => h - y * k;
  if (f.edges.y0) s += `<line x1="0" y1="${h}" x2="${w}" y2="${h}" class="band"/>`;
  if (f.edges.y1) s += `<line x1="0" y1="0" x2="${w}" y2="0" class="band"/>`;
  if (f.edges.x0) s += `<line x1="0" y1="0" x2="0" y2="${h}" class="band"/>`;
  if (f.edges.x1) s += `<line x1="${w}" y1="0" x2="${w}" y2="${h}" class="band"/>`;
  for (const op of f.ops) {
    if (op.type === 'hole') s += `<circle cx="${op.x * k}" cy="${Y(op.y)}" r="${Math.max(1.2, (op.dia / 2) * k)}" class="${op.through ? 'hole through' : 'hole'}"/>`;
    else s += `<line x1="${op.x1 * k}" y1="${Y(op.y1)}" x2="${op.x2 * k}" y2="${Y(op.y2)}" class="groove" style="stroke-width:${Math.max(1.5, op.width * k)}"/>`;
  }
  s += '</svg>';
  return s;
}

/** Confirmación dentro de la página (el visor bloquea confirm()). */
export function askConfirm(msg) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.className = 'askDlg';
    dlg.innerHTML = `<p>${esc(msg)}</p><div class="row btns"><button value="no">Cancelar</button><button value="si" class="primary">Aceptar</button></div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      dlg.close();
      dlg.remove();
      resolve(b.value === 'si');
    });
    dlg.addEventListener('cancel', () => {
      dlg.remove();
      resolve(false);
    });
    dlg.showModal();
  });
}

/** Aviso breve en la esquina (el visor bloquea alert()). */
export function notify(msg) {
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}
