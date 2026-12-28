// Runs the site on Cloudflare: Cloudflare serves public/, this answers /api/, D1 holds the data.
import { createApi } from './server/app.js';

/** Makes D1 look like node:sqlite, so server/db.js and server/app.js work with either. */
const wrap = (d1) => ({
  prepare(sql) {
    const bound = (args) => d1.prepare(sql).bind(...args.map((a) => a ?? null));
    return {
      get: async (...args) => (await bound(args).first()) ?? undefined,
      all: async (...args) => (await bound(args).all()).results,
      run: async (...args) => ({ changes: (await bound(args).run()).meta.changes }),
    };
  },
});

let api;
export default {
  fetch(request, env) {
    api ??= createApi(wrap(env.DB), { adminToken: env.ADMIN_TOKEN, streetViewKey: env.STREETVIEW_KEY, secureCookies: new URL(request.url).protocol === 'https:' });
    return api(request, request.headers.get('CF-Connecting-IP') ?? '');
  },
};
