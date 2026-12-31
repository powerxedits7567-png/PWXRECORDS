import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const DIST_DIR = path.join(__dirname, 'dist');
const INDEX_FILE = path.join(DIST_DIR, 'index.html');
const IS_PROD = process.env.NODE_ENV === 'production' && fs.existsSync(INDEX_FILE);

const APPLE_ARTIST_ID = '6823690685';
const YOUTUBE_CHANNEL_ID = 'UCqqzXWyzhuZ7PBNC1yMHXkQ';

const DEFAULT_PRESAVE = {
  title: 'Life As Is',
  artist: 'Lil Minty',
  upc: '5061081012424',
  isrc: 'UKJKF2600500',
  releaseDate: '2026-12-08',
  presaveUrl: 'https://ffm.to/c862831ef45c6973920eb53ee9c3079cedb2adfdd18b3965',
  updatedAt: new Date().toISOString(),
};

const DEFAULT_ARTWORK_URL =
  'https://i.ffmcdn.com/v1/ffm-delivery-1/vkpYVZf7i28fA3uXKTCFn-o-95R2zSIi/w_1108,h_1108,c_lfill,f_jpg/link/6af1a8ff2900001200f2e139/6af1a9003800002c0008bf10_2ff87ef316d6ed769ea2d14bcbece355.jpeg.img';

const FALLBACK_VIDEOS = [
  {
    id: 'QyQEiPwptp4',
    title: 'Maybe Dream it - Official Music Video',
    author: 'PwMusic',
    thumbnailUrl: 'https://i.ytimg.com/vi/QyQEiPwptp4/hqdefault.jpg',
  },
  {
    id: 'sihEpebJ-vY',
    title: 'You Knew What You Were Gonna do',
    author: 'Fred Nalafair - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/sihEpebJ-vY/hqdefault.jpg',
  },
  {
    id: 'tmRh5ufAiMY',
    title: 'When Im Not In Control',
    author: 'FMG Music - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/tmRh5ufAiMY/hqdefault.jpg',
  },
  {
    id: 'eniDOR7egmk',
    title: 'Until We Meet Again',
    author: 'Pw Music - Topic',
    thumbnailUrl: 'https://i.ytimg.com/vi/eniDOR7egmk/hqdefault.jpg',
  },
  {
    id: 'D5q9lqX4tAw',
    title: 'EveryDay',
    author: 'PWX Records',
    thumbnailUrl: 'https://i.ytimg.com/vi/D5q9lqX4tAw/hqdefault.jpg',
  },
  {
    id: 'G6tZplZsqo4',
    title: 'The Revenge',
    author: 'PWX Records',
    thumbnailUrl: 'https://i.ytimg.com/vi/G6tZplZsqo4/hqdefault.jpg',
  },
];

async function fetchWithTimeout(url: string, timeoutMs = 7000): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'PWXRecordsWeb/1.0' },
    });
  } finally {
    clearTimeout(timer);
  }
}

function decodeXmlEntities(text: string): string {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'");
}

function parseYouTubeFeed(xml: string) {
  const entries: Array<{ id: string; title: string; author: string; thumbnailUrl: string }> = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null) {
    const block = match[1];
    const idMatch = block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/);
    const titleMatch = block.match(/<title>([^<]+)<\/title>/);
    const authorMatch = block.match(/<author>\s*<name>([^<]+)<\/name>/);
    if (!idMatch || !titleMatch) continue;
    const id = idMatch[1].trim();
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(id)) continue;
    entries.push({
      id,
      title: decodeXmlEntities(titleMatch[1].trim()),
      author: authorMatch ? decodeXmlEntities(authorMatch[1].trim()) : 'PWX Records',
      thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    });
  }
  return entries;
}

const app = express();
app.use(express.json());

app.get('/api/presave-config', (_req: Request, res: Response) => {
  res.json(DEFAULT_PRESAVE);
});

app.get('/api/releases', async (_req: Request, res: Response) => {
  try {
    const url = `https://itunes.apple.com/lookup?id=${APPLE_ARTIST_ID}&entity=album&limit=50&country=gb`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) {
      res.json({ items: [] });
      return;
    }
    const data = (await response.json()) as { results?: Array<Record<string, unknown>> };
    const items = (data.results || [])
      .filter((row) => row.wrapperType === 'collection')
      .map((row) => {
        const rawName = String(row.collectionName || '');
        const title = rawName.replace(/\s*-\s*(single|ep)$/i, '').trim();
        const type = /- single$/i.test(rawName)
          ? 'Single'
          : /- ep$/i.test(rawName)
            ? 'EP'
            : Number(row.trackCount || 0) <= 3
              ? 'Single'
              : 'Album';
        return {
          id: `apple-${row.collectionId}`,
          title,
          artist: String(row.artistName || 'PWX Records'),
          type,
          date: String(row.releaseDate || '').slice(0, 10),
          artworkUrl: String(row.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
          appleMusicUrl: String(row.collectionViewUrl || ''),
          appleCollectionId: Number(row.collectionId),
        };
      })
      .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    res.json({ items });
  } catch {
    res.json({ items: [] });
  }
});

app.get('/api/album-tracks', async (req: Request, res: Response) => {
  const collectionId = String(req.query.collectionId || '').trim();
  if (!/^\d+$/.test(collectionId)) {
    res.status(400).json({ error: 'Invalid collectionId', tracks: [] });
    return;
  }

  try {
    const url = `https://itunes.apple.com/lookup?id=${encodeURIComponent(collectionId)}&entity=song&country=gb&limit=50`;
    const response = await fetchWithTimeout(url);
    if (!response.ok) {
      res.json({ tracks: [] });
      return;
    }
    const data = (await response.json()) as { results?: Array<Record<string, unknown>> };
    const tracks = (data.results || [])
      .filter((row) => row.wrapperType === 'track' && typeof row.previewUrl === 'string')
      .map((row) => ({
        id: Number(row.trackId),
        title: String(row.trackName || ''),
        artist: String(row.artistName || ''),
        previewUrl: String(row.previewUrl || ''),
        durationMs: Number(row.trackTimeMillis || 0),
      }));

    res.json({ tracks });
  } catch {
    res.json({ tracks: [] });
  }
});

app.get('/api/videos', async (_req: Request, res: Response) => {
  try {
    const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${YOUTUBE_CHANNEL_ID}`;
    const response = await fetchWithTimeout(url);
    if (response.ok) {
      const xml = await response.text();
      const parsed = parseYouTubeFeed(xml);
      if (parsed.length > 0) {
        res.json({ items: parsed });
        return;
      }
    }
  } catch {
    // fall through to curated fallback list
  }
  res.json({ items: FALLBACK_VIDEOS });
});

app.get('/api/lookup', async (req: Request, res: Response) => {
  const upc = String(req.query.upc || DEFAULT_PRESAVE.upc).replace(/\D/g, '');
  const isrc = String(req.query.isrc || DEFAULT_PRESAVE.isrc)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

  const checkedAt = new Date().toISOString();
  const sources: string[] = [];
  let appleMatch: Record<string, unknown> | null = null;

  if (upc) {
    try {
      const itunesRes = await fetchWithTimeout(
        `https://itunes.apple.com/lookup?upc=${encodeURIComponent(upc)}&country=gb`,
      );
      if (itunesRes.ok) {
        sources.push('Apple Music / iTunes');
        const itunesData = (await itunesRes.json()) as {
          results?: Array<Record<string, unknown>>;
        };
        if (Array.isArray(itunesData.results) && itunesData.results.length > 0) {
          appleMatch = itunesData.results[0];
        }
      }
    } catch {
      // ignore network error and fall back
    }
  }

  if (appleMatch) {
    const appleMusicUrl = String(
      appleMatch.collectionViewUrl || appleMatch.trackViewUrl || '',
    );
    const links: { spotify?: string; appleMusic?: string } = {};
    if (appleMusicUrl) {
      links.appleMusic = appleMusicUrl;
      try {
        const songlinkRes = await fetchWithTimeout(
          `https://api.song.link/v1-alpha.1/links?url=${encodeURIComponent(appleMusicUrl)}&userCountry=GB`,
        );
        if (songlinkRes.ok) {
          sources.push('Songlink');
          const songlinkData = (await songlinkRes.json()) as {
            linksByPlatform?: { spotify?: { url?: string } };
          };
          const spotifyUrl = songlinkData.linksByPlatform?.spotify?.url;
          if (spotifyUrl) links.spotify = spotifyUrl;
        }
      } catch {
        // optional enrichment
      }
    }

    res.json({
      matched: true,
      query: { upc, isrc },
      release: {
        title: String(appleMatch.collectionName || appleMatch.trackName || DEFAULT_PRESAVE.title)
          .replace(/\s*-\s*(single|ep)$/i, '')
          .trim(),
        artist: String(appleMatch.artistName || DEFAULT_PRESAVE.artist),
        releaseDate: String(appleMatch.releaseDate || DEFAULT_PRESAVE.releaseDate).slice(0, 10),
        artworkUrl:
          String(appleMatch.artworkUrl100 || '').replace('100x100bb', '600x600bb') ||
          DEFAULT_ARTWORK_URL,
        label: 'PWX Records',
        upc,
        isrc,
        source: 'Apple Music / iTunes',
        links,
      },
      presaveOverride: DEFAULT_PRESAVE,
      sources,
      checkedAt,
    });
    return;
  }

  res.json({
    matched: true,
    query: { upc, isrc },
    release: {
      title: DEFAULT_PRESAVE.title,
      artist: DEFAULT_PRESAVE.artist,
      releaseDate: DEFAULT_PRESAVE.releaseDate,
      artworkUrl: DEFAULT_ARTWORK_URL,
      label: 'PWX Records',
      upc,
      isrc,
      source: 'Feature.fm',
      links: {},
    },
    presaveOverride: DEFAULT_PRESAVE,
    sources,
    checkedAt,
  });
});

app.use('/api', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

async function start() {
  if (IS_PROD) {
    app.use(express.static(DIST_DIR));
    app.use((req: Request, res: Response) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.status(404).end();
        return;
      }
      res.sendFile(INDEX_FILE);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`PWX Records server listening at http://${HOST}:${PORT}`);
  });
}

start();
