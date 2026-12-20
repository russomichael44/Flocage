// Unlimited local projects (IndexedDB): name, thumbnail, full project data with embedded artwork.
const DB = 'flocage-studio', STORE = 'projects';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}
export const listProjects = async () => {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).map(({ data, ...rest }) => rest).sort((a, b) => b.updated - a.updated);
};
export const getProject = (id) => tx('readonly', (s) => s.get(id));
export const putProject = (rec) => tx('readwrite', (s) => s.put(rec));
export const deleteProject = (id) => tx('readwrite', (s) => s.delete(id));
