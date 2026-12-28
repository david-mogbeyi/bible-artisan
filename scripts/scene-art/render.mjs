// Renders the study scene's pictures from the 3D models in models.html to
// apps/web/public/scene/*.webp. The images are committed, so this only runs when a model changes.
//
//   mkdir /some/empty/dir && cd /some/empty/dir && npm i three@0.170 playwright-core
//   node <repo>/scripts/scene-art/render.mjs <path to a Chromium binary> [name ...]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const { chromium } = createRequire(join(process.cwd(), 'x.js'))('playwright-core');
const [executablePath, ...only] = process.argv.slice(2);
const out = join(import.meta.dirname, '../../apps/web/public/scene');
const SIZE = 480;

const server = createServer((request, response) => {
  const url = request.url ?? '/';
  const page = url === '/';
  const file = page ? join(import.meta.dirname, 'models.html') : join(process.cwd(), url);
  try {
    const body = readFileSync(file);
    response.setHeader('content-type', page ? 'text/html' : 'text/javascript');
    response.end(body);
  } catch {
    response.statusCode = 404;
    response.end();
  }
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));

const browser = await chromium.launch({
  executablePath,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);
await page.waitForFunction('window.ready', { timeout: 60_000 });
mkdirSync(out, { recursive: true });
for (const name of only.length ? only : await page.evaluate('window.names')) {
  const data = await page.evaluate(`window.webp(${JSON.stringify(name)}, ${SIZE})`);
  writeFileSync(join(out, `${name}.webp`), Buffer.from(data.split(',')[1], 'base64'));
}
await browser.close();
server.close();
