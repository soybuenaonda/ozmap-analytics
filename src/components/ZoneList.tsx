import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { Building2, CheckSquare, Crosshair, MapPin, Search, Square, X, XCircle } from 'lucide-react';
import type { Region, TipoInfo, ZoneStats } from '../types';
import { fmt } from '../lib/format';

interface Props {
  regions: Region[];
  regionStats: ZoneStats[];
  regionTipos: TipoInfo[];
  visibleTipos: Set<string>;
  showRegions: boolean;
  selected: Set<number>;
  anchorId: number | null;
  multiMode: boolean;
  onlySelected: boolean;
  onOnlySelectedChange: (v: boolean) => void;
  onSelect: (s: Set<number>) => void;
  onAnchorChange: (id: number | null) => void;
  onFocus: (id: number) => void;
}

type SortKey = 'name' | 'p' | 'c';

export default function ZoneList({
  regions,
  regionStats,
  regionTipos,
  visibleTipos,
  showRegions,
  selected,
  anchorId,
  multiMode,
  onlySelected,
  onOnlySelectedChange,
  onSelect,
  onAnchorChange,
  onFocus,
}: Props) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortKey>('name');
  const [shiftDown, setShiftDown] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Shift') setShiftDown(false);
    };
    const blur = () => setShiftDown(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    };
  }, []);

  const list = useMemo(() => {
    const nq = q.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const l = regions.filter((r) => {
      if (!showRegions || !visibleTipos.has(r.tipo)) return false;
      if (onlySelected && !selected.has(r.id)) return false;
      if (!nq) return true;
      return `${r.name} ${r.tipo}`.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(nq);
    });
    if (sort === 'name') l.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
    else l.sort((a, b) => (regionStats[b.id]?.[sort] ?? 0) - (regionStats[a.id]?.[sort] ?? 0));
    return l;
  }, [regions, regionStats, visibleTipos, showRegions, q, sort, onlySelected, selected]);

  const hiddenSelected = useMemo(() => [...selected].filter((id) => !list.some((r) => r.id === id)).length, [selected, list]);

  /** Índice del ancla en la lista visible (con fallback a la primera zona ya seleccionada). */
  const anchorIdx = useMemo(() => {
    if (anchorId != null) {
      const i = list.findIndex((r) => r.id === anchorId);
      if (i >= 0) return i;
    }
    if (selected.size > 0) {
      const i = list.findIndex((r) => selected.has(r.id));
      if (i >= 0) return i;
    }
    return -1;
  }, [anchorId, list, selected]);

  const previewRange = useMemo<[number, number] | null>(() => {
    if (!shiftDown || hoverIdx == null || anchorIdx < 0) return null;
    return anchorIdx <= hoverIdx ? [anchorIdx, hoverIdx] : [hoverIdx, anchorIdx];
  }, [shiftDown, hoverIdx, anchorIdx]);

  const selectRange = (targetIdx: number, additive: boolean) => {
    if (anchorIdx < 0) {
      const id = list[targetIdx]?.id;
      if (id == null) return;
      onAnchorChange(id);
      const n = additive ? new Set(selected) : new Set<number>();
      n.add(id);
      onSelect(n);
      return;
    }
    const [s, t] = anchorIdx <= targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx];
    const n = additive ? new Set(selected) : new Set<number>();
    for (let i = s; i <= t; i++) n.add(list[i].id);
    onSelect(n);
  };

  const toggleOne = (id: number) => {
    const n = new Set(selected);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    onAnchorChange(id);
    onSelect(n);
  };

  const handleRowClick = (e: ReactMouseEvent, id: number, idx: number) => {
    if (e.shiftKey) {
      e.preventDefault();
      // Conserva otras selecciones previas si ya está en modo múltiple o pulsando Ctrl/Cmd
      selectRange(idx, e.ctrlKey || e.metaKey || multiMode);
      return;
    }
    if (e.ctrlKey || e.metaKey || multiMode) {
      toggleOne(id);
      return;
    }
    onAnchorChange(id);
    if (selected.size === 1 && selected.has(id)) onSelect(new Set());
    else onSelect(new Set([id]));
  };

  const handleCheckboxClick = (e: ReactMouseEvent, id: number, idx: number) => {
    e.stopPropagation();
    if (e.shiftKey) {
      e.preventDefault();
      // Con checkbox + Shift siempre añade el rango sin borrar otras zonas ya marcadas
      selectRange(idx, true);
      return;
    }
    toggleOne(id);
  };

  const allVisibleSelected = list.length > 0 && list.every((r) => selected.has(r.id));

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar zona…"
            className="w-full rounded-lg border border-white/10 bg-slate-950/50 py-2 pl-8 pr-8 text-sm text-slate-200 outline-none placeholder:text-slate-600 focus:border-indigo-400"
          />
          {q && (
            <button onClick={() => setQ('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-500 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="flex gap-1.5">
          <button
            onClick={() => {
              const n = new Set(selected);
              if (allVisibleSelected) list.forEach((r) => n.delete(r.id));
              else list.forEach((r) => n.add(r.id));
              onSelect(n);
            }}
            disabled={!list.length}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-indigo-500/15 px-2 py-1.5 text-xs font-medium text-indigo-200 transition hover:bg-indigo-500/25 disabled:opacity-40"
          >
            {allVisibleSelected ? <Square className="h-3.5 w-3.5" /> : <CheckSquare className="h-3.5 w-3.5" />}
            {allVisibleSelected ? 'Quitar visibles' : `Seleccionar todas (${list.length})`}
          </button>
          <button
            onClick={() => {
              onSelect(new Set());
              onAnchorChange(null);
            }}
            disabled={!selected.size}
            className="flex items-center gap-1.5 rounded-lg bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/10 disabled:opacity-40"
          >
            <XCircle className="h-3.5 w-3.5" /> Limpiar
          </button>
        </div>

        {regionTipos.length > 1 && (
          <div className="flex flex-wrap gap-1">
            {regionTipos
              .filter((t) => visibleTipos.has(t.tipo))
              .map((t) => {
                const hasSelected = regions.some((r) => r.tipo === t.tipo && selected.has(r.id));
                return (
                  <div
                    key={t.tipo}
                    className={`inline-flex items-center overflow-hidden rounded-full border text-[11px] transition ${
                      hasSelected
                        ? 'border-white/20 bg-white/[0.05] text-slate-200'
                        : 'border-white/10 text-slate-400 hover:border-white/25'
                    }`}
                  >
                    <button
                      type="button"
                      title={`Seleccionar todas las zonas de tipo ${t.tipo} (Ctrl: añadir)`}
                      onClick={(e) => {
                        const n = e.ctrlKey || e.metaKey || multiMode ? new Set(selected) : new Set<number>();
                        regions.forEach((r) => r.tipo === t.tipo && n.add(r.id));
                        onSelect(n);
                      }}
                      className="flex items-center gap-1 py-0.5 pl-2 pr-1.5 transition hover:bg-white/5 hover:text-slate-100"
                    >
                      <i className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.color }} />
                      <span>{t.tipo}</span>
                    </button>
                    <button
                      type="button"
                      title={`Desactivar todos los sectores de tipo ${t.tipo}`}
                      aria-label={`Desactivar todos los sectores de tipo ${t.tipo}`}
                      onClick={() => {
                        const n = new Set(selected);
                        let changed = false;
                        regions.forEach((r) => {
                          if (r.tipo === t.tipo && n.delete(r.id)) changed = true;
                        });
                        if (!changed) return;
                        if (anchorId != null && !n.has(anchorId)) onAnchorChange(null);
                        onSelect(n);
                      }}
                      className="flex h-full items-center border-l border-white/10 px-1.5 py-0.5 text-rose-500 transition hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <X className="h-3 w-3 stroke-[2.5]" />
                    </button>
                  </div>
                );
              })}
          </div>
        )}

        <div className="flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex gap-0.5 rounded-md bg-white/5 p-0.5">
            {(
              [
                ['name', 'A-Z'],
                ['p', 'Prosp.'],
                ['c', 'Cond.'],
              ] as [SortKey, string][]
            ).map(([k, l]) => (
              <button key={k} onClick={() => setSort(k)} className={`rounded px-2 py-0.5 ${sort === k ? 'bg-white/10 text-slate-100' : 'hover:text-slate-300'}`}>
                {l}
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-1.5" title="Muestra solo las zonas seleccionadas en la lista y en el mapa">
            <input
              type="checkbox"
              className="accent-yellow-400"
              checked={onlySelected}
              onChange={(e) => onOnlySelectedChange(e.target.checked)}
            />
            <span className={onlySelected ? 'font-medium text-yellow-300' : ''}>Solo seleccionadas</span>
          </label>
        </div>
      </div>

      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1" onMouseLeave={() => setHoverIdx(null)}>
        {list.length === 0 && <p className="py-8 text-center text-sm text-slate-500">{regions.length ? 'Ninguna zona coincide con los filtros' : 'Carga un archivo de Regiones'}</p>}
        <ul className="space-y-0.5">
          {list.map((r, idx) => {
            const s = regionStats[r.id];
            const on = selected.has(r.id);
            const inPreview = !on && previewRange != null && idx >= previewRange[0] && idx <= previewRange[1];
            const isAnchor = anchorId === r.id;
            return (
              <li
                key={r.id}
                onMouseEnter={() => setHoverIdx(idx)}
                onMouseDown={(e) => {
                  if (e.shiftKey) e.preventDefault();
                }}
                onClick={(e) => handleRowClick(e, r.id, idx)}
                className={`group flex cursor-pointer select-none items-center gap-2.5 rounded-lg border px-2 py-1.5 transition ${
                  on
                    ? 'border-yellow-400/45 bg-yellow-400/12'
                    : inPreview
                      ? 'border-dashed border-yellow-400/40 bg-yellow-400/[0.06]'
                      : 'border-transparent hover:bg-white/5'
                }`}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onMouseDown={(e) => {
                    if (e.shiftKey) e.preventDefault();
                  }}
                  onClick={(e) => handleCheckboxClick(e, r.id, idx)}
                  onChange={() => {}}
                  className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-yellow-400"
                />
                <i className="h-3 w-3 shrink-0 rounded-sm border" style={{ background: r.fill + 'aa', borderColor: r.border }} />
                <div className="min-w-0 flex-1">
                  <div className={`flex items-center gap-1.5 truncate text-[13px] ${on ? 'font-medium text-white' : 'text-slate-300'}`} title={r.name}>
                    <span className="truncate">{r.name}</span>
                    {isAnchor && shiftDown && (
                      <span className="shrink-0 rounded bg-yellow-400/20 px-1 text-[9px] font-semibold uppercase text-yellow-300">inicio</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span className="truncate">{r.tipo}</span>
                    <span className="flex items-center gap-0.5" title="Prospectos">
                      <MapPin className="h-3 w-3" />
                      {fmt(s?.p ?? 0)}
                    </span>
                    <span className="flex items-center gap-0.5" title="Condominios">
                      <Building2 className="h-3 w-3" />
                      {fmt(s?.c ?? 0)}
                    </span>
                  </div>
                </div>
                <button
                  title="Centrar en el mapa"
                  onClick={(e) => {
                    e.stopPropagation();
                    onFocus(r.id);
                  }}
                  className="rounded p-1 text-slate-500 opacity-0 transition hover:bg-white/10 hover:text-white group-hover:opacity-100"
                >
                  <Crosshair className="h-3.5 w-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div className="border-t border-white/5 pt-2 text-[11px] text-slate-500">
        {selected.size} seleccionada(s){hiddenSelected > 0 && ` · ${hiddenSelected} oculta(s) por filtros`} · <b className="text-slate-400">Shift+clic</b>: rango entre zonas · <b className="text-slate-400">Ctrl</b>: añadir
      </div>
    </div>
  );
}
