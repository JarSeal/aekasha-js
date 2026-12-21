/**
 * The bench tools' builds (p388 Phase 1): a folder served as a static host with the dev server's
 * cross-origin isolation (`startStaticServerAsync`, `instanceStress`' `dist/` since p354, moved
 * here), and a minified test build of the development data (`buildBenchAppAsync`), which keeps the
 * debug scenes a production gather leaves out (the bench scenes are debug scenes).
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from '../paths';
import { runYarn } from '../sbp/appBuild';

/** Where `buildBenchAppAsync` builds */
export const BENCH_BUILD_DIR = path.join(ROOT, '.cache/bench/build');

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ktx2': 'image/ktx2',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
};

/**
 * Serves `dir` as a static host with the dev server's cross-origin isolation (`SharedArrayBuffer`,
 * for physics' transform buffer), on `localhost` only.
 * @returns its URL and its close, or throws when `dir` has no `index.html`
 */
export const startStaticServerAsync = async (dir: string) => {
  if (!fs.existsSync(path.join(dir, 'index.html'))) {
    throw new Error(`No ${path.relative(ROOT, dir)}/index.html: build it first`);
  }
  const server = http.createServer((req, res) => {
    // A build asks for some files with a doubled slash (`//debugger/…`), which `new URL` would
    // read as a host: collapse the slashes, as a static host does
    const pathname = decodeURIComponent((req.url ?? '/').split('?')[0].replace(/\/{2,}/g, '/'));
    const file = path.join(dir, pathname === '/' ? 'index.html' : pathname);
    if (!file.startsWith(dir) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('The build server has no port');
  return {
    url: `http://localhost:${address.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

/**
 * Builds the app minified with `VITE_APP_ENV=test` (the debug env behind `?isDebug=true`) on the
 * development data (every scene, the debug ones too) into `BENCH_BUILD_DIR`: the decoders, the dev
 * gather, `vite build`. Like any `vite build` it rewrites `dist-stats/` (`yarn sbp` builds its own).
 */
export const buildBenchAppAsync = async () => {
  await runYarn(['copyDecoders']);
  await runYarn(['gatherAppData'], { NODE_ENV: 'development' });
  await runYarn(
    ['vite', 'build', '--outDir', path.relative(path.join(ROOT, 'src'), BENCH_BUILD_DIR)],
    {
      VITE_APP_ENV: 'test',
    }
  );
};
