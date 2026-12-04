import { useEffect, useRef, useState } from 'react';
import {
  Map as MLMap,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
  type ExpressionSpecification,
  type FilterSpecification,
  type GeoJSONSource,
  type MapGeoJSONFeature,
  type StyleSpecification,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import 'maplibre-gl/dist/maplibre-gl.css';

setWorkerUrl(maplibreWorkerUrl);

import type { BBox, LngLat, ProcessResult, ZoneStats } from '../types';
import { CAT_COLORS, DUCT_COLOR, POLE_COLOR, SELECTED_COLOR } from '../lib/colors';
import { catLabel, CAT_EP, CAT_PYME, isCC } from '../lib/analytics';
import { escapeHtml, fmt } from '../lib/format';
import { boxIntersectsRings, mergeBBox, pointInRings, ringsContainBox, segmentIntersectsRings } from '../lib/geo';

export type Basemap = 'streets' | 'light' | 'dark' | 'satellite';

const RASTERS: Record<Basemap, { tiles: string[]; attribution: string; maxzoom: number }> = {
  streets: {
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors',
    maxzoom: 19,
  },
  light: {
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
    attribution: '© Esri, HERE, Garmin, OpenStreetMap',
    maxzoom: 16,
  },
  dark: {
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'],
    attribution: '© Esri, HERE, Garmin, OpenStreetMap',
    maxzoom: 16,
  },
  satellite: {
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: '© Esri, Maxar, Earthstar Geographics',
    maxzoom: 19,
  },
};

const FONT = ['Open Sans Semibold'];
const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const P_LAYERS = ['prospects-cluster', 'prospects-cluster-count', 'prospects-pt'];
const R_BASE_LAYERS = ['regions-fill', 'regions-line', 'regions-label'];
const R_SEL_LAYERS = ['regions-sel-fill', 'regions-sel-glow', 'regions-sel-line'];
const C_LAYERS = ['condos-halo', 'condos-circle', 'condos-label'];
const DUCT_LAYERS = ['ducts-casing', 'ducts-line'];
const POLE_LAYERS = ['poles-pt'];

function buildStyle(): StyleSpecification {
  const sources: StyleSpecification['sources'] = {};
  const layers: StyleSpecification['layers'] = [];
  (Object.keys(RASTERS) as Basemap[]).forEach((k) => {
    const r = RASTERS[k];
    sources['bm-' + k] = { type: 'raster', tiles: r.tiles, tileSize: 256, attribution: r.attribution, maxzoom: r.maxzoom };
    layers.push({ id: 'bm-' + k, type: 'raster', source: 'bm-' + k, layout: { visibility: k === 'streets' ? 'visible' : 'none' } });
  });
  return { version: 8, glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf', sources, layers };
}

export interface MapViewProps {
  data: ProcessResult | null;
  cats: Uint8Array;
  regionStats: ZoneStats[];
  selected: Set<number>;
  anchorId: number | null;
  showRegions: boolean;
  visibleRegionTipos: Set<string>;
  showLabels: boolean;
  showProspects: boolean;
  prospectCats: { std: boolean; pyme: boolean; ep: boolean };
  cluster: boolean;
  showCondos: boolean;
  visibleCondoTipos: Set<string>;
  condoColors: Record<string, string>;
  showPoles: boolean;
  showDucts: boolean;
  basemap: Basemap;
  multiMode: boolean;
  onlySelected: boolean;
  focus: { bbox: BBox; n: number } | null;
  onRegionClick: (id: number, mode: 'single' | 'toggle' | 'range', rangeIds?: number[]) => void;
  onBoxSelect: (ids: number[], additive: boolean) => void;
}

const hoverExpr = (a: ExpressionSpecification | number | string, b: ExpressionSpecification | number | string): ExpressionSpecification => [
  'case',
  ['boolean', ['feature-state', 'hover'], false],
  a,
  b,
];

function row(label: string, value: unknown) {
  const v = String(value ?? '').trim();
  return v ? `<div class="pp-row"><span>${label}</span><b>${escapeHtml(v)}</b></div>` : '';
}

function zonesHtml(zones: number[], data: ProcessResult) {
  if (!zones.length) return `<div class="pp-zones muted">Fuera de todas las zonas</div>`;
  return `<div class="pp-zones">${zones
    .map((z) => data.regions[z])
    .filter(Boolean)
    .sort((a, b) => a.area - b.area)
    .map((r) => `<span style="--c:${r.fill}">${escapeHtml(r.name)}</span>`)
    .join('')}</div>`;
}

function bboxCenter(b: BBox): LngLat {
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

export default function MapView(props: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const anchorPtRef = useRef<{ id: number; pt: LngLat } | null>(null);
  const suppressNextClickRef = useRef(false);

  const [ready, setReady] = useState(false);
  const [dragBox, setDragBox] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [shiftGuide, setShiftGuide] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  // Sincronizar punto de ancla cuando anchorId cambia desde la lista lateral
  useEffect(() => {
    if (props.anchorId == null || !props.data) {
      anchorPtRef.current = null;
      return;
    }
    if (anchorPtRef.current?.id === props.anchorId) return;
    const reg = props.data.regions[props.anchorId];
    if (reg) anchorPtRef.current = { id: reg.id, pt: bboxCenter(reg.bbox) };
  }, [props.anchorId, props.data]);

  /* --------------------------------------------------------- init */
  useEffect(() => {
    if (!container.current) return;
    const map = new MLMap({
      container: container.current,
      style: buildStyle(),
      center: [-66.9, 10.2],
      zoom: 6,
      boxZoom: false, // Reservamos Shift para selección por rango y recuadro
      attributionControl: { compact: true },
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ visualizePitch: false }), 'top-right');
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-right');

    const tip = new Popup({ closeButton: false, closeOnClick: false, className: 'zone-tip', offset: 14, maxWidth: '310px' });
    const pointPopup = new Popup({ closeButton: true, className: 'point-pop', offset: 10, maxWidth: '320px' });
    let hoverId: number | null = null;
    let shiftPressed = false;

    const setHover = (id: number | null) => {
      if (hoverId === id) return;
      if (hoverId != null && map.getSource('regions')) map.setFeatureState({ source: 'regions', id: hoverId }, { hover: false });
      hoverId = id;
      if (id != null && map.getSource('regions')) map.setFeatureState({ source: 'regions', id }, { hover: true });
    };

    const pointHits = (pt: { x: number; y: number }, pad = 2) => {
      const layers = ['condos-circle', 'prospects-cluster', 'prospects-pt', 'poles-pt', 'ducts-line'].filter((l) => map.getLayer(l));
      return map.queryRenderedFeatures(
        [
          [pt.x - pad, pt.y - pad],
          [pt.x + pad, pt.y + pad],
        ],
        { layers },
      );
    };

    const smallestRegion = (feats: MapGeoJSONFeature[]) => {
      let best: MapGeoJSONFeature | null = null;
      for (const f of feats) if (!best || (f.properties.area as number) < (best.properties.area as number)) best = f;
      return best;
    };

    /** Calcula las zonas visibles atravesadas entre el punto inicial A y el clic actual B. */
    const computeSegmentRangeIds = (aPt: LngLat, aId: number, bPt: LngLat, bId: number): number[] => {
      const p = propsRef.current;
      const d = p.data;
      if (!d || !p.showRegions) return [bId];
      const ids = new Set<number>([aId, bId]);
      for (const r of d.regions) {
        if (!p.visibleRegionTipos.has(r.tipo)) continue;
        if (r.id === aId || r.id === bId) continue;
        // Excluir polígonos contenedores gigantes (ej. MUNICIPIO) que engloban ambos extremos A y B
        const containsA = pointInRings(aPt[0], aPt[1], r.rings);
        const containsB = pointInRings(bPt[0], bPt[1], r.rings);
        if (containsA && containsB) continue;
        if (segmentIntersectsRings(aPt[0], aPt[1], bPt[0], bPt[1], r.bbox, r.rings)) {
          ids.add(r.id);
        }
      }
      return [...ids];
    };

    /** Calcula las zonas visibles dentro o tocadas por un recuadro geográfico. */
    const computeBoxIds = (box: BBox): number[] => {
      const p = propsRef.current;
      const d = p.data;
      if (!d || !p.showRegions) return [];
      const hits: number[] = [];
      const containers: number[] = [];
      for (const r of d.regions) {
        if (!p.visibleRegionTipos.has(r.tipo)) continue;
        if (!boxIntersectsRings(box, r.bbox, r.rings)) continue;
        if (ringsContainBox(box, r.rings)) containers.push(r.id);
        else hits.push(r.id);
      }
      // Si el recuadro tocó zonas específicas, no incluimos un municipio/contenedor gigante que abarque todo el recuadro
      return hits.length > 0 ? hits : containers;
    };

    /* ---------------------- Shift + arrastrar (recuadro de selección) ---------------------- */
    const canvas = map.getCanvas();
    let dragStart: { x: number; y: number; additive: boolean } | null = null;
    let didDrag = false;

    const getRelPos = (ev: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
    };

    const onMouseDown = (ev: MouseEvent) => {
      if (ev.button !== 0 || !ev.shiftKey) return;
      const p = propsRef.current;
      if (!p.data || !p.showRegions) return;
      const pos = getRelPos(ev);
      dragStart = { x: pos.x, y: pos.y, additive: ev.ctrlKey || ev.metaKey || p.multiMode || p.selected.size > 0 };
      didDrag = false;
      map.dragPan.disable();
    };

    const onWindowMouseMove = (ev: MouseEvent) => {
      if (!dragStart) return;
      const pos = getRelPos(ev);
      const dx = Math.abs(pos.x - dragStart.x);
      const dy = Math.abs(pos.y - dragStart.y);
      if (dx > 6 || dy > 6) {
        didDrag = true;
        setShiftGuide(null);
        setDragBox({
          x1: Math.min(dragStart.x, pos.x),
          y1: Math.min(dragStart.y, pos.y),
          x2: Math.max(dragStart.x, pos.x),
          y2: Math.max(dragStart.y, pos.y),
        });
      }
    };

    const onWindowMouseUp = (ev: MouseEvent) => {
      if (!dragStart) return;
      const start = dragStart;
      dragStart = null;
      map.dragPan.enable();
      if (didDrag) {
        didDrag = false;
        suppressNextClickRef.current = true;
        setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 80);
        const pos = getRelPos(ev);
        setDragBox(null);
        const p1 = map.unproject([Math.min(start.x, pos.x), Math.max(start.y, pos.y)]);
        const p2 = map.unproject([Math.max(start.x, pos.x), Math.min(start.y, pos.y)]);
        const box: BBox = [Math.min(p1.lng, p2.lng), Math.min(p1.lat, p2.lat), Math.max(p1.lng, p2.lng), Math.max(p1.lat, p2.lat)];
        const ids = computeBoxIds(box);
        if (ids.length > 0) propsRef.current.onBoxSelect(ids, start.additive);
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Shift') shiftPressed = true;
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      if (ev.key === 'Shift') {
        shiftPressed = false;
        setShiftGuide(null);
      }
    };
    const onBlur = () => {
      shiftPressed = false;
      setShiftGuide(null);
    };

    canvas.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onWindowMouseMove);
    window.addEventListener('mouseup', onWindowMouseUp);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);

    map.on('load', () => {
      map.addSource('regions', { type: 'geojson', data: EMPTY });
      map.addSource('ducts', { type: 'geojson', data: EMPTY });
      map.addSource('poles', { type: 'geojson', data: EMPTY });
      map.addSource('condos', { type: 'geojson', data: EMPTY });

      // Capas base de regiones
      map.addLayer({
        id: 'regions-fill',
        type: 'fill',
        source: 'regions',
        paint: {
          'fill-color': ['get', 'fill'],
          'fill-opacity': hoverExpr(['min', ['+', ['get', 'fo'], 0.16], 0.72], ['get', 'fo']),
        },
      });
      map.addLayer({
        id: 'regions-line',
        type: 'line',
        source: 'regions',
        paint: {
          'line-color': hoverExpr('#ffffff', ['get', 'border']),
          'line-width': hoverExpr(2.4, 1.3),
          'line-opacity': hoverExpr(1, ['max', ['get', 'bo'], 0.55]),
        },
      });

      // Capas dedicadas para regiones seleccionadas (siempre sincronizadas y siempre encima)
      map.addLayer({
        id: 'regions-sel-fill',
        type: 'fill',
        source: 'regions',
        filter: ['in', ['get', 'id'], ['literal', []]],
        paint: {
          'fill-color': SELECTED_COLOR,
          'fill-opacity': 0.36,
        },
      });
      map.addLayer({
        id: 'regions-sel-glow',
        type: 'line',
        source: 'regions',
        filter: ['in', ['get', 'id'], ['literal', []]],
        paint: {
          'line-color': SELECTED_COLOR,
          'line-width': 9,
          'line-blur': 6,
          'line-opacity': 0.6,
        },
      });
      map.addLayer({
        id: 'regions-sel-line',
        type: 'line',
        source: 'regions',
        filter: ['in', ['get', 'id'], ['literal', []]],
        paint: {
          'line-color': SELECTED_COLOR,
          'line-width': 3,
          'line-opacity': 1,
        },
      });

      // Ductos (categoría única)
      map.addLayer({
        id: 'ducts-casing',
        type: 'line',
        source: 'ducts',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#0f172a',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.2, 15, 5.5, 18, 8],
          'line-opacity': 0.75,
        },
      });
      map.addLayer({
        id: 'ducts-line',
        type: 'line',
        source: 'ducts',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': DUCT_COLOR,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.8, 15, 3.2, 18, 4.8],
          'line-opacity': 0.95,
        },
      });

      // Postes (categoría única)
      map.addLayer({
        id: 'poles-pt',
        type: 'circle',
        source: 'poles',
        paint: {
          'circle-color': POLE_COLOR,
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 1.8, 14, 3.6, 17, 6.2],
          'circle-stroke-color': '#0f172a',
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 15, 1.2],
          'circle-opacity': 0.94,
        },
      });

      // Condominios
      map.addLayer({
        id: 'condos-halo',
        type: 'circle',
        source: 'condos',
        filter: ['==', ['get', 'cc'], 1],
        paint: {
          'circle-color': ['get', 'col'],
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 8, 13, 13, 17, 22],
          'circle-opacity': 0.22,
          'circle-blur': 0.35,
        },
      });
      map.addLayer({
        id: 'condos-circle',
        type: 'circle',
        source: 'condos',
        paint: {
          'circle-color': ['get', 'col'],
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            9,
            ['case', ['==', ['get', 'cc'], 1], 4.5, 3],
            14,
            ['case', ['==', ['get', 'cc'], 1], 8, 5.5],
            18,
            ['case', ['==', ['get', 'cc'], 1], 13, 9],
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': ['case', ['==', ['get', 'cc'], 1], 2.2, 1.3],
        },
      });
      map.addLayer({
        id: 'condos-label',
        type: 'symbol',
        source: 'condos',
        minzoom: 13,
        filter: ['any', ['==', ['get', 'cc'], 1], ['>=', ['zoom'], 16]],
        layout: {
          'text-field': ['get', 'n'],
          'text-font': FONT,
          'text-size': 11,
          'text-offset': [0, 1.3],
          'text-anchor': 'top',
          'text-optional': true,
        },
        paint: { 'text-color': '#0f172a', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
      });
      map.addLayer({
        id: 'regions-label',
        type: 'symbol',
        source: 'regions',
        minzoom: 12,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 16, 13],
          'text-max-width': 10,
          'symbol-sort-key': ['get', 'area'],
        },
        paint: { 'text-color': '#1e293b', 'text-halo-color': 'rgba(255,255,255,0.9)', 'text-halo-width': 1.5 },
      });
      setReady(true);
    });

    map.on('click', (e) => {
      if (suppressNextClickRef.current) return;
      const p = propsRef.current;
      const d = p.data;
      if (!d) return;

      const oe = e.originalEvent as MouseEvent;
      const isShift = oe.shiftKey;
      const isToggle = oe.ctrlKey || oe.metaKey || p.multiMode;
      const selectingRegions = isShift || isToggle;

      // Solo interceptar puntos/clusters/ductos en clic normal (cuando el usuario NO está seleccionando zonas con Shift/Ctrl/Multiselección)
      if (!selectingRegions) {
        const hits = pointHits(e.point, 2);
        if (hits.length) {
          const f = hits[0];
          const popupLngLat: [number, number] =
            f.geometry.type === 'Point'
              ? ((f.geometry as GeoJSON.Point).coordinates as [number, number])
              : [e.lngLat.lng, e.lngLat.lat];
          if (f.layer.id === 'prospects-cluster') {
            const src = map.getSource('prospects') as GeoJSONSource;
            src.getClusterExpansionZoom(f.properties.cluster_id as number).then((z) => map.easeTo({ center: popupLngLat, zoom: z + 0.2 }));
            return;
          }
          const i = f.properties.i as number;
          let html = '';
          if (f.layer.id === 'condos-circle') {
            const c = d.condos[i];
            const col = p.condoColors[c.tipo] ?? '#64748b';
            html = `<div class="pp"><div class="pp-kind" style="--c:${col}">${isCC(c.tipo) ? '★ ' : ''}${escapeHtml(c.tipo)}</div>
              <div class="pp-title">${escapeHtml(c.name || '(sin nombre)')}</div>
              ${row('Estado', c.estado)}${row('Iluminado', c.iluminado)}
              <div class="pp-grid"><div><b>${fmt(c.clientes)}</b><span>Clientes</span></div><div><b>${fmt(c.inmuebles)}</b><span>Inmuebles</span></div><div><b>${fmt(c.capacidad)}</b><span>Capacidad</span></div></div>
              ${row('Dirección', c.address)}${row('Etiquetas', c.tags)}${row('Proyecto', c.project)}${row('Observ.', c.obs)}${row('Creado', c.createdAt)}
              ${row('Coord.', `${c.lat.toFixed(6)}, ${c.lng.toFixed(6)}`)}
              ${zonesHtml(c.zones, d)}</div>`;
          } else if (f.layer.id === 'poles-pt') {
            const po = d.poles[i];
            html = `<div class="pp"><div class="pp-kind" style="--c:${POLE_COLOR}">Poste${po.tipo && po.tipo !== 'Poste' ? ` · ${escapeHtml(po.tipo)}` : ''}</div>
              <div class="pp-title">${escapeHtml(po.name || '(sin nombre)')}</div>
              ${row('Usado', po.usado)}${row('Iluminado', po.iluminado)}${row('Licencia', po.licencia)}
              ${po.reservasM > 0 ? row('Reservas Téc.', `${po.reservasM} m`) : ''}
              ${row('Cables', po.cables)}${row('Dirección', po.address)}${row('Etiquetas', po.tags)}${row('Observ.', po.obs)}${row('Creado', po.createdAt)}
              ${row('Coord.', `${po.lat.toFixed(6)}, ${po.lng.toFixed(6)}`)}
              ${zonesHtml(po.zones, d)}</div>`;
          } else if (f.layer.id === 'ducts-line') {
            const du = d.ducts[i];
            const tramo = du.firstEnd || du.secondEnd ? `${du.firstEnd || '?'} → ${du.secondEnd || '?'}` : '';
            html = `<div class="pp"><div class="pp-kind" style="--c:${DUCT_COLOR};color:#0f172a">Ducto${du.tipo && du.tipo.toUpperCase() !== 'DUCTO' ? ` · ${escapeHtml(du.tipo)}` : ''}</div>
              <div class="pp-title">${escapeHtml(du.name || '(sin nombre)')}</div>
              ${row('Tramo', tramo)}
              <div class="pp-grid"><div><b>${du.lengthM ? `${du.lengthM} m` : '—'}</b><span>Longitud</span></div><div><b>${fmt(du.cables)}</b><span>Cables</span></div><div><b>${fmt(du.ductsCount)}</b><span>Ductos</span></div></div>
              ${row('Iluminado', du.iluminado)}${row('Proyecto', du.project)}${row('Etiquetas', du.tags)}${row('Observ.', du.obs)}${row('Creado', du.createdAt)}
              ${zonesHtml(du.zones, d)}</div>`;
          } else {
            const pr = d.prospects[i];
            const cat = p.cats[i];
            const col = cat === 3 ? CAT_COLORS.both : cat & CAT_PYME ? CAT_COLORS.pyme : cat & CAT_EP ? CAT_COLORS.ep : CAT_COLORS.std;
            html = `<div class="pp"><div class="pp-kind" style="--c:${col}">Prospecto · ${catLabel(cat)}</div>
              <div class="pp-title">${escapeHtml(pr.name || '(sin nombre)')}</div>
              ${row('Código', pr.code)}${row('Dirección', pr.address)}${row('Etiquetas', pr.tags)}${row('Observ.', pr.obs)}${row('Creado', pr.createdAt)}
              ${row('Coord.', `${pr.lat.toFixed(6)}, ${pr.lng.toFixed(6)}`)}
              ${zonesHtml(pr.zones, d)}</div>`;
          }
          pointPopup.setLngLat(popupLngLat).setHTML(html).addTo(map);
          return;
        }
      }

      if (!p.showRegions || !map.getLayer('regions-fill')) return;
      const best = smallestRegion(map.queryRenderedFeatures(e.point, { layers: ['regions-fill'] }));
      if (!best) return;
      const id = best.properties.id as number;
      const clickPt: LngLat = [e.lngLat.lng, e.lngLat.lat];

      if (isShift) {
        // Determinar punto inicial: anchor guardado o última zona seleccionada
        let anchor = anchorPtRef.current;
        if (!anchor && p.anchorId != null && d.regions[p.anchorId]) {
          anchor = { id: p.anchorId, pt: bboxCenter(d.regions[p.anchorId].bbox) };
        }
        if (!anchor && p.selected.size > 0) {
          const firstId = [...p.selected][p.selected.size - 1];
          if (d.regions[firstId]) anchor = { id: firstId, pt: bboxCenter(d.regions[firstId].bbox) };
        }
        if (anchor) {
          const rangeIds = computeSegmentRangeIds(anchor.pt, anchor.id, clickPt, id);
          p.onRegionClick(id, 'range', rangeIds);
          setShiftGuide(null);
          return;
        }
      }

      anchorPtRef.current = { id, pt: clickPt };
      p.onRegionClick(id, isToggle ? 'toggle' : 'single');
    });

    map.on('mousemove', (e) => {
      if (dragStart) return;
      const p = propsRef.current;
      if (!p.data || !map.getLayer('regions-fill')) return;

      const oe = e.originalEvent as MouseEvent;
      const isShift = oe.shiftKey || shiftPressed;
      const selectingRegions = isShift || oe.ctrlKey || oe.metaKey || p.multiMode;

      // Línea guía visual cuando Shift está pulsado y existe una zona inicial
      if (isShift && anchorPtRef.current && p.showRegions) {
        const aPx = map.project(anchorPtRef.current.pt);
        setShiftGuide({ x1: aPx.x, y1: aPx.y, x2: e.point.x, y2: e.point.y });
      } else {
        setShiftGuide(null);
      }

      if (!selectingRegions && pointHits(e.point, 2).length) {
        canvas.style.cursor = 'pointer';
        setHover(null);
        tip.remove();
        return;
      }

      const best = p.showRegions ? smallestRegion(map.queryRenderedFeatures(e.point, { layers: ['regions-fill'] })) : null;
      if (!best) {
        canvas.style.cursor = isShift ? 'crosshair' : '';
        setHover(null);
        tip.remove();
        return;
      }
      canvas.style.cursor = isShift ? 'crosshair' : 'pointer';
      const id = best.properties.id as number;
      setHover(id);
      const r = p.data.regions[id];
      const s = p.regionStats[id];
      if (!r) return;
      tip
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="zt"><div class="zt-head"><i style="background:${r.fill}"></i><b>${escapeHtml(r.name)}</b></div>
          <div class="zt-tipo">${escapeHtml(r.tipo)}${p.selected.has(id) ? ' · <span class="zt-sel">Seleccionada</span>' : ''}</div>
          ${s ? `<div class="zt-stats"><span><b>${fmt(s.p)}</b> prospectos</span><span><b>${fmt(s.pyme)}</b> PYME · <b>${fmt(s.ep)}</b> EP</span><span><b>${fmt(s.c)}</b> condominios${s.cc ? ` · <b>${fmt(s.cc)}</b> C.C.` : ''}</span><span><b>${fmt(s.poles)}</b> postes · <b>${fmt(s.ducts)}</b> ductos</span></div>` : ''}
          <div class="zt-hint">Clic: elegir · Ctrl: añadir · Shift+clic: rango · Shift+arrastrar: recuadro</div></div>`,
        )
        .addTo(map);
    });

    const onLeave = () => {
      setHover(null);
      setShiftGuide(null);
      tip.remove();
    };
    canvas.addEventListener('mouseleave', onLeave);

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(container.current);

    return () => {
      ro.disconnect();
      canvas.removeEventListener('mousedown', onMouseDown);
      canvas.removeEventListener('mouseleave', onLeave);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('mouseup', onWindowMouseUp);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      setReady(false);
      map.remove();
      mapRef.current = null;
    };
  }, []);

  const map = mapRef.current;

  /* --------------------------------------------------------- basemap */
  useEffect(() => {
    if (!ready || !map) return;
    (Object.keys(RASTERS) as Basemap[]).forEach((k) => map.setLayoutProperty('bm-' + k, 'visibility', k === props.basemap ? 'visible' : 'none'));
  }, [ready, map, props.basemap]);

  /* --------------------------------------------------------- regions data + fit */
  useEffect(() => {
    if (!ready || !map) return;
    const d = props.data;
    const regions = d ? [...d.regions].sort((a, b) => b.area - a.area) : [];
    const fc: GeoJSON.FeatureCollection = {
      type: 'FeatureCollection',
      features: regions.map((r) => ({
        type: 'Feature',
        id: r.id,
        properties: { id: r.id, name: r.name, tipo: r.tipo, fill: r.fill, fo: r.fillOpacity, border: r.border, bo: r.borderOpacity, area: r.area },
        geometry: { type: 'Polygon', coordinates: r.rings },
      })),
    };
    (map.getSource('regions') as GeoJSONSource).setData(fc);
    anchorPtRef.current = null;
    if (!d) return;
    let bb: BBox | null = null;
    for (const r of d.regions) bb = mergeBBox(bb, r.bbox);
    if (!bb) {
      const pts = [...d.prospects, ...d.condos, ...d.poles];
      for (const p of pts) bb = mergeBBox(bb, [p.lng, p.lat, p.lng, p.lat]);
      for (const du of d.ducts) bb = mergeBBox(bb, du.bbox);
    }
    if (bb && Number.isFinite(bb[0])) {
      map.fitBounds(
        [
          [bb[0], bb[1]],
          [bb[2], bb[3]],
        ],
        { padding: 60, duration: 900, maxZoom: 16 },
      );
    }
  }, [ready, map, props.data]);

  const onlySelectedSet = props.onlySelected ? props.selected : null;

  /* --------------------------------------------------------- regions filter + selection layers */
  useEffect(() => {
    if (!ready || !map) return;
    const visibleTiposArr = [...props.visibleRegionTipos];
    const tipoFilter: FilterSpecification = ['in', ['get', 'tipo'], ['literal', visibleTiposArr]];
    const selIdsArr = [...props.selected];
    const selFilter: FilterSpecification = ['all', tipoFilter, ['in', ['get', 'id'], ['literal', selIdsArr]]];
    const baseFilter: FilterSpecification = props.onlySelected ? selFilter : tipoFilter;

    for (const id of R_BASE_LAYERS) {
      if (!map.getLayer(id)) continue;
      map.setFilter(id, baseFilter);
      const vis = props.showRegions && (!props.onlySelected || selIdsArr.length > 0) && (id !== 'regions-label' || props.showLabels);
      map.setLayoutProperty(id, 'visibility', vis ? 'visible' : 'none');
    }
    for (const id of R_SEL_LAYERS) {
      if (!map.getLayer(id)) continue;
      map.setFilter(id, selFilter);
      map.setLayoutProperty(id, 'visibility', props.showRegions && selIdsArr.length > 0 ? 'visible' : 'none');
    }
  }, [ready, map, props.showRegions, props.visibleRegionTipos, props.showLabels, props.selected, props.onlySelected]);

  /* --------------------------------------------------------- prospects source (cluster toggle) */
  useEffect(() => {
    if (!ready || !map) return;
    for (const id of P_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource('prospects')) map.removeSource('prospects');
    map.addSource('prospects', { type: 'geojson', data: EMPTY, cluster: props.cluster, clusterRadius: 45, clusterMaxZoom: 15 });
    const before = 'condos-halo';
    if (props.cluster) {
      map.addLayer(
        {
          id: 'prospects-cluster',
          type: 'circle',
          source: 'prospects',
          filter: ['has', 'point_count'],
          paint: {
            'circle-color': ['step', ['get', 'point_count'], '#38bdf8', 50, '#6366f1', 250, '#8b5cf6', 1000, '#db2777'],
            'circle-radius': ['step', ['get', 'point_count'], 14, 50, 18, 250, 23, 1000, 29],
            'circle-opacity': 0.85,
            'circle-stroke-color': '#ffffff',
            'circle-stroke-width': 2,
            'circle-stroke-opacity': 0.8,
          },
        },
        before,
      );
      map.addLayer(
        {
          id: 'prospects-cluster-count',
          type: 'symbol',
          source: 'prospects',
          filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': FONT, 'text-size': 12, 'text-allow-overlap': true },
          paint: { 'text-color': '#ffffff' },
        },
        before,
      );
    }
    map.addLayer(
      {
        id: 'prospects-pt',
        type: 'circle',
        source: 'prospects',
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': ['match', ['get', 'c'], 1, CAT_COLORS.pyme, 2, CAT_COLORS.ep, 3, CAT_COLORS.both, CAT_COLORS.std],
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            8,
            ['case', ['>', ['get', 'c'], 0], 2.5, 1.6],
            13,
            ['case', ['>', ['get', 'c'], 0], 5, 3.2],
            17,
            ['case', ['>', ['get', 'c'], 0], 8, 6],
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 9, 0.3, 14, 1],
          'circle-opacity': 0.92,
        },
      },
      before,
    );
  }, [ready, map, props.cluster]);

  /* --------------------------------------------------------- prospects data */
  useEffect(() => {
    if (!ready || !map) return;
    const d = props.data;
    const { std, pyme, ep } = props.prospectCats;
    const features: GeoJSON.Feature[] = [];
    if (d) {
      const cats = props.cats;
      for (let i = 0; i < d.prospects.length; i++) {
        const c = cats[i] ?? 0;
        const vis = c === 0 ? std : (!!(c & CAT_PYME) && pyme) || (!!(c & CAT_EP) && ep);
        if (!vis) continue;
        const p = d.prospects[i];
        if (onlySelectedSet && !p.zones.some((z) => onlySelectedSet.has(z))) continue;
        features.push({ type: 'Feature', properties: { i, c }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } });
      }
    }
    (map.getSource('prospects') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features });
  }, [ready, map, props.data, props.cats, props.prospectCats, props.cluster, onlySelectedSet]);

  useEffect(() => {
    if (!ready || !map) return;
    for (const id of P_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', props.showProspects ? 'visible' : 'none');
  }, [ready, map, props.showProspects, props.cluster]);

  /* --------------------------------------------------------- condos */
  useEffect(() => {
    if (!ready || !map) return;
    const d = props.data;
    const features: GeoJSON.Feature[] = [];
    if (d) {
      d.condos.forEach((c, i) => {
        if (!props.visibleCondoTipos.has(c.tipo)) return;
        if (onlySelectedSet && !c.zones.some((z) => onlySelectedSet.has(z))) return;
        features.push({
          type: 'Feature',
          properties: { i, n: c.name, cc: isCC(c.tipo) ? 1 : 0, col: props.condoColors[c.tipo] ?? '#64748b' },
          geometry: { type: 'Point', coordinates: [c.lng, c.lat] },
        });
      });
    }
    (map.getSource('condos') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }, [ready, map, props.data, props.visibleCondoTipos, props.condoColors, onlySelectedSet]);

  useEffect(() => {
    if (!ready || !map) return;
    for (const id of C_LAYERS) map.setLayoutProperty(id, 'visibility', props.showCondos ? 'visible' : 'none');
  }, [ready, map, props.showCondos]);

  /* --------------------------------------------------------- poles */
  useEffect(() => {
    if (!ready || !map) return;
    const d = props.data;
    const features: GeoJSON.Feature[] = [];
    if (d) {
      for (let i = 0; i < d.poles.length; i++) {
        const po = d.poles[i];
        if (onlySelectedSet && d.regions.length > 0 && !po.zones.some((z) => onlySelectedSet.has(z))) continue;
        features.push({
          type: 'Feature',
          properties: { i },
          geometry: { type: 'Point', coordinates: [po.lng, po.lat] },
        });
      }
    }
    (map.getSource('poles') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }, [ready, map, props.data, onlySelectedSet]);

  useEffect(() => {
    if (!ready || !map) return;
    for (const id of POLE_LAYERS) map.setLayoutProperty(id, 'visibility', props.showPoles ? 'visible' : 'none');
  }, [ready, map, props.showPoles]);

  /* --------------------------------------------------------- ducts */
  useEffect(() => {
    if (!ready || !map) return;
    const d = props.data;
    const features: GeoJSON.Feature[] = [];
    if (d) {
      for (let i = 0; i < d.ducts.length; i++) {
        const du = d.ducts[i];
        if (onlySelectedSet && d.regions.length > 0 && !du.zones.some((z) => onlySelectedSet.has(z))) continue;
        features.push({
          type: 'Feature',
          properties: { i },
          geometry: { type: 'LineString', coordinates: du.coords },
        });
      }
    }
    (map.getSource('ducts') as GeoJSONSource).setData({ type: 'FeatureCollection', features });
  }, [ready, map, props.data, onlySelectedSet]);

  useEffect(() => {
    if (!ready || !map) return;
    for (const id of DUCT_LAYERS) map.setLayoutProperty(id, 'visibility', props.showDucts ? 'visible' : 'none');
  }, [ready, map, props.showDucts]);

  /* --------------------------------------------------------- focus */
  useEffect(() => {
    if (!ready || !map || !props.focus) return;
    const b = props.focus.bbox;
    map.fitBounds(
      [
        [b[0], b[1]],
        [b[2], b[3]],
      ],
      { padding: 80, duration: 800, maxZoom: 17 },
    );
  }, [ready, map, props.focus]);

  return (
    <div className="relative h-full w-full" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
      <div ref={container} className="h-full w-full" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />

      {/* Línea guía en vivo al usar Shift+clic entre dos zonas en el mapa */}
      {shiftGuide && !dragBox && (
        <svg className="pointer-events-none absolute inset-0 z-10 h-full w-full">
          <line
            x1={shiftGuide.x1}
            y1={shiftGuide.y1}
            x2={shiftGuide.x2}
            y2={shiftGuide.y2}
            stroke="#facc15"
            strokeWidth={2.5}
            strokeDasharray="6 4"
            strokeLinecap="round"
          />
          <circle cx={shiftGuide.x1} cy={shiftGuide.y1} r={5} fill="#facc15" stroke="#0f172a" strokeWidth={2} />
          <circle cx={shiftGuide.x2} cy={shiftGuide.y2} r={4} fill="#facc15" stroke="#0f172a" strokeWidth={1.5} />
        </svg>
      )}

      {/* Recuadro de selección al usar Shift+arrastrar en el mapa */}
      {dragBox && (
        <div
          className="pointer-events-none absolute z-10 rounded border-2 border-yellow-400 bg-yellow-400/20 shadow-lg"
          style={{
            left: dragBox.x1,
            top: dragBox.y1,
            width: dragBox.x2 - dragBox.x1,
            height: dragBox.y2 - dragBox.y1,
          }}
        />
      )}
    </div>
  );
}
