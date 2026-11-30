import type { Condo, ProcessResult, Region, TipoInfo } from '../types';
import { normKey } from './geo';
import { isCC } from './analytics';

export const CAT_COLORS = {
  std: '#0ea5e9',
  pyme: '#a855f7',
  ep: '#f97316',
  both: '#ec4899',
};

export const SELECTED_COLOR = '#facc15';
export const POLE_COLOR = '#f59e0b';
export const DUCT_COLOR = '#22d3ee';

const PALETTE = ['#10b981', '#3b82f6', '#f59e0b', '#14b8a6', '#84cc16', '#06b6d4', '#d946ef', '#ef4444', '#64748b', '#8b5cf6'];

export function condoTipoColor(tipo: string, fallbackIdx: number): string {
  const n = normKey(tipo);
  if (n.includes('comercial')) return '#e11d48';
  if (n.includes('empresarial')) return '#7c3aed';
  if (n.startsWith('estandar') || n === 'standard') return '#059669';
  return PALETTE[fallbackIdx % PALETTE.length];
}

export function condoTipos(condos: Condo[]): TipoInfo[] {
  const m = new Map<string, number>();
  for (const c of condos) m.set(c.tipo, (m.get(c.tipo) || 0) + 1);
  const list = [...m.entries()].sort((a, b) => {
    const ca = isCC(a[0]) ? 1 : 0;
    const cb = isCC(b[0]) ? 1 : 0;
    return cb - ca || b[1] - a[1];
  });
  return list.map(([tipo, count], i) => ({ tipo, count, color: condoTipoColor(tipo, i), cc: isCC(tipo) }));
}

export function regionTipos(regions: Region[]): TipoInfo[] {
  const m = new Map<string, { count: number; colors: Map<string, number> }>();
  for (const r of regions) {
    let e = m.get(r.tipo);
    if (!e) m.set(r.tipo, (e = { count: 0, colors: new Map() }));
    e.count++;
    e.colors.set(r.fill, (e.colors.get(r.fill) || 0) + 1);
  }
  return [...m.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([tipo, e]) => ({
      tipo,
      count: e.count,
      color: [...e.colors.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '#64748b',
    }));
}

export function hasData(d: ProcessResult | null): d is ProcessResult {
  return (
    !!d &&
    (d.regions.length > 0 || d.prospects.length > 0 || d.condos.length > 0 || d.poles.length > 0 || d.ducts.length > 0)
  );
}
