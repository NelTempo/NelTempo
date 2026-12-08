// Optimización de corte: acomoda piezas rectangulares en tableros con el
// algoritmo MaxRects (mejor ajuste por lado corto), respetando la veta.

function fits(fr, w, h) {
  return w <= fr.w + 1e-6 && h <= fr.h + 1e-6;
}

class Bin {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.free = [{ x: 0, y: 0, w, h }];
    this.used = [];
  }

  findBest(w, h, canRotate) {
    let best = null;
    const tryOne = (rw, rh, rotated) => {
      for (const fr of this.free) {
        if (!fits(fr, rw, rh)) continue;
        const shortSide = Math.min(fr.w - rw, fr.h - rh);
        const longSide = Math.max(fr.w - rw, fr.h - rh);
        if (!best || shortSide < best.s || (shortSide === best.s && longSide < best.l)) {
          best = { x: fr.x, y: fr.y, w: rw, h: rh, rotated, s: shortSide, l: longSide };
        }
      }
    };
    tryOne(w, h, false);
    if (canRotate) tryOne(h, w, true);
    return best;
  }

  place(r) {
    const out = [];
    for (const fr of this.free) {
      if (r.x >= fr.x + fr.w || r.x + r.w <= fr.x || r.y >= fr.y + fr.h || r.y + r.h <= fr.y) {
        out.push(fr);
        continue;
      }
      if (r.x > fr.x) out.push({ x: fr.x, y: fr.y, w: r.x - fr.x, h: fr.h });
      if (r.x + r.w < fr.x + fr.w) out.push({ x: r.x + r.w, y: fr.y, w: fr.x + fr.w - r.x - r.w, h: fr.h });
      if (r.y > fr.y) out.push({ x: fr.x, y: fr.y, w: fr.w, h: r.y - fr.y });
      if (r.y + r.h < fr.y + fr.h) out.push({ x: fr.x, y: r.y + r.h, w: fr.w, h: fr.y + fr.h - r.y - r.h });
    }
    // Quitar rectángulos libres contenidos en otros
    this.free = out.filter((a, i) => !out.some((b, j) => j !== i
      && a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h
      && (j < i || a.x !== b.x || a.y !== b.y || a.w !== b.w || a.h !== b.h)));
    this.used.push(r);
  }
}

/**
 * items: [{ ref, L, W }] (L = largo en dirección de la veta)
 * sheet: { L, W } tamaño del tablero; la veta corre a lo largo de L (eje X)
 * opts: { trim, spacing, grain (bool), allowRotate }
 * Devuelve { sheets:[{ placements:[{ref,x,y,w,h,rotated}] , usedArea }], unplaced:[] }
 */
export function nest(items, sheet, opts) {
  const { trim = 10, spacing = 12, grain = false, allowRotate = true } = opts || {};
  const binW = sheet.L - 2 * trim + spacing;
  const binH = sheet.W - 2 * trim + spacing;
  const canRotate = allowRotate && !grain;
  const sorted = [...items].sort((a, b) => Math.max(b.L, b.W) - Math.max(a.L, a.W) || b.L * b.W - a.L * a.W);
  const bins = [];
  const unplaced = [];
  for (const it of sorted) {
    const w = it.L + spacing;
    const h = it.W + spacing;
    let chosen = null;
    for (const bin of bins) {
      const b = bin.findBest(w, h, canRotate);
      if (b) {
        chosen = { bin, b };
        break;
      }
    }
    if (!chosen) {
      const bin = new Bin(binW, binH);
      const b = bin.findBest(w, h, canRotate);
      if (!b) {
        unplaced.push(it);
        continue;
      }
      bins.push(bin);
      chosen = { bin, b };
    }
    chosen.bin.place(chosen.b);
    chosen.bin.used[chosen.bin.used.length - 1].ref = it.ref;
  }
  const sheets = bins.map((bin) => {
    const placements = bin.used.map((u) => ({
      ref: u.ref,
      x: u.x + trim,
      y: u.y + trim,
      w: u.w - spacing,
      h: u.h - spacing,
      rotated: u.rotated,
    }));
    const usedArea = placements.reduce((s, p) => s + p.w * p.h, 0);
    return { placements, usedArea, yield: usedArea / (sheet.L * sheet.W) };
  });
  return { sheets, unplaced };
}

/** Transforma un punto local de la pieza (x a lo largo de L, y a lo largo de W) a coordenadas del tablero. */
export function toSheet(pl, flat, x, y) {
  if (!pl.rotated) return [pl.x + x, pl.y + y];
  // Giro de 90° antihorario: (x, y) -> (W - y, x)
  return [pl.x + (flat.W - y), pl.y + x];
}
