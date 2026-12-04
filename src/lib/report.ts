import type { ProcessResult, ZoneStats } from '../types';
import { catLabel, CAT_EP, CAT_PYME } from './analytics';
import { fileStamp, todayStr } from './format';

export interface ReportRow {
  id: number;
  zona: string;
  tipo: string;
  s: ZoneStats;
}

export const HP_PER_CONDO = 16;

export const REPORT_HEADERS = [
  'SECTOR',
  'HP',
  'CONDOMINIOS',
  'HP CONDOMINIOS',
  'PYMES',
  'Entes Público',
  'Centro Comercial',
  'Postes',
  'Ductos',
];

const clean = (s: string) => s.replace(/[\t\r\n]+/g, ' ').trim();

export const rowVals = (zona: string, s: ZoneStats): (string | number)[] => [
  clean(zona),
  s.p,
  s.c,
  s.c * HP_PER_CONDO,
  s.pyme,
  s.ep,
  s.cc,
  s.poles,
  s.ducts,
];

/** Tabla TSV: se pega directo en Excel / Google Sheets con las 9 columnas exactas. */
export function reportTSV(rows: ReportRow[], total: ZoneStats): string {
  const lines = [REPORT_HEADERS.join('\t'), ...rows.map((r) => rowVals(r.zona, r.s).join('\t'))];
  if (rows.length > 1) lines.push(rowVals('TOTAL (sin duplicados)', total).join('\t'));
  return lines.join('\n');
}

/** Formato legible para WhatsApp (negritas con *). */
export function reportWhatsApp(rows: ReportRow[], total: ZoneStats): string {
  const out: string[] = [`*📊 REPORTE DE SECTORES* — ${todayStr()}`, `Sectores: ${rows.length}`, ''];
  for (const r of rows) {
    out.push(`*${clean(r.zona)}*`);
    out.push(`• HP: ${r.s.p} | PYMES: ${r.s.pyme} | Entes Público: ${r.s.ep}`);
    out.push(`• Condominios: ${r.s.c} (HP Condominios: ${r.s.c * HP_PER_CONDO}) | C. Comercial: ${r.s.cc}`);
    out.push(`• Postes: ${r.s.poles} | Ductos: ${r.s.ducts}`);
    out.push('');
  }
  if (rows.length > 1) {
    out.push('*TOTAL CONSOLIDADO*');
    out.push(`• HP: ${total.p} | PYMES: ${total.pyme} | Entes Público: ${total.ep}`);
    out.push(`• Condominios: ${total.c} (HP Condominios: ${total.c * HP_PER_CONDO}) | C. Comercial: ${total.cc}`);
    out.push(`• Postes: ${total.poles} | Ductos: ${total.ducts}`);
  }
  return out.join('\n').trim();
}

/** Desglose por sector de una métrica: "SECTOR\tValor" por línea + total. */
export function breakdownTSV(rows: ReportRow[], label: string, get: (s: ZoneStats) => number, total: ZoneStats): string {
  const lines = [`SECTOR\t${label}`, ...rows.map((r) => `${clean(r.zona)}\t${get(r.s)}`)];
  if (rows.length > 1) lines.push(`TOTAL\t${get(total)}`);
  return lines.join('\n');
}

/** Exporta un libro Excel con la estructura exacta: SECTOR | HP | CONDOMINIOS | HP CONDOMINIOS | PYMES | Entes Público | Centro Comercial | Postes | Ductos. */
export async function exportExcel(rows: ReportRow[], total: ZoneStats, data: ProcessResult, cats: Uint8Array) {
  const XLSX = await import('xlsx');

  // Hoja 1: Reporte con las 9 columnas exactas
  const aoa: (string | number)[][] = [REPORT_HEADERS, ...rows.map((r) => rowVals(r.zona, r.s))];
  if (rows.length > 1) aoa.push(rowVals('TOTAL (sin duplicados)', total));

  const ws1 = XLSX.utils.aoa_to_sheet(aoa);

  // Fórmula =C{row}*16 en HP CONDOMINIOS + formato numérico #,##0 en columnas B..I
  for (let rIdx = 1; rIdx < aoa.length; rIdx++) {
    const excelRow = rIdx + 1;
    for (let cIdx = 1; cIdx < REPORT_HEADERS.length; cIdx++) {
      const addr = XLSX.utils.encode_cell({ r: rIdx, c: cIdx });
      const cell = ws1[addr];
      if (!cell) continue;
      cell.z = '#,##0';
      if (cIdx === 3) {
        cell.f = `C${excelRow}*${HP_PER_CONDO}`;
      }
    }
  }

  ws1['!cols'] = [
    { wch: Math.max(26, ...rows.map((r) => r.zona.length + 3)) }, // SECTOR
    { wch: 12 }, // HP
    { wch: 15 }, // CONDOMINIOS
    { wch: 18 }, // HP CONDOMINIOS
    { wch: 12 }, // PYMES
    { wch: 16 }, // Entes Público
    { wch: 18 }, // Centro Comercial
    { wch: 12 }, // Postes
    { wch: 12 }, // Ductos
  ];
  ws1['!autofilter'] = {
    ref: XLSX.utils.encode_range({
      s: { r: 0, c: 0 },
      e: { r: rows.length, c: REPORT_HEADERS.length - 1 },
    }),
  };

  // Hoja 2: Prospectos por sector
  const pHead = ['SECTOR', 'Nombre', 'Clasificación', 'PYME', 'Ente Público', 'Latitud', 'Longitud', 'Código', 'Dirección', 'Etiquetas', 'Observaciones', 'Fecha de creación'];
  const pRows: (string | number)[][] = [pHead];
  // Hoja 3: Condominios por sector
  const cHead = ['SECTOR', 'Nombre', 'Tipo', 'Centro Comercial', 'Latitud', 'Longitud', 'Iluminado', 'Estado de implantación', 'Clientes', 'Inmuebles', 'Capacidad', 'Dirección', 'Etiquetas', 'Proyecto'];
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
  ws2['!cols'] = pHead.map((_, i) => ({ wch: [24, 22, 14, 6, 12, 12, 12, 10, 28, 20, 28, 20][i] }));
  const ws3 = XLSX.utils.aoa_to_sheet(cRows);
  ws3['!cols'] = cHead.map((_, i) => ({ wch: [24, 22, 18, 15, 12, 12, 10, 16, 9, 9, 9, 28, 24, 26][i] }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws1, 'Reporte');
  XLSX.utils.book_append_sheet(wb, ws2, 'Prospectos por sector');
  XLSX.utils.book_append_sheet(wb, ws3, 'Condominios por sector');
  XLSX.writeFile(wb, `Reporte_Sectores_OZMap_${fileStamp()}.xlsx`, { compression: true });
}
