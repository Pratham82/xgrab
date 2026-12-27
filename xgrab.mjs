#!/usr/bin/env node
// Runs xgrab on this computer. No dependencies, Node 18+.
//   node xgrab.mjs                 start the web app
//   node xgrab.mjs <link> [...]    save straight to ~/Downloads (or $XGRAB_DIR)
import http from 'node:http';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, extname } from 'node:path';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolve, openVideo } from './lib/core.mjs';
import { routes } from './lib/routes.mjs';

const PORT = Number(process.env.PORT) || 4321;
const HOST = '127.0.0.1';

async function cli(links) {
  const dir = process.env.XGRAB_DIR || join(homedir(), 'Downloads');
  await mkdir(dir, { recursive: true });
  for (const link of links) {
    try {
      for (const v of await resolve(link)) {
        const file = join(dir, v.name);
        const part = `${file}.part`;
        try {
          await pipeline(Readable.fromWeb((await openVideo(v.url)).body), createWriteStream(part));
          await rename(part, file);
        } finally {
          await rm(part, { force: true });
        }
        console.log(`Saved ${v.width}x${v.height}  ${file}`);
      }
    } catch (e) {
      console.error(`Failed ${link}\n  ${e.message}`);
      process.exitCode = 1;
    }
  }
}

const FILES = { '/': 'index.html', '/manifest.webmanifest': 0, '/icon-192.png': 0, '/icon-512.png': 0 };
const TYPES = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function serve() {
  const server = http.createServer(async (req, res) => {
    try {
      const u = new URL(req.url, `http://${req.headers.host}`);
      if (u.pathname in FILES) {
        const file = FILES[u.pathname] || u.pathname.slice(1);
        res.writeHead(200, { 'content-type': TYPES[extname(file)] });
        return res.end(await readFile(new URL(`./public/${file}`, import.meta.url)));
      }
      const handler = routes[u.pathname]?.[req.method];
      if (!handler) return res.writeHead(404).end('Not found');
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const out = await handler(new Request(u, {
        method: req.method,
        headers: Object.entries(req.headers).map(([k, v]) => [k, String(v)]),
        ...(req.method === 'POST' && { body: Buffer.concat(chunks) }),
      }));
      res.writeHead(out.status, Object.fromEntries(out.headers));
      if (!out.body) return res.end();
      await pipeline(Readable.fromWeb(out.body), res);
    } catch (e) {
      if (e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(e);
      if (res.headersSent) res.destroy(); else res.writeHead(500).end();
    }
  });
  const address = `http://localhost:${PORT}`;
  server.on('error', (e) => {
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. xgrab may already be running at ${address}, or try PORT=4322.` : e);
    process.exit(1);
  });
  server.listen(PORT, HOST, () => {
    console.log(`xgrab is running at ${address}  (Ctrl+C to stop)`);
    if (process.platform === 'darwin' && !process.env.NO_OPEN) spawn('open', [address], { stdio: 'ignore' });
  });
}

const links = process.argv.slice(2);
links.length ? await cli(links) : serve();
