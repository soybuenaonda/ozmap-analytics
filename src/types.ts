export type LngLat = [number, number];
export type BBox = [number, number, number, number]; // minX, minY, maxX, maxY
export type FileSlot = 'regions' | 'condos' | 'prospects' | 'poles' | 'ducts';

export interface Region {
  id: number;
  name: string;
  tipo: string;
  fill: string;
  fillOpacity: number;
  border: string;
  borderOpacity: number;
  tags: string;
  comments: string;
  projects: string;
  createdAt: string;
  rings: LngLat[][];
  bbox: BBox;
  area: number;
  /** Índices de prospectos que caen dentro del polígono */
  prospects: number[];
  /** Índices de condominios que caen dentro del polígono */
  condos: number[];
  /** Índices de postes que caen dentro del polígono */
  poles: number[];
  /** Índices de ductos que intersectan el polígono */
  ducts: number[];
}

export interface Prospect {
  id: number;
  name: string;
  lat: number;
  lng: number;
  code: string;
  address: string;
  tags: string;
  obs: string;
  createdAt: string;
  /** Índices de regiones que contienen al punto */
  zones: number[];
}

export interface Condo {
  id: number;
  name: string;
  tipo: string;
  color: string;
  lat: number;
  lng: number;
  iluminado: string;
  estado: string;
  clientes: number;
  inmuebles: number;
  capacidad: number;
  address: string;
  tags: string;
  project: string;
  obs: string;
  createdAt: string;
  zones: number[];
}

export interface Pole {
  id: number;
  name: string;
  tipo: string;
  color: string;
  lat: number;
  lng: number;
  cables: string;
  iluminado: string;
  usado: string;
  licencia: string;
  address: string;
  tags: string;
  reservasM: number;
  obs: string;
  createdAt: string;
  zones: number[];
}

export interface Duct {
  id: number;
  name: string;
  tipo: string;
  firstEnd: string;
  secondEnd: string;
  cables: number;
  ductsCount: number;
  color: string;
  iluminado: string;
  tags: string;
  project: string;
  obs: string;
  createdAt: string;
  lengthM: number;
  coords: LngLat[];
  bbox: BBox;
  zones: number[];
}

export interface ProcessStats {
  regionsRead: number;
  regionsSkipped: number;
  prospectsRead: number;
  prospectsSkipped: number;
  condosRead: number;
  condosSkipped: number;
  polesRead: number;
  polesSkipped: number;
  ductsRead: number;
  ductsSkipped: number;
  ms: number;
}

export interface ProcessResult {
  regions: Region[];
  prospects: Prospect[];
  condos: Condo[];
  poles: Pole[];
  ducts: Duct[];
  warnings: string[];
  stats: ProcessStats;
  files: Partial<Record<FileSlot, string>>;
}

export interface WorkerFile {
  name: string;
  buf: ArrayBuffer;
}

export type WorkerIn = { type: 'process' } & Partial<Record<FileSlot, WorkerFile>>;

export type WorkerOut =
  | { type: 'progress'; stage: string; pct: number }
  | { type: 'done'; result: ProcessResult }
  | { type: 'error'; message: string };

export interface ZoneStats {
  p: number;
  pyme: number;
  ep: number;
  std: number;
  c: number;
  cc: number;
  otherC: number;
  poles: number;
  ducts: number;
  byTipo: Record<string, number>;
}

export interface Keywords {
  pyme: string[];
  ep: string[];
  searchObs: boolean;
}

export interface TipoInfo {
  tipo: string;
  count: number;
  color: string;
  cc?: boolean;
}
