import { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Crosshair,
  Download,
  FileSpreadsheet,
  Info,
  List,
  MapPin,
  MessageSquare,
  Sparkles,
  Star,
  Table as TableIcon,
  X,
} from 'lucide-react';
import type { ProcessResult, TipoInfo, ZoneStats } from '../types';
import { CAT_COLORS } from '../lib/colors';
import { computeGlobalStats, computeUnionStats, emptyStats, isCC } from '../lib/analytics';
import { fmt } from '../lib/format';
import { breakdownTSV, exportExcel, HP_PER_CONDO, reportTSV, reportWhatsApp, rowVals, type ReportRow } from '../lib/report';
import CopyButton from './CopyButton';
import { useToast } from './Toast';

interface Props {
  data: ProcessResult | null;
  cats: Uint8Array;
  regionStats: ZoneStats[];
  condoTipos: TipoInfo[];
  selected: Set<number>;
  onClearSelection: () => void;
  onRemoveZone: (id: number) => void;
  onSelectAllVisible: () => void;
  visibleCount: number;
  onFocusZone: (id: number) => void;
}

export default function MetricsPanel({
  data,
  cats,
  regionStats,
  condoTipos,
  selected,
  onClearSelection,
  onRemoveZone,
  onSelectAllVisible,
  visibleCount,
  onFocusZone,
}: Props) {
  const { toast } = useToast();
  const [exporting, setExporting] = useState(false);
  const [showTable, setShowTable] = useState(true);

  const selectedIds = useMemo(() => {
    if (!data) return [];
    return [...selected]
      .filter((id) => id >= 0 && id < data.regions.length)
      .sort((a, b) => data.regions[a].name.localeCompare(data.regions[b].name, 'es', { numeric: true }));
  }, [data, selected]);

  const rows: ReportRow[] = useMemo(() => {
    if (!data) return [];
    return selectedIds.map((id) => ({
      id,
      zona: data.regions[id].name,
      tipo: data.regions[id].tipo,
      s: regionStats[id] ?? emptyStats(),
    }));
  }, [data, selectedIds, regionStats]);

  const union = useMemo(() => {
    if (!data || !selectedIds.length) return null;
    return computeUnionStats(selectedIds, data, cats);
  }, [data, selectedIds, cats]);

  const sumRaw = useMemo(() => {
    let p = 0;
    let c = 0;
    let poles = 0;
    let ducts = 0;
    for (const r of rows) {
      p += r.s.p;
      c += r.s.c;
      poles += r.s.poles;
      ducts += r.s.ducts;
    }
    return { p, c, poles, ducts };
  }, [rows]);

  const globalStats = useMemo(() => (data ? computeGlobalStats(data, cats) : null), [data, cats]);

  const hasOverlap =
    union != null &&
    rows.length > 1 &&
    (sumRaw.p !== union.p || sumRaw.c !== union.c || sumRaw.poles !== union.poles || sumRaw.ducts !== union.ducts);

  const activeCondoTipos = useMemo(() => {
    if (!union) return condoTipos;
    // Mostrar todos los tipos detectados en el dataset, priorizando los que tienen conteo > 0 en la selección
    const existing = new Set(condoTipos.map((t) => t.tipo));
    const extra: TipoInfo[] = Object.keys(union.byTipo)
      .filter((k) => !existing.has(k))
      .map((tipo) => ({ tipo, count: union.byTipo[tipo], color: '#64748b', cc: isCC(tipo) }));
    return [...condoTipos, ...extra];
  }, [condoTipos, union]);

  const handleExport = async () => {
    if (!data || !union || !rows.length) return;
    setExporting(true);
    try {
      await exportExcel(rows, union, data, cats);
      toast('Excel descargado correctamente', 'success', `${rows.length} sector(es) exportados`);
    } catch (e) {
      toast('Error al exportar a Excel', 'error', e instanceof Error ? e.message : String(e));
    } finally {
      setExporting(false);
    }
  };

  if (!data) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-400">
          <Sparkles className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold text-slate-200">Sin datos cargados</h3>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
          Carga tus archivos exportados desde OZMap para visualizar métricas espaciales y generar reportes al instante.
        </p>
      </div>
    );
  }

  /* ------------------------------------------------ Estado sin selección: resumen global */
  if (!selectedIds.length || !union) {
    return (
      <div className="flex h-full flex-col overflow-y-auto p-4">
        <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.06] p-4">
          <h3 className="text-sm font-semibold text-white">Selecciona una o más zonas</h3>
          <p className="mt-1 text-xs leading-relaxed text-slate-400">
            Haz clic sobre cualquier polígono en el mapa (usa <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-slate-200">Shift</kbd> o{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-slate-200">Ctrl</kbd> para añadir) o selecciónalas desde la lista de Zonas.
          </p>
          {visibleCount > 0 && (
            <button
              onClick={onSelectAllVisible}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-2 text-xs font-semibold text-white shadow transition hover:bg-indigo-400"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Seleccionar todas las zonas visibles ({visibleCount})
            </button>
          )}
        </div>

        {globalStats && (
          <div className="mt-4 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Resumen total del archivo</div>

            <div className="grid grid-cols-2 gap-2">
              <StatCard label="Regiones" value={data.regions.length} accent="text-amber-300" />
              <StatCard label="Prospectos" value={globalStats.p} accent="text-sky-300" />
              <StatCard label="PYMES" value={globalStats.pyme} accent="text-purple-300" />
              <StatCard label="EP" value={globalStats.ep} accent="text-orange-300" />
              <StatCard label="Condominios" value={globalStats.c} accent="text-emerald-300" />
              <StatCard label="C. Comerciales" value={globalStats.cc} accent="text-rose-300" />
            </div>

            {data.regions.length > 0 && (globalStats.pOutside > 0 || globalStats.cOutside > 0) && (
              <div className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3 text-xs text-slate-400">
                <div className="flex items-center gap-1.5 font-medium text-slate-300">
                  <Info className="h-3.5 w-3.5 text-slate-400" /> Puntos fuera de regiones
                </div>
                <div className="mt-1.5 flex justify-between text-[11px]">
                  <span>Prospectos sin zona:</span>
                  <span className="font-mono text-slate-200">{fmt(globalStats.pOutside)}</span>
                </div>
                <div className="mt-0.5 flex justify-between text-[11px]">
                  <span>Condominios sin zona:</span>
                  <span className="font-mono text-slate-200">{fmt(globalStats.cOutside)}</span>
                </div>
              </div>
            )}

            <div className="rounded-lg border border-white/[0.06] bg-white/[0.015] p-3 text-[11px] text-slate-500">
              Procesado en <span className="font-mono text-slate-300">{data.stats.ms} ms</span>
              {data.stats.prospectsSkipped + data.stats.condosSkipped + data.stats.regionsSkipped > 0 && (
                <span>
                  {' '}
                  · {fmt(data.stats.prospectsSkipped + data.stats.condosSkipped + data.stats.regionsSkipped)} registro(s) omitidos por coordenadas inválidas
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ------------------------------------------------ Estado con selección */
  const zoneNamesNewline = rows.map((r) => r.zona).join('\n');
  const zoneNamesComma = rows.map((r) => r.zona).join(', ');
  const single = rows.length === 1;

  return (
    <div className="flex h-full flex-col">
      {/* Cabecera de selección */}
      <div className="border-b border-white/10 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-yellow-400">
              {single ? '1 zona seleccionada' : `${rows.length} zonas seleccionadas`}
            </div>
            <h2 className="truncate text-sm font-semibold text-white" title={single ? rows[0].zona : zoneNamesComma}>
              {single ? rows[0].zona : `${rows[0].zona} + ${rows.length - 1} más`}
            </h2>
          </div>
          <button
            onClick={onClearSelection}
            title="Limpiar selección"
            className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Botones de copiado rápido de nombres */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <CopyButton
            text={zoneNamesNewline}
            label={single ? 'Nombre de zona' : `Nombres (${rows.length}, por línea)`}
            className="border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
          >
            <span>{single ? 'Copiar nombre' : 'Copiar lista (líneas)'}</span>
          </CopyButton>
          {!single && (
            <CopyButton
              text={zoneNamesComma}
              label={`Nombres (${rows.length}, con comas)`}
              className="border border-white/10 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-white/10"
            >
              <span>Separados por coma</span>
            </CopyButton>
          )}
        </div>

        {/* Chips de zonas cuando hay varias (máx 10 visibles + indicador) */}
        {!single && (
          <div className="mt-2 flex max-h-20 flex-wrap gap-1 overflow-y-auto pr-1">
            {rows.map((r) => (
              <span
                key={r.id}
                className="inline-flex items-center gap-1 rounded-md border border-yellow-400/25 bg-yellow-400/10 px-1.5 py-0.5 text-[11px] text-yellow-100"
              >
                <button
                  type="button"
                  onClick={() => onFocusZone(r.id)}
                  className="max-w-[140px] truncate hover:underline"
                  title={`Centrar en ${r.zona}`}
                >
                  {r.zona}
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveZone(r.id)}
                  className="text-yellow-300/70 hover:text-white"
                  title="Quitar de la selección"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Cuerpo con scroll */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
        {hasOverlap && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span>
              Algunas zonas seleccionadas se superponen (ej. Municipio + Planificación). Los totales consolidados eliminan duplicados automáticamente.
            </span>
          </div>
        )}

        {/* Acciones principales de Reporte */}
        <div className="space-y-1.5">
          <CopyButton
            text={() => reportTSV(rows, union)}
            label="Reporte completo (Excel / Sheets)"
            size="sm"
            className="w-full justify-center bg-indigo-500 px-3 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-500/20 hover:bg-indigo-400"
          >
            <FileSpreadsheet className="h-4 w-4" />
            <span>Copiar Reporte Completo (Excel / Sheets)</span>
          </CopyButton>

          <div className="grid grid-cols-2 gap-1.5">
            <CopyButton
              text={() => reportWhatsApp(rows, union)}
              label="Reporte para WhatsApp"
              className="justify-center border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/20"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>WhatsApp</span>
            </CopyButton>

            <button
              type="button"
              onClick={handleExport}
              disabled={exporting}
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-200 transition hover:bg-sky-500/20 active:scale-95 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{exporting ? 'Exportando…' : 'Exportar Excel'}</span>
            </button>
          </div>
        </div>

        {/* Bloque Prospectos */}
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MapPin className="h-4 w-4 text-sky-400" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">Prospectos</span>
            </div>
            <div className="flex items-center gap-1">
              <CopyButton text={String(union.p)} label="Total de prospectos" title="Copiar total consolidado" />
              {!single && (
                <CopyButton
                  text={() => breakdownTSV(rows, 'Prospectos Totales', (s) => s.p, union)}
                  label="Prospectos por zona"
                  title="Copiar desglose de prospectos por zona"
                  className="border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/10"
                >
                  <List className="h-3 w-3" />
                  <span>Por zona</span>
                </CopyButton>
              )}
            </div>
          </div>

          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold text-white">{fmt(union.p)}</span>
            <span className="text-[11px] text-slate-500">{single ? 'en esta zona' : 'consolidado'}</span>
          </div>

          <div className="mt-2.5 space-y-1.5 border-t border-white/[0.06] pt-2.5">
            <MetricRow
              dot={CAT_COLORS.pyme}
              label="PYMES"
              value={union.pyme}
              copyValue={String(union.pyme)}
              copyBreakdown={!single ? () => breakdownTSV(rows, 'PYMES', (s) => s.pyme, union) : undefined}
            />
            <MetricRow
              dot={CAT_COLORS.ep}
              label="EP"
              value={union.ep}
              copyValue={String(union.ep)}
              copyBreakdown={!single ? () => breakdownTSV(rows, 'EP', (s) => s.ep, union) : undefined}
            />
            <MetricRow
              dot={CAT_COLORS.std}
              label="Estándar / Otros"
              value={union.std}
              copyValue={String(union.std)}
              copyBreakdown={!single ? () => breakdownTSV(rows, 'Estándar / Otros', (s) => s.std, union) : undefined}
            />
          </div>
        </div>

        {/* Bloque Condominios */}
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Building2 className="h-4 w-4 text-rose-400" />
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">Condominios</span>
            </div>
            <div className="flex items-center gap-1">
              <CopyButton text={String(union.c)} label="Total de condominios" title="Copiar total consolidado" />
              {!single && (
                <CopyButton
                  text={() => breakdownTSV(rows, 'Condominios Totales', (s) => s.c, union)}
                  label="Condominios por zona"
                  title="Copiar desglose de condominios por zona"
                  className="border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/10"
                >
                  <List className="h-3 w-3" />
                  <span>Por zona</span>
                </CopyButton>
              )}
            </div>
          </div>

          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl font-bold text-white">{fmt(union.c)}</span>
            <span className="text-[11px] text-slate-400">
              HP Condominios: <b className="font-mono text-emerald-300">{fmt(union.c * HP_PER_CONDO)}</b>
            </span>
          </div>

          <div className="mt-2.5 space-y-1.5 border-t border-white/[0.06] pt-2.5">
            <MetricRow
              dot="#34d399"
              label={`HP Condominios (×${HP_PER_CONDO})`}
              value={union.c * HP_PER_CONDO}
              copyValue={String(union.c * HP_PER_CONDO)}
              copyBreakdown={!single ? () => breakdownTSV(rows, 'HP CONDOMINIOS', (s) => s.c * HP_PER_CONDO, union) : undefined}
            />
            {activeCondoTipos.length === 0 ? (
              <p className="text-xs text-slate-500">Sin condominios cargados</p>
            ) : (
              activeCondoTipos.map((t) => {
                const count = union.byTipo[t.tipo] ?? 0;
                return (
                  <MetricRow
                    key={t.tipo}
                    dot={t.color}
                    star={t.cc}
                    label={t.tipo}
                    value={count}
                    highlight={!!t.cc && count > 0}
                    copyValue={String(count)}
                    copyBreakdown={!single ? () => breakdownTSV(rows, t.tipo, (s) => s.byTipo[t.tipo] ?? 0, union) : undefined}
                  />
                );
              })
            )}
          </div>
        </div>

        {/* Tabla de desglose por sector */}
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025]">
          <button
            type="button"
            onClick={() => setShowTable(!showTable)}
            className="flex w-full items-center justify-between px-3 py-2.5 text-left"
          >
            <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <TableIcon className="h-3.5 w-3.5 text-indigo-400" />
              Desglose por sector ({rows.length})
            </span>
            <span className="text-[11px] text-slate-500">{showTable ? 'Ocultar' : 'Mostrar'}</span>
          </button>

          {showTable && (
            <div className="overflow-x-auto border-t border-white/[0.06]">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-slate-950/50 text-[10px] uppercase text-slate-500">
                  <tr>
                    <th className="px-2 py-2 font-medium">Sector</th>
                    <th className="px-1 py-2 text-right font-medium" title="HP (Total Prospectos)">HP</th>
                    <th className="px-1 py-2 text-right font-medium" title="Condominios">Cond.</th>
                    <th className="px-1 py-2 text-right font-medium text-emerald-300" title="HP Condominios (×16)">HP C.</th>
                    <th className="px-1 py-2 text-right font-medium text-purple-300">PYME</th>
                    <th className="px-1 py-2 text-right font-medium text-orange-300" title="Entes Público">EP</th>
                    <th className="px-1 py-2 text-right font-medium text-rose-300" title="Centro Comercial">C.C.</th>
                    <th className="w-6 px-1 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {rows.map((r) => (
                    <tr key={r.id} className="group hover:bg-white/[0.04]">
                      <td className="max-w-[110px] px-2 py-1.5">
                        <button
                          type="button"
                          onClick={() => onFocusZone(r.id)}
                          className="flex items-center gap-1 truncate text-left font-medium text-slate-200 hover:text-indigo-300"
                          title={`${r.zona} (${r.tipo}) — clic para centrar`}
                        >
                          <Crosshair className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-100" />
                          <span className="truncate">{r.zona}</span>
                        </button>
                      </td>
                      <td className="px-1 py-1.5 text-right font-mono text-slate-200">{fmt(r.s.p)}</td>
                      <td className="px-1 py-1.5 text-right font-mono text-slate-200">{fmt(r.s.c)}</td>
                      <td className="px-1 py-1.5 text-right font-mono text-emerald-300">{fmt(r.s.c * HP_PER_CONDO)}</td>
                      <td className="px-1 py-1.5 text-right font-mono text-purple-300">{fmt(r.s.pyme)}</td>
                      <td className="px-1 py-1.5 text-right font-mono text-orange-300">{fmt(r.s.ep)}</td>
                      <td className="px-1 py-1.5 text-right font-mono text-rose-300">{fmt(r.s.cc)}</td>
                      <td className="px-1 py-1.5 text-right">
                        <CopyButton
                          text={rowVals(r.zona, r.s).join('\t')}
                          label={`Fila ${r.zona}`}
                          title="Copiar fila para Excel"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
                {!single && (
                  <tfoot className="border-t border-white/10 bg-indigo-500/10 font-semibold text-white">
                    <tr>
                      <td className="px-2 py-2">TOTAL</td>
                      <td className="px-1 py-2 text-right font-mono">{fmt(union.p)}</td>
                      <td className="px-1 py-2 text-right font-mono">{fmt(union.c)}</td>
                      <td className="px-1 py-2 text-right font-mono text-emerald-200">{fmt(union.c * HP_PER_CONDO)}</td>
                      <td className="px-1 py-2 text-right font-mono text-purple-200">{fmt(union.pyme)}</td>
                      <td className="px-1 py-2 text-right font-mono text-orange-200">{fmt(union.ep)}</td>
                      <td className="px-1 py-2 text-right font-mono text-rose-200">{fmt(union.cc)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({ label, value, accent }: { label: string; value: number; accent: string }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
      <div className="text-[11px] text-slate-400">{label}</div>
      <div className={`mt-1 font-mono text-lg font-bold ${accent}`}>{fmt(value)}</div>
    </div>
  );
}

function MetricRow({
  dot,
  star,
  label,
  value,
  highlight,
  copyValue,
  copyBreakdown,
}: {
  dot: string;
  star?: boolean;
  label: string;
  value: number;
  highlight?: boolean;
  copyValue: string;
  copyBreakdown?: () => string;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 ${
        highlight ? 'bg-rose-500/10 ring-1 ring-rose-500/25' : 'hover:bg-white/[0.03]'
      }`}
    >
      <div className="flex min-w-0 items-center gap-2">
        {star ? (
          <Star className="h-3.5 w-3.5 shrink-0 fill-rose-500 text-rose-500" />
        ) : (
          <i className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: dot }} />
        )}
        <span className={`truncate text-xs ${highlight ? 'font-semibold text-rose-100' : 'text-slate-300'}`}>{label}</span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <span className={`font-mono text-xs font-semibold ${highlight ? 'text-rose-200' : 'text-slate-100'}`}>{fmt(value)}</span>
        <CopyButton text={copyValue} label={`${label}: ${value}`} title={`Copiar total de ${label}`} />
        {copyBreakdown && (
          <CopyButton
            text={copyBreakdown}
            label={`${label} por zona`}
            title={`Copiar desglose de ${label} por zona`}
            className="p-1 text-slate-500 hover:bg-white/10 hover:text-indigo-300"
          >
            <List className="h-3 w-3" />
          </CopyButton>
        )}
      </div>
    </div>
  );
}
