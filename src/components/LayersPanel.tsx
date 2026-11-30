import { useState, type ReactNode } from 'react';
import { Building2, ChevronDown, Eye, EyeOff, Layers, MapPin, Settings2, Shapes, Star, Type, UtilityPole, Waypoints } from 'lucide-react';
import type { Keywords, TipoInfo } from '../types';
import { CAT_COLORS, DUCT_COLOR, POLE_COLOR } from '../lib/colors';
import { fmt } from '../lib/format';
import type { Basemap } from './MapView';

interface Props {
  regionTipos: TipoInfo[];
  condoTipos: TipoInfo[];
  showRegions: boolean;
  setShowRegions: (v: boolean) => void;
  visibleRegionTipos: Set<string>;
  setVisibleRegionTipos: (s: Set<string>) => void;
  showLabels: boolean;
  setShowLabels: (v: boolean) => void;
  showProspects: boolean;
  setShowProspects: (v: boolean) => void;
  prospectCats: { std: boolean; pyme: boolean; ep: boolean };
  setProspectCats: (v: { std: boolean; pyme: boolean; ep: boolean }) => void;
  prospectCounts: { total: number; std: number; pyme: number; ep: number };
  cluster: boolean;
  setCluster: (v: boolean) => void;
  showCondos: boolean;
  setShowCondos: (v: boolean) => void;
  visibleCondoTipos: Set<string>;
  setVisibleCondoTipos: (s: Set<string>) => void;
  polesCount: number;
  showPoles: boolean;
  setShowPoles: (v: boolean) => void;
  ductsCount: number;
  ductsTotalM: number;
  showDucts: boolean;
  setShowDucts: (v: boolean) => void;
  basemap: Basemap;
  setBasemap: (b: Basemap) => void;
  keywords: Keywords;
  setKeywords: (k: Keywords) => void;
}

function Toggle({ on, onChange, title }: { on: boolean; onChange: (v: boolean) => void; title?: string }) {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!on);
      }}
      className={`relative h-5 w-9 shrink-0 rounded-full transition ${on ? 'bg-indigo-500' : 'bg-white/15'}`}
    >
      <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

function Check({ on, color }: { on: boolean; color: string }) {
  return (
    <span
      className="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition"
      style={{ borderColor: on ? color : 'rgba(255,255,255,0.25)', background: on ? color : 'transparent' }}
    >
      {on && (
        <svg viewBox="0 0 12 12" className="h-3 w-3 text-white">
          <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      )}
    </span>
  );
}

function Section({
  icon,
  title,
  on,
  setOn,
  children,
  extra,
}: {
  icon: ReactNode;
  title: string;
  on: boolean;
  setOn: (v: boolean) => void;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  return (
    <div className="rounded-xl border border-white/[0.07] bg-white/[0.025]">
      <div className="flex cursor-pointer select-none items-center gap-2.5 px-3 py-2.5" onClick={() => setOpen(!open)}>
        <ChevronDown className={`h-4 w-4 text-slate-500 transition ${open ? '' : '-rotate-90'}`} />
        {icon}
        <span className="flex-1 text-sm font-semibold text-slate-100">{title}</span>
        {extra}
        <Toggle on={on} onChange={setOn} title={on ? 'Ocultar capa' : 'Mostrar capa'} />
      </div>
      {open && <div className={`space-y-0.5 px-2 pb-2.5 transition ${on ? '' : 'pointer-events-none opacity-40'}`}>{children}</div>}
    </div>
  );
}

function ItemRow({ on, color, label, count, onClick, onSolo, icon }: { on: boolean; color: string; label: string; count: number; onClick: () => void; onSolo?: () => void; icon?: ReactNode }) {
  return (
    <div className="group flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-white/5" onClick={onClick}>
      <Check on={on} color={color} />
      {icon}
      <span className={`flex-1 truncate text-[13px] ${on ? 'text-slate-200' : 'text-slate-500'}`}>{label}</span>
      {onSolo && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSolo();
          }}
          className="hidden rounded px-1.5 text-[10px] font-medium uppercase tracking-wide text-indigo-300 hover:bg-indigo-500/20 group-hover:block"
          title="Mostrar solo este tipo"
        >
          solo
        </button>
      )}
      <span className="rounded bg-white/5 px-1.5 py-0.5 font-mono text-[11px] text-slate-400">{fmt(count)}</span>
    </div>
  );
}

export default function LayersPanel(p: Props) {
  const [showRules, setShowRules] = useState(false);
  const toggleIn = (s: Set<string>, k: string) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  };

  return (
    <div className="space-y-3">
      {/* Mapa base */}
      <div className="grid grid-cols-4 gap-1 rounded-xl border border-white/[0.07] bg-white/[0.025] p-1">
        {(
          [
            ['streets', 'Calles'],
            ['light', 'Claro'],
            ['dark', 'Oscuro'],
            ['satellite', 'Satélite'],
          ] as [Basemap, string][]
        ).map(([k, l]) => (
          <button
            key={k}
            onClick={() => p.setBasemap(k)}
            className={`rounded-lg py-1.5 text-xs font-medium transition ${p.basemap === k ? 'bg-indigo-500 text-white shadow' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'}`}
          >
            {l}
          </button>
        ))}
      </div>

      {/* Regiones */}
      <Section
        icon={<Shapes className="h-4 w-4 text-amber-400" />}
        title="Regiones"
        on={p.showRegions}
        setOn={p.setShowRegions}
        extra={
          <button
            type="button"
            title={p.showLabels ? 'Ocultar etiquetas' : 'Mostrar etiquetas'}
            onClick={(e) => {
              e.stopPropagation();
              p.setShowLabels(!p.showLabels);
            }}
            className={`rounded p-1 ${p.showLabels ? 'text-slate-200' : 'text-slate-600'} hover:bg-white/10`}
          >
            <Type className="h-3.5 w-3.5" />
          </button>
        }
      >
        {p.regionTipos.length === 0 && <p className="px-2 py-1 text-xs text-slate-500">Sin regiones cargadas</p>}
        {p.regionTipos.map((t) => (
          <ItemRow
            key={t.tipo}
            on={p.visibleRegionTipos.has(t.tipo)}
            color={t.color}
            label={t.tipo}
            count={t.count}
            onClick={() => p.setVisibleRegionTipos(toggleIn(p.visibleRegionTipos, t.tipo))}
            onSolo={() => p.setVisibleRegionTipos(new Set([t.tipo]))}
          />
        ))}
        {p.regionTipos.length > 1 && (
          <div className="flex gap-1 px-2 pt-1">
            <button className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-white/5 hover:text-slate-200" onClick={() => p.setVisibleRegionTipos(new Set(p.regionTipos.map((t) => t.tipo)))}>
              <Eye className="h-3 w-3" /> Todos
            </button>
            <button className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:bg-white/5 hover:text-slate-200" onClick={() => p.setVisibleRegionTipos(new Set())}>
              <EyeOff className="h-3 w-3" /> Ninguno
            </button>
          </div>
        )}
      </Section>

      {/* Prospectos */}
      <Section icon={<MapPin className="h-4 w-4 text-sky-400" />} title="Prospectos" on={p.showProspects} setOn={p.setShowProspects}>
        <ItemRow on={p.prospectCats.std} color={CAT_COLORS.std} label="Estándar / Otros" count={p.prospectCounts.std} onClick={() => p.setProspectCats({ ...p.prospectCats, std: !p.prospectCats.std })} />
        <ItemRow on={p.prospectCats.pyme} color={CAT_COLORS.pyme} label="PYMES" count={p.prospectCounts.pyme} onClick={() => p.setProspectCats({ ...p.prospectCats, pyme: !p.prospectCats.pyme })} />
        <ItemRow on={p.prospectCats.ep} color={CAT_COLORS.ep} label="EP" count={p.prospectCounts.ep} onClick={() => p.setProspectCats({ ...p.prospectCats, ep: !p.prospectCats.ep })} />
        <div className="flex items-center gap-2 px-2 pt-1.5">
          <label className="flex flex-1 cursor-pointer items-center gap-2 text-xs text-slate-400">
            <Toggle on={p.cluster} onChange={p.setCluster} />
            Agrupar (clusters)
          </label>
          <button
            type="button"
            onClick={() => setShowRules(!showRules)}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] ${showRules ? 'bg-white/10 text-white' : 'text-slate-400 hover:bg-white/5'}`}
            title="Reglas de clasificación PYME / EP"
          >
            <Settings2 className="h-3 w-3" /> Reglas
          </button>
        </div>
        {showRules && (
          <div className="mx-2 mt-2 space-y-2 rounded-lg border border-white/10 bg-slate-950/50 p-2.5">
            <p className="text-[11px] leading-snug text-slate-500">
              Palabras clave (separadas por coma) buscadas como palabra completa en <b>Nombre</b> y <b>Etiquetas</b>, sin distinguir mayúsculas ni acentos.
            </p>
            <KwInput label="PYMES" color={CAT_COLORS.pyme} value={p.keywords.pyme} onChange={(v) => p.setKeywords({ ...p.keywords, pyme: v })} />
            <KwInput label="EP" color={CAT_COLORS.ep} value={p.keywords.ep} onChange={(v) => p.setKeywords({ ...p.keywords, ep: v })} />
            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-400">
              <input type="checkbox" className="accent-indigo-500" checked={p.keywords.searchObs} onChange={(e) => p.setKeywords({ ...p.keywords, searchObs: e.target.checked })} />
              Buscar también en Observaciones
            </label>
          </div>
        )}
      </Section>

      {/* Condominios */}
      <Section icon={<Building2 className="h-4 w-4 text-rose-400" />} title="Condominios" on={p.showCondos} setOn={p.setShowCondos}>
        {p.condoTipos.length === 0 && <p className="px-2 py-1 text-xs text-slate-500">Sin condominios cargados</p>}
        {p.condoTipos.map((t) => (
          <ItemRow
            key={t.tipo}
            on={p.visibleCondoTipos.has(t.tipo)}
            color={t.color}
            label={t.tipo}
            count={t.count}
            icon={t.cc ? <Star className="h-3.5 w-3.5 fill-rose-500 text-rose-500" /> : undefined}
            onClick={() => p.setVisibleCondoTipos(toggleIn(p.visibleCondoTipos, t.tipo))}
            onSolo={() => p.setVisibleCondoTipos(new Set([t.tipo]))}
          />
        ))}
      </Section>

      {/* Infraestructura situacional: Postes y Ductos (categoría única por cada uno) */}
      <div className="space-y-1.5 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Infraestructura</div>

        <div className="flex items-center justify-between gap-2 rounded-lg px-1 py-1">
          <div className="flex min-w-0 items-center gap-2">
            <UtilityPole className="h-4 w-4 shrink-0" style={{ color: POLE_COLOR }} />
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-slate-200">Postes</div>
              <div className="text-[11px] text-slate-500">{p.polesCount ? `${fmt(p.polesCount)} cargados` : 'Sin cargar'}</div>
            </div>
          </div>
          <Toggle on={p.showPoles && p.polesCount > 0} onChange={p.setShowPoles} title={p.showPoles ? 'Ocultar postes' : 'Mostrar postes'} />
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg px-1 py-1">
          <div className="flex min-w-0 items-center gap-2">
            <Waypoints className="h-4 w-4 shrink-0" style={{ color: DUCT_COLOR }} />
            <div className="min-w-0">
              <div className="text-[13px] font-medium text-slate-200">Ductos</div>
              <div className="text-[11px] text-slate-500">
                {p.ductsCount
                  ? `${fmt(p.ductsCount)} tramo(s)${p.ductsTotalM > 0 ? ` · ${fmt(Math.round(p.ductsTotalM))} m` : ''}`
                  : 'Sin cargar'}
              </div>
            </div>
          </div>
          <Toggle on={p.showDucts && p.ductsCount > 0} onChange={p.setShowDucts} title={p.showDucts ? 'Ocultar ductos' : 'Mostrar ductos'} />
        </div>
      </div>

      <div className="flex items-center gap-2 px-1 text-[11px] text-slate-600">
        <Layers className="h-3 w-3" /> Renderizado WebGL (MapLibre) · cruce espacial en Web Worker
      </div>
    </div>
  );
}

function KwInput({ label, color, value, onChange }: { label: string; color: string; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join(', '));
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
        <i className="h-2 w-2 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onChange(text.split(',').map((s) => s.trim()).filter(Boolean))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        }}
        className="w-full rounded-md border border-white/10 bg-slate-900 px-2 py-1 font-mono text-xs text-slate-200 outline-none focus:border-indigo-400"
      />
    </label>
  );
}
