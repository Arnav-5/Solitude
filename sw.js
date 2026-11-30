const C = 'solitude-v4';
const SHARE = 'solitude-share';
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'manifest.json', 'favicon.png', 'icon-192.png', 'icon-512.png'];
// Cache each file separately so ONE missing file can never stop the service worker from installing
self.addEventListener('install', e => {
  e.waitUntil(caches.open(C).then(c => Promise.allSettled(SHELL.map(f => c.add(f)))));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== C && x !== SHARE).map(x => caches.delete(x)))));
  self.clients.claim();
});

// Receives data from the system "Share" sheet, stashes it, then opens the app
async function handleShare(request) {
  const fd = await request.formData();
  const files = fd.getAll('files').filter(f => f && f.name);
  await caches.delete(SHARE);
  const c = await caches.open(SHARE);
  const key = k => new URL('_share/' + k, self.registration.scope).href;
  for (let i = 0; i < files.length; i++) {
    await c.put(key(i), new Response(files[i], { headers: { 'Content-Type': files[i].type || 'application/octet-stream', 'X-Name': encodeURIComponent(files[i].name) } }));
  }
  await c.put(key('meta'), new Response(JSON.stringify({
    title: fd.get('title') || '', text: fd.get('text') || '', url: fd.get('url') || '', count: files.length
  })));
  return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
}

// Network-first for app files (so edits show up), cache fallback when offline. Supabase API is never cached.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method === 'POST' && u.pathname.endsWith('/share-target')) { e.respondWith(handleShare(e.request)); return; }
  if (e.request.method !== 'GET' || !(u.origin === location.origin || u.hostname === 'cdn.jsdelivr.net')) return;
  e.respondWith(
    fetch(e.request).then(r => { const cp = r.clone(); caches.open(C).then(c => c.put(e.request, cp)); return r; })
      .catch(() => caches.match(e.request).then(r => r || caches.match('index.html')))
  );
});
