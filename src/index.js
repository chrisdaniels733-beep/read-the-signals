// Cloudflare Workers entry point (see wrangler.toml). Bundled by wrangler;
// the handler itself is plain CommonJS so Node tests and the local dev
// server can require it directly.
import { handle } from './worker.js';

export default {
  fetch(request, env) {
    return handle(request, env);
  },
};
