// Local dev server: runs the same Worker handler under Node, serving
// public/ assets from disk. Usage: npm run dev  (PORT env optional)
// Stub extraction is enabled by default here so the flow works with no
// API key: open http://localhost:8787/check?stub=shrabyabarber
// Set VISION_PROVIDER/VISION_MODEL/VISION_API_KEY to use a real provider.
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handle } = require('./worker');
const limits = require('./limits');

const env = { ALLOW_STUB_EXTRACTION: '1', ...process.env };
const store = limits.memoryStore();
const publicDir = path.join(__dirname, '..', 'public');
const MIME = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png', '.svg': 'image/svg+xml' };

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && /\.(js|css|png|svg)$/.test(url.pathname)) {
      const file = path.join(publicDir, path.basename(url.pathname));
      if (fs.existsSync(file)) {
        res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
        return res.end(fs.readFileSync(file));
      }
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
    });
    const response = await handle(request, env, store);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch (e) {
    console.error(e);
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('dev server error');
  }
});

const port = Number(process.env.PORT || 8787);
server.listen(port, () => console.log(`Read the Signals dev server: http://localhost:${port}`));
