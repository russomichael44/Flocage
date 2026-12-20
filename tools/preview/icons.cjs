// Renders public/icon.svg to the PNG icons used by Electron and Android
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
(async () => {
  const svg = fs.readFileSync(path.join(__dirname, '../../public/icon.svg'), 'utf8');
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const render = async (size, out, { round = false, foreground = false } = {}) => {
    let inner = svg;
    if (foreground) inner = svg.replace(/<rect width="512" height="512" rx="112" fill="url\(#bg\)"\/>/, '');
    const pad = foreground ? size * 0.2 : 0;
    const html = `<html><body style="margin:0;background:transparent"><div style="width:${size}px;height:${size}px;${round ? 'border-radius:50%;overflow:hidden;' : ''}display:flex;align-items:center;justify-content:center">
      <div style="width:${size - pad * 2}px;height:${size - pad * 2}px">${inner.replace('<svg ', `<svg width="${size - pad * 2}" height="${size - pad * 2}" `)}</div></div></body></html>`;
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(html);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    await page.screenshot({ path: out, omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
  };
  const root = path.join(__dirname, '../..');
  await render(512, path.join(root, 'build/icon.png'));
  await render(256, path.join(root, 'build/icon-256.png'));
  const res = process.argv[2];
  if (res) {
    const dens = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
    for (const [d, k] of Object.entries(dens)) {
      await render(Math.round(48 * k), path.join(res, `mipmap-${d}/ic_launcher.png`));
      await render(Math.round(48 * k), path.join(res, `mipmap-${d}/ic_launcher_round.png`), { round: true });
      await render(Math.round(108 * k), path.join(res, `mipmap-${d}/ic_launcher_foreground.png`), { foreground: true });
    }
  }
  await browser.close();
})();
