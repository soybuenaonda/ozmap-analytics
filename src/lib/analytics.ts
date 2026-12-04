import type { Condo, Keywords, ProcessResult, Prospect, ZoneStats } from '../types';
import { normKey } from './geo';

/* ----------------------------------------------------------- Clasificación */

export const CAT_PYME = 1;
export const CAT_EP = 2;

export const DEFAULT_KEYWORDS: Keywords = {
  pyme: ['PYME', 'PYMES'],
  ep: ['EP', 'E.P'],
  searchObs: false,
};

const normText = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Regex de palabra completa, insensible a mayúsculas/acentos. */
function buildRegex(words: string[]): RegExp | null {
  const w = [...new Set(words.map((x) => normText(x.trim())).filter(Boolean))].sort((a, b) => b.length - a.length).map(escapeRe);
  if (!w.length) return null;
  return new RegExp(`(?:^|[^A-Z0-9])(?:${w.join('|')})(?![A-Z0-9])`);
}

/** Devuelve un bitmask por prospecto: 1 = PYME, 2 = EP, 0 = Estándar/Otro. */
export function classifyProspects(prospects: Prospect[], kw: Keywords): Uint8Array {
  const out = new Uint8Array(prospects.length);
  const rp = buildRegex(kw.pyme);
  const re = buildRegex(kw.ep);
  if (!rp && !re) return out;
  for (let i = 0; i < prospects.length; i++) {
    const p = prospects[i];
    const t = normText(kw.searchObs ? `${p.name} | ${p.tags} | ${p.obs}` : `${p.name} | ${p.tags}`);
    let c = 0;
    if (rp && rp.test(t)) c |= CAT_PYME;
    if (re && re.test(t)) c |= CAT_EP;
    out[i] = c;
  }
  return out;
}

export function catLabel(c: number): string {
  if (c === 3) return 'PYME + EP';
  if (c & CAT_PYME) return 'PYME';
  if (c & CAT_EP) return 'EP';
  return 'Estándar';
}

/* ----------------------------------------------------------- Condominios */

export const isCC = (tipo: string) => normKey(tipo).includes('comercial');

/* ----------------------------------------------------------- Estadísticas */

export function emptyStats(): ZoneStats {
  return { p: 0, pyme: 0, ep: 0, std: 0, c: 0, cc: 0, otherC: 0, poles: 0, ducts: 0, byTipo: {} };
}

function addProspect(s: ZoneStats, cat: number) {
  s.p++;
  if (cat & CAT_PYME) s.pyme++;
  if (cat & CAT_EP) s.ep++;
  if (!cat) s.std++;
}

function addCondo(s: ZoneStats, c: Condo) {
  s.c++;
  s.byTipo[c.tipo] = (s.byTipo[c.tipo] || 0) + 1;
  if (isCC(c.tipo)) s.cc++;
  else s.otherC++;
}

export function computeRegionStats(data: ProcessResult, cats: Uint8Array): ZoneStats[] {
  return data.regions.map((r) => {
    const s = emptyStats();
    for (const i of r.prospects) addProspect(s, cats[i]);
    for (const i of r.condos) addCondo(s, data.condos[i]);
    s.poles = r.poles.length;
    s.ducts = r.ducts.length;
    return s;
  });
}

/** Totales consolidados sin duplicar puntos que caen en zonas superpuestas. */
export function computeUnionStats(ids: number[], data: ProcessResult, cats: Uint8Array): ZoneStats {
  const s = emptyStats();
  const pm = new Uint8Array(data.prospects.length);
  const cm = new Uint8Array(data.condos.length);
  const pom = new Uint8Array(data.poles.length);
  const dm = new Uint8Array(data.ducts.length);
  for (const id of ids) {
    const r = data.regions[id];
    if (!r) continue;
    for (const i of r.prospects)
      if (!pm[i]) {
        pm[i] = 1;
        addProspect(s, cats[i]);
      }
    for (const i of r.condos)
      if (!cm[i]) {
        cm[i] = 1;
        addCondo(s, data.condos[i]);
      }
    for (const i of r.poles)
      if (!pom[i]) {
        pom[i] = 1;
        s.poles++;
      }
    for (const i of r.ducts)
      if (!dm[i]) {
        dm[i] = 1;
        s.ducts++;
      }
  }
  return s;
}

export function computeGlobalStats(data: ProcessResult, cats: Uint8Array) {
  const s = emptyStats();
  let pOutside = 0;
  let cOutside = 0;
  let polesOutside = 0;
  let ductsOutside = 0;
  data.prospects.forEach((p, i) => {
    addProspect(s, cats[i]);
    if (!p.zones.length) pOutside++;
  });
  data.condos.forEach((c) => {
    addCondo(s, c);
    if (!c.zones.length) cOutside++;
  });
  data.poles.forEach((po) => {
    s.poles++;
    if (!po.zones.length) polesOutside++;
  });
  data.ducts.forEach((du) => {
    s.ducts++;
    if (!du.zones.length) ductsOutside++;
  });
  return { ...s, pOutside, cOutside, polesOutside, ductsOutside };
}
