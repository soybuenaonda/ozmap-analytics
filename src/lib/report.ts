import type { ProcessResult, TipoInfo, ZoneStats } from '../types';
import { catLabel, CAT_EP, CAT_PYME } from './analytics';
import { fileStamp, todayStr } from './format';

export interface ReportRow {
  id: number;
  zona: string;
  tipo: string;
  s: ZoneStats;
}

export const REPORT_HEADERS = ['Zona', 'Prospectos Totales', 'PYMES', 'EP', 'Condominios Totales', 'Centros Comerciales', 'Otros Condominios'];

const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();

const rowVals = (zona: string, s: ZoneStats) => [clean(zona), s.p, s.pyme, s.ep, s.c, s.cc, s.otherC];

/** Tabla TSV: se pega directo en Excel / Google Sheets. */
export function reportTSV(rows: ReportRow[], total: ZoneStats): string {
  const lines = [REPORT_HEADERS.join('\t'), ...rows.map((r) => rowVals(r.zona, r.s).join('\t'))];
  if (rows.length > 1) lines.push(rowVals('TOTAL (sin duplicados)', total).join('\t'));
  return lines.join('\n');
}

/** Formato legible para WhatsApp (negritas con *). */
export function reportWhatsApp(rows: ReportRow[], total: ZoneStats): string {
  const out: string[] = [`*📊 REPORTE DE ZONAS* — ${todayStr()}`, `Zonas: ${rows.length}`, ''];
  for (const r of rows) {
    out.push(`*${clean(r.zona)}*`);
    out.push(`• Prospectos: ${r.s.p} (PYMES: ${r.s.pyme} | EP: ${r.s.ep})`);
    out.push(`• Condominios: ${r.s.c} (C. Comerciales: ${r.s.cc} | Otros: ${r.s.otherC})`);
    out.push('');
  }
  if (rows.length > 1) {
    out.push('*TOTAL CONSOLIDADO*');
    out.push(`• Prospectos: ${total.p} (PYMES: ${total.pyme} | EP: ${total.ep})`);
    out.push(`• Condominios: ${total.c} (C. Comerciales: ${total.cc} | Otros: ${total.otherC})`);
  }
  return out.join('\n').trim();
}

/** Desglose por zona de una métrica: "Zona\tValor" por línea + total. */
export function breakdownTSV(rows: ReportRow[], label: string, get: (s: ZoneStats) => number, total: ZoneStats): string {
  const lines = [`Zona\t${label}`, ...rows.map((r) => `${clean(r.zona)}\t${get(r.s)}`)];
  if (rows.length > 1) lines.push(`TOTAL\t${get(total)}`);
  return lines.join('\n');
}

/** Exporta un libro Excel con Reporte + detalle de prospectos y condominios de las zonas seleccionadas. */
export async function exportExcel(
  rows: ReportRow[],
  total: ZoneStats,
  data: ProcessResult,
  cats: Uint8Array,
  condoTipos: TipoInfo[],
) {
  const XLSX = await import('xlsx');
  const tipoCols = condoTipos.map((t) => t.tipo);

  // Hoja 1: Reporte
  const head = [...REPORT_HEADERS.slice(0, 4), 'Estándar / Otros', ...REPORT_HEADERS.slice(4), ...tipoCols.map((t) => `Cond. ${t}`), 'Tipo de zona'];
  const mk = (zona: string, tipo: string, s: ZoneStats) => [
    zona, s.p, s.pyme, s.ep, s.std, s.c, s.cc, s.otherC, ...tipoCols.map((t) => s.byTipo[t] || 0), tipo,
  ];
  const aoa: (string | number)[][] = [head, ...rows.map((r) => mk(r.zona, r.tipo, r.s))];
  if (rows.length > 1) aoa.push(mk('TOTAL (sin duplicados)', '', total));
  const ws1 = XLSX.utils.aoa_to_sheet(aoa);
  ws1['!cols'] = head.map((h, i) => ({ wch: i === 0 ? Math.max(24, ...rows.map((r) => r.zona.length + 2)) : Math.max(10, h.length + 2) }));
  ws1['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: head.length - 1 } }) };

  // Hoja 2: Prospectos por zona
  const pHead = ['Zona', 'Nombre', 'Clasificación', 'PYME', 'EP', 'Latitud', 'Longitud', 'Código', 'Dirección', 'Etiquetas', 'Observaciones', 'Fecha de creación'];
  const pRows: (string | number)[][] = [pHead];
  // Hoja 3: Condominios por zona
  const cHead = ['Zona', 'Nombre', 'Tipo', 'Centro Comercial', 'Latitud', 'Longitud', 'Iluminado', 'Estado de implantación', 'Clientes', 'Inmuebles', 'Capacidad', 'Dirección', 'Etiquetas', 'Proyecto'];
  const cRows: (string | number)[][] = [cHead];
  for (const r of rows) {
    const reg = data.regions[r.id];
    for (const i of reg.prospects) {
      const p = data.prospects[i];
      const c = cats[i];
      pRows.push([reg.name, p.name, catLabel(c), c & CAT_PYME ? 'Sí' : 'No', c & CAT_EP ? 'Sí' : 'No', p.lat, p.lng, p.code, p.address, p.tags, p.obs, p.createdAt]);
    }
    for (const i of reg.condos) {
      const c = data.condos[i];
      cRows.push([reg.name, c.name, c.tipo, /comercial/i.test(c.tipo) ? 'Sí' : 'No', c.lat, c.lng, c.iluminado, c.estado, c.clientes, c.inmuebles, c.capacidad, c.address, c.tags, c.project]);
    }
  }
  const ws2 = XLSX.utils.aoa_to_sheet(pRows);
  ws2['!cols'] = pHead.map((_, i) => ({ wch: [24, 22, 14, 6, 6, 12, 12, 10, 28, 20, 28, 20][i] }));
  const ws3 = XLSX.utils.aoa_to_sheet(cRows);
  ws3['!cols'] = cHead.map((_, i) => ({ wch: [24, 22, 18, 10, 12, 12, 10, 16, 9, 9, 9, 28, 24, 26][i] }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Reporte');
  XLSX.utils.book_append_sheet(wb, ws2, 'Prospectos por zona');
  XLSX.utils.book_append_sheet(wb, ws3, 'Condominios por zona');
  XLSX.writeFile(wb, `Reporte_Zonas_OZMap_${fileStamp()}.xlsx`, { compression: true });
}
