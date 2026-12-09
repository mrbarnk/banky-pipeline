// Worker entry for `deploy:embedded`: serves the frontend from bundled modules instead of Static Assets.
import worker from './index';
// @ts-ignore generated at build time by scripts/embed-assets.ts
import { files } from '../.embedded/manifest';
import type { Env } from './db';

const table = files as Record<string, [ArrayBuffer, string]>;

export default {
  scheduled: worker.scheduled,
  fetch(req: Request, env: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) return worker.fetch(req, env, ctx);
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
    const hit = table[url.pathname];
    const [body, type] = hit ?? table['/index.html']; // SPA fallback
    const immutable = hit && url.pathname.startsWith('/assets/');
    return new Response(req.method === 'HEAD' ? null : body, {
      headers: {
        'content-type': type,
        'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
        'x-content-type-options': 'nosniff',
      },
    });
  },
};
