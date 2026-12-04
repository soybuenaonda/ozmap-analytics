/**
 * Web Worker: parseo de archivos OZMap + cruce espacial (point-in-polygon / line-in-polygon con índice Flatbush).
 * Corre fuera del hilo principal para no congelar la interfaz.
 */
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import Flatbush from 'flatbush';
import type { Condo, Duct, Pole, Prospect, ProcessResult, Region, WorkerFile, WorkerIn, WorkerOut } from '../types';
import {
  applyOrderToLine,
  applyOrderToRings,
  buildCoordRef,
  detectCoordOrder,
  lineBBox,
  lineIntersectsRings,
  normKey,
  parseColor,
  parseCoord,
  parseRawLinePoints,
  parseRawPolygon,
  pointInRings,
  ringsArea,
  ringsBBox,
  validLatLng,
  type CoordRef,
} from '../lib/geo';

const ctx = self as unknown as {
  postMessage(m: WorkerOut): void;
  onmessage: ((e: MessageEvent<WorkerIn>) => void) | null;
};

const MAX_WARNINGS = 300;

let lastPost = 0;
function progress(stage: string, pct: number, force = false) {
  const now = performance.now();
  if (!force && now - lastPost < 50) return;
  lastPost = now;
  ctx.postMessage({ type: 'progress', stage, pct: Math.max(0, Math.min(100, pct)) });
}

class Warnings {
  list: string[] = [];
  extra = 0;
  push(s: string) {
    if (this.list.length < MAX_WARNINGS) this.list.push(s);
    else this.extra++;
  }
  done(): string[] {
    return this.extra ? [...this.list, `… y ${this.extra} aviso(s) más.`] : this.list;
  }
}

const str = (v: unknown) => (v == null ? '' : String(v).trim());
const num = (v: unknown) => {
  const n = parseCoord(v);
  return Number.isFinite(n) ? n : 0;
};

function decodeText(buf: ArrayBuffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

function fmtDate(v: unknown): string {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    try {
      return XLSX.SSF.format('dd/mm/yyyy hh:mm:ss', v);
    } catch {
      return String(v);
    }
  }
  return str(v);
}

/* ---------------------------------------------------------------- Regiones */

function parseRegions(file: WorkerFile, w: Warnings, stats: ProcessResult['stats'], coordRef: CoordRef | null): Region[] {
  progress('Leyendo Regiones…', 44, true);
  const isExcel = /\.(xlsx|xls|ods)$/i.test(file.name);
  let rows: Record<string, unknown>[];
  if (isExcel) {
    const { header, rows: aoa } = readSheet(file, ['poligono'], 'Regiones');
    rows = aoa.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
  } else {
    const text = decodeText(file.buf);
    const res = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => normKey(h),
    });
    const fields = res.meta.fields ?? [];
    if (!fields.includes('poligono')) {
      throw new Error(
        `El archivo de Regiones "${file.name}" no contiene la columna "Polígono". Columnas encontradas: ${fields.join(', ') || '(ninguna)'}`,
      );
    }
    res.errors.slice(0, 5).forEach((e) => w.push(`Regiones CSV fila ${(e.row ?? 0) + 2}: ${e.message}`));
    rows = res.data;
  }

  // 1) Parsear anillos crudos conservando el orden original del archivo
  const parsedRows = rows.map((row, i) => {
    stats.regionsRead++;
    const name = str(row['nombre']).replace(/\s+/g, ' ') || `Región sin nombre ${i + 1}`;
    const raw = parseRawPolygon(row['poligono']);
    return { row, i, name, rawRings: raw.rings, bad: raw.bad };
  });

  // 2) Detectar orden general del archivo (lat,lng vs lng,lat) con muestra de vértices
  const fileSample: [number, number][] = [];
  for (const item of parsedRows) {
    for (const ring of item.rawRings) {
      const step = ring.length > 40 ? Math.ceil(ring.length / 40) : 1;
      for (let k = 0; k < ring.length; k += step) {
        fileSample.push(ring[k]);
        if (fileSample.length >= 2000) break;
      }
      if (fileSample.length >= 2000) break;
    }
    if (fileSample.length >= 2000) break;
  }
  const fileDetect = detectCoordOrder(fileSample, coordRef);

  // 3) Resolver orden por región (permite incluso archivos mixtos) y construir polígonos [lng, lat]
  const out: Region[] = [];
  let lngLatCount = 0;
  for (const { row, i, name, rawRings, bad } of parsedRows) {
    if (!rawRings.length) {
      stats.regionsSkipped++;
      w.push(`Región "${name}" (fila ${i + 2}): polígono vacío o mal formado — omitida.`);
      continue;
    }
    const itemPairs = rawRings.flat();
    const itemDetect = detectCoordOrder(itemPairs, coordRef);
    const order = itemDetect.confident ? itemDetect.order : fileDetect.order;
    if (order === 'lnglat') lngLatCount++;
    const rings = applyOrderToRings(rawRings, order);
    if (!rings.length) {
      stats.regionsSkipped++;
      w.push(`Región "${name}" (fila ${i + 2}): polígono vacío o mal formado — omitida.`);
      continue;
    }
    if (bad) w.push(`Región "${name}": ${bad} coordenada(s) inválida(s) ignoradas.`);
    const fill = parseColor(row['color'], '#3b82f6', 0.3);
    const border = parseColor(row['color de borde'], fill.hex, 1);
    out.push({
      id: out.length,
      name,
      tipo: str(row['tipo']) || '(Sin tipo)',
      fill: fill.hex,
      fillOpacity: fill.a,
      border: border.hex,
      borderOpacity: border.a,
      tags: str(row['etiquetas']),
      comments: str(row['comentarios']),
      projects: str(row['proyectos'] ?? row['proyecto']),
      createdAt: fmtDate(row['creada en'] ?? row['creado en']),
      rings,
      bbox: ringsBBox(rings),
      area: ringsArea(rings),
      prospects: [],
      condos: [],
      poles: [],
      ducts: [],
    });
  }
  if (lngLatCount > 0) {
    w.push(
      `Regiones: se detectó formato Longitud,Latitud (lng,lat) en ${lngLatCount} región(es) y se corrigió automáticamente.`,
    );
  }
  return out;
}

/* ---------------------------------------------------------------- Hojas Excel / CSV */

function readSheet(file: WorkerFile, required: string[], label: string): { header: string[]; rows: unknown[][] } {
  if (/\.(csv|txt)$/i.test(file.name)) {
    const text = decodeText(file.buf);
    const parsed = Papa.parse<string[]>(text, { skipEmptyLines: 'greedy' });
    const aoa = parsed.data;
    for (let h = 0; h < Math.min(15, aoa.length); h++) {
      const header = (aoa[h] ?? []).map((c) => normKey(c));
      if (required.every((r) => header.includes(r))) return { header, rows: aoa.slice(h + 1) };
    }
    throw new Error(
      `El archivo CSV de ${label} "${file.name}" no contiene las columnas requeridas: ${required.join(', ')}.`,
    );
  }
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(new Uint8Array(file.buf), { type: 'array', dense: true, cellDates: false, cellHTML: false, cellStyles: false });
  } catch (e) {
    throw new Error(`No se pudo leer el archivo de ${label} "${file.name}": ${e instanceof Error ? e.message : e}`);
  }
  for (const sn of wb.SheetNames) {
    const ws = wb.Sheets[sn];
    if (!ws) continue;
    const aoa = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '', raw: true, blankrows: false });
    for (let h = 0; h < Math.min(15, aoa.length); h++) {
      const header = (aoa[h] ?? []).map((c) => normKey(c));
      if (required.every((r) => header.includes(r))) return { header, rows: aoa.slice(h + 1) };
    }
  }
  throw new Error(
    `El archivo de ${label} "${file.name}" no contiene las columnas requeridas: ${required.join(', ')}. ¿Cargaste el archivo correcto?`,
  );
}

function col(header: string[], aliases: string[]): number {
  for (const a of aliases) {
    const i = header.indexOf(a);
    if (i >= 0) return i;
  }
  return -1;
}

const LAT = ['latitud', 'lat', 'latitude'];
const LNG = ['longitud', 'lng', 'lon', 'long', 'longitude'];

function parseProspects(file: WorkerFile, w: Warnings, stats: ProcessResult['stats']): Prospect[] {
  progress('Leyendo Prospectos…', 4, true);
  const { header, rows } = readSheet(file, ['latitud', 'longitud'], 'Prospectos');
  progress('Validando coordenadas de Prospectos…', 22, true);
  const c = {
    name: col(header, ['nombre', 'name']),
    lat: col(header, LAT),
    lng: col(header, LNG),
    code: col(header, ['codigo', 'code']),
    address: col(header, ['direccion', 'address']),
    tags: col(header, ['etiquetas', 'tags']),
    obs: col(header, ['observaciones', 'observacion', 'comentarios']),
    created: col(header, ['fecha de creacion', 'creado en', 'fecha']),
  };
  const g = (r: unknown[], i: number) => (i < 0 ? '' : r[i]);
  const out: Prospect[] = [];
  let badCount = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((v) => v === '' || v == null)) continue;
    stats.prospectsRead++;
    const ll = validLatLng(parseCoord(g(r, c.lat)), parseCoord(g(r, c.lng)));
    if (!ll) {
      stats.prospectsSkipped++;
      if (badCount++ < 25) w.push(`Prospecto "${str(g(r, c.name)) || '(sin nombre)'}" (fila ${i + 2}): coordenadas vacías o inválidas — omitido.`);
      continue;
    }
    out.push({
      id: out.length,
      name: str(g(r, c.name)),
      lat: ll[0],
      lng: ll[1],
      code: str(g(r, c.code)),
      address: str(g(r, c.address)),
      tags: str(g(r, c.tags)),
      obs: str(g(r, c.obs)),
      createdAt: fmtDate(g(r, c.created)),
      zones: [],
    });
  }
  if (badCount > 25) w.push(`Prospectos: ${badCount - 25} fila(s) adicionales con coordenadas inválidas omitidas.`);
  return out;
}

function parseCondos(file: WorkerFile, w: Warnings, stats: ProcessResult['stats']): Condo[] {
  progress('Leyendo Condominios…', 28, true);
  const { header, rows } = readSheet(file, ['latitud', 'longitud'], 'Condominios');
  const c = {
    name: col(header, ['nombre', 'name']),
    tipo: col(header, ['tipo', 'type']),
    color: col(header, ['color']),
    lat: col(header, LAT),
    lng: col(header, LNG),
    ilum: col(header, ['iluminado']),
    estado: col(header, ['estado de implantacion', 'estado']),
    clientes: col(header, ['clientes']),
    inmuebles: col(header, ['inmuebles']),
    capacidad: col(header, ['capacidad']),
    address: col(header, ['direccion', 'address']),
    tags: col(header, ['etiquetas', 'tags']),
    project: col(header, ['proyecto', 'proyectos']),
    obs: col(header, ['observaciones']),
    created: col(header, ['creado en', 'fecha de creacion', 'creada en']),
  };
  const g = (r: unknown[], i: number) => (i < 0 ? '' : r[i]);
  const out: Condo[] = [];
  let badCount = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((v) => v === '' || v == null)) continue;
    stats.condosRead++;
    const ll = validLatLng(parseCoord(g(r, c.lat)), parseCoord(g(r, c.lng)));
    if (!ll) {
      stats.condosSkipped++;
      if (badCount++ < 25) w.push(`Condominio "${str(g(r, c.name)) || '(sin nombre)'}" (fila ${i + 2}): coordenadas vacías o inválidas — omitido.`);
      continue;
    }
    out.push({
      id: out.length,
      name: str(g(r, c.name)),
      tipo: str(g(r, c.tipo)) || '(Sin tipo)',
      color: parseColor(g(r, c.color), '#ef4444', 1).hex,
      lat: ll[0],
      lng: ll[1],
      iluminado: str(g(r, c.ilum)),
      estado: str(g(r, c.estado)),
      clientes: num(g(r, c.clientes)),
      inmuebles: num(g(r, c.inmuebles)),
      capacidad: num(g(r, c.capacidad)),
      address: str(g(r, c.address)),
      tags: str(g(r, c.tags)).replace(/\s+,/g, ','),
      project: str(g(r, c.project)),
      obs: str(g(r, c.obs)),
      createdAt: fmtDate(g(r, c.created)),
      zones: [],
    });
  }
  if (badCount > 25) w.push(`Condominios: ${badCount - 25} fila(s) adicionales con coordenadas inválidas omitidas.`);
  return out;
}

function parsePoles(file: WorkerFile, w: Warnings, stats: ProcessResult['stats']): Pole[] {
  progress('Leyendo Postes…', 36, true);
  const { header, rows } = readSheet(file, ['latitud', 'longitud'], 'Postes');
  const c = {
    name: col(header, ['nombre', 'name']),
    lat: col(header, LAT),
    lng: col(header, LNG),
    tipo: col(header, ['tipo', 'type']),
    color: col(header, ['color']),
    cables: col(header, ['cables']),
    ilum: col(header, ['iluminado']),
    usado: col(header, ['usado']),
    licencia: col(header, ['estado de la licencia', 'licencia']),
    address: col(header, ['direccion', 'address']),
    tags: col(header, ['etiquetas', 'tags']),
    reservas: col(header, ['reservas tecnicas (m)', 'reservas tecnicas']),
    obs: col(header, ['observaciones']),
    created: col(header, ['creado en', 'fecha de creacion', 'creada en']),
  };
  const g = (r: unknown[], i: number) => (i < 0 ? '' : r[i]);
  const out: Pole[] = [];
  let badCount = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((v) => v === '' || v == null)) continue;
    stats.polesRead++;
    const ll = validLatLng(parseCoord(g(r, c.lat)), parseCoord(g(r, c.lng)));
    if (!ll) {
      stats.polesSkipped++;
      if (badCount++ < 25) w.push(`Poste "${str(g(r, c.name)) || '(sin nombre)'}" (fila ${i + 2}): coordenadas vacías o inválidas — omitido.`);
      continue;
    }
    out.push({
      id: out.length,
      name: str(g(r, c.name)) || `Poste ${out.length + 1}`,
      tipo: str(g(r, c.tipo)) || 'Poste',
      color: parseColor(g(r, c.color), '#f59e0b', 1).hex,
      lat: ll[0],
      lng: ll[1],
      cables: str(g(r, c.cables)),
      iluminado: str(g(r, c.ilum)),
      usado: str(g(r, c.usado)),
      licencia: str(g(r, c.licencia)),
      address: str(g(r, c.address)),
      tags: str(g(r, c.tags)),
      reservasM: num(g(r, c.reservas)),
      obs: str(g(r, c.obs)),
      createdAt: fmtDate(g(r, c.created)),
      zones: [],
    });
  }
  if (badCount > 25) w.push(`Postes: ${badCount - 25} fila(s) adicionales con coordenadas inválidas omitidas.`);
  return out;
}

function parseDucts(file: WorkerFile, w: Warnings, stats: ProcessResult['stats'], coordRef: CoordRef | null): Duct[] {
  progress('Leyendo Ductos…', 54, true);
  const { header, rows } = readSheet(file, ['puntos'], 'Ductos');
  const c = {
    name: col(header, ['nombre', 'name']),
    tipo: col(header, ['tipo', 'type']),
    first: col(header, ['primera punta']),
    second: col(header, ['segunda punta']),
    cables: col(header, ['numero de cables', 'cables']),
    ducts: col(header, ['numero de ductos', 'ductos']),
    points: col(header, ['puntos', 'points', 'coordenadas']),
    color: col(header, ['color']),
    obs: col(header, ['observaciones']),
    ilum: col(header, ['iluminado']),
    tags: col(header, ['etiquetas', 'tags']),
    project: col(header, ['proyecto', 'proyectos']),
    created: col(header, ['creado en', 'fecha de creacion', 'creada en']),
    lengthM: col(header, ['longitud (m)', 'longitud m']),
  };
  const g = (r: unknown[], i: number) => (i < 0 ? '' : r[i]);
  const parsedRows: { r: unknown[]; i: number; name: string; pairs: [number, number][]; bad: number }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.every((v) => v === '' || v == null)) continue;
    stats.ductsRead++;
    const name = str(g(r, c.name)).replace(/\s+/g, ' ') || `Ducto ${parsedRows.length + 1}`;
    const raw = parseRawLinePoints(g(r, c.points));
    parsedRows.push({ r, i, name, pairs: raw.pairs, bad: raw.bad });
  }

  const fileSample: [number, number][] = [];
  for (const item of parsedRows) {
    const step = item.pairs.length > 20 ? Math.ceil(item.pairs.length / 20) : 1;
    for (let k = 0; k < item.pairs.length; k += step) {
      fileSample.push(item.pairs[k]);
      if (fileSample.length >= 2000) break;
    }
    if (fileSample.length >= 2000) break;
  }
  const fileDetect = detectCoordOrder(fileSample, coordRef);

  const out: Duct[] = [];
  let badCount = 0;
  let lngLatCount = 0;
  for (const { r, i, name, pairs, bad } of parsedRows) {
    const itemDetect = detectCoordOrder(pairs, coordRef);
    const order = itemDetect.confident ? itemDetect.order : fileDetect.order;
    const coords = applyOrderToLine(pairs, order);
    if (coords.length < 2) {
      stats.ductsSkipped++;
      if (badCount++ < 25) w.push(`Ducto "${name}" (fila ${i + 2}): puntos vacíos o menos de 2 coordenadas válidas — omitido.`);
      continue;
    }
    if (order === 'lnglat') lngLatCount++;
    if (bad && badCount < 25) w.push(`Ducto "${name}": ${bad} coordenada(s) inválida(s) ignoradas.`);
    out.push({
      id: out.length,
      name,
      tipo: str(g(r, c.tipo)) || 'Ducto',
      firstEnd: str(g(r, c.first)),
      secondEnd: str(g(r, c.second)),
      cables: num(g(r, c.cables)),
      ductsCount: num(g(r, c.ducts)),
      color: parseColor(g(r, c.color), '#22d3ee', 1).hex,
      iluminado: str(g(r, c.ilum)),
      tags: str(g(r, c.tags)),
      project: str(g(r, c.project)),
      obs: str(g(r, c.obs)),
      createdAt: fmtDate(g(r, c.created)),
      lengthM: num(g(r, c.lengthM)),
      coords,
      bbox: lineBBox(coords),
      zones: [],
    });
  }
  if (badCount > 25) w.push(`Ductos: ${badCount - 25} fila(s) adicionales con geometría inválida omitidas.`);
  if (lngLatCount > 0) {
    w.push(`Ductos: se detectó formato Longitud,Latitud (lng,lat) en ${lngLatCount} ducto(s) y se corrigió automáticamente.`);
  }
  return out;
}

/* ---------------------------------------------------------------- Cruce espacial */

function spatialJoinPoints(
  regions: Region[],
  index: Flatbush,
  points: (Prospect | Condo | Pole)[],
  regionKey: 'prospects' | 'condos' | 'poles' | null,
  label: string,
  base: number,
  span: number,
) {
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const p = points[i];
    const cands = index.search(p.lng, p.lat, p.lng, p.lat);
    for (const rid of cands) {
      const reg = regions[rid];
      if (pointInRings(p.lng, p.lat, reg.rings)) {
        if (regionKey) reg[regionKey].push(i);
        p.zones.push(rid);
      }
    }
    if ((i & 511) === 0) progress(`${label} ${i.toLocaleString('es')} / ${n.toLocaleString('es')}`, base + (span * i) / Math.max(1, n));
  }
}

function spatialJoinDucts(regions: Region[], index: Flatbush, ducts: Duct[], base: number, span: number) {
  const n = ducts.length;
  for (let i = 0; i < n; i++) {
    const d = ducts[i];
    const cands = index.search(d.bbox[0], d.bbox[1], d.bbox[2], d.bbox[3]);
    for (const rid of cands) {
      const reg = regions[rid];
      if (lineIntersectsRings(d.coords, reg.bbox, reg.rings)) {
        reg.ducts.push(i);
        d.zones.push(rid);
      }
    }
    if ((i & 255) === 0) progress(`Cruzando ductos con zonas ${i.toLocaleString('es')} / ${n.toLocaleString('es')}`, base + (span * i) / Math.max(1, n));
  }
}

function run(msg: WorkerIn): ProcessResult {
  const t0 = performance.now();
  const w = new Warnings();
  const stats: ProcessResult['stats'] = {
    regionsRead: 0,
    regionsSkipped: 0,
    prospectsRead: 0,
    prospectsSkipped: 0,
    condosRead: 0,
    condosSkipped: 0,
    polesRead: 0,
    polesSkipped: 0,
    ductsRead: 0,
    ductsSkipped: 0,
    ms: 0,
  };
  // Primero cargamos las capas con columnas explícitas Latitud/Longitud para tener referencia geográfica confiable
  const prospects = msg.prospects ? parseProspects(msg.prospects, w, stats) : [];
  const condos = msg.condos ? parseCondos(msg.condos, w, stats) : [];
  const poles = msg.poles ? parsePoles(msg.poles, w, stats) : [];
  let coordRef = buildCoordRef([...prospects, ...condos, ...poles]);

  const regions = msg.regions ? parseRegions(msg.regions, w, stats, coordRef) : [];
  if (msg.regions) progress('Regiones listas', 50, true);
  if (!coordRef && regions.length) {
    coordRef = buildCoordRef(
      regions.map((r) => ({
        lng: (r.bbox[0] + r.bbox[2]) / 2,
        lat: (r.bbox[1] + r.bbox[3]) / 2,
      })),
    );
  }
  const ducts = msg.ducts ? parseDucts(msg.ducts, w, stats, coordRef) : [];

  if (regions.length && (prospects.length || condos.length || poles.length || ducts.length)) {
    progress('Construyendo índice espacial…', 60, true);
    const index = new Flatbush(regions.length);
    for (const r of regions) index.add(r.bbox[0], r.bbox[1], r.bbox[2], r.bbox[3]);
    index.finish();
    if (prospects.length) spatialJoinPoints(regions, index, prospects, 'prospects', 'Cruzando prospectos con zonas', 62, 24);
    if (condos.length) spatialJoinPoints(regions, index, condos, 'condos', 'Cruzando condominios con zonas', 86, 4);
    if (poles.length) spatialJoinPoints(regions, index, poles, 'poles', 'Cruzando postes con zonas', 90, 6);
    if (ducts.length) spatialJoinDucts(regions, index, ducts, 96, 3);
  }
  if (msg.regions && !regions.length) w.push('No se encontró ninguna región válida en el archivo de Regiones.');
  progress('Finalizando…', 100, true);
  stats.ms = Math.round(performance.now() - t0);
  return {
    regions,
    prospects,
    condos,
    poles,
    ducts,
    warnings: w.done(),
    stats,
    files: {
      regions: msg.regions?.name,
      condos: msg.condos?.name,
      prospects: msg.prospects?.name,
      poles: msg.poles?.name,
      ducts: msg.ducts?.name,
    },
  };
}

ctx.onmessage = (e: MessageEvent<WorkerIn>) => {
  try {
    const result = run(e.data);
    ctx.postMessage({ type: 'done', result });
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
