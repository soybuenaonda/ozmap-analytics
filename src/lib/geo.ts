import type { BBox, LngLat } from '../types';

/** Normaliza encabezados / textos: quita BOM, comillas, acentos, espacios extra y pasa a minúsculas. */
export function normKey(s: unknown): string {
  return String(s ?? '')
    .replace(/^\ufeff/, '')
    .replace(/^["']+|["']+$/g, '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/** Convierte un valor (número o texto, con punto o coma decimal) a número. Devuelve NaN si no es válido. */
export function parseCoord(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  if (v == null) return NaN;
  let s = String(v).trim();
  if (!s) return NaN;
  if (s.includes(',') && !s.includes('.')) s = s.replace(',', '.');
  s = s.replace(/[^\d.+\-eE]/g, '');
  if (!s) return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/**
 * Valida un par lat/lng. Rechaza NaN, (0,0) y fuera de rango.
 * Si detecta lat/lng invertidos (|lat|>90 y |lng|<=90) los corrige.
 */
export function validLatLng(lat: number, lng: number): [number, number] | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lat, lng];
  if (Math.abs(lng) <= 90 && Math.abs(lat) <= 180) return [lng, lat];
  return null;
}

/**
 * Parsea la columna "Polígono" de OZMap: "lat,lng;lat,lng;..."
 * (soporta varias partes separadas por "|"). Devuelve anillos cerrados en [lng,lat].
 */
export function parsePolygon(str: unknown): { rings: LngLat[][]; bad: number } {
  const rings: LngLat[][] = [];
  let bad = 0;
  const raw = String(str ?? '').trim();
  if (!raw) return { rings, bad };
  for (const part of raw.split('|')) {
    const ring: LngLat[] = [];
    for (const pair of part.split(';')) {
      const t = pair.trim();
      if (!t) continue;
      const bits = t.split(',');
      if (bits.length !== 2) {
        bad++;
        continue;
      }
      const ll = validLatLng(parseCoord(bits[0]), parseCoord(bits[1]));
      if (!ll) {
        bad++;
        continue;
      }
      const p: LngLat = [ll[1], ll[0]];
      const last = ring[ring.length - 1];
      if (last && last[0] === p[0] && last[1] === p[1]) continue;
      ring.push(p);
    }
    if (ring.length > 1) {
      const f = ring[0];
      const l = ring[ring.length - 1];
      if (f[0] === l[0] && f[1] === l[1]) ring.pop();
    }
    if (ring.length >= 3) {
      ring.push([ring[0][0], ring[0][1]]);
      rings.push(ring);
    } else if (ring.length > 0) {
      bad += ring.length;
    }
  }
  return { rings, bad };
}

/** Point-in-polygon (ray casting, regla par-impar). Soporta multipolígonos y huecos. */
export function pointInRings(x: number, y: number, rings: LngLat[][]): boolean {
  let inside = false;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export function ringsBBox(rings: LngLat[][]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rings)
    for (const [x, y] of ring) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  return [minX, minY, maxX, maxY];
}

/** Área aproximada (grados²) para ordenar polígonos (los pequeños se dibujan encima). */
export function ringsArea(rings: LngLat[][]): number {
  let total = 0;
  for (const ring of rings) {
    let a = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
    total += Math.abs(a / 2);
  }
  return total;
}

/** Parsea colores OZMap #RRGGBBAA / #RRGGBB / #RGB / #RGBA. */
export function parseColor(v: unknown, defHex: string, defAlpha: number): { hex: string; a: number } {
  let s = String(v ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-f]+$/i.test(s)) return { hex: defHex, a: defAlpha };
  if (s.length === 3 || s.length === 4) s = s.split('').map((c) => c + c).join('');
  if (s.length === 6) return { hex: '#' + s.toLowerCase(), a: defAlpha };
  if (s.length === 8) return { hex: '#' + s.slice(0, 6).toLowerCase(), a: parseInt(s.slice(6, 8), 16) / 255 };
  return { hex: defHex, a: defAlpha };
}

export function mergeBBox(a: BBox | null, b: BBox): BBox {
  if (!a) return [...b] as BBox;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function onSeg(ax: number, ay: number, bx: number, by: number, px: number, py: number): boolean {
  return (
    px >= Math.min(ax, bx) - 1e-12 &&
    px <= Math.max(ax, bx) + 1e-12 &&
    py >= Math.min(ay, by) - 1e-12 &&
    py <= Math.max(ay, by) + 1e-12
  );
}

/** Comprueba si dos segmentos [A,B] y [C,D] se intersectan. */
export function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  if ((o1 > 0 && o2 < 0 || o1 < 0 && o2 > 0) && (o3 > 0 && o4 < 0 || o3 < 0 && o4 > 0)) return true;
  if (o1 === 0 && onSeg(ax, ay, bx, by, cx, cy)) return true;
  if (o2 === 0 && onSeg(ax, ay, bx, by, dx, dy)) return true;
  if (o3 === 0 && onSeg(cx, cy, dx, dy, ax, ay)) return true;
  if (o4 === 0 && onSeg(cx, cy, dx, dy, bx, by)) return true;
  return false;
}

/** Comprueba si el segmento [A,B] cruza los bordes o entra en el polígono. */
export function segmentIntersectsRings(ax: number, ay: number, bx: number, by: number, bbox: BBox, rings: LngLat[][]): boolean {
  const sMinX = Math.min(ax, bx);
  const sMaxX = Math.max(ax, bx);
  const sMinY = Math.min(ay, by);
  const sMaxY = Math.max(ay, by);
  if (sMaxX < bbox[0] || sMinX > bbox[2] || sMaxY < bbox[1] || sMinY > bbox[3]) return false;
  if (pointInRings(ax, ay, rings) || pointInRings(bx, by, rings)) return true;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 1; i < ring.length; i++) {
      if (segmentsIntersect(ax, ay, bx, by, ring[i - 1][0], ring[i - 1][1], ring[i][0], ring[i][1])) return true;
    }
  }
  return false;
}

/** Comprueba si un rectángulo [minX,minY,maxX,maxY] intersecta un polígono. */
export function boxIntersectsRings(box: BBox, bbox: BBox, rings: LngLat[][]): boolean {
  const [x1, y1, x2, y2] = box;
  if (x2 < bbox[0] || x1 > bbox[2] || y2 < bbox[1] || y1 > bbox[3]) return false;
  // Algún vértice del polígono dentro del rectángulo
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0; i < ring.length; i++) {
      const [px, py] = ring[i];
      if (px >= x1 && px <= x2 && py >= y1 && py <= y2) return true;
    }
  }
  // Alguna esquina del rectángulo dentro del polígono
  if (
    pointInRings(x1, y1, rings) ||
    pointInRings(x2, y1, rings) ||
    pointInRings(x2, y2, rings) ||
    pointInRings(x1, y2, rings)
  ) {
    return true;
  }
  // Algún borde del polígono cruza alguno de los 4 bordes del rectángulo
  const edges: [number, number, number, number][] = [
    [x1, y1, x2, y1],
    [x2, y1, x2, y2],
    [x2, y2, x1, y2],
    [x1, y2, x1, y1],
  ];
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 1; i < ring.length; i++) {
      const [px, py] = ring[i - 1];
      const [qx, qy] = ring[i];
      for (const [ex1, ey1, ex2, ey2] of edges) {
        if (segmentsIntersect(px, py, qx, qy, ex1, ey1, ex2, ey2)) return true;
      }
    }
  }
  return false;
}

/** Devuelve true si el polígono contiene por completo las 4 esquinas del rectángulo. */
export function ringsContainBox(box: BBox, rings: LngLat[][]): boolean {
  const [x1, y1, x2, y2] = box;
  return (
    pointInRings(x1, y1, rings) &&
    pointInRings(x2, y1, rings) &&
    pointInRings(x2, y2, rings) &&
    pointInRings(x1, y2, rings)
  );
}

/**
 * Parsea la columna "Puntos" de Ductos de OZMap.
 * Soporta tanto "lat;lng,lat;lng,..." (formato estándar de ductos OZMap)
 * como "lat,lng;lat,lng;..." y devuelve coordenadas [lng,lat].
 */
export function parseLinePoints(str: unknown): { coords: LngLat[]; bad: number } {
  const coords: LngLat[] = [];
  let bad = 0;
  const raw = String(str ?? '').trim();
  if (!raw) return { coords, bad };

  // Detectar formato:
  // "lat;lng,lat;lng" -> todos los fragmentos separados por ',' contienen ';' (y hay >= ';' que ',')
  // "lat,lng;lat,lng" -> todos los fragmentos separados por ';' contienen ','
  const commaParts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const semiParts = raw.split(';').map((s) => s.trim()).filter(Boolean);
  const isSemiCoord =
    commaParts.length > 0 && commaParts.every((p) => p.includes(';'))
      ? true
      : semiParts.length > 0 && semiParts.every((p) => p.includes(','))
        ? false
        : semiParts.length >= commaParts.length;
  const pairSep = isSemiCoord ? ',' : ';';
  const coordSep = isSemiCoord ? ';' : ',';

  for (const part of raw.split(pairSep)) {
    const t = part.trim();
    if (!t) continue;
    const bits = t.split(coordSep);
    if (bits.length !== 2) {
      bad++;
      continue;
    }
    const ll = validLatLng(parseCoord(bits[0]), parseCoord(bits[1]));
    if (!ll) {
      bad++;
      continue;
    }
    const p: LngLat = [ll[1], ll[0]];
    const last = coords[coords.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    coords.push(p);
  }
  return { coords, bad };
}

export function lineBBox(coords: LngLat[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of coords) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

/** Comprueba si una polilínea (ducto) cae dentro o cruza un polígono. */
export function lineIntersectsRings(coords: LngLat[], bbox: BBox, rings: LngLat[][]): boolean {
  for (let i = 0; i < coords.length; i++) {
    if (pointInRings(coords[i][0], coords[i][1], rings)) return true;
  }
  for (let i = 1; i < coords.length; i++) {
    if (segmentIntersectsRings(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1], bbox, rings)) return true;
  }
  return false;
}


