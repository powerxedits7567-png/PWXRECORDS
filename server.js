import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DIST_DIR = path.join(__dirname, 'dist');
const INDEX_FILE = path.join(DIST_DIR, 'index.html');

// No backend API was included in the static repository archive; return JSON 404
// so the client bundle cleanly activates its built-in fallbacks.
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API backend not included in static archive' });
});

app.use(express.static(DIST_DIR));

// Mirror Cloudflare Pages _redirects (/* /index.html 200) for SPA routes
// like /presave, /releases, /videos, and /about.
app.use((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.status(404).end();
    return;
  }
  res.sendFile(INDEX_FILE);
});

app.listen(PORT, HOST, () => {
  console.log(`Power X Records server listening at http://${HOST}:${PORT}`);
});
