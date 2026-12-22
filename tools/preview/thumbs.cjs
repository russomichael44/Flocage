// Renders the model picker thumbnails: node tools/preview/thumbs.cjs http://localhost:5173/ [id ...]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
(async () => {
  const url = process.argv[2] || 'http://localhost:5173/';
  const catalog = JSON.parse(fs.readFileSync(path.join(__dirname, '../../public/garments/catalog.json'), 'utf8'));
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const ids = process.argv.slice(3);
  for (const c of catalog.filter((g) => !ids.length || ids.includes(g.id))) {
    const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('pageerror', e.message));
    await page.goto(url + '?garment=' + c.id);
    await page.waitForFunction('document.body.classList.contains("ready")', null, { timeout: 180000 });
    const data = await page.evaluate(async () => {
      const app = window.flocageApp;
      const { store } = await import('/src/state.js');
      store.project.fabric.color = '#dcdcd8';
      store.project.scene.gobo = 'none';
      store.project.appearance.material = app.entry.material;
      store.emit({ fabric: true, scene: true, appearance: true, path: 'appearance.material' });
      await new Promise((r) => setTimeout(r, 600));
      const c = app.viewer.renderViews([app.viewer.startView], 360, 400)[0];
      return c.toDataURL('image/webp', 0.86);
    });
    fs.writeFileSync(path.join(__dirname, '../../public/garments/thumbs', c.id + '.webp'), Buffer.from(data.split(',')[1], 'base64'));
    console.log('thumb', c.id);
    await ctx.close();
  }
  await browser.close();
})();
