// node tools/preview/app.cjs <url> <out.png> [w] [h] [script.js] [waitMs]
const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const [url, out, w = 1440, h = 900, script, wait = 2500] = process.argv.slice(2);
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
  page.on('console', (m) => { if (m.type() !== 'debug') console.log('console:', m.type(), m.text().slice(0, 400)); });
  page.on('pageerror', (e) => console.log('pageerror:', e.message, e.stack?.split('\n').slice(0, 4).join(' | ')));
  await page.goto(url);
  await page.waitForFunction('document.body.classList.contains("ready")', null, { timeout: 180000 });
  if (script && script !== '-') {
    const code = fs.readFileSync(script, 'utf8');
    const r = await page.evaluate(code);
    if (r !== undefined) console.log('result:', JSON.stringify(r).slice(0, 2000));
  }
  await page.waitForTimeout(+wait);
  await page.screenshot({ path: out });
  await browser.close();
})();
