// Saving files on every platform: browser download, Electron native dialog, Android (Capacitor) share sheet.
const cap = () => window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform();
export const isElectron = () => !!window.flocage?.isElectron;
export const isAndroid = () => cap();

function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}

export async function saveBlob(blob, filename) {
  if (isElectron()) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    return window.flocage.saveFile(filename, buf);
  }
  if (cap()) {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const data = await blobToBase64(blob);
    const path = `Flocage/${Date.now()}-${filename}`;
    let uri;
    try {
      const r = await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true });
      uri = r.uri;
    } catch {
      const r = await Filesystem.writeFile({ path, data, directory: Directory.Cache, recursive: true });
      uri = r.uri;
    }
    try { await Share.share({ title: filename, url: uri, dialogTitle: filename }); } catch { /* user closed the sheet */ }
    return true;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  return true;
}

export const canvasToBlob = (c, type = 'image/png', q = 0.95) => new Promise((res) => c.toBlob(res, type, q));

// PNG with a pHYs chunk so print software reads the real size (DPI)
export async function pngWithDpi(canvas, dpi) {
  const blob = await canvasToBlob(canvas, 'image/png');
  const buf = new Uint8Array(await blob.arrayBuffer());
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // pHYs
  dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
  dv.setUint32(17, crc32(chunk.subarray(4, 17)));
  // insert after IHDR (8-byte signature + 25-byte IHDR chunk)
  const out = new Uint8Array(buf.length + 21);
  out.set(buf.subarray(0, 33), 0);
  out.set(chunk, 33);
  out.set(buf.subarray(33), 54);
  return new Blob([out], { type: 'image/png' });
}

let CRC_T;
function crc32(bytes) {
  if (!CRC_T) {
    CRC_T = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_T[n] = c >>> 0; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_T[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
