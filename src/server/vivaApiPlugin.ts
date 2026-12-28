/**
 * Vite Dev API Middleware for Chetana VivaGuard
 * Delegates to shared vivaCoreHandler.mjs so dev and production stay identical.
 */

import type { Plugin } from 'vite';
import { processNextTurn, processIngest, processTts } from './vivaCoreHandler.mjs';
import { handleProctorRoute } from './proctorHttpRouter.mjs';

function attachJsonRoute(
  server: any,
  routePath: string,
  handler: (body: any) => Promise<any>
) {
  server.middlewares.use(routePath, async (req: any, res: any) => {
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
      return;
    }

    let raw = '';
    req.on('data', (chunk: any) => {
      raw += chunk;
    });

    req.on('end', async () => {
      try {
        const body = JSON.parse(raw || '{}');
        const payload = await handler(body);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify(payload));
      } catch (err: any) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: err?.message || 'Viva API error' }));
      }
    });
  });
}

export function vivaApiDevPlugin(): Plugin {
  return {
    name: 'viva-api-dev-plugin',
    configureServer(server) {
      server.middlewares.use(async (req: any, res: any, next: any) => {
        try {
          const handled = await handleProctorRoute(req, res);
          if (!handled) next();
        } catch (err: any) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: err?.message || 'Proctor API error' }));
        }
      });
      attachJsonRoute(server, '/api/viva/next-turn', (body) => processNextTurn(body));
      attachJsonRoute(server, '/api/viva/ingest', (body) => processIngest(body));
      attachJsonRoute(server, '/api/tts', (body) => processTts(body));
    }
  };
}
