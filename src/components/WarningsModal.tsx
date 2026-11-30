import { AlertTriangle, CheckCircle2, X } from 'lucide-react';
import type { ProcessStats } from '../types';
import { fmt } from '../lib/format';
import CopyButton from './CopyButton';

interface Props {
  warnings: string[];
  stats: ProcessStats;
  onClose: () => void;
}

export default function WarningsModal({ warnings, stats, onClose }: Props) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm" onClick={onClose}>
      <div
        className="flex max-h-[82vh] w-full max-w-2xl flex-col rounded-2xl border border-white/10 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-2.5">
            {warnings.length ? (
              <AlertTriangle className="h-5 w-5 text-amber-400" />
            ) : (
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            )}
            <div>
              <h3 className="text-base font-semibold text-white">Diagnóstico de carga y validación</h3>
              <p className="text-xs text-slate-400">Procesado en {fmt(stats.ms)} ms</p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 border-b border-white/10 px-5 py-3 text-xs sm:grid-cols-5">
          <Box title="Regiones" read={stats.regionsRead} skipped={stats.regionsSkipped} />
          <Box title="Condominios" read={stats.condosRead} skipped={stats.condosSkipped} />
          <Box title="Prospectos" read={stats.prospectsRead} skipped={stats.prospectsSkipped} />
          <Box title="Postes" read={stats.polesRead} skipped={stats.polesSkipped} />
          <Box title="Ductos" read={stats.ductsRead} skipped={stats.ductsSkipped} />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {warnings.length === 0 ? (
            <div className="py-8 text-center text-sm text-emerald-300">
              Todos los registros se cargaron sin errores ni coordenadas inválidas.
            </div>
          ) : (
            <ul className="space-y-1.5 font-mono text-xs text-amber-100/90">
              {warnings.map((w, i) => (
                <li key={i} className="rounded-lg border border-amber-500/20 bg-amber-500/[0.06] px-3 py-2">
                  {w}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/10 px-5 py-3">
          <span className="text-xs text-slate-500">{warnings.length} aviso(s) registrado(s)</span>
          <div className="flex gap-2">
            {warnings.length > 0 && (
              <CopyButton
                text={warnings.join('\n')}
                label="Lista de avisos"
                className="border border-white/10 bg-white/5 px-3 py-1.5 text-xs text-slate-200 hover:bg-white/10"
              >
                <span>Copiar avisos</span>
              </CopyButton>
            )}
            <button
              onClick={onClose}
              className="rounded-lg bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-400"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function Box({ title, read, skipped }: { title: string; read: number; skipped: number }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-2.5">
      <div className="text-slate-400">{title}</div>
      <div className="mt-1 flex items-baseline justify-between">
        <span className="font-mono text-sm font-semibold text-white">{fmt(read - skipped)} válidos</span>
        {skipped > 0 && <span className="font-mono text-[11px] text-amber-400">{fmt(skipped)} omitidos</span>}
      </div>
    </div>
  );
}
