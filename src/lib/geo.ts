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

export type CoordOrder = 'latlng' | 'lnglat';

export interface CoordRef {
  bbox: BBox;
  center: LngLat;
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

/** Valida que un par numérico [a, b] sea válido en orden lat,lng o lng,lat sin alterar su orden original. */
export function parseRawPair(a: number, b: number): [number, number] | null {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  if (a === 0 && b === 0) return null;
  const okLatLng = Math.abs(a) <= 90 && Math.abs(b) <= 180;
  const okLngLat = Math.abs(b) <= 90 && Math.abs(a) <= 180;
  if (!okLatLng && !okLngLat) return null;
  return [a, b];
}

/** Convierte un par crudo [a, b] a [lng, lat] aplicando el orden detectado. */
export function pairToLngLat(pair: [number, number], order: CoordOrder): LngLat | null {
  const [a, b] = pair;
  const ll = order === 'lnglat' ? validLatLng(b, a) : validLatLng(a, b);
  return ll ? [ll[1], ll[0]] : null;
}

/** Construye una referencia geográfica robusta (mediana + bbox p2–p98) a partir de puntos con Latitud/Longitud explícitas. */
export function buildCoordRef(points: readonly { lat: number; lng: number }[]): CoordRef | null {
  const total = points.length;
  if (!total) return null;
  const maxSample = 1000;
  const step = total > maxSample ? total / maxSample : 1;
  const lngs: number[] = [];
  const lats: number[] = [];
  for (let i = 0; i < total; i += step) {
    const p = points[Math.floor(i)];
    lngs.push(p.lng);
    lats.push(p.lat);
  }
  lngs.sort((x, y) => x - y);
  lats.sort((x, y) => x - y);
  const n = lngs.length;
  const lo = n >= 20 ? Math.floor(n * 0.02) : 0;
  const hi = n >= 20 ? Math.min(n - 1, Math.floor(n * 0.98)) : n - 1;
  return {
    bbox: [lngs[lo], lats[lo], lngs[hi], lats[hi]],
    center: [lngs[Math.floor(n / 2)], lats[Math.floor(n / 2)]],
  };
}

/**
 * Detecta automáticamente si un conjunto de pares [a, b] viene en orden `lat,lng` o `lng,lat` (GeoJSON/KML).
 * Criterios por prioridad:
 * 1. Rango matemático: |coord| > 90 solo puede ser longitud.
 * 2. Coincidencia/proximidad con puntos de referencia (Prospectos, Condominios, Postes) con columnas Latitud/Longitud explícitas.
 * 3. Zona polar implausible para redes FTTH (lat < -56° Antártida / lat > 72° Ártico).
 */
export function detectCoordOrder(
  pairs: readonly [number, number][],
  ref?: CoordRef | null,
): { order: CoordOrder; confident: boolean; reason: string } {
  const total = pairs.length;
  if (!total) return { order: 'latlng', confident: false, reason: '' };

  const maxSample = 2000;
  const step = total > maxSample ? total / maxSample : 1;
  let n = 0;
  let onlyLngLat = 0;
  let onlyLatLng = 0;
  let polarA = 0;
  let polarB = 0;
  let minA = Infinity;
  let maxA = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  let sumA = 0;
  let sumB = 0;

  for (let i = 0; i < total; i += step) {
    const [a, b] = pairs[Math.floor(i)];
    n++;
    if (Math.abs(a) > 90 && Math.abs(b) <= 90) onlyLngLat++;
    else if (Math.abs(b) > 90 && Math.abs(a) <= 90) onlyLatLng++;
    if (a < -56 || a > 72) polarA++;
    if (b < -56 || b > 72) polarB++;
    if (a < minA) minA = a;
    if (a > maxA) maxA = a;
    if (b < minB) minB = b;
    if (b > maxB) maxB = b;
    sumA += a;
    sumB += b;
  }

  // 1. Prueba matemática por rango > 90°
  if (onlyLngLat > 0 && onlyLngLat >= onlyLatLng) {
    return { order: 'lnglat', confident: true, reason: 'primera coordenada fuera de [-90, 90]' };
  }
  if (onlyLatLng > 0 && onlyLatLng > onlyLngLat) {
    return { order: 'latlng', confident: true, reason: 'segunda coordenada fuera de [-90, 90]' };
  }

  // 2. Validación cruzada contra puntos con Latitud/Longitud explícitas
  if (ref) {
    const meanA = sumA / n;
    const meanB = sumB / n;
    const ovLatLng = !(maxB < ref.bbox[0] || minB > ref.bbox[2] || maxA < ref.bbox[1] || minA > ref.bbox[3]);
    const ovLngLat = !(maxA < ref.bbox[0] || minA > ref.bbox[2] || maxB < ref.bbox[1] || minB > ref.bbox[3]);
    if (ovLngLat && !ovLatLng) {
      return { order: 'lnglat', confident: true, reason: 'coincidencia con ubicación de puntos cargados' };
    }
    if (ovLatLng && !ovLngLat) {
      return { order: 'latlng', confident: true, reason: 'coincidencia con ubicación de puntos cargados' };
    }
    const dLatLng = Math.hypot(meanB - ref.center[0], meanA - ref.center[1]);
    const dLngLat = Math.hypot(meanA - ref.center[0], meanB - ref.center[1]);
    if (dLngLat < dLatLng * 0.5 && dLatLng - dLngLat > 0.5) {
      return { order: 'lnglat', confident: true, reason: 'proximidad a puntos cargados' };
    }
    if (dLatLng < dLngLat * 0.5 && dLngLat - dLatLng > 0.5) {
      return { order: 'latlng', confident: true, reason: 'proximidad a puntos cargados' };
    }
  }

  // 3. Zona polar (Antártida < -56° o Ártico > 72°)
  const fracPolarA = polarA / n;
  const fracPolarB = polarB / n;
  if (fracPolarA > 0.5 && fracPolarB < 0.1) {
    return { order: 'lnglat', confident: true, reason: 'coordenadas caerían en zona polar como lat,lng' };
  }
  if (fracPolarB > 0.5 && fracPolarA < 0.1) {
    return { order: 'latlng', confident: true, reason: 'coordenadas caerían en zona polar como lng,lat' };
  }

  return { order: 'latlng', confident: false, reason: 'orden estándar lat,lng' };
}

/** Extrae tokens de pares numéricos [a, b] de una cadena de coordenadas soportando "a,b;a,b", "a;b,a;b" y "a,b[,alt] a,b[,alt]". */
function parseRawPairSequence(raw: string): { pairs: [number, number][]; bad: number } {
  const pairs: [number, number][] = [];
  let bad = 0;
  const trimmed = raw.trim();
  if (!trimmed) return { pairs, bad };

  let tokens: string[];
  let coordSep: string;

  if (trimmed.includes(';')) {
    const commaParts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
    const semiParts = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
    const isSemiCoord =
      commaParts.length > 0 && commaParts.every((p) => p.includes(';'))
        ? true
        : semiParts.length > 0 && semiParts.every((p) => p.includes(','))
          ? false
          : semiParts.length >= commaParts.length;
    tokens = isSemiCoord ? commaParts : semiParts;
    coordSep = isSemiCoord ? ';' : ',';
  } else {
    tokens = trimmed.split(/\s+/).filter(Boolean);
    coordSep = ',';
  }

  for (const t of tokens) {
    const bits = t.split(coordSep);
    if (bits.length !== 2 && bits.length !== 3) {
      bad++;
      continue;
    }
    const pair = parseRawPair(parseCoord(bits[0]), parseCoord(bits[1]));
    if (!pair) {
      bad++;
      continue;
    }
    const last = pairs[pairs.length - 1];
    if (last && last[0] === pair[0] && last[1] === pair[1]) continue;
    pairs.push(pair);
  }
  return { pairs, bad };
}

/** Parsea la columna "Polígono" manteniendo el orden crudo [a, b] de cada vértice antes de resolver lat,lng vs lng,lat. */
export function parseRawPolygon(str: unknown): { rings: [number, number][][]; bad: number } {
  const rings: [number, number][][] = [];
  let bad = 0;
  const raw = String(str ?? '').trim();
  if (!raw) return { rings, bad };
  for (const part of raw.split('|')) {
    const res = parseRawPairSequence(part);
    bad += res.bad;
    const ring = res.pairs;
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

/** Convierte anillos crudos [a, b] a anillos [lng, lat] cerrados según el orden especificado. */
export function applyOrderToRings(rawRings: readonly [number, number][][], order: CoordOrder): LngLat[][] {
  const rings: LngLat[][] = [];
  for (const rawRing of rawRings) {
    const ring: LngLat[] = [];
    for (const pair of rawRing) {
      const p = pairToLngLat(pair, order);
      if (!p) continue;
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
    }
  }
  return rings;
}

/**
 * Parsea la columna "Polígono" de OZMap soportando tanto "lat,lng;lat,lng;..." como "lng,lat;lng,lat;..."
 * (y varias partes separadas por "|"). Devuelve anillos cerrados en [lng,lat].
 */
export function parsePolygon(str: unknown, order?: CoordOrder, ref?: CoordRef | null): { rings: LngLat[][]; bad: number; order: CoordOrder } {
  const { rings: rawRings, bad } = parseRawPolygon(str);
  const flat = rawRings.flat();
  const resolvedOrder = order ?? detectCoordOrder(flat, ref).order;
  return { rings: applyOrderToRings(rawRings, resolvedOrder), bad, order: resolvedOrder };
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

/** Parsea la columna "Puntos" de Ductos manteniendo el orden crudo [a, b] antes de resolver lat/lng vs lng/lat. */
export function parseRawLinePoints(str: unknown): { pairs: [number, number][]; bad: number } {
  const raw = String(str ?? '').trim();
  if (!raw) return { pairs: [], bad: 0 };
  return parseRawPairSequence(raw);
}

/** Convierte pares crudos [a, b] de una polilínea a [lng, lat] según el orden detectado. */
export function applyOrderToLine(pairs: readonly [number, number][], order: CoordOrder): LngLat[] {
  const coords: LngLat[] = [];
  for (const pair of pairs) {
    const p = pairToLngLat(pair, order);
    if (!p) continue;
    const last = coords[coords.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) continue;
    coords.push(p);
  }
  return coords;
}

/**
 * Parsea la columna "Puntos" de Ductos de OZMap.
 * Soporta tanto "lat;lng,lat;lng,..." como "lat,lng;lat,lng;..." y su variante invertida lng,lat,
 * devolviendo coordenadas [lng,lat].
 */
export function parseLinePoints(str: unknown, order?: CoordOrder, ref?: CoordRef | null): { coords: LngLat[]; bad: number; order: CoordOrder } {
  const { pairs, bad } = parseRawLinePoints(str);
  const resolvedOrder = order ?? detectCoordOrder(pairs, ref).order;
  return { coords: applyOrderToLine(pairs, resolvedOrder), bad, order: resolvedOrder };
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


