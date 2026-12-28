// Runs the site on an ordinary computer or Node host: serves public/ and passes /api/ to app.js.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createApi, HEADERS } from './app.js';

const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png' };

export function createApp(db, { trustProxy = false, ...options } = {}) {
  const api = createApi(db, options);
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const out = url.pathname.startsWith('/api/') ? await callApi(req, url) : await page(req, url.pathname);
      res.writeHead(out.status, Object.fromEntries(out.headers));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await out.arrayBuffer()));
    } catch (e) {
      console.error(e);
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });

  function callApi(req, url) {
    const forwarded = trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim();
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    return api(new Request(url, { method: req.method, headers: req.headers, ...(hasBody && { body: Readable.toWeb(req), duplex: 'half' }) }),
      forwarded || req.socket.remoteAddress || '');
  }
}

async function page(req, pathname) {
  const reply = (status, body, extra) => new Response(body, { status, headers: { ...HEADERS, ...extra } });
  if (req.method !== 'GET' && req.method !== 'HEAD') return reply(405, 'Not allowed.');
  let path = normalize(join(PUBLIC, decodeURIComponent(pathname)));
  // Anything without a file extension is a page; the browser-side router takes it from there.
  if (!path.startsWith(PUBLIC + sep) || path.includes('\0') || !extname(path)) path = join(PUBLIC, 'index.html');
  let file;
  try { file = await readFile(path); } catch { return reply(404, 'File not found.'); }
  return reply(200, file, {
    'Content-Type': TYPES[extname(path)] ?? 'application/octet-stream',
    'Cache-Control': /[\\/](fonts|vendor)[\\/]/.test(path) ? 'public, max-age=604800' : 'no-cache',
  });
}
