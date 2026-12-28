/**
 * Standalone Production Server for Chetana VivaGuard (AIRIC)
 * Serves built dist/ static assets alongside /api/viva/ingest and /api/viva/next-turn.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const PORT = Number(process.env.PORT || 5175);
const DIST_DIR = path.resolve(__dirname, 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.task': 'application/octet-stream',
  '.tflite': 'application/octet-stream',
  '.mp3': 'audio/mpeg'
};

async function start() {
  const coreModule = await import(
    pathToFileURL(path.resolve(__dirname, 'src/server/vivaCoreHandler.mjs')).href
  );
  const proctorRouter = await import(
    pathToFileURL(path.resolve(__dirname, 'src/server/proctorHttpRouter.mjs')).href
  );

  const server = http.createServer(async (req, res) => {
    const reqPath = decodeURIComponent((req.url || '/').split('?')[0]);

    if (reqPath.startsWith('/api/proctor')) {
      const handled = await proctorRouter.handleProctorRoute(req, res);
      if (handled) return;
    }

    if (reqPath === '/api/viva/next-turn' || reqPath === '/api/viva/ingest' || reqPath === '/api/tts') {
      if (req.method !== 'POST') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Method Not Allowed' }));
        return;
      }

      let raw = '';
      req.on('data', (chunk) => {
        raw += chunk;
      });
      req.on('end', async () => {
        try {
          const body = JSON.parse(raw || '{}');
          const result =
            reqPath === '/api/viva/next-turn'
              ? await coreModule.processNextTurn(body)
              : reqPath === '/api/viva/ingest'
              ? await coreModule.processIngest(body)
              : await coreModule.processTts(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(result));
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: err?.message || 'Server error' }));
        }
      });
      return;
    }

    const safeRel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    let filePath = path.resolve(DIST_DIR, safeRel);
    if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Production build not found. Run npm run build first.');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });

  const HOST = process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`Chetana VivaGuard production server running at http://${HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
