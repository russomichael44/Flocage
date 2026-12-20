// node tools/preview/shot.cjs <url> <out.png> [w] [h]
const { chromium } = require('playwright');
(async () => {
  const [url, out, w = 1200, h = 800] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: +w, height: +h } });
  page.on('console', (m) => console.log('console:', m.text()));
  page.on('pageerror', (e) => console.log('pageerror:', e.message));
  await page.goto(url);
  await page.waitForFunction('window.__done === true', null, { timeout: 120000 });
  await page.screenshot({ path: out });
  await browser.close();
})();
