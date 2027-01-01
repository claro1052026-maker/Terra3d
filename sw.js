// Topografia: funciona sem internet com o que já foi visto
const APP = 'topografia-v5';
const LIBS = 'topografia-libs-v1';
const TILES = 'topografia-tiles-v1';
const MAX_TILES = 5000; // ~100 a 150 MB de imagens de satélite
const ASSETS = ['./index.html', './globo.html', './manifest.json', './icon-192.png', './icon-512.png'];

// Imagens do Google: as regras do Google proíbem guardar, então nunca vão para o cache
const NO_CACHE = /(^|\.)google(apis)?\.com$|(^|\.)gstatic\.com$|(^|\.)ggpht\.com$|ion\.cesium\.com$/;
const TILE_HOSTS = /server\.arcgisonline\.com$|tiles\.maps\.eox\.at$|tile\.openstreetmap\.org$/;
const LIB_HOSTS = /cdn\.jsdelivr\.net$|unpkg\.com$|cdnjs\.cloudflare\.com$|^fonts\.(googleapis|gstatic)\.com$/;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  const keep = [APP, LIBS, TILES];
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => !keep.includes(k)).map(k => caches.delete(k)))));
  self.clients.claim();
});

let trimming = false;
async function trimTiles() {
  if (trimming) return; trimming = true;
  try {
    const c = await caches.open(TILES);
    const keys = await c.keys();
    if (keys.length > MAX_TILES) {
      // apaga os mais antigos (ordem de inserção)
      await Promise.all(keys.slice(0, keys.length - MAX_TILES + 200).map(k => c.delete(k)));
    }
  } finally { trimming = false; }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === location.origin) {
    const isShell = req.mode === 'navigate' || url.pathname.endsWith('.html') || url.pathname.endsWith('/');
    if (isShell) {
      e.respondWith(
        // sempre confere no servidor se há versão nova (sem usar a cópia guardada pelo navegador)
        fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then(resp => { const cl = resp.clone(); caches.open(APP).then(c => c.put(req, cl)); return resp; })
          .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
      );
      return;
    }
    e.respondWith(caches.match(req).then(cached => {
      const net = fetch(req).then(resp => { const cl = resp.clone(); caches.open(APP).then(c => c.put(req, cl)); return resp; }).catch(() => cached);
      return cached || net;
    }));
    return;
  }

  if (NO_CACHE.test(url.hostname) && !LIB_HOSTS.test(url.hostname)) return; // Google: sempre direto da rede

  if (TILE_HOSTS.test(url.hostname)) {
    // Mostra na hora o que já está guardado e atualiza por trás; sem internet, usa o guardado
    e.respondWith(caches.open(TILES).then(async c => {
      const cached = await c.match(req, { ignoreVary: true });
      const net = fetch(req).then(resp => {
        if (resp.ok || resp.type === 'opaque') { c.put(req, resp.clone()); trimTiles(); }
        return resp;
      }).catch(() => cached || Response.error());
      return cached || net;
    }));
    return;
  }

  if (LIB_HOSTS.test(url.hostname)) {
    // Bibliotecas e fontes: guardadas depois da primeira vez
    e.respondWith(caches.open(LIBS).then(async c => {
      const cached = await c.match(req);
      if (cached) return cached;
      return fetch(req).then(resp => { if (resp.ok || resp.type === 'opaque') c.put(req, resp.clone()); return resp; });
    }));
  }
});
