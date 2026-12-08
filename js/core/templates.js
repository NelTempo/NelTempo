// Plantillas de inicio ("Empezar desde"): muebles típicos ya distribuidos.

import { leaf, newId } from './layout.js';

function basePiece(id, name, W, H, D, extra = {}) {
  return {
    id, name, W, H, D,
    posX: 0, posY: 0,
    wallUnit: false,
    base: 100,
    kickboard: true,
    backboard: true,
    carcassMat: 'mel18_roble',
    frontMat: 'mel18_crema',
    backMat: 'hdf3',
    shelfSupport: 'proyecto',
    handle: 'barra',
    gap: 3,
    nextId: 1,
    fronts: [],
    root: null,
    ...extra,
  };
}

function builder(piece) {
  const cell = (opts = {}) => ({ ...leaf(newId(piece)), ...opts });
  const split = (dir, pos, a, b) => ({ ...leaf(newId(piece)), split: dir, pos, a, b });
  let fid = 0;
  const front = (type, cells, drawers) => {
    piece.fronts.push({ id: `f${++fid}`, type, cells: cells.map((c) => c.id), drawers: drawers || 0 });
  };
  return { cell, split, front, v: (pos, a, b) => split('v', pos, a, b), h: (pos, a, b) => split('h', pos, a, b) };
}

export const TEMPLATES = [
  {
    id: 'ropero', name: 'Ropero de 2 cuerpos', desc: 'Puerta alta con barra, puerta superior, nicho y 2 cajones',
    make(id) {
      const p = basePiece(id, 'Ropero', 1400, 2100, 580);
      const b = builder(p);
      const hang = b.cell({ rail: true });
      const hat = b.cell();
      const drw = b.cell();
      const niche = b.cell();
      const upper = b.cell();
      p.root = b.v(682, b.h(1673, hang, hat), b.h(300, drw, b.h(1055, niche, upper)));
      b.front('doorL', [hang, hat]);
      b.front('doorR', [upper]);
      b.front('drawers', [drw], 2);
      return p;
    },
  },
  {
    id: 'despensa_gola', name: 'Columna alta sin jaladera', desc: 'Despensa de piso a techo con canal gola vertical',
    make(id) {
      const p = basePiece(id, 'Columna gola', 600, 2300, 600, {
        carcassMat: 'mel18_blanco', frontMat: 'mel18_crema', handle: 'gola',
        gola: { left: 'none', right: 'C', top: false, between: false },
      });
      const b = builder(p);
      const low = b.cell({ shelves: 2 });
      const up = b.cell({ shelves: 1 });
      p.root = b.h(1400, low, up);
      b.front('doorL', [low]);
      b.front('doorL', [up]);
      return p;
    },
  },
  {
    id: 'cajonera_gola', name: 'Cajonera sin jaladera', desc: '3 cajones con perfil gola arriba y entre cajones',
    make(id) {
      const p = basePiece(id, 'Cajonera gola', 600, 870, 560, {
        carcassMat: 'mel18_blanco', frontMat: 'mel18_gris', handle: 'gola',
        gola: { left: 'none', right: 'none', top: true, between: true },
      });
      const b = builder(p);
      const c = b.cell();
      p.root = c;
      b.front('drawers', [c], 3);
      return p;
    },
  },
  {
    id: 'cocina_base', name: 'Gabinete bajo de cocina', desc: 'Cajón superior y puerta con repisa',
    make(id) {
      const p = basePiece(id, 'Gabinete bajo', 600, 870, 560, { carcassMat: 'mel18_blanco', frontMat: 'mel18_gris' });
      const b = builder(p);
      const low = b.cell({ shelves: 1 });
      const top = b.cell();
      p.root = b.h(560, low, top);
      b.front('doorL', [low]);
      b.front('drawers', [top], 1);
      return p;
    },
  },
  {
    id: 'cocina_alta', name: 'Alacena de pared', desc: 'Mueble colgante con 2 puertas y 2 repisas',
    make(id) {
      const p = basePiece(id, 'Alacena', 800, 720, 330, { wallUnit: true, posY: 1450, base: 0, kickboard: false, carcassMat: 'mel18_blanco', frontMat: 'mel18_gris' });
      const b = builder(p);
      const c = b.cell({ shelves: 2 });
      p.root = c;
      b.front('doors2', [c]);
      return p;
    },
  },
  {
    id: 'cajonera', name: 'Cajonera', desc: '4 cajones sobre patas',
    make(id) {
      const p = basePiece(id, 'Cajonera', 500, 760, 500, { kickboard: false, base: 100 });
      const b = builder(p);
      const c = b.cell();
      p.root = c;
      b.front('drawers', [c], 4);
      return p;
    },
  },
  {
    id: 'librero', name: 'Librero con puertas', desc: 'Repisas abiertas arriba y puertas abajo',
    make(id) {
      const p = basePiece(id, 'Librero', 800, 1900, 320, { base: 60 });
      const b = builder(p);
      const low = b.cell({ shelves: 1 });
      const up = b.cell({ shelves: 3 });
      p.root = b.h(700, low, up);
      b.front('doors2', [low]);
      return p;
    },
  },
  {
    id: 'recibidor', name: 'Mueble de recibidor', desc: 'Cajón arriba, puertas y nicho para zapatos',
    make(id) {
      const p = basePiece(id, 'Recibidor', 1000, 950, 380);
      const b = builder(p);
      const shoes = b.cell({ shelves: 1 });
      const doors = b.cell({ shelves: 1 });
      const drawer = b.cell();
      p.root = b.h(220, shoes, b.h(400, doors, drawer));
      b.front('doors2', [doors]);
      b.front('drawers', [drawer], 1);
      return p;
    },
  },
  {
    id: 'tv', name: 'Mueble de TV', desc: 'Dos abatibles y hueco central',
    make(id) {
      const p = basePiece(id, 'Mueble TV', 1600, 480, 420, { base: 120, kickboard: false });
      const b = builder(p);
      const l = b.cell();
      const m = b.cell({ shelves: 0 });
      const r = b.cell();
      p.root = b.v(500, l, b.v(510, m, r));
      b.front('flapDown', [l]);
      b.front('flapDown', [r]);
      return p;
    },
  },
  {
    id: 'vacio', name: 'Caja vacía', desc: 'Empieza a dibujar desde cero',
    make(id) {
      const p = basePiece(id, 'Mueble', 800, 1800, 400);
      p.root = leaf(newId(p));
      return p;
    },
  },
];

export function makePiece(templateId, id) {
  const t = TEMPLATES.find((x) => x.id === templateId) || TEMPLATES[0];
  return t.make(id);
}
