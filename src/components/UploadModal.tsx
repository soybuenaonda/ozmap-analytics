import { useRef, useState, type DragEvent } from 'react';
import { Building2, FileSpreadsheet, FileText, Loader2, MapPin, Play, Shapes, Upload, UtilityPole, Waypoints, X } from 'lucide-react';
import type { FileSlot } from '../types';
import { fmtBytes } from '../lib/format';

export type FileMap = Partial<Record<FileSlot, File>>;

interface SlotDef {
  key: FileSlot;
  title: string;
  ext: string;
  accept: string;
  hint: string;
  Icon: typeof MapPin;
  color: string;
  optional?: boolean;
}

const MAIN_SLOTS: SlotDef[] = [
  { key: 'regions', title: 'Regiones', ext: '.csv', accept: '.csv,.txt,.xlsx', hint: 'Nombre, Polígono, Tipo, Color…', Icon: Shapes, color: 'text-amber-400' },
  { key: 'condos', title: 'Condominios', ext: '.xlsx', accept: '.xlsx,.xls,.csv', hint: 'Nombre, Tipo, Latitud, Longitud…', Icon: Building2, color: 'text-rose-400' },
  { key: 'prospects', title: 'Prospectos', ext: '.xlsx', accept: '.xlsx,.xls,.csv', hint: 'Nombre, Latitud, Longitud, Etiquetas…', Icon: MapPin, color: 'text-sky-400' },
];

const OPTIONAL_SLOTS: SlotDef[] = [
  { key: 'poles', title: 'Postes', ext: '.csv / .xlsx', accept: '.csv,.txt,.xlsx,.xls', hint: 'Nombre, Latitud, Longitud, Cables, Usado…', Icon: UtilityPole, color: 'text-amber-300', optional: true },
  { key: 'ducts', title: 'Ductos', ext: '.csv / .xlsx', accept: '.csv,.txt,.xlsx,.xls', hint: 'Nombre, Puntos (lat;lng,…), Longitud (m)…', Icon: Waypoints, color: 'text-cyan-400', optional: true },
];

/** Asigna un archivo a un slot según su nombre / extensión. */
export function detectSlot(f: File, current: FileMap): FileSlot | null {
  const n = f.name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  if (/region|zona|poligon/.test(n)) return 'regions';
  if (/condomin|edificio|building/.test(n)) return 'condos';
  if (/prospect|cliente|lead/.test(n)) return 'prospects';
  if (/poste|pole|tanquilla/.test(n)) return 'poles';
  if (/ducto|duct|canaliz/.test(n)) return 'ducts';
  if (/\.(csv|txt)$/.test(n) && !current.regions) return 'regions';
  if (/\.(xlsx|xls)$/.test(n)) return !current.prospects ? 'prospects' : !current.condos ? 'condos' : null;
  return null;
}

interface Props {
  files: FileMap;
  onFiles: (f: FileMap) => void;
  onProcess: () => void;
  onClose?: () => void;
  processing: boolean;
  error?: string | null;
}

export default function UploadModal({ files, onFiles, onProcess, onClose, processing, error }: Props) {
  const [dragAll, setDragAll] = useState(false);
  const [dragSlot, setDragSlot] = useState<FileSlot | null>(null);
  const inputs = useRef<Partial<Record<FileSlot | 'all', HTMLInputElement | null>>>({});

  const addMany = (list: FileList | File[]) => {
    const next: FileMap = { ...files };
    for (const f of Array.from(list)) {
      const s = detectSlot(f, next);
      if (s) next[s] = f;
    }
    onFiles(next);
  };

  const onDropAll = (e: DragEvent) => {
    e.preventDefault();
    setDragAll(false);
    if (e.dataTransfer.files?.length) addMany(e.dataTransfer.files);
  };

  const count = Object.values(files).filter(Boolean).length;

  const renderSlot = ({ key, title, ext, accept, hint, Icon, color, optional }: SlotDef) => {
    const f = files[key];
    return (
      <div
        key={key}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragSlot(key);
        }}
        onDragLeave={() => setDragSlot(null)}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragSlot(null);
          setDragAll(false);
          const file = e.dataTransfer.files?.[0];
          if (file) onFiles({ ...files, [key]: file });
        }}
        onClick={() => inputs.current[key]?.click()}
        className={`group relative cursor-pointer rounded-xl border p-3.5 transition ${
          dragSlot === key
            ? 'border-indigo-400 bg-indigo-500/10'
            : f
              ? 'border-emerald-500/40 bg-emerald-500/[0.06]'
              : 'border-white/10 bg-white/[0.02] hover:border-white/25'
        }`}
      >
        <div className="flex items-center gap-2">
          <Icon className={`h-4 w-4 shrink-0 ${color}`} />
          <span className="text-sm font-medium text-slate-100">{title}</span>
          {optional && !f && <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[9px] uppercase tracking-wider text-slate-400">Opcional</span>}
          <span className="ml-auto rounded bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">{ext}</span>
        </div>
        {f ? (
          <div className="mt-2.5 flex items-center gap-2 text-sm">
            {/\.csv$/i.test(f.name) ? <FileText className="h-4 w-4 shrink-0 text-emerald-400" /> : <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-400" />}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs text-slate-200" title={f.name}>
                {f.name}
              </div>
              <div className="text-[11px] text-slate-500">{fmtBytes(f.size)}</div>
            </div>
            <button
              type="button"
              title="Quitar"
              onClick={(e) => {
                e.stopPropagation();
                const n = { ...files };
                delete n[key];
                onFiles(n);
              }}
              className="rounded p-1 text-slate-500 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <p className="mt-2 text-xs leading-relaxed text-slate-500">{hint}</p>
        )}
        <input
          ref={(el) => {
            inputs.current[key] = el;
          }}
          type="file"
          accept={accept}
          className="hidden"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onFiles({ ...files, [key]: file });
            e.target.value = '';
          }}
        />
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div
        className={`relative flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl border bg-slate-900 shadow-2xl transition ${dragAll ? 'border-indigo-400 ring-4 ring-indigo-500/30' : 'border-white/10'}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragAll(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget === e.target) setDragAll(false);
        }}
        onDrop={onDropAll}
      >
        <div className="flex items-start justify-between border-b border-white/10 px-6 py-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Cargar datos exportados de OZMap</h2>
            <p className="mt-1 text-xs text-slate-400">
              Arrastra tus archivos a la vez (se detectan automáticamente) o cárgalos uno por uno. Todo se procesa localmente en tu navegador.
            </p>
          </div>
          {onClose && (
            <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white" title="Cerrar">
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-6">
          <button
            type="button"
            onClick={() => inputs.current.all?.click()}
            className={`flex w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-6 py-5 transition ${
              dragAll ? 'border-indigo-400 bg-indigo-500/10' : 'border-white/15 hover:border-indigo-400/60 hover:bg-white/[0.03]'
            }`}
          >
            <Upload className="h-7 w-7 text-indigo-400" />
            <span className="text-sm font-medium text-slate-200">Suelta aquí tus archivos o haz clic para seleccionarlos</span>
            <span className="text-xs text-slate-500">Regiones · Condominios · Prospectos · Postes · Ductos</span>
          </button>
          <input
            ref={(el) => {
              inputs.current.all = el;
            }}
            type="file"
            multiple
            accept=".csv,.txt,.xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) addMany(e.target.files);
              e.target.value = '';
            }}
          />

          <div className="grid gap-3 sm:grid-cols-3">{MAIN_SLOTS.map(renderSlot)}</div>

          <div>
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Infraestructura (opcional / situacional)
            </div>
            <div className="grid gap-3 sm:grid-cols-2">{OPTIONAL_SLOTS.map(renderSlot)}</div>
          </div>

          {error && <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">{error}</div>}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
          <span className="text-xs text-slate-500">
            {count} archivo(s) seleccionado(s) · {files.regions ? 'Cruce espacial habilitado' : 'Puedes cargar cualquier combinación'}
          </span>
          <button
            type="button"
            disabled={!count || processing}
            onClick={onProcess}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-500/20 transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            Procesar y visualizar
          </button>
        </div>
      </div>
    </div>
  );
}

export function ProgressOverlay({ stage, pct }: { stage: string; pct: number }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
          <span className="font-medium text-white">Procesando datos…</span>
          <span className="ml-auto font-mono text-sm text-slate-400">{Math.round(pct)}%</span>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/5">
          <div className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-[width] duration-200" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-3 truncate text-sm text-slate-400">{stage}</p>
        <p className="mt-1 text-xs text-slate-600">El procesamiento corre en un Web Worker: la interfaz no se congela.</p>
      </div>
    </div>
  );
}
