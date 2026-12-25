const CACHE = 'solitude-v3';
// Everything the app needs to open without a connection.
const NEEDED = [
  './',
  './style.css',
  './vendor/supabase-2.45.4.js',
  './config.js',
  './app.js'
];
const EXTRA = [
  './index.html',
  './manifest.json',
  './favicon.png',
  './icon-180.png',
  './icon-192.png',
  './icon-512.png'
];

const shareKey = k => new URL('_share/' + k, self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(async c => {
        // If a needed file fails, this version is not installed, and the last one stays with its saved copy.
        const fresh = url => new Request(url, { cache: 'no-cache' });
        await c.addAll(NEEDED.map(fresh));
        await Promise.allSettled(EXTRA.map(url => c.add(fresh(url))));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys.filter(k => k !== CACHE && k !== 'solitude-share').map(k => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

async function handleShareTarget(request) {
  const fd = await request.formData();
  const title = fd.get('title') || '';
  const text = fd.get('text') || '';
  const url = fd.get('url') || '';
  const files = fd.getAll('files').filter(f => f && typeof f === 'object' && f.size > 0);

  const cache = await caches.open('solitude-share');
  await cache.put(
    shareKey('meta'),
    new Response(JSON.stringify({ title, text, url, count: files.length }), {
      headers: { 'Content-Type': 'application/json' }
    })
  );

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    await cache.put(
      shareKey(i),
      new Response(f, {
        headers: {
          'Content-Type': f.type || 'application/octet-stream',
          'X-Name': encodeURIComponent(f.name || `file-${i}`)
        }
      })
    );
  }

  return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);

  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith(handleShareTarget(req));
    return;
  }

  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  // Files in vendor/ have their version in the name and never change, so a saved copy is always right.
  if (url.pathname.includes('/vendor/')) {
    e.respondWith(caches.match(req).then(saved => saved || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
    return;
  }

  e.respondWith(
    fetch(req)
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const saved = await caches.open(CACHE);
        // The page is the same whatever follows the "?", for example when something is shared to the app.
        return await saved.match(req, { ignoreSearch: req.mode === 'navigate' }) || Response.error();
      })
  );
});