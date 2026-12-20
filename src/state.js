// Project state, assets and undo / redo
export const DEFAULT_PROJECT = () => ({
  version: 1,
  name: '',
  garmentId: 'tee-flat',
  fabric: { mode: 'solid', color: '#2f6b4f', stops: [{ pos: 0, color: '#2f6b4f' }, { pos: 1, color: '#e9efe9' }], trims: false, trimColor: '#1d1d1f' },
  appearance: { material: 'cotton', ao: true, wrinklesOn: true, wrinkles: 0.5, texture: 0.5, knit: 3, brightness: 1, contrast: 1 },
  scene: { bg: '#f4f3f0', gobo: 'leaves', invert: false, bgBright: 1, bgContrast: 1, lightAngle: -30, lightHeight: 40, lightIntensity: 1, ambient: 1, shadow: 0.55, hanger: true, hangerColor: '#f1f1ef', fov: 30 },
  layers: [],
  units: 'cm',
});

let uid = Date.now() % 100000;
export const newId = (p = 'l') => `${p}${(uid++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export class Store {
  constructor() {
    this.project = DEFAULT_PROJECT();
    this.assets = new Map(); // assetId → { src, kind: 'raster'|'svg', svg? }
    this.selection = [];
    this.listeners = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this.projectId = null;
    this.dirty = false;
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what = {}) { for (const fn of this.listeners) fn(what); }
  snapshot() { return JSON.stringify(this.project); }
  // call before a change that should be undoable
  checkpoint() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 120) this.undoStack.shift();
    this.redoStack.length = 0;
    this.dirty = true;
  }
  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.snapshot());
    this.project = JSON.parse(this.undoStack.pop());
    this.selection = this.selection.filter((id) => this.layer(id));
    this.emit({ all: true });
  }
  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.snapshot());
    this.project = JSON.parse(this.redoStack.pop());
    this.selection = this.selection.filter((id) => this.layer(id));
    this.emit({ all: true });
  }
  layer(id) { return this.project.layers.find((l) => l.id === id); }
  get selected() { return this.selection.map((id) => this.layer(id)).filter(Boolean); }
  select(ids) { this.selection = ids; this.emit({ selection: true }); }
  set(path, value, { undo = true, what = {} } = {}) {
    if (undo) this.checkpoint();
    const keys = path.split('.');
    let o = this.project;
    for (let i = 0; i < keys.length - 1; i++) o = o[keys[i]];
    o[keys[keys.length - 1]] = value;
    this.dirty = true;
    this.emit({ [keys[0]]: true, path, ...what });
  }
  addAsset(src, kind = 'raster', extra = {}) {
    const id = newId('a');
    this.assets.set(id, { src, kind, ...extra });
    return id;
  }
  load(data) {
    this.project = Object.assign(DEFAULT_PROJECT(), data.project);
    this.project.fabric = Object.assign(DEFAULT_PROJECT().fabric, data.project.fabric || {});
    this.project.appearance = Object.assign(DEFAULT_PROJECT().appearance, data.project.appearance || {});
    this.project.scene = Object.assign(DEFAULT_PROJECT().scene, data.project.scene || {});
    this.assets = new Map(Object.entries(data.assets || {}));
    this.undoStack = []; this.redoStack = []; this.selection = [];
    this.dirty = false;
    this.emit({ all: true, garment: true });
  }
  serialize() {
    // only keep used assets
    const used = new Set();
    for (const l of this.project.layers) { if (l.asset) used.add(l.asset); if (l.processed) used.add(l.processed); }
    const assets = {};
    for (const id of used) if (this.assets.has(id)) assets[id] = this.assets.get(id);
    return { app: 'flocage-studio', version: 1, project: this.project, assets };
  }
}

export const store = new Store();
