/* Service worker: the home-screen app opens instantly and still works with no signal.
   - The page opens from the copy saved last time, and a fresh copy is fetched in the background
     for next time. The page itself checks version.json and reloads when a newer day is out; that
     reload (?v=…) always goes to the network first, so it can't land on the old copy again.
   - Chart library, fonts and icons: served from the saved copy, refreshed in the background.
   - archive.json: fresh when online, the saved copy when not.
   - Game pictures: saved as they're seen (the most recent 400), so lists look right offline.
   - version.json and anything that isn't a plain GET (watchlist edits) always go to the network. */
const CACHE = "swt-v1", IMG = "swt-img-v1", MAX_IMG = 400;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (![CACHE, IMG].includes(k)) await caches.delete(k);
  await self.clients.claim();
})()));

const pageKey = url => new URL(url.pathname, url.origin).href;  // one saved copy per page, whatever the ?query

async function fresh(req, key) {
  const res = await fetch(req, { cache: "no-store" });
  // "opaque": a script or stylesheet from another site (chart library, fonts); fine to keep as-is
  if (res.ok || res.type === "opaque") (await caches.open(CACHE)).put(key, res.clone());
  return res;
}

async function saved(req, key) {
  const hit = await caches.match(key);
  const update = fresh(req, key).catch(() => null);
  return hit || (await update) || Response.error();
}

async function networkFirst(req, key) {
  try { return await fresh(req, key); } catch (err) { return (await caches.match(key)) || Response.error(); }
}

async function image(req) {
  const c = await caches.open(IMG), hit = await c.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === "opaque") {
    await c.put(req, res.clone());
    const keys = await c.keys();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_IMG))) await c.delete(k);
  }
  return res;
}

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET") return;
  if (url.origin === location.origin) {
    if (url.pathname.endsWith("/version.json") || url.pathname.startsWith("/api")) return;
    if (req.mode === "navigate") {
      const key = pageKey(url);
      return e.respondWith(url.searchParams.has("v") ? networkFirst(req, key) : saved(req, key));
    }
    // archive.json?v=… belongs to one day's page: fetch it fresh, fall back to the saved one offline
    return e.respondWith(url.search ? networkFirst(req, pageKey(url)) : saved(req, pageKey(url)));
  }
  if (req.destination === "image") return e.respondWith(image(req).catch(() => Response.error()));
  if (/cdnjs\.cloudflare\.com|fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) return e.respondWith(saved(req, req.url));
});
