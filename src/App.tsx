import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckSquare,
  Filter,
  Layers,
  ListChecks,
  Maximize2,
  MousePointerClick,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Radar,
  Shapes,
  Upload,
  UtilityPole,
  Waypoints,
  XCircle,
} from 'lucide-react';
import type { BBox, FileSlot, Keywords, ProcessResult, WorkerFile, WorkerIn, WorkerOut } from './types';
import { CAT_EP, CAT_PYME, classifyProspects, computeRegionStats, DEFAULT_KEYWORDS } from './lib/analytics';
import { condoTipos as buildCondoTipos, hasData, regionTipos as buildRegionTipos } from './lib/colors';
import { fmt } from './lib/format';
import { mergeBBox } from './lib/geo';
import MapView, { type Basemap } from './components/MapView';
import UploadModal, { detectSlot, ProgressOverlay, type FileMap } from './components/UploadModal';
import LayersPanel from './components/LayersPanel';
import ZoneList from './components/ZoneList';
import MetricsPanel from './components/MetricsPanel';
import WarningsModal from './components/WarningsModal';
import { useToast } from './components/Toast';

type LeftTab = 'layers' | 'zones';

export default function App() {
  const { toast } = useToast();

  // Archivos y datos procesados
  const [files, setFiles] = useState<FileMap>({});
  const [data, setData] = useState<ProcessResult | null>(null);
  const [uploadOpen, setUploadOpen] = useState(true);
  const [warningsOpen, setWarningsOpen] = useState(false);
  const [processing, setProcessing] = useState<{ stage: string; pct: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);

  // Paneles y navegación
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [leftTab, setLeftTab] = useState<LeftTab>('layers');
  const [basemap, setBasemap] = useState<Basemap>('streets');
  const [multiMode, setMultiMode] = useState(false);
  const [focus, setFocus] = useState<{ bbox: BBox; n: number } | null>(null);

  // Capas y filtros
  const [showRegions, setShowRegions] = useState(true);
  const [visibleRegionTipos, setVisibleRegionTipos] = useState<Set<string>>(new Set());
  const [showLabels, setShowLabels] = useState(true);
  const [showProspects, setShowProspects] = useState(true);
  const [prospectCats, setProspectCats] = useState({ std: true, pyme: true, ep: true });
  const [cluster, setCluster] = useState(true);
  const [showCondos, setShowCondos] = useState(true);
  const [visibleCondoTipos, setVisibleCondoTipos] = useState<Set<string>>(new Set());
  const [showPoles, setShowPoles] = useState(false);
  const [showDucts, setShowDucts] = useState(false);
  const [keywords, setKeywords] = useState<Keywords>(DEFAULT_KEYWORDS);

  // Selección de zonas
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [anchorId, setAnchorId] = useState<number | null>(null);
  const [onlySelected, setOnlySelected] = useState(false);

  // Derivados dinámicos
  const regionTipos = useMemo(() => (data ? buildRegionTipos(data.regions) : []), [data]);
  const condoTipos = useMemo(() => (data ? buildCondoTipos(data.condos) : []), [data]);
  const condoColors = useMemo(() => Object.fromEntries(condoTipos.map((t) => [t.tipo, t.color])), [condoTipos]);
  const ductsTotalM = useMemo(() => (data ? data.ducts.reduce((acc, d) => acc + (d.lengthM || 0), 0) : 0), [data]);

  const cats = useMemo(() => (data ? classifyProspects(data.prospects, keywords) : new Uint8Array(0)), [data, keywords]);
  const regionStats = useMemo(() => (data ? computeRegionStats(data, cats) : []), [data, cats]);

  const prospectCounts = useMemo(() => {
    let std = 0;
    let pyme = 0;
    let ep = 0;
    for (let i = 0; i < cats.length; i++) {
      const c = cats[i];
      if (!c) std++;
      if (c & CAT_PYME) pyme++;
      if (c & CAT_EP) ep++;
    }
    return { total: cats.length, std, pyme, ep };
  }, [cats]);

  const visibleRegionIds = useMemo(() => {
    if (!data || !showRegions) return [];
    return data.regions.filter((r) => visibleRegionTipos.has(r.tipo)).map((r) => r.id);
  }, [data, showRegions, visibleRegionTipos]);

  // Limpiar worker al desmontar
  useEffect(() => () => workerRef.current?.terminate(), []);

  // Drag & drop global sobre la ventana cuando el modal está cerrado
  useEffect(() => {
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (uploadOpen) return;
      const dropped = e.dataTransfer?.files;
      if (!dropped?.length) return;
      e.preventDefault();
      setFiles((prev) => {
        const next: FileMap = { ...prev };
        for (const f of Array.from(dropped)) {
          const slot = detectSlot(f, next);
          if (slot) next[slot] = f;
        }
        return next;
      });
      setUploadOpen(true);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [uploadOpen]);

  // Procesar archivos en Web Worker
  const handleProcess = useCallback(async () => {
    const entries = (Object.entries(files) as [FileSlot, File | undefined][]).filter((e): e is [FileSlot, File] => !!e[1]);
    if (!entries.length) return;

    setError(null);
    setProcessing({ stage: 'Leyendo archivos locales…', pct: 2 });

    try {
      const payload: WorkerIn = { type: 'process' };
      const transfer: Transferable[] = [];
      for (const [slot, file] of entries) {
        const buf = await file.arrayBuffer();
        const wf: WorkerFile = { name: file.name, buf };
        payload[slot] = wf;
        transfer.push(buf);
      }

      workerRef.current?.terminate();
      const worker = new Worker(new URL('./workers/processor.worker.ts', import.meta.url), { type: 'module' });
      workerRef.current = worker;

      worker.onmessage = (ev: MessageEvent<WorkerOut>) => {
        const msg = ev.data;
        if (msg.type === 'progress') {
          setProcessing({ stage: msg.stage, pct: msg.pct });
        } else if (msg.type === 'done') {
          const res = msg.result;
          setData(res);
          setSelected(new Set());
          setAnchorId(null);
          setOnlySelected(false);
          setVisibleRegionTipos(new Set(buildRegionTipos(res.regions).map((t) => t.tipo)));
          setVisibleCondoTipos(new Set(buildCondoTipos(res.condos).map((t) => t.tipo)));
          setShowRegions(true);
          setShowProspects(true);
          setShowCondos(true);
          setShowPoles(res.poles.length > 0);
          setShowDucts(res.ducts.length > 0);
          setProcessing(null);
          setUploadOpen(false);
          if (res.regions.length) setLeftTab('zones');
          const parts = [
            res.regions.length ? `${fmt(res.regions.length)} zonas` : '',
            res.prospects.length ? `${fmt(res.prospects.length)} prospectos` : '',
            res.condos.length ? `${fmt(res.condos.length)} condominios` : '',
            res.poles.length ? `${fmt(res.poles.length)} postes` : '',
            res.ducts.length ? `${fmt(res.ducts.length)} ductos` : '',
          ].filter(Boolean);
          toast('Datos procesados correctamente', 'success', `${parts.join(' · ')} (${res.stats.ms} ms)`);
          worker.terminate();
          workerRef.current = null;
        } else if (msg.type === 'error') {
          setProcessing(null);
          setError(msg.message);
          toast('Error al procesar archivos', 'error', msg.message);
          worker.terminate();
          workerRef.current = null;
        }
      };

      worker.onerror = (ev) => {
        setProcessing(null);
        const msg = ev.message || 'Error inesperado en el Web Worker';
        setError(msg);
        toast('Error en el procesamiento', 'error', msg);
        worker.terminate();
        workerRef.current = null;
      };

      worker.postMessage(payload, transfer);
    } catch (e) {
      setProcessing(null);
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      toast('No se pudieron leer los archivos', 'error', msg);
    }
  }, [files, toast]);

  // Interacciones de selección y enfoque
  const handleRegionClick = useCallback(
    (id: number, mode: 'single' | 'toggle' | 'range', rangeIds?: number[]) => {
      if (mode === 'range' && rangeIds && rangeIds.length > 0) {
        setSelected((prev) => {
          const n = new Set(prev);
          for (const rid of rangeIds) n.add(rid);
          return n;
        });
        setAnchorId(id);
        setRightOpen(true);
        return;
      }
      if (mode === 'toggle') {
        setSelected((prev) => {
          const n = new Set(prev);
          if (n.has(id)) n.delete(id);
          else n.add(id);
          return n;
        });
        setAnchorId(id);
        setRightOpen(true);
        return;
      }
      setSelected((prev) => {
        if (prev.size === 1 && prev.has(id)) {
          setAnchorId(null);
          return new Set();
        }
        setAnchorId(id);
        return new Set([id]);
      });
      setRightOpen(true);
    },
    [],
  );

  const handleBoxSelect = useCallback((ids: number[], additive: boolean) => {
    if (!ids.length) return;
    setSelected((prev) => {
      const n = additive ? new Set(prev) : new Set<number>();
      for (const id of ids) n.add(id);
      return n;
    });
    setAnchorId(ids[ids.length - 1]);
    setRightOpen(true);
  }, []);

  const focusZone = useCallback(
    (id: number) => {
      const r = data?.regions[id];
      if (!r) return;
      setFocus((prev) => ({ bbox: r.bbox, n: (prev?.n ?? 0) + 1 }));
    },
    [data],
  );

  const fitAll = useCallback(() => {
    if (!data) return;
    let bb: BBox | null = null;
    const targets = selected.size
      ? [...selected].map((id) => data.regions[id]).filter(Boolean)
      : data.regions.filter((r) => visibleRegionTipos.has(r.tipo));
    for (const r of targets) bb = mergeBBox(bb, r.bbox);
    if (!bb) {
      for (const r of data.regions) bb = mergeBBox(bb, r.bbox);
    }
    if (!bb) {
      for (const p of data.prospects) bb = mergeBBox(bb, [p.lng, p.lat, p.lng, p.lat]);
      for (const c of data.condos) bb = mergeBBox(bb, [c.lng, c.lat, c.lng, c.lat]);
      for (const po of data.poles) bb = mergeBBox(bb, [po.lng, po.lat, po.lng, po.lat]);
      for (const du of data.ducts) bb = mergeBBox(bb, du.bbox);
    }
    if (bb && Number.isFinite(bb[0])) setFocus((prev) => ({ bbox: bb!, n: (prev?.n ?? 0) + 1 }));
  }, [data, selected, visibleRegionTipos]);

  const selectAllVisible = useCallback(() => {
    if (!visibleRegionIds.length) return;
    setSelected(new Set(visibleRegionIds));
    setRightOpen(true);
  }, [visibleRegionIds]);

  const removeZone = useCallback((id: number) => {
    setSelected((prev) => {
      const n = new Set(prev);
      n.delete(id);
      return n;
    });
  }, []);

  const loaded = hasData(data);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Barra superior */}
      <header className="z-30 flex h-13 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-slate-900/95 px-3 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setLeftOpen(!leftOpen)}
            title={leftOpen ? 'Ocultar panel lateral' : 'Mostrar panel lateral'}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            {leftOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </button>

          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-sky-500 shadow-md shadow-indigo-500/25">
              <Radar className="h-4 w-4 text-white" />
            </div>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5 text-sm font-bold tracking-tight text-white">
                OZMap <span className="font-normal text-indigo-300">Analytics</span>
              </div>
              <div className="hidden text-[10px] text-slate-500 sm:block">Análisis geoespacial FTTH</div>
            </div>
          </div>

          {loaded && (
            <div className="ml-2 hidden items-center gap-1.5 border-l border-white/10 pl-3 text-[11px] lg:flex">
              {data.regions.length > 0 && <Pill color="bg-amber-400" label="Zonas" val={data.regions.length} />}
              {data.prospects.length > 0 && <Pill color="bg-sky-400" label="Prospectos" val={data.prospects.length} />}
              {data.condos.length > 0 && <Pill color="bg-rose-400" label="Condominios" val={data.condos.length} />}
              {data.poles.length > 0 && <Pill color="bg-amber-500" label="Postes" val={data.poles.length} />}
              {data.ducts.length > 0 && <Pill color="bg-cyan-400" label="Ductos" val={data.ducts.length} />}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {loaded && data.warnings.length > 0 && (
            <button
              type="button"
              onClick={() => setWarningsOpen(true)}
              className="flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-500/20"
              title="Ver avisos de validación de coordenadas"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              <span className="hidden sm:inline">{data.warnings.length} aviso(s)</span>
            </button>
          )}

          {loaded && (
            <button
              type="button"
              onClick={fitAll}
              title={selected.size ? 'Encuadrar zonas seleccionadas' : 'Encuadrar todas las zonas'}
              className="flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Encuadrar</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setError(null);
              setUploadOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white shadow shadow-indigo-500/25 transition hover:bg-indigo-400"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{loaded ? 'Cargar archivos' : 'Subir datos'}</span>
          </button>

          <button
            type="button"
            onClick={() => setRightOpen(!rightOpen)}
            title={rightOpen ? 'Ocultar panel de métricas' : 'Mostrar panel de métricas'}
            className={`relative rounded-lg p-1.5 transition ${
              selected.size > 0 && !rightOpen ? 'bg-yellow-400/15 text-yellow-300' : 'text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
          >
            {rightOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
            {selected.size > 0 && !rightOpen && (
              <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-yellow-400 px-1 text-[9px] font-bold text-slate-950">
                {selected.size}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Workspace principal */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Sidebar Izquierdo: Capas y Zonas */}
        {leftOpen && (
          <aside className="z-20 flex w-80 shrink-0 flex-col border-r border-white/10 bg-slate-900/95 backdrop-blur">
            <div className="grid grid-cols-2 gap-1 border-b border-white/10 p-2">
              <button
                type="button"
                onClick={() => setLeftTab('layers')}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                  leftTab === 'layers' ? 'bg-indigo-500 text-white shadow' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Capas
              </button>
              <button
                type="button"
                onClick={() => setLeftTab('zones')}
                className={`flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition ${
                  leftTab === 'zones' ? 'bg-indigo-500 text-white shadow' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                <Shapes className="h-3.5 w-3.5" />
                Zonas {data ? `(${data.regions.length})` : ''}
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-hidden p-3">
              {leftTab === 'layers' ? (
                <div className="h-full overflow-y-auto pr-0.5">
                  <LayersPanel
                    regionTipos={regionTipos}
                    condoTipos={condoTipos}
                    showRegions={showRegions}
                    setShowRegions={setShowRegions}
                    visibleRegionTipos={visibleRegionTipos}
                    setVisibleRegionTipos={setVisibleRegionTipos}
                    showLabels={showLabels}
                    setShowLabels={setShowLabels}
                    showProspects={showProspects}
                    setShowProspects={setShowProspects}
                    prospectCats={prospectCats}
                    setProspectCats={setProspectCats}
                    prospectCounts={prospectCounts}
                    cluster={cluster}
                    setCluster={setCluster}
                    showCondos={showCondos}
                    setShowCondos={setShowCondos}
                    visibleCondoTipos={visibleCondoTipos}
                    setVisibleCondoTipos={setVisibleCondoTipos}
                    polesCount={data?.poles.length ?? 0}
                    showPoles={showPoles}
                    setShowPoles={setShowPoles}
                    ductsCount={data?.ducts.length ?? 0}
                    ductsTotalM={ductsTotalM}
                    showDucts={showDucts}
                    setShowDucts={setShowDucts}
                    basemap={basemap}
                    setBasemap={setBasemap}
                    keywords={keywords}
                    setKeywords={setKeywords}
                  />
                </div>
              ) : (
                <ZoneList
                  regions={data?.regions ?? []}
                  regionStats={regionStats}
                  regionTipos={regionTipos}
                  visibleTipos={visibleRegionTipos}
                  showRegions={showRegions}
                  selected={selected}
                  anchorId={anchorId}
                  multiMode={multiMode}
                  onlySelected={onlySelected}
                  onOnlySelectedChange={setOnlySelected}
                  onSelect={(s) => {
                    setSelected(s);
                    if (s.size > 0) setRightOpen(true);
                    else setOnlySelected(false);
                  }}
                  onAnchorChange={setAnchorId}
                  onFocus={focusZone}
                />
              )}
            </div>
          </aside>
        )}

        {/* Mapa WebGL */}
        <main className="relative min-w-0 flex-1">
          <MapView
            data={data}
            cats={cats}
            regionStats={regionStats}
            selected={selected}
            anchorId={anchorId}
            showRegions={showRegions}
            visibleRegionTipos={visibleRegionTipos}
            showLabels={showLabels}
            showProspects={showProspects}
            prospectCats={prospectCats}
            cluster={cluster}
            showCondos={showCondos}
            visibleCondoTipos={visibleCondoTipos}
            condoColors={condoColors}
            showPoles={showPoles}
            showDucts={showDucts}
            basemap={basemap}
            multiMode={multiMode}
            onlySelected={onlySelected}
            focus={focus}
            onRegionClick={handleRegionClick}
            onBoxSelect={handleBoxSelect}
          />

          {/* Barra flotante de herramientas sobre el mapa */}
          {loaded && (data.regions.length > 0 || data.poles.length > 0 || data.ducts.length > 0) && (
            <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1.5">
              {data.regions.length > 0 && (
                <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-white/10 bg-slate-900/90 p-1 shadow-xl backdrop-blur">
                  <button
                    type="button"
                    onClick={() => setMultiMode(!multiMode)}
                    title="Al activar, cada clic en una zona la añade o quita sin abrir popups de puntos. También puedes usar Shift+clic (rango) o Shift+arrastrar (recuadro)."
                    className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                      multiMode ? 'bg-yellow-400 text-slate-950 shadow' : 'text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {multiMode ? <ListChecks className="h-3.5 w-3.5" /> : <MousePointerClick className="h-3.5 w-3.5" />}
                    <span>{multiMode ? 'Multiselección activa' : 'Selección múltiple'}</span>
                  </button>

                  <div className="h-4 w-px bg-white/10" />

                  <button
                    type="button"
                    onClick={selectAllVisible}
                    disabled={!visibleRegionIds.length}
                    className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-300 transition hover:bg-white/10 hover:text-white disabled:opacity-40"
                  >
                    <CheckSquare className="h-3.5 w-3.5 text-indigo-400" />
                    <span>Todas visibles ({visibleRegionIds.length})</span>
                  </button>

                  {selected.size > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setOnlySelected(!onlySelected)}
                        title="Ocultar en el mapa y en la lista las zonas no seleccionadas"
                        className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                          onlySelected
                            ? 'bg-indigo-500 text-white shadow'
                            : 'text-slate-300 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <Filter className="h-3.5 w-3.5" />
                        <span>Solo seleccionadas</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setSelected(new Set());
                          setAnchorId(null);
                          setOnlySelected(false);
                        }}
                        className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/15"
                      >
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Limpiar ({selected.size})</span>
                      </button>
                    </>
                  )}
                </div>
              )}

              {(data.poles.length > 0 || data.ducts.length > 0) && (
                <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-white/10 bg-slate-900/90 p-1 shadow-xl backdrop-blur">
                  {data.poles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPoles(!showPoles)}
                      title={showPoles ? 'Ocultar postes' : 'Mostrar postes'}
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                        showPoles ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50' : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
                      }`}
                    >
                      <UtilityPole className="h-3.5 w-3.5 text-amber-400" />
                      <span>Postes</span>
                    </button>
                  )}
                  {data.ducts.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowDucts(!showDucts)}
                      title={showDucts ? 'Ocultar ductos' : 'Mostrar ductos'}
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                        showDucts ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-cyan-400/50' : 'text-slate-400 hover:bg-white/10 hover:text-slate-200'
                      }`}
                    >
                      <Waypoints className="h-3.5 w-3.5 text-cyan-400" />
                      <span>Ductos</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Banner si aún no hay archivos cargados y el modal está cerrado */}
          {!loaded && !uploadOpen && (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
              <div className="pointer-events-auto max-w-md rounded-2xl border border-white/10 bg-slate-900/90 p-6 text-center shadow-2xl backdrop-blur">
                <BarChart3 className="mx-auto h-8 w-8 text-indigo-400" />
                <h2 className="mt-3 text-base font-semibold text-white">Listo para analizar tu red FTTH</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Sube tus archivos de Regiones, Condominios y Prospectos exportados desde OZMap, o arrástralos directamente sobre el mapa.
                </p>
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="mt-4 inline-flex items-center gap-2 rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-400"
                >
                  <Upload className="h-4 w-4" />
                  Cargar archivos OZMap
                </button>
              </div>
            </div>
          )}
        </main>

        {/* Sidebar Derecho: Métricas y Reportes */}
        {rightOpen && (
          <aside className="z-20 flex w-96 shrink-0 flex-col border-l border-white/10 bg-slate-900/95 backdrop-blur">
            <MetricsPanel
              data={data}
              cats={cats}
              regionStats={regionStats}
              condoTipos={condoTipos}
              selected={selected}
              onClearSelection={() => {
                setSelected(new Set());
                setAnchorId(null);
                setOnlySelected(false);
              }}
              onRemoveZone={removeZone}
              onSelectAllVisible={selectAllVisible}
              visibleCount={visibleRegionIds.length}
              onFocusZone={focusZone}
            />
          </aside>
        )}
      </div>

      {/* Modales */}
      {uploadOpen && (
        <UploadModal
          files={files}
          onFiles={setFiles}
          onProcess={handleProcess}
          onClose={() => setUploadOpen(false)}
          processing={!!processing}
          error={error}
        />
      )}

      {processing && <ProgressOverlay stage={processing.stage} pct={processing.pct} />}

      {warningsOpen && data && (
        <WarningsModal warnings={data.warnings} stats={data.stats} onClose={() => setWarningsOpen(false)} />
      )}
    </div>
  );
}

function Pill({ color, label, val }: { color: string; label: string; val: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-slate-300">
      <i className={`h-2 w-2 rounded-full ${color}`} />
      <span className="text-slate-400">{label}:</span>
      <b className="font-mono text-white">{fmt(val)}</b>
    </span>
  );
}
