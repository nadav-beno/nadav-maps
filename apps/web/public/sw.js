// Nadav Maps service worker: app shell offline + a capped cache of map tiles.
const VERSION = 'v2';
const SHELL = `shell-${VERSION}`;
const TILES = `tiles-${VERSION}`;
const MAX_TILES = 2000;
// Areas the user downloaded for offline use (the "offline" feature). Not versioned with the app:
// it survives updates and is only emptied from that screen. Name: OFFLINE_CACHE in @nm/core.
const OFFLINE = 'offline-maps-v1';
// The bundled world map (countries, cities): the map is never blank on a plane.
// Its name carries a version; bump it with the file (see packages/features/flight/scripts/gen-world.mjs).
const PRECACHE = ['./', 'manifest.webmanifest', 'favicon.svg', 'offline/world-1.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) if (![SHELL, TILES, OFFLINE].includes(key)) await caches.delete(key);
      await self.clients.claim();
    })(),
  );
});

let trimming = false;
async function trimTiles() {
  if (trimming) return;
  trimming = true;
  try {
    const cache = await caches.open(TILES);
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
  } finally {
    trimming = false;
  }
}

/** A base map tile's key in the offline cache, without the tile set's version (offlineTileKey in @nm/core). */
function offlineKey(url) {
  const m = /\/(\d{1,2})\/(\d+)\/(\d+)\.(pbf|mvt)(\?|$)/.exec(url);
  return m ? `https://offline.invalid/omt/${m[1]}/${m[2]}/${m[3]}` : null;
}

// A downloaded whole file (our places PMTiles) answering the map's range requests.
const blobs = new Map();
async function offlineRange(req) {
  const cache = await caches.open(OFFLINE);
  const key = req.url.split('#')[0];
  let blob = blobs.get(key);
  if (!blob) {
    const hit = await cache.match(key);
    if (!hit) return null;
    blob = await hit.blob();
    blobs.clear();
    blobs.set(key, blob);
  }
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') || '');
  if (!m) return new Response(blob, { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-length': String(blob.size) } });
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), blob.size - 1) : blob.size - 1;
  if (start >= blob.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${blob.size}` } });
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: { 'content-type': 'application/octet-stream', 'content-range': `bytes ${start}-${end}/${blob.size}`, 'content-length': String(end - start + 1) },
  });
}

self.addEventListener('message', (event) => {
  // The offline screen replaced or deleted a file: drop the copy in memory.
  if (event.data === 'offline-changed') blobs.clear();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Pages: network first, cached shell when offline.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(SHELL).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./')),
    );
    return;
  }

  // A downloaded places file: served from the device, by byte range.
  if (url.origin === self.location.origin && url.pathname.endsWith('.pmtiles')) {
    event.respondWith(offlineRange(req).then((res) => res || fetch(req)));
    return;
  }

  // Our own hashed assets never change: cache first.
  if (url.origin === self.location.origin) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && url.pathname.includes('/assets/')) {
              const copy = res.clone();
              caches.open(SHELL).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
    return;
  }

  // Map tiles, styles, fonts and sprites: serve cached, refresh in the background. Tiles of a
  // downloaded area come from the device without the network; the tile index and fonts saved with
  // an area are only the fallback when there is no connection (so the map follows new versions).
  if (url.hostname === 'tiles.openfreemap.org') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILES);
        const hit = await cache.match(req);
        const tileKey = offlineKey(req.url);
        if (!hit && tileKey) {
          const saved = await caches.open(OFFLINE).then((c) => c.match(tileKey));
          if (saved) return saved;
        }
        const refresh = fetch(req)
          .then((res) => {
            if (res.ok) cache.put(req, res.clone()).then(trimTiles);
            return res;
          })
          .catch(async () => hit || (await caches.open(OFFLINE).then((c) => c.match(req.url))) || Response.error());
        return hit || refresh;
      })(),
    );
  }
  // Everything else (search, routing APIs) goes straight to the network.
});
