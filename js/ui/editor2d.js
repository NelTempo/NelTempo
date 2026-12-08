// Editor 2D del alzado frontal: dibujar divisores y entrepaños, elegir celdas
// y ver los frentes. Trabaja en mm; el SVG invierte el eje Y.

const NS = 'http://www.w3.org/2000/svg';

function el(tag, attrs = {}, parent) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
}

const FRONT_COLORS = { doorL: '#3c6e9e', doorR: '#3c6e9e', doors2: '#3c6e9e', flapUp: '#7a5ea8', flapDown: '#7a5ea8', drawers: '#2f8a8a' };

export class Editor2D {
  constructor(svg, handlers) {
    this.svg = svg;
    this.h = handlers; // { onCellClick(id, additive), onPanelSelect(id), onSplit(cellId, dir, at), onPanelDrag(id, pos, done), onBackground() }
    this.tool = 'pick';
    this.drag = null;
    svg.addEventListener('pointermove', (e) => this.move(e));
    svg.addEventListener('pointerdown', (e) => this.down(e));
    svg.addEventListener('pointerup', (e) => this.up(e));
    svg.addEventListener('pointerleave', () => this.clearPreview());
  }

  toMM(e) {
    const pt = this.svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(this.svg.getScreenCTM().inverse());
    return { x: p.x, y: this.piece.H - p.y };
  }

  cellAt(x, y) {
    return this.layout.cells.find((c) => x >= c.x0 && x <= c.x1 && y >= c.y0 && y <= c.y1);
  }

  panelAt(x, y) {
    const tol = Math.max(6, this.mmPerPx * 6);
    return this.layout.panels.find((p) => (p.kind === 'divider' || p.kind === 'shelf')
      && x >= p.x0 - (p.orient === 'v' ? tol : 0) && x <= p.x1 + (p.orient === 'v' ? tol : 0)
      && y >= p.y0 - (p.orient === 'h' ? tol : 0) && y <= p.y1 + (p.orient === 'h' ? tol : 0));
  }

  render(piece, layout, built, sel) {
    this.piece = piece;
    this.layout = layout;
    this.sel = sel;
    const svg = this.svg;
    svg.innerHTML = '';
    const pad = Math.max(piece.W, piece.H) * 0.12;
    const vb = [-pad, -pad * 0.6, piece.W + pad * 1.6, piece.H + pad * 1.6];
    svg.setAttribute('viewBox', vb.join(' '));
    const rect = svg.getBoundingClientRect();
    this.mmPerPx = rect.width ? Math.max(vb[2] / rect.width, vb[3] / rect.height) : 2;
    const k = this.mmPerPx;
    const Y = (y) => piece.H - y;
    const t = layout.t;

    const gFloor = el('g', {}, svg);
    el('line', { x1: -pad, x2: piece.W + pad, y1: Y(piece.wallUnit ? -0 : 0), y2: Y(0), class: 'floor' }, gFloor);

    // Base: zócalo o patas
    if (!piece.wallUnit && piece.base > 0) {
      if (piece.kickboard) {
        el('rect', { x: t, y: Y(piece.base), width: piece.W - 2 * t, height: piece.base, class: 'kick' }, svg);
      } else {
        for (const x of [30, piece.W - 60]) el('rect', { x, y: Y(piece.base), width: 30, height: piece.base, class: 'leg' }, svg);
      }
    }

    // Celdas
    const gCells = el('g', {}, svg);
    for (const c of layout.cells) {
      const selected = sel.cells.includes(c.id);
      el('rect', { x: c.x0, y: Y(c.y1), width: c.w, height: c.h, class: `cell${selected ? ' sel' : ''}`, 'data-cell': c.id }, gCells);
    }

    // Repisas móviles y barras
    const gIn = el('g', {}, svg);
    for (const p of built.parts.filter((q) => q.kind === 'shelfAdj')) {
      el('rect', { x: p.box.x, y: Y(p.box.y + t), width: p.box.w, height: t, class: 'adj' }, gIn);
    }
    for (const e of built.extras.filter((q) => q.type === 'rail')) {
      el('line', { x1: e.x0 + 8, x2: e.x1 - 8, y1: Y(e.y), y2: Y(e.y), class: 'rail' }, gIn);
      el('circle', { cx: e.x0 + 8, cy: Y(e.y), r: 8, class: 'railEnd' }, gIn);
      el('circle', { cx: e.x1 - 8, cy: Y(e.y), r: 8, class: 'railEnd' }, gIn);
    }

    // Tableros del casco
    const gPanels = el('g', {}, svg);
    for (const p of layout.panels) {
      const selected = sel.panel === p.id;
      el('rect', {
        x: p.x0, y: Y(p.y1), width: p.x1 - p.x0, height: p.y1 - p.y0,
        class: `panel ${p.kind}${selected ? ' sel' : ''}`, 'data-panel': p.id,
      }, gPanels);
    }

    // Frentes
    const gFronts = el('g', {}, svg);
    piece.fronts.forEach((f, i) => {
      const r = f._rect;
      if (!r) return;
      const color = FRONT_COLORS[f.type] || '#3c6e9e';
      const fg = el('g', { class: 'front' }, gFronts);
      const x0 = r.x0;
      const x1 = r.x1;
      const y0 = Y(r.y1);
      const y1 = Y(r.y0);
      const w = x1 - x0;
      const h = y1 - y0;
      const sw = 1.6 * k;
      const box = (bx, bw) => el('rect', { x: bx, y: y0, width: bw, height: h, fill: color, 'fill-opacity': 0.28, stroke: color, 'stroke-width': sw }, fg);
      const apex = (pts) => el('polyline', { points: pts.map((p) => p.join(',')).join(' '), fill: 'none', stroke: '#9cc3e6', 'stroke-width': sw * 0.7 }, fg);
      if (f.type === 'doorL' || f.type === 'doorR') {
        box(x0, w);
        apex(f.type === 'doorL' ? [[x1, y0], [x0, y0 + h / 2], [x1, y1]] : [[x0, y0], [x1, y0 + h / 2], [x0, y1]]);
      } else if (f.type === 'doors2') {
        const xm = (x0 + x1) / 2;
        box(x0, xm - x0);
        box(xm, x1 - xm);
        apex([[xm, y0], [x0, y0 + h / 2], [xm, y1]]);
        apex([[xm, y0], [x1, y0 + h / 2], [xm, y1]]);
      } else if (f.type === 'flapUp' || f.type === 'flapDown') {
        box(x0, w);
        apex(f.type === 'flapUp' ? [[x0, y1], [x0 + w / 2, y0], [x1, y1]] : [[x0, y0], [x0 + w / 2, y1], [x1, y0]]);
      } else if (f.type === 'drawers') {
        const n = Math.max(1, f.drawers || 1);
        const fh = h / n;
        for (let j = 0; j < n; j++) {
          el('rect', { x: x0, y: y0 + j * fh, width: w, height: fh, fill: color, 'fill-opacity': 0.28, stroke: color, 'stroke-width': sw }, fg);
          el('line', { x1: x0 + w / 2 - Math.min(80, w / 5), x2: x0 + w / 2 + Math.min(80, w / 5), y1: y0 + j * fh + fh / 2, y2: y0 + j * fh + fh / 2, stroke: '#e8eef5', 'stroke-width': sw * 2.2, 'stroke-linecap': 'round' }, fg);
        }
      }
      // Número del frente
      const br = 11 * k;
      el('circle', { cx: x0 + br * 1.6, cy: y0 + br * 1.6, r: br, class: 'badge' }, fg);
      const tx = el('text', { x: x0 + br * 1.6, y: y0 + br * 1.6 + br * 0.42, class: 'badgeText', 'font-size': br * 1.2 }, fg);
      tx.textContent = i + 1;
    });

    // Perfiles gola (canales para meter los dedos)
    for (const e of built.extras.filter((q) => q.type === 'gola')) {
      el('rect', { x: e.x0, y: Y(e.y1), width: e.x1 - e.x0, height: e.y1 - e.y0, class: 'gola' }, gFronts);
    }

    // Medidas libres de cada celda
    const gTxt = el('g', { class: 'cellText' }, svg);
    const fs = 11 * k;
    const drawerCells = new Set(piece.fronts.filter((f) => f.type === 'drawers').flatMap((f) => f.cells));
    for (const c of layout.cells) {
      if (c.w < fs * 5 || c.h < fs * 2.5 || drawerCells.has(c.id)) continue;
      const tx = el('text', { x: (c.x0 + c.x1) / 2, y: Y((c.y0 + c.y1) / 2) + fs * 0.35, 'font-size': fs }, gTxt);
      tx.textContent = `${Math.round(c.w)} × ${Math.round(c.h)}`;
    }

    // Cotas generales
    const gDim = el('g', { class: 'dim' }, svg);
    const fsd = 12 * k;
    const dimH = (x1, x2, y, label) => {
      el('line', { x1, x2, y1: y, y2: y }, gDim);
      el('line', { x1, x2: x1, y1: y - fsd * 0.5, y2: y + fsd * 0.5 }, gDim);
      el('line', { x1: x2, x2, y1: y - fsd * 0.5, y2: y + fsd * 0.5 }, gDim);
      const tx = el('text', { x: (x1 + x2) / 2, y: y + fsd * 1.4, 'font-size': fsd }, gDim);
      tx.textContent = label;
    };
    const dimV = (y1, y2, x, label) => {
      el('line', { x1: x, x2: x, y1, y2 }, gDim);
      el('line', { x1: x - fsd * 0.5, x2: x + fsd * 0.5, y1, y2: y1 }, gDim);
      el('line', { x1: x - fsd * 0.5, x2: x + fsd * 0.5, y1: y2, y2 }, gDim);
      const tx = el('text', { x: x - fsd * 0.6, y: (y1 + y2) / 2, 'font-size': fsd, transform: `rotate(-90 ${x - fsd * 0.6} ${(y1 + y2) / 2})` }, gDim);
      tx.textContent = label;
    };
    dimH(0, piece.W, Y(0) + pad * 0.3, `${piece.W}`);
    dimV(Y(piece.H), Y(0), -pad * 0.45, `${piece.H}`);
    this.gPreview = el('g', { class: 'preview' }, svg);
    svg.classList.toggle('pen', this.tool !== 'pick');
  }

  clearPreview() {
    if (this.gPreview) this.gPreview.innerHTML = '';
  }

  showPreview(cell, dir, at) {
    this.clearPreview();
    const t = this.layout.t;
    const Y = (y) => this.piece.H - y;
    const k = this.mmPerPx;
    const g = this.gPreview;
    let label;
    if (dir === 'v') {
      const x = Math.min(Math.max(at, cell.x0 + 20 + t / 2), cell.x1 - 20 - t / 2);
      el('rect', { x: x - t / 2, y: Y(cell.y1), width: t, height: cell.h, class: 'pv' }, g);
      label = `Divisor ${Math.round(x - t / 2 - cell.x0)} mm`;
      const tx = el('text', { x, y: Y(cell.y1) - 8 * k, 'font-size': 13 * k, class: 'pvText' }, g);
      tx.textContent = label;
    } else {
      const y = Math.min(Math.max(at, cell.y0 + 20 + t / 2), cell.y1 - 20 - t / 2);
      el('rect', { x: cell.x0, y: Y(y + t / 2), width: cell.w, height: t, class: 'pv' }, g);
      label = `Estante ${Math.round(y - t / 2 - cell.y0)} mm`;
      const tx = el('text', { x: (cell.x0 + cell.x1) / 2, y: Y(y) - 10 * k, 'font-size': 13 * k, class: 'pvText' }, g);
      tx.textContent = label;
    }
    if (this.h.onHint) this.h.onHint(label);
  }

  move(e) {
    if (!this.piece) return;
    const p = this.toMM(e);
    if (this.drag) {
      const pn = this.drag;
      if (!pn.moved && Math.hypot(e.clientX - pn.cx, e.clientY - pn.cy) < 3) return;
      pn.moved = true;
      const v = pn.orient === 'v' ? p.x - this.drag.cellStart - this.layout.t / 2 : p.y - this.drag.cellStart - this.layout.t / 2;
      this.h.onPanelDrag(pn.id, Math.round(v), false);
      return;
    }
    if (this.tool === 'pick') {
      const pn = this.panelAt(p.x, p.y);
      this.svg.style.cursor = pn ? (pn.orient === 'v' ? 'ew-resize' : 'ns-resize') : 'pointer';
      return;
    }
    const cell = this.cellAt(p.x, p.y);
    if (!cell) return this.clearPreview();
    this.showPreview(cell, this.tool === 'penV' ? 'v' : 'h', this.tool === 'penV' ? p.x : p.y);
  }

  down(e) {
    if (!this.piece) return;
    const p = this.toMM(e);
    if (this.tool === 'pick') {
      const pn = this.panelAt(p.x, p.y);
      if (pn) {
        this.h.onPanelSelect(pn.id);
        // Inicio de la celda "a" de ese divisor para arrastrar con medida libre
        const cellStart = pn.orient === 'v'
          ? Math.max(...this.layout.panels.filter((q) => q.orient === 'v' && q.x1 <= pn.x0 + 0.01 && q.y0 <= pn.y0 + 0.01 && q.y1 >= pn.y1 - 0.01).map((q) => q.x1))
          : Math.max(...this.layout.panels.filter((q) => q.orient === 'h' && q.y1 <= pn.y0 + 0.01 && q.x0 <= pn.x0 + 0.01 && q.x1 >= pn.x1 - 0.01).map((q) => q.y1));
        this.drag = { ...pn, cellStart, moved: false, cx: e.clientX, cy: e.clientY };
        this.svg.setPointerCapture(e.pointerId);
        return;
      }
      const cell = this.cellAt(p.x, p.y);
      if (cell) this.h.onCellClick(cell.id, e.shiftKey || e.ctrlKey || e.metaKey);
      else this.h.onBackground();
      return;
    }
    const cell = this.cellAt(p.x, p.y);
    if (cell) this.h.onSplit(cell.id, this.tool === 'penV' ? 'v' : 'h', this.tool === 'penV' ? p.x : p.y);
  }

  up(e) {
    if (this.drag) {
      const p = this.toMM(e);
      const pn = this.drag;
      const v = pn.orient === 'v' ? p.x - pn.cellStart - this.layout.t / 2 : p.y - pn.cellStart - this.layout.t / 2;
      this.drag = null;
      if (pn.moved) this.h.onPanelDrag(pn.id, Math.round(v), true);
    }
  }
}
