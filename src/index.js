// Cloudflare Workers entry point (see wrangler.toml). Bundled by wrangler;
// the handler itself is plain CommonJS so Node tests and the local dev
// server can require it directly.
import { handle, createContext } from './worker.js';

export default {
  fetch(request, env) {
    return handle(request, env);
  },
  // Cron Trigger (wrangler.toml): watchlist scheduler tick — upload
  // detection fallback, comment polls, retention purge, quota accounting.
  async scheduled(event, env, ctx) {
    const { getService } = createContext(env);
    ctx.waitUntil(getService().tick(new Date()));
  },
};
