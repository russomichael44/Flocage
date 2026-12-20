import fs from 'node:fs';
import path from 'node:path';
import { FONTS } from '../src/fonts.js';
const out = path.resolve('public/fonts');
fs.mkdirSync(out, { recursive: true });
let css = '';
for (const f of FONTS) for (const w of f.weights) {
  for (const ext of ['woff2', 'woff']) {
    const name = `${f.pkg}-latin-${w}-normal.${ext}`;
    fs.copyFileSync(path.resolve('node_modules/@fontsource', f.pkg, 'files', name), path.join(out, name));
  }
  css += `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${w};font-display:swap;src:url(./${f.pkg}-latin-${w}-normal.woff2) format('woff2')}\n`;
}
fs.writeFileSync(path.join(out, 'fonts.css'), css);
console.log('fonts copied');
