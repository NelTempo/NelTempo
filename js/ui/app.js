// Aplicación principal: estado, pestañas y paneles.

import { newProject, addPiece, computeProject, normalizeProject } from '../core/project.js';
import { TEMPLATES, makePiece } from '../core/templates.js';
import { computeLayout, splitCell, removeSplit, setSplitPos, findNode, groupRect, leaf, newId } from '../core/layout.js';
import { generateSheetGcode, parseToolpath } from '../core/gcode.js';
import { sheetToDxf, allSheetsToDxf } from '../core/dxf.js';
import { computeQuote } from '../core/quote.js';
import { assemblySteps } from '../core/assembly.js';
import { GOLA_DEFAULTS } from '../core/build.js';
import { bandingLength } from '../core/geometry.js';
import { Editor2D } from './editor2d.js';
import { Viewer } from './viewer3d.js';
import { esc, download, makeZip, money, mm, sheetSvg, partSvg, askConfirm, notify } from './util.js';

const STORE = 'neltempo-muebles-proyecto';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const FRONT_TYPES = [
  { id: 'none', label: 'Sin frente', icon: '▢' },
  { id: 'doorL', label: 'Puerta bisagra izq.', icon: '◧' },
  { id: 'doorR', label: 'Puerta bisagra der.', icon: '◨' },
  { id: 'doors2', label: 'Dos puertas', icon: '◫' },
  { id: 'flapUp', label: 'Abatible hacia arriba', icon: '⬒' },
  { id: 'flapDown', label: 'Abatible hacia abajo', icon: '⬓' },
  { id: 'drawers', label: 'Cajones', icon: '☰' },
];

const state = {
  project: null,
  result: null,
  cur: null,
  sel: { cells: [], panel: null },
  tool: 'pick',
  tab: 'design',
  undo: [],
  redo: [],
  open: false,
  exploded: 0,
  pickedPart: null,
  cncSheet: 0,
  cncProg: 0,
};

let editor;
let preview;
let roomViewer;
let lastFit = '';

// ---------------------------------------------------------------- estado

function load() {
  try {
    const raw = localStorage.getItem(STORE);
    if (raw) return normalizeProject(JSON.parse(raw));
  } catch (e) {
    console.warn('No se pudo leer el proyecto guardado', e);
  }
  return newProject();
}

function save() {
  try {
    localStorage.setItem(STORE, JSON.stringify(state.project, (k, v) => (k.startsWith('_') ? undefined : v)));
  } catch (e) {
    console.warn('No se pudo guardar', e);
  }
}

const snapshot = () => JSON.stringify(state.project, (k, v) => (k.startsWith('_') ? undefined : v));

/** Aplica un cambio con deshacer. */
function commit(fn) {
  state.undo.push(snapshot());
  if (state.undo.length > 80) state.undo.shift();
  state.redo = [];
  fn();
  refresh();
}

function undo() {
  if (!state.undo.length) return;
  state.redo.push(snapshot());
  state.project = JSON.parse(state.undo.pop());
  fixCur();
  refresh();
}

function redo() {
  if (!state.redo.length) return;
  state.undo.push(snapshot());
  state.project = JSON.parse(state.redo.pop());
  fixCur();
  refresh();
}

function fixCur() {
  if (!state.project.pieces.find((p) => p.id === state.cur)) state.cur = state.project.pieces[0]?.id || null;
  state.sel = { cells: [], panel: null };
}

const curPiece = () => state.project.pieces.find((p) => p.id === state.cur);
const curEntry = () => state.result.pieces.find((e) => e.piece.id === state.cur);
const matsById = () => Object.fromEntries(state.project.materials.map((m) => [m.id, m]));

function refresh() {
  state.result = computeProject(state.project);
  // Limpia selección inválida
  const entry = curEntry();
  if (entry) {
    const ids = entry.built.layout.cells.map((c) => c.id);
    state.sel.cells = state.sel.cells.filter((c) => ids.includes(c));
    if (state.sel.panel && !entry.built.layout.panels.find((p) => p.id === state.sel.panel)) state.sel.panel = null;
  }
  save();
  renderHeader();
  renderTab();
}

// ---------------------------------------------------------------- cabecera y pestañas

function renderHeader() {
  $('#projName').value = state.project.name;
  $('#btnUndo').disabled = !state.undo.length;
  $('#btnRedo').disabled = !state.redo.length;
  const n = state.result.parts.length;
  const sheets = state.result.groups.reduce((s, g) => s + g.sheets.length, 0);
  $('#summary').textContent = `${state.project.pieces.length} mueble(s) · ${n} piezas · ${sheets} tablero(s)`;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
}

function showTab(tab) {
  state.tab = tab;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${tab}`));
  renderHeader();
  renderTab();
}

function renderTab() {
  const fn = {
    design: renderDesign, room: renderRoom, parts: renderParts, sheets: renderSheets,
    cnc: renderCnc, quote: renderQuote, build: renderBuild, settings: renderSettings,
  }[state.tab];
  fn();
}

// ---------------------------------------------------------------- DISEÑO

function renderDesign() {
  const piece = curPiece();
  renderPieceBar();
  $$('#toolbar [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === state.tool));
  const entry = curEntry();
  if (!piece || !entry) {
    $('#editor').innerHTML = '';
    $('#sidePanels').innerHTML = '<p class="muted">Agrega un mueble para empezar.</p>';
    return;
  }
  editor.tool = state.tool;
  editor.render(piece, entry.built.layout, entry.built, state.sel);
  const key = `${piece.id}|${piece.W}|${piece.H}|${piece.D}`;
  preview.setScene([{ piece: { ...piece, posX: 0, posY: 0 }, built: entry.built }], state.result.mats, { exploded: state.exploded, fit: key !== lastFit });
  preview.setOpen(state.open);
  lastFit = key;
  renderSide(piece, entry);
}

function renderPieceBar() {
  const bar = $('#pieceBar');
  bar.innerHTML = state.project.pieces.map((p) => `
    <button class="chip ${p.id === state.cur ? 'active' : ''}" data-piece="${esc(p.id)}">${esc(p.name)} <small>${p.W}×${p.H}×${p.D}</small></button>`).join('')
    + '<button class="chip add" id="btnAddPiece">+ Mueble</button>';
}

function cellInfo(entry) {
  const cells = entry.built.layout.cells.filter((c) => state.sel.cells.includes(c.id));
  return { cells, rect: groupRect(entry.built.layout, state.sel.cells) };
}

function renderSide(piece, entry) {
  const mats = state.project.materials;
  const matOpts = (sel, filter = () => true) => mats.filter(filter).map((m) => `<option value="${esc(m.id)}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
  const { cells, rect } = cellInfo(entry);
  let html = '';

  if (cells.length) {
    const front = piece.fronts.find((f) => state.sel.cells.every((c) => f.cells.includes(c)) && f.cells.length === state.sel.cells.length);
    const curType = front ? front.type : 'none';
    const node = cells.length === 1 ? cells[0].node : null;
    html += `<section class="card">
      <h3>Celdas elegidas <span class="muted">(${cells.length})</span></h3>
      ${rect ? `<div class="kv"><label>Ancho libre</label><b>${mm(rect.w)} mm</b><label>Alto libre</label><b>${mm(rect.h)} mm</b></div>` : '<p class="warn">Las celdas no forman un rectángulo: no se les puede poner un frente común.</p>'}
      <div class="frontGrid">${FRONT_TYPES.map((t) => `<button class="ft ${curType === t.id ? 'active' : ''}" data-front="${t.id}" ${!rect && t.id !== 'none' ? 'disabled' : ''}><span>${t.icon}</span>${t.label}</button>`).join('')}</div>
      ${curType === 'drawers' ? `<div class="row"><label>Número de cajones</label><input type="number" min="1" max="8" id="drawerCount" value="${front.drawers}"></div>` : ''}
      <div class="row"><label><input type="checkbox" id="railChk" ${cells.every((c) => c.node.rail) ? 'checked' : ''}> Barra de colgar</label></div>
      ${node ? `<div class="row"><label>Repisas móviles</label><input type="number" min="0" max="10" id="shelfCount" value="${node.shelves}"></div>` : ''}
      ${node ? `<div class="row split"><label>Dividir en partes iguales</label>
        <span><button data-eq="v2">2 col.</button><button data-eq="v3">3 col.</button><button data-eq="h2">2 filas</button><button data-eq="h3">3 filas</button><button data-eq="h4">4 filas</button></span></div>` : ''}
    </section>`;
  } else if (state.sel.panel) {
    const hit = findNode(piece.root, state.sel.panel);
    const pn = entry.built.layout.panels.find((p) => p.id === state.sel.panel);
    if (hit && pn) {
      const isV = hit.node.split === 'v';
      html += `<section class="card">
        <h3>${isV ? 'Divisor vertical' : 'Entrepaño fijo'}</h3>
        <div class="row"><label>${isV ? 'Ancho libre a la izquierda' : 'Alto libre abajo'}</label><input type="number" id="panelPos" value="${Math.round(hit.node.pos)}"> mm</div>
        <p class="muted">Arrastra el tablero en el dibujo o escribe la medida.</p>
        <button class="danger" id="delPanel">Eliminar ${isV ? 'divisor' : 'entrepaño'}</button>
      </section>`;
    }
  } else {
    html += `<section class="card hint"><h3>¿Cómo dibujar?</h3>
      <ol><li><b>Divisor</b> o <b>Estante</b> (barra izquierda): haz clic dentro de una celda para dividirla. Verás la medida libre antes de hacer clic.</li>
      <li><b>Elegir</b>: toca celdas (Shift/Ctrl para varias) y asígnales puerta, cajones, abatible o barra.</li>
      <li>Arrastra divisores y estantes para ajustar medidas.</li></ol></section>`;
  }

  html += `<section class="card">
    <h3>Mueble completo</h3>
    <div class="grid2">
      <label>Nombre<input id="p_name" value="${esc(piece.name)}"></label>
      <label>Ancho (mm)<input type="number" id="p_W" value="${piece.W}"></label>
      <label>Alto (mm)<input type="number" id="p_H" value="${piece.H}"></label>
      <label>Fondo (mm)<input type="number" id="p_D" value="${piece.D}"></label>
    </div>
    <div class="row"><label><input type="checkbox" id="p_wall" ${piece.wallUnit ? 'checked' : ''}> Mueble colgante (va en la pared)</label></div>
    ${piece.wallUnit ? `<div class="row"><label>Altura desde el piso</label><input type="number" id="p_posY" value="${piece.posY}"> mm</div>`
    : `<div class="row"><label>Base (patas/zócalo)</label><input type="number" id="p_base" value="${piece.base}"> mm</div>
       <div class="row"><label><input type="radio" name="p_kick" value="1" ${piece.kickboard ? 'checked' : ''}> Zócalo</label><label><input type="radio" name="p_kick" value="0" ${!piece.kickboard ? 'checked' : ''}> Patas niveladoras</label></div>`}
    <div class="row"><label><input type="checkbox" id="p_back" ${piece.backboard ? 'checked' : ''}> Fondo ranurado</label></div>
    <div class="grid1">
      <label>Casco<select id="p_cm">${matOpts(piece.carcassMat, (m) => m.T >= 12)}</select></label>
      <label>Frentes<select id="p_fm">${matOpts(piece.frontMat, (m) => m.T >= 12)}</select></label>
      <label>Fondo y bases de cajón<select id="p_bm">${matOpts(piece.backMat, (m) => m.T < 12)}</select></label>
      <label>Soportes de repisa<select id="p_ss">
        <option value="proyecto" ${piece.shelfSupport !== 'sistema32' ? 'selected' : ''}>Sólo en la posición del proyecto</option>
        <option value="sistema32" ${piece.shelfSupport === 'sistema32' ? 'selected' : ''}>Fila completa sistema 32</option></select></label>
      <label>Jaladeras<select id="p_h">
        <option value="barra" ${piece.handle === 'barra' || !piece.handle ? 'selected' : ''}>Barra de ${state.project.construction.handleSpacing} mm (taladrada)</option>
        <option value="gola" ${piece.handle === 'gola' ? 'selected' : ''}>Sin jaladera: perfil gola</option>
        <option value="ninguno" ${piece.handle === 'ninguno' ? 'selected' : ''}>Sin jaladera: push / tirador de canto</option></select></label>
    </div>
    ${piece.handle === 'gola' ? golaPanel(piece) : ''}
    <div class="row"><label>Holgura entre frentes</label><input type="number" step="0.5" id="p_gap" value="${piece.gap}"> mm</div>
    <div class="row btns"><button id="dupPiece">Duplicar</button><button class="danger" id="delPiece">Eliminar mueble</button></div>
  </section>`;

  const warns = state.result.warnings.filter((w) => w.startsWith(`${piece.name}:`) || w.startsWith(`${piece.name} /`));
  if (warns.length) html += `<section class="card"><h3>Avisos</h3><ul class="warnList">${warns.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></section>`;
  const nParts = entry.built.parts.length;
  $('#previewInfo').textContent = `${nParts} piezas · ${piece.fronts.length} frente(s)`;
  $('#sidePanels').innerHTML = html;
  bindSide(piece);
}

function golaPanel(piece) {
  const g = { ...GOLA_DEFAULTS, ...(piece.gola || {}) };
  const opt = (v) => [['none', 'Ninguno'], ['L', 'Sencillo (L)'], ['C', 'Doble (C), compartido']].map(([k, l]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${l}</option>`).join('');
  return `<div class="golaBox">
    <h4>Perfil gola</h4>
    <div class="grid2">
      <label>Canal vertical izq.<select data-gola="left">${opt(g.left)}</select></label>
      <label>Canal vertical der.<select data-gola="right">${opt(g.right)}</select></label>
      <label>Ancho canal sencillo<input type="number" data-golan="widthL" value="${g.widthL}"></label>
      <label>Ancho canal doble<input type="number" data-golan="widthC" value="${g.widthC}"></label>
    </div>
    <div class="row"><label><input type="checkbox" data-golac="top" ${g.top ? 'checked' : ''}> Canal horizontal arriba</label></div>
    <div class="row"><label><input type="checkbox" data-golac="between" ${g.between ? 'checked' : ''}> Canales entre cajones</label></div>
    <div class="grid2">
      <label>Alto canal horizontal<input type="number" data-golan="hHeight" value="${g.hHeight}"></label>
      <label>Profundidad perfil<input type="number" data-golan="depth" value="${g.depth}"></label>
    </div>
    <p class="muted small">Doble (C): pon dos columnas juntas; las puertas de ambas abren desde el mismo canal.</p>
  </div>`;
}

function setFront(piece, type, drawers) {
  const sel = state.sel.cells;
  piece.fronts = piece.fronts.filter((f) => !f.cells.some((c) => sel.includes(c)));
  if (type !== 'none') {
    const prevDr = drawers || 2;
    piece.fronts.push({ id: `f${Date.now().toString(36)}`, type, cells: [...sel], drawers: type === 'drawers' ? prevDr : 0 });
  }
}

function equalSplit(piece, cellId, dir, n) {
  const entry = curEntry();
  const cell = entry.built.layout.cells.find((c) => c.id === cellId);
  if (!cell) return;
  const t = entry.built.layout.t;
  const size = dir === 'v' ? cell.w : cell.h;
  const part = (size - (n - 1) * t) / n;
  let node = cell.node;
  const rail = node.rail;
  for (let i = 0; i < n - 1; i++) {
    const a = leaf(newId(piece));
    const b = leaf(newId(piece));
    node.split = dir;
    node.pos = Math.round(part);
    node.a = a;
    node.b = b;
    node.rail = false;
    node.shelves = 0;
    if (dir === 'v') a.rail = rail;
    node = b;
  }
  node.rail = rail; // la última celda (derecha o superior) conserva la barra
  piece.fronts = piece.fronts.filter((f) => !f.cells.includes(cellId));
  state.sel.cells = [];
}

function bindSide(piece) {
  const on = (id, ev, fn) => {
    const e = $(id);
    if (e) e.addEventListener(ev, fn);
  };
  $$('#sidePanels [data-front]').forEach((b) => b.addEventListener('click', () => {
    const type = b.dataset.front;
    commit(() => setFront(piece, type));
  }));
  on('#drawerCount', 'change', (e) => commit(() => {
    const f = piece.fronts.find((x) => state.sel.cells.every((c) => x.cells.includes(c)));
    if (f) f.drawers = Math.max(1, Math.min(8, +e.target.value || 1));
  }));
  on('#railChk', 'change', (e) => commit(() => {
    const entry = curEntry();
    for (const c of entry.built.layout.cells.filter((q) => state.sel.cells.includes(q.id))) findNode(piece.root, c.id).node.rail = e.target.checked;
  }));
  on('#shelfCount', 'change', (e) => commit(() => {
    findNode(piece.root, state.sel.cells[0]).node.shelves = Math.max(0, Math.min(10, +e.target.value || 0));
  }));
  $$('#sidePanels [data-eq]').forEach((b) => b.addEventListener('click', () => {
    const dir = b.dataset.eq[0];
    const n = +b.dataset.eq.slice(1);
    commit(() => equalSplit(piece, state.sel.cells[0], dir, n));
  }));
  on('#panelPos', 'change', (e) => commit(() => setSplitPos(piece, state.sel.panel, +e.target.value)));
  on('#delPanel', 'click', () => commit(() => {
    removeSplit(piece, state.sel.panel);
    state.sel.panel = null;
  }));
  const num = (id, key, min, max) => on(id, 'change', (e) => commit(() => {
    piece[key] = Math.min(max, Math.max(min, Math.round(+e.target.value || 0)));
  }));
  on('#p_name', 'change', (e) => commit(() => { piece.name = e.target.value || 'Mueble'; }));
  num('#p_W', 'W', 150, 3000);
  num('#p_H', 'H', 150, 2800);
  num('#p_D', 'D', 150, 900);
  num('#p_posY', 'posY', 0, 2600);
  num('#p_base', 'base', 0, 300);
  num('#p_gap', 'gap', 0, 10);
  on('#p_wall', 'change', (e) => commit(() => {
    piece.wallUnit = e.target.checked;
    if (piece.wallUnit && !piece.posY) piece.posY = 1450;
  }));
  $$('#sidePanels [name=p_kick]').forEach((r) => r.addEventListener('change', () => commit(() => { piece.kickboard = r.value === '1'; })));
  on('#p_back', 'change', (e) => commit(() => { piece.backboard = e.target.checked; }));
  on('#p_cm', 'change', (e) => commit(() => { piece.carcassMat = e.target.value; }));
  on('#p_fm', 'change', (e) => commit(() => { piece.frontMat = e.target.value; }));
  on('#p_bm', 'change', (e) => commit(() => { piece.backMat = e.target.value; }));
  on('#p_ss', 'change', (e) => commit(() => { piece.shelfSupport = e.target.value; }));
  on('#p_h', 'change', (e) => commit(() => {
    piece.handle = e.target.value;
    if (piece.handle === 'gola' && !piece.gola) piece.gola = { ...GOLA_DEFAULTS, right: 'L' };
  }));
  const golaSet = (k, v) => commit(() => { piece.gola = { ...GOLA_DEFAULTS, ...(piece.gola || {}), [k]: v }; });
  $$('#sidePanels [data-gola]').forEach((i) => i.addEventListener('change', () => golaSet(i.dataset.gola, i.value)));
  $$('#sidePanels [data-golan]').forEach((i) => i.addEventListener('change', () => golaSet(i.dataset.golan, Math.max(0, +i.value || 0))));
  $$('#sidePanels [data-golac]').forEach((i) => i.addEventListener('change', () => golaSet(i.dataset.golac, i.checked)));
  on('#dupPiece', 'click', () => commit(() => {
    const copy = JSON.parse(JSON.stringify(piece, (k, v) => (k.startsWith('_') ? undefined : v)));
    copy.id = `M${state.project.nextPiece++}`;
    copy.name = `${piece.name} (copia)`;
    copy.posX = piece.posX + piece.W;
    state.project.pieces.push(copy);
    state.cur = copy.id;
  }));
  on('#delPiece', 'click', async () => {
    if (!(await askConfirm(`¿Eliminar "${piece.name}"?`))) return;
    commit(() => {
      state.project.pieces = state.project.pieces.filter((p) => p !== piece);
      fixCur();
    });
  });
}

function openTemplates(mode) {
  const dlg = $('#tplDialog');
  $('#tplTitle').textContent = mode === 'replace' ? 'Empezar desde una plantilla (reemplaza el mueble actual)' : 'Agregar un mueble';
  $('#tplList').innerHTML = TEMPLATES.map((t) => `<button class="tpl" data-tpl="${t.id}"><b>${esc(t.name)}</b><span>${esc(t.desc)}</span></button>`).join('');
  $$('#tplList [data-tpl]').forEach((b) => b.addEventListener('click', () => {
    dlg.close();
    commit(() => {
      if (mode === 'replace' && curPiece()) {
        const old = curPiece();
        const p = makePiece(b.dataset.tpl, old.id);
        p.posX = old.posX;
        if (p.wallUnit === old.wallUnit) p.posY = old.posY || p.posY;
        state.project.pieces[state.project.pieces.indexOf(old)] = p;
      } else {
        const p = addPiece(state.project, b.dataset.tpl);
        state.cur = p.id;
      }
      state.sel = { cells: [], panel: null };
    });
  }));
  dlg.showModal();
}

// ---------------------------------------------------------------- HABITACIÓN 3D

function renderRoom() {
  if (!roomViewer) {
    roomViewer = new Viewer($('#roomView'), { room: true });
    roomViewer.onPick = (part) => {
      $('#roomPick').innerHTML = part ? `<b>${esc(part.code)}</b> ${esc(part.pieceName)} · ${esc(part.name)}<br><button id="editFromRoom">Editar «${esc(part.pieceName)}»</button>` : '';
      const btn = $('#editFromRoom');
      if (btn) btn.addEventListener('click', () => {
        state.cur = part.pieceId;
        state.sel = { cells: [], panel: null };
        showTab('design');
      });
    };
  }
  const r = state.project.room;
  const maxX = state.project.pieces.reduce((m, p) => Math.max(m, p.posX + p.W), 0);
  roomViewer.setScene(state.result.pieces, state.result.mats, {
    exploded: state.exploded, room: { ...r, width: Math.max(r.width, maxX + 500) }, fit: !roomViewer._fitted,
  });
  roomViewer._fitted = true;
  roomViewer.setOpen(state.open);
  $('#roomList').innerHTML = state.project.pieces.map((p) => `
    <div class="roomRow"><b>${esc(p.name)}</b>
      <label>X <input type="number" data-rx="${esc(p.id)}" value="${p.posX}"></label>
      ${p.wallUnit ? `<label>Altura <input type="number" data-ry="${esc(p.id)}" value="${p.posY}"></label>` : ''}
    </div>`).join('');
  $$('#roomList [data-rx]').forEach((i) => i.addEventListener('change', () => commit(() => { state.project.pieces.find((p) => p.id === i.dataset.rx).posX = +i.value || 0; })));
  $$('#roomList [data-ry]').forEach((i) => i.addEventListener('change', () => commit(() => { state.project.pieces.find((p) => p.id === i.dataset.ry).posY = +i.value || 0; })));
  $('#roomOpen').checked = state.open;
}

// ---------------------------------------------------------------- DESPIECE

const edgeMark = (f) => {
  const l = (f.edges.y0 ? 1 : 0) + (f.edges.y1 ? 1 : 0);
  const w = (f.edges.x0 ? 1 : 0) + (f.edges.x1 ? 1 : 0);
  return `${'━'.repeat(l)}${l && w ? ' ' : ''}${'┃'.repeat(w)}` || '—';
};

function renderParts() {
  const r = state.result;
  let html = `<div class="toolbarRow"><button id="csvBtn">Exportar CSV</button><button id="printParts">Imprimir / PDF</button>
    <span class="muted">Largo = sentido de la veta. Canto: ━ en largo, ┃ en ancho.</span></div>`;
  for (const g of r.groups) {
    html += `<h3>${esc(g.mat.name)} <span class="muted">${g.parts.length} piezas · ${(g.areaMM2 / 1e6).toFixed(2)} m² · canto ${(g.bandMM / 1000).toFixed(1)} m · ${g.sheets.length} tablero(s)</span></h3>
    <table class="tbl"><thead><tr><th>Código</th><th>Mueble</th><th>Pieza</th><th>Largo</th><th>Ancho</th><th>Esp.</th><th>Canto</th><th>Veta</th><th>Tablero</th><th>Mecanizados</th></tr></thead><tbody>
    ${g.parts.map((p) => `<tr data-part="${esc(p.id)}"><td><b>${esc(p.code)}</b></td><td>${esc(p.pieceName)}</td><td>${esc(p.name)}</td><td>${mm(p.flat.L)}</td><td>${mm(p.flat.W)}</td><td>${p.flat.T}</td><td class="edges">${edgeMark(p.flat)}</td><td>${g.mat.grain ? '↔' : '—'}</td><td>${p.sheetNo ?? '—'}</td><td>${p.flat.ops.filter((o) => o.type === 'hole').length} tal. · ${p.flat.ops.filter((o) => o.type === 'groove').length} ran.</td></tr>`).join('')}
    </tbody></table>`;
  }
  if (r.warnings.length) html += `<h3>Avisos</h3><ul class="warnList">${r.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;
  $('#view-parts').innerHTML = html;
  $('#csvBtn').addEventListener('click', exportCsv);
  $('#printParts').addEventListener('click', () => printDoc('Despiece', $('#view-parts').innerHTML));
}

function cutListCsv() {
  const rows = [['Codigo', 'Mueble', 'Pieza', 'Material', 'Largo', 'Ancho', 'Espesor', 'Canto L1', 'Canto L2', 'Canto A1', 'Canto A2', 'Veta', 'Tablero', 'Canto mm']];
  for (const p of state.result.parts) {
    const m = state.result.mats[p.mat];
    rows.push([p.code, p.pieceName, p.name, m.name, p.flat.L, p.flat.W, p.flat.T, +p.flat.edges.y0, +p.flat.edges.y1, +p.flat.edges.x0, +p.flat.edges.x1, m.grain ? 'si' : 'no', p.sheetNo ?? '', bandingLength(p.flat)]);
  }
  return rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
}

function exportCsv() {
  download(`${state.project.name}_despiece.csv`, '﻿' + cutListCsv(), 'text/csv');
}

// ---------------------------------------------------------------- TABLEROS

function renderSheets() {
  const r = state.result;
  let html = '<div class="toolbarRow"><button id="printSheets">Imprimir / PDF</button><span class="muted">Toca una pieza para ver su detalle.</span></div><div id="partDetail"></div>';
  for (const g of r.groups) {
    const used = g.sheets.reduce((s, x) => s + x.usedArea, 0);
    const total = g.sheets.length * g.mat.sheetL * g.mat.sheetW;
    html += `<h3>${esc(g.mat.name)} <span class="muted">${g.sheets.length} tablero(s) ${g.mat.sheetL}×${g.mat.sheetW} · aprovechamiento ${total ? ((used / total) * 100).toFixed(0) : 0}% ${g.mat.grain ? '· con veta (sin girar)' : ''}</span></h3><div class="sheetGrid">`;
    for (const s of g.sheets) {
      html += `<figure class="sheetFig"><figcaption>Tablero ${s.no} · ${s.placements.length} piezas · ${(s.yield * 100).toFixed(0)}%</figcaption>${sheetSvg(s, { selected: state.pickedPart })}</figure>`;
    }
    html += '</div>';
  }
  $('#view-sheets').innerHTML = html;
  $('#printSheets').addEventListener('click', () => printDoc('Tableros', $('#view-sheets').innerHTML));
  $$('#view-sheets [data-part]').forEach((g) => g.addEventListener('click', () => {
    state.pickedPart = g.dataset.part;
    renderSheets();
    showPartDetail(g.dataset.part);
  }));
  if (state.pickedPart) showPartDetail(state.pickedPart);
}

function showPartDetail(id) {
  const p = state.result.parts.find((q) => q.id === id);
  const box = $('#partDetail');
  if (!p || !box) return;
  const holes = p.flat.ops.filter((o) => o.type === 'hole');
  const grooves = p.flat.ops.filter((o) => o.type === 'groove');
  box.innerHTML = `<div class="card detail">${partSvg(p, 260)}<div>
    <h3>${esc(p.code)} · ${esc(p.name)}</h3>
    <p>${esc(p.pieceName)} · ${esc(state.result.mats[p.mat].name)}</p>
    <p><b>${mm(p.flat.L)} × ${mm(p.flat.W)} × ${p.flat.T} mm</b> · Tablero ${p.sheetNo ?? '—'}${p.placement?.rotated ? ' (girada)' : ''}</p>
    <p>${holes.length} taladros (${[...new Set(holes.map((h) => `Ø${h.dia}${h.through ? ' pasante' : ` × ${h.depth}`}`))].join(', ') || '—'}) · ${grooves.length} ranuras</p>
    <p class="muted">Vista de la cara que queda hacia arriba en la CNC.</p></div></div>`;
}

// ---------------------------------------------------------------- CNC

function allSheets() {
  return state.result.groups.flatMap((g) => g.sheets);
}

function renderCnc() {
  const m = state.project.machine;
  const sheets = allSheets();
  if (state.cncSheet >= sheets.length) state.cncSheet = 0;
  const sheet = sheets[state.cncSheet];
  let gen = null;
  if (sheet) gen = generateSheetGcode(sheet, state.project);
  if (gen && state.cncProg >= gen.programs.length) state.cncProg = 0;
  const prog = gen?.programs[state.cncProg];
  const totalMin = sheets.reduce((s, sh) => s + generateSheetGcode(sh, state.project).programs.reduce((a, p) => a + p.time, 0), 0);

  const sel = (id, val, opts) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(val) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  $('#view-cnc').innerHTML = `
  <div class="cncLayout">
    <aside class="card">
      <h3>Máquina</h3>
      <div class="grid1">
        <label>Controlador${sel('m_post', m.post, [['grbl', 'GRBL (la mayoría de CNC de hobby)'], ['generic', 'Genérico (Mach3/LinuxCNC/UCCNC)']])}</label>
        <label>Cambio de herramienta${sel('m_tc', m.toolChange, [['split', 'Un archivo por herramienta'], ['manual', 'Un archivo con pausa M0'], ['atc', 'Automático (M6)']])}</label>
        <label>Cero Z${sel('m_z', m.zZero, [['top', 'Cara superior del tablero'], ['bed', 'Cama de sacrificio']])}</label>
      </div>
      <div class="grid2">
        <label>Z seguro<input type="number" data-m="safeZ" value="${m.safeZ}"></label>
        <label>Sobrecorte<input type="number" step="0.1" data-m="overcut" value="${m.overcut}"></label>
        <label>Margen tablero<input type="number" data-m="sheetTrim" value="${m.sheetTrim}"></label>
        <label>Separación piezas<input type="number" data-m="partSpacing" value="${m.partSpacing}"></label>
        <label>Alto puente<input type="number" step="0.5" data-m="tabHeight" value="${m.tabHeight}"></label>
        <label>Largo puente<input type="number" data-m="tabLength" value="${m.tabLength}"></label>
      </div>
      <div class="row"><label><input type="checkbox" data-mc="tabs" ${m.tabs ? 'checked' : ''}> Puentes de sujeción</label></div>
      <div class="row"><label><input type="checkbox" data-mc="rampEntry" ${m.rampEntry ? 'checked' : ''}> Entrada en rampa</label></div>
      <div class="row"><label><input type="checkbox" data-mc="climb" ${m.climb ? 'checked' : ''}> Fresado en concordancia (trepado)</label></div>
      <div class="row"><label><input type="checkbox" data-mc="allowRotate" ${m.allowRotate ? 'checked' : ''}> Girar piezas sin veta</label></div>
      <h3>Herramientas</h3>
      ${state.project.tools.map((t, i) => `<div class="toolCard">
        <div class="toolHead"><b>T${t.number}</b> ${esc(t.name)}<button class="x" data-tdel="${i}" title="Quitar">✕</button></div>
        <div class="grid4 tight">
          <label>Núm.<input type="number" data-t="${i}" data-k="number" value="${t.number}"></label>
          <label>Tipo<select data-t="${i}" data-k="type"><option value="endmill" ${t.type === 'endmill' ? 'selected' : ''}>Fresa</option><option value="drill" ${t.type === 'drill' ? 'selected' : ''}>Broca</option></select></label>
          <label>Ø mm<input type="number" step="0.1" data-t="${i}" data-k="dia" value="${t.dia}"></label>
          <label>RPM<input type="number" data-t="${i}" data-k="rpm" value="${t.rpm}"></label>
          <label>Avance<input type="number" data-t="${i}" data-k="feed" value="${t.feed}"></label>
          <label>Bajada<input type="number" data-t="${i}" data-k="plunge" value="${t.plunge}"></label>
          <label>Paso Z<input type="number" step="0.5" data-t="${i}" data-k="stepdown" value="${t.stepdown}"></label>
        </div></div>`).join('')}
      <button id="addTool">+ Herramienta</button>
      <p class="muted">Taladros con broca del mismo diámetro; los mayores (cazoletas Ø35) se hacen con la fresa en hélice. Las ranuras y contornos usan la fresa.</p>
    </aside>
    <section>
      <div class="toolbarRow">
        <button class="primary" id="zipAll">Descargar todo (.zip)</button>
        <button id="dxfAll">DXF de todos los tableros</button>
        <span class="muted">Tiempo total estimado de CNC: <b>${(totalMin / 60).toFixed(1)} h</b></span>
      </div>
      <div class="sheetTabs">${sheets.map((s, i) => `<button class="${i === state.cncSheet ? 'active' : ''}" data-cs="${i}">T${s.no} · ${esc(s.mat.name)}</button>`).join('')}</div>
      ${sheet ? `
      <div class="toolbarRow">
        ${gen.programs.map((p, i) => `<button class="${i === state.cncProg ? 'active' : ''}" data-cp="${i}">${esc(p.name)} <small>${p.time.toFixed(1)} min</small></button>`).join('')}
      </div>
      <div class="toolbarRow">
        <button id="dlProg">⬇ G-code de este programa</button><button id="dlSheetDxf">⬇ DXF de este tablero</button>
        <span class="muted">${prog.tools.map((t) => `T${t.number} ${esc(t.name)}`).join(', ')}</span>
      </div>
      ${gen.warnings.length ? `<ul class="warnList">${gen.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
      <div class="cncPreview"><canvas id="pathCanvas"></canvas></div>
      <p class="muted legend"><span class="lg cut"></span> corte <span class="lg rapid"></span> movimiento rápido · Cero X0 Y0 en la esquina inferior izquierda del tablero</p>
      <details><summary>Ver G-code (${prog.gcode.split('\n').length} líneas)</summary><pre class="gcode">${esc(prog.gcode.slice(0, 60000))}${prog.gcode.length > 60000 ? '\n…' : ''}</pre></details>` : '<p>No hay piezas.</p>'}
    </section>
  </div>`;

  const view = $('#view-cnc');
  $$('[data-cs]', view).forEach((b) => b.addEventListener('click', () => { state.cncSheet = +b.dataset.cs; state.cncProg = 0; renderCnc(); }));
  $$('[data-cp]', view).forEach((b) => b.addEventListener('click', () => { state.cncProg = +b.dataset.cp; renderCnc(); }));
  $('#m_post').addEventListener('change', (e) => commit(() => { m.post = e.target.value; }));
  $('#m_tc').addEventListener('change', (e) => commit(() => { m.toolChange = e.target.value; }));
  $('#m_z').addEventListener('change', (e) => commit(() => { m.zZero = e.target.value; }));
  $$('[data-m]', view).forEach((i) => i.addEventListener('change', () => commit(() => { m[i.dataset.m] = +i.value; })));
  $$('[data-mc]', view).forEach((i) => i.addEventListener('change', () => commit(() => { m[i.dataset.mc] = i.checked; })));
  $$('[data-t]', view).forEach((i) => i.addEventListener('change', () => commit(() => {
    const t = state.project.tools[+i.dataset.t];
    const k = i.dataset.k;
    t[k] = k === 'type' ? i.value : +i.value;
    if (k === 'dia' || k === 'type') t.name = `${t.type === 'drill' ? 'Broca' : 'Fresa recta'} ${t.dia} mm`;
  })));
  $$('[data-tdel]', view).forEach((b) => b.addEventListener('click', () => commit(() => { state.project.tools.splice(+b.dataset.tdel, 1); })));
  $('#addTool').addEventListener('click', () => commit(() => {
    const n = Math.max(0, ...state.project.tools.map((t) => t.number)) + 1;
    state.project.tools.push({ id: `T${Date.now().toString(36)}`, number: n, name: 'Broca 8 mm', type: 'drill', dia: 8, rpm: 12000, feed: 1000, plunge: 800, stepdown: 6 });
  }));
  $('#zipAll').addEventListener('click', downloadZip);
  $('#dxfAll').addEventListener('click', () => download(`${state.project.name}_tableros.dxf`, allSheetsToDxf(sheets), 'application/dxf'));
  if (sheet) {
    $('#dlProg').addEventListener('click', () => download(prog.name, prog.gcode));
    $('#dlSheetDxf').addEventListener('click', () => download(prog.name.replace(/(_\d+_T\d+)?\.nc$/, '.dxf'), sheetToDxf(sheet), 'application/dxf'));
    drawToolpath($('#pathCanvas'), sheet, prog);
  }
}

function drawToolpath(canvas, sheet, prog) {
  const L = sheet.mat.sheetL;
  const W = sheet.mat.sheetW;
  const wrap = canvas.parentElement;
  const cw = wrap.clientWidth || 800;
  const k = (cw - 20) / L;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = cw * dpr;
  canvas.height = (W * k + 20) * dpr;
  canvas.style.width = `${cw}px`;
  canvas.style.height = `${W * k + 20}px`;
  const g = canvas.getContext('2d');
  g.scale(dpr, dpr);
  const X = (x) => 10 + x * k;
  const Y = (y) => 10 + (W - y) * k;
  g.fillStyle = '#efe6d8';
  g.fillRect(X(0), Y(W), L * k, W * k);
  for (const pl of sheet.placements) {
    g.fillStyle = 'rgba(170,140,100,0.35)';
    g.fillRect(X(pl.x), Y(pl.y + pl.h), pl.w * k, pl.h * k);
  }
  const segs = parseToolpath(prog.gcode);
  const zTop = state.project.machine.zZero === 'bed' ? sheet.mat.T : 0;
  for (const s of segs) {
    if (s.rapid) {
      g.strokeStyle = 'rgba(220,60,60,0.35)';
      g.setLineDash([4, 4]);
      g.lineWidth = 0.6;
    } else {
      const depth = Math.min(1, Math.max(0, (zTop - Math.min(s.a.z, s.b.z)) / sheet.mat.T));
      g.strokeStyle = `rgba(${Math.round(40 + 20 * (1 - depth))},${Math.round(90 + 60 * (1 - depth))},${Math.round(200 - 40 * depth)},0.9)`;
      g.setLineDash([]);
      g.lineWidth = 1;
    }
    if (s.a.x === s.b.x && s.a.y === s.b.y) {
      // Taladro: bajada vertical -> se dibuja como punto
      if (!s.rapid && s.b.z < s.a.z) {
        g.fillStyle = g.strokeStyle;
        g.beginPath();
        g.arc(X(s.b.x), Y(s.b.y), Math.max(1.5, 2.5 * k), 0, Math.PI * 2);
        g.fill();
      }
      continue;
    }
    g.beginPath();
    g.moveTo(X(s.a.x), Y(s.a.y));
    g.lineTo(X(s.b.x), Y(s.b.y));
    g.stroke();
  }
  g.setLineDash([]);
}

function downloadZip() {
  const files = [];
  for (const s of allSheets()) {
    const gen = generateSheetGcode(s, state.project);
    for (const p of gen.programs) files.push({ name: `gcode/${p.name}`, data: p.gcode });
    files.push({ name: `dxf/T${String(s.no).padStart(2, '0')}_${s.mat.name.replace(/[^\w]+/g, '_')}.dxf`, data: sheetToDxf(s) });
  }
  files.push({ name: 'despiece.csv', data: '﻿' + cutListCsv() });
  files.push({ name: 'proyecto.json', data: snapshot() });
  files.push({ name: 'LEEME.txt', data: readme() });
  download(`${state.project.name.replace(/[^\w]+/g, '_')}_CNC.zip`, makeZip(files));
}

function readme() {
  const m = state.project.machine;
  return [
    `Proyecto: ${state.project.name}`,
    '',
    'ORIGEN: X0 Y0 = esquina inferior izquierda del tablero (vista desde arriba).',
    `Z0 = ${m.zZero === 'bed' ? 'cama de sacrificio' : 'cara superior del tablero'}.`,
    `Unidades: mm. Controlador: ${m.post}. Cambio de herramienta: ${m.toolChange}.`,
    '',
    'ORDEN POR TABLERO: primero brocas, luego la fresa (cazoletas, ranuras y al final los contornos).',
    'Los contornos dejan puentes de sujeción: córtalos con un cúter y lija.',
    '',
    'Capas DXF: CORTE_PASANTE, TALADRO_D{diámetro}_P{profundidad|PASANTE}, RANURA_A{ancho}_P{profundidad}, TABLERO, TEXTO.',
    '',
    'Revisa SIEMPRE la simulación en tu software de control antes de cortar.',
  ].join('\r\n');
}

// ---------------------------------------------------------------- PRESUPUESTO

function renderQuote() {
  const q = computeQuote(state.result, state.project);
  const cur = state.project.prices.currency;
  const cats = [...new Set(q.lines.map((l) => l.cat))];
  $('#view-quote').innerHTML = `
  <div class="toolbarRow"><label>Cliente <input id="client" value="${esc(state.project.client)}"></label><button id="printQuote">Imprimir / PDF</button></div>
  <div class="card quote" id="quoteDoc">
    <h2>Presupuesto · ${esc(state.project.name)}</h2>
    ${state.project.client ? `<p>Cliente: <b>${esc(state.project.client)}</b></p>` : ''}
    <p class="muted">${new Date().toLocaleDateString('es-MX')} · ${state.project.pieces.map((p) => `${esc(p.name)} (${p.W}×${p.H}×${p.D})`).join(', ')}</p>
    <table class="tbl"><thead><tr><th>Concepto</th><th class="r">Cant.</th><th>Unidad</th><th class="r">Precio</th><th class="r">Importe</th></tr></thead><tbody>
    ${cats.map((c) => `<tr class="cat"><td colspan="5">${esc(c)}</td></tr>${q.lines.filter((l) => l.cat === c).map((l) => `<tr><td>${esc(l.name)}</td><td class="r">${l.qty}</td><td>${l.unit}</td><td class="r">${money(l.price, cur)}</td><td class="r">${money(l.total, cur)}</td></tr>`).join('')}`).join('')}
    </tbody><tfoot>
      <tr><td colspan="4">Costo directo</td><td class="r">${money(q.cost, cur)}</td></tr>
      <tr><td colspan="4">Utilidad (${state.project.prices.margin}%)</td><td class="r">${money(q.margin, cur)}</td></tr>
      <tr><td colspan="4">Subtotal</td><td class="r">${money(q.subtotal, cur)}</td></tr>
      <tr><td colspan="4">IVA (${state.project.prices.tax}%)</td><td class="r">${money(q.tax, cur)}</td></tr>
      <tr class="total"><td colspan="4">TOTAL</td><td class="r">${money(q.total, cur)}</td></tr>
    </tfoot></table>
    <p class="muted">Precios editables en Ajustes. CNC ${q.cncHours.toFixed(1)} h · armado ${q.asmHours.toFixed(1)} h.</p>
  </div>`;
  $('#client').addEventListener('change', (e) => commit(() => { state.project.client = e.target.value; }));
  $('#printQuote').addEventListener('click', () => printDoc('Presupuesto', $('#quoteDoc').outerHTML));
}

// ---------------------------------------------------------------- MONTAJE Y ETIQUETAS

function renderBuild() {
  const r = state.result;
  let html = `<div class="toolbarRow"><button class="primary" id="printLabels">Imprimir etiquetas (${r.parts.length})</button><button id="printBuild">Imprimir instrucciones</button></div><div id="buildDoc">`;
  html += `<h2>Herrajes del proyecto</h2><table class="tbl"><thead><tr><th>Herraje</th><th class="r">Cantidad</th></tr></thead><tbody>${r.hardware.map((h) => `<tr><td>${esc(h.label)}</td><td class="r">${h.qty}</td></tr>`).join('')}</tbody></table>`;
  for (const entry of r.pieces) {
    const steps = assemblySteps(entry, state.project);
    html += `<h2>${esc(entry.piece.name)} <span class="muted">${entry.piece.W}×${entry.piece.H}×${entry.piece.D}</span></h2><ol class="steps">${steps.map((s) => `<li><b>${esc(s.title)}.</b> ${esc(s.text)}${s.items ? `<ul>${s.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ol>`;
  }
  html += '</div>';
  $('#view-build').innerHTML = html;
  $('#printBuild').addEventListener('click', () => printDoc('Instrucciones de armado', $('#buildDoc').innerHTML));
  $('#printLabels').addEventListener('click', printLabels);
}

function printLabels() {
  const html = `<div class="labels">${state.result.parts.map((p) => `
    <div class="label">
      <div class="lh"><b>${esc(p.code)}</b><span>T${p.sheetNo ?? '-'}</span></div>
      <div class="ln">${esc(p.name)}</div>
      <div class="lm">${esc(p.pieceName)} · ${esc(state.project.name)}</div>
      <div class="lb">${partSvg(p, 90)}<div><b>${mm(p.flat.L)} × ${mm(p.flat.W)}</b><br>${p.flat.T} mm · ${esc(state.result.mats[p.mat].name)}<br>Canto: ${edgeMark(p.flat)}</div></div>
    </div>`).join('')}</div>`;
  printDoc('Etiquetas', html, true);
}

function printDoc(title, body, labels = false) {
  const w = window.open('', '_blank');
  if (!w) {
    notify('No se pudo abrir la ventana de impresión. Abre la app desde tu computadora para imprimir.');
    return;
  }
  const css = [...document.styleSheets].map((s) => {
    try {
      return [...s.cssRules].map((r) => r.cssText).join('\n');
    } catch {
      return '';
    }
  }).join('\n');
  w.document.write(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${esc(title)} · ${esc(state.project.name)}</title><style>${css}</style></head>
    <body class="print ${labels ? 'printLabels' : ''}"><header class="printHead"><b>NelTempo Muebles</b> · ${esc(state.project.name)} · ${esc(title)}</header>${body}
    <script>setTimeout(() => print(), 300);<\/script></body></html>`);
  w.document.close();
}

// ---------------------------------------------------------------- AJUSTES

function renderSettings() {
  const p = state.project;
  const pr = p.prices;
  const c = p.construction;
  $('#view-settings').innerHTML = `
  <section class="card"><h3>Materiales</h3>
    <table class="tbl small"><thead><tr><th>Nombre</th><th>Espesor</th><th>Largo tablero</th><th>Ancho tablero</th><th>Precio tablero</th><th>Canto $/m</th><th>Veta</th><th>Color</th><th></th></tr></thead><tbody>
    ${p.materials.map((m, i) => `<tr>
      <td><input data-mat="${i}" data-k="name" value="${esc(m.name)}"></td>
      <td><input type="number" step="0.5" data-mat="${i}" data-k="T" value="${m.T}"></td>
      <td><input type="number" data-mat="${i}" data-k="sheetL" value="${m.sheetL}"></td>
      <td><input type="number" data-mat="${i}" data-k="sheetW" value="${m.sheetW}"></td>
      <td><input type="number" data-mat="${i}" data-k="price" value="${m.price}"></td>
      <td><input type="number" step="0.5" data-mat="${i}" data-k="bandPrice" value="${m.bandPrice}"></td>
      <td><input type="checkbox" data-mat="${i}" data-k="grain" ${m.grain ? 'checked' : ''}></td>
      <td><input type="color" data-mat="${i}" data-k="color" value="${m.color}"></td>
      <td><button class="x" data-matdel="${i}">✕</button></td></tr>`).join('')}
    </tbody></table><button id="addMat">+ Material</button>
  </section>
  <section class="card"><h3>Precios</h3>
    <div class="grid4">
      <label>Moneda<input id="pr_cur" value="${esc(pr.currency)}"></label>
      <label>Hora CNC<input type="number" data-pr="machineRate" value="${pr.machineRate}"></label>
      <label>Hora armado<input type="number" data-pr="laborRate" value="${pr.laborRate}"></label>
      <label>Utilidad %<input type="number" data-pr="margin" value="${pr.margin}"></label>
      <label>IVA %<input type="number" data-pr="tax" value="${pr.tax}"></label>
      <label>Desperdicio canto %<input type="number" data-pr="waste" value="${pr.waste}"></label>
    </div>
    <h4>Herrajes</h4>
    <div class="grid4">${Object.entries(pr.hardware).map(([k, v]) => `<label>${esc(k)}<input type="number" step="0.5" data-hw="${esc(k)}" value="${v}"></label>`).join('')}</div>
  </section>
  <section class="card"><h3>Construcción</h3>
    <div class="grid4">
      ${[['gap', 'Holgura frentes'], ['grooveOffset', 'Ranura fondo: distancia al canto'], ['grooveDepth', 'Ranura fondo: profundidad'], ['joinDia', 'Ø taladro confirmat'], ['cupDia', 'Ø cazoleta bisagra'], ['cupDepth', 'Prof. cazoleta'], ['cupOffset', 'Cazoleta: centro al canto'], ['plateSetback', 'Base bisagra: al frente'], ['pinDia', 'Ø soporte repisa'], ['pinDepth', 'Prof. soporte repisa'], ['slideClear', 'Holgura corredera/lado'], ['kickSetback', 'Retranqueo zócalo'], ['handleSpacing', 'Jaladera entre centros'], ['shelfSetback', 'Retranqueo repisas']]
    .map(([k, l]) => `<label>${l}<input type="number" step="0.5" data-cn="${k}" value="${c[k]}"></label>`).join('')}
    </div>
    <label>Largos de corredera disponibles (mm)<input id="cn_slides" value="${c.slides.join(', ')}"></label>
  </section>
  <section class="card"><h3>Habitación</h3><div class="grid4">
    <label>Ancho pared<input type="number" data-room="width" value="${p.room.width}"></label>
    <label>Alto<input type="number" data-room="height" value="${p.room.height}"></label>
    <label>Fondo<input type="number" data-room="depth" value="${p.room.depth}"></label></div>
  </section>
  <section class="card"><h3>Datos</h3><button class="danger" id="resetAll">Restablecer proyecto de ejemplo</button></section>`;
  const v = $('#view-settings');
  $$('[data-mat]', v).forEach((i) => i.addEventListener('change', () => commit(() => {
    const m = p.materials[+i.dataset.mat];
    const k = i.dataset.k;
    m[k] = i.type === 'checkbox' ? i.checked : (i.type === 'number' ? +i.value : i.value);
  })));
  $$('[data-matdel]', v).forEach((b) => b.addEventListener('click', () => {
    const m = p.materials[+b.dataset.matdel];
    if (p.pieces.some((q) => [q.carcassMat, q.frontMat, q.backMat].includes(m.id))) return notify('Ese material está en uso.');
    commit(() => p.materials.splice(+b.dataset.matdel, 1));
  }));
  $('#addMat').addEventListener('click', () => commit(() => p.materials.push({ id: `mat${Date.now().toString(36)}`, name: 'Material nuevo', T: 18, sheetL: 2440, sheetW: 1830, price: 1000, grain: false, color: '#d9d2c5', bandPrice: 6 })));
  $('#pr_cur').addEventListener('change', (e) => commit(() => { pr.currency = e.target.value; }));
  $$('[data-pr]', v).forEach((i) => i.addEventListener('change', () => commit(() => { pr[i.dataset.pr] = +i.value; })));
  $$('[data-hw]', v).forEach((i) => i.addEventListener('change', () => commit(() => { pr.hardware[i.dataset.hw] = +i.value; })));
  $$('[data-cn]', v).forEach((i) => i.addEventListener('change', () => commit(() => { c[i.dataset.cn] = +i.value; })));
  $('#cn_slides').addEventListener('change', (e) => commit(() => {
    const list = e.target.value.split(/[,\s]+/).map(Number).filter((n) => n > 0).sort((a, b) => a - b);
    if (list.length) c.slides = list;
  }));
  $$('[data-room]', v).forEach((i) => i.addEventListener('change', () => commit(() => { p.room[i.dataset.room] = +i.value; })));
  $('#resetAll').addEventListener('click', async () => {
    if (!(await askConfirm('Se perderá el proyecto actual. ¿Continuar?'))) return;
    commit(() => {
      state.project = newProject();
      fixCur();
    });
  });
}

// ---------------------------------------------------------------- arranque

function init() {
  state.project = load();
  state.cur = state.project.pieces[0]?.id || null;

  editor = new Editor2D($('#editor'), {
    onCellClick(id, additive) {
      state.sel.panel = null;
      if (additive) state.sel.cells = state.sel.cells.includes(id) ? state.sel.cells.filter((c) => c !== id) : [...state.sel.cells, id];
      else state.sel.cells = state.sel.cells.length === 1 && state.sel.cells[0] === id ? [] : [id];
      renderDesign();
    },
    onPanelSelect(id) {
      state.sel = { cells: [], panel: id };
      renderDesign();
    },
    onBackground() {
      state.sel = { cells: [], panel: null };
      renderDesign();
    },
    onSplit(cellId, dir, at) {
      commit(() => {
        const piece = curPiece();
        splitCell(piece, curEntry().built.layout, cellId, dir, at);
      });
    },
    onPanelDrag(id, pos, done) {
      const piece = curPiece();
      if (!done) {
        if (!this._dragSnap) this._dragSnap = snapshot();
        setSplitPos(piece, id, pos);
        state.result = computeProject(state.project);
        const entry = curEntry();
        editor.render(piece, entry.built.layout, entry.built, state.sel);
        return;
      }
      const before = this._dragSnap || snapshot();
      this._dragSnap = null;
      state.undo.push(before);
      state.redo = [];
      setSplitPos(piece, id, pos);
      refresh();
    },
    onHint(text) {
      $('#hint').textContent = text;
    },
  });

  preview = new Viewer($('#preview'));
  preview.onPick = (part) => {
    $('#previewInfo').textContent = part ? `${part.code} · ${part.name} · ${mm(part.flat?.L ?? 0)}×${mm(part.flat?.W ?? 0)}` : '';
  };

  $$('.tabs button').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $$('#toolbar [data-tool]').forEach((b) => b.addEventListener('click', () => {
    state.tool = b.dataset.tool;
    state.sel = { cells: [], panel: null };
    $('#hint').textContent = { penV: 'Clic en una celda para poner un divisor vertical', penH: 'Clic en una celda para poner un estante fijo', pick: 'Toca celdas para asignarles frentes' }[state.tool];
    renderDesign();
  }));
  $('#btnTemplates').addEventListener('click', () => openTemplates('replace'));
  $('#btnClear').addEventListener('click', async () => {
    const piece = curPiece();
    if (!piece || !(await askConfirm('¿Borrar la distribución interior de este mueble?'))) return;
    commit(() => {
      piece.root = leaf(newId(piece));
      piece.fronts = [];
      state.sel = { cells: [], panel: null };
    });
  });
  $('#pieceBar').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.id === 'btnAddPiece') return openTemplates('add');
    state.cur = b.dataset.piece;
    state.sel = { cells: [], panel: null };
    renderDesign();
  });
  $('#tplClose').addEventListener('click', () => $('#tplDialog').close());
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#projName').addEventListener('change', (e) => commit(() => { state.project.name = e.target.value || 'Proyecto'; }));
  $('#btnNew').addEventListener('click', async () => {
    if (!(await askConfirm('¿Empezar un proyecto nuevo? (Guarda antes el actual si lo necesitas)'))) return;
    commit(() => {
      state.project = newProject();
      fixCur();
    });
  });
  $('#btnSave').addEventListener('click', () => download(`${state.project.name.replace(/[^\w]+/g, '_')}.neltempo.json`, snapshot(), 'application/json'));
  $('#btnOpen').addEventListener('click', () => $('#fileOpen').click());
  $('#fileOpen').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    try {
      const p = normalizeProject(JSON.parse(await f.text()));
      commit(() => {
        state.project = p;
        fixCur();
      });
    } catch (err) {
      notify(`No se pudo abrir el archivo: ${err.message}`);
    }
    e.target.value = '';
  });
  const toggleOpen = (v) => {
    state.open = v;
    preview.setOpen(v);
    roomViewer?.setOpen(v);
    $('#btnOpenFronts').classList.toggle('active', v);
  };
  $('#btnOpenFronts').addEventListener('click', () => toggleOpen(!state.open));
  $('#btnExplode').addEventListener('click', () => {
    state.exploded = state.exploded ? 0 : 0.35;
    $('#btnExplode').classList.toggle('active', !!state.exploded);
    renderDesign();
  });
  $('#roomOpen').addEventListener('change', (e) => toggleOpen(e.target.checked));
  $('#roomExplode').addEventListener('input', (e) => {
    state.exploded = +e.target.value;
    renderRoom();
  });
  $('#roomShot').addEventListener('click', () => download(`${state.project.name}_3d.png`, dataUrlBlob(roomViewer.snapshot())));
  $('#roomFit').addEventListener('click', () => {
    roomViewer._fitted = false;
    renderRoom();
  });
  $('#btnMake').addEventListener('click', () => showTab('room'));

  window.addEventListener('keydown', (e) => {
    if (e.target.matches('input, select, textarea')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
    } else if (state.tab === 'design') {
      const map = { v: 'penV', h: 'penH', s: 'pick', escape: 'pick' };
      const k = e.key.toLowerCase();
      if (map[k]) {
        state.tool = map[k];
        if (k === 'escape') state.sel = { cells: [], panel: null };
        renderDesign();
      } else if ((k === 'delete' || k === 'backspace') && state.sel.panel) {
        commit(() => {
          removeSplit(curPiece(), state.sel.panel);
          state.sel.panel = null;
        });
      }
    }
  });
  window.addEventListener('resize', () => {
    if (state.tab === 'design') renderDesign();
  });

  refresh();
  showTab('design');
}

function dataUrlBlob(url) {
  const [head, b64] = url.split(',');
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: head.match(/:(.*?);/)[1] });
}

init();
