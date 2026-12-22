import { defineConfig, build } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// pdf.js resources used to read PDF logos (src/pdfimport.js): served in dev, copied to dist/pdfjs/ on build
const PDFJS = path.resolve('node_modules/pdfjs-dist');
const PDFJS_DIRS = ['wasm', 'iccs', 'standard_fonts'];
function pdfjsResources() {
  return {
    name: 'pdfjs-resources',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const m = /\/pdfjs\/([a-z_]+)\/([\w.-]+)$/.exec((req.url || '').split('?')[0]);
        if (!m || !PDFJS_DIRS.includes(m[1])) return next();
        const file = path.join(PDFJS, m[1], m[2]);
        if (!fs.existsSync(file)) return next();
        res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
    generateBundle() {
      for (const dir of PDFJS_DIRS) {
        for (const name of fs.readdirSync(path.join(PDFJS, dir))) {
          this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: fs.readFileSync(path.join(PDFJS, dir, name)) });
        }
      }
    },
  };
}

// the viewer put inside every exported "3D file" (src/share/viewer.js), bundled into one script given as text
function shareViewer() {
  const id = 'virtual:share-viewer';
  return {
    name: 'share-viewer',
    resolveId: (s) => (s === id ? '\0' + id : null),
    async load(s) {
      if (s !== '\0' + id) return null;
      const r = await build({
        configFile: false, logLevel: 'error', publicDir: false, base: './',
        build: { write: false, target: 'es2020', minify: true, modulePreload: false, rollupOptions: { input: path.resolve('src/share/viewer.js'), output: { format: 'iife' } } },
      });
      const chunk = (Array.isArray(r) ? r[0] : r).output.find((o) => o.type === 'chunk');
      return `export default ${JSON.stringify(chunk.code)};`;
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [pdfjsResources(), shareViewer()],
  publicDir: 'public',
  build: {
    outDir: 'dist',
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    assetsInlineLimit: 0,
  },
  server: { host: true, port: 5173 },
});
