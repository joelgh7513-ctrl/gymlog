/* Gym Log – service worker.
 * Guarda la app en el dispositivo para que abra al instante, con o sin conexión.
 * Estrategia: se sirve siempre la copia guardada y, si hay internet, se descarga
 * la versión más reciente en segundo plano (se aplica en la siguiente apertura).
 * Los datos de entrenamiento NO pasan por aquí: viven en localStorage. */
const CACHE = 'gymlog-v2';
const SHELL = new URL('./index.html', self.location).href;
const OPTIONAL = ['./manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

// Safari no acepta respuestas con redirecciones para navegaciones: se guardan "limpias".
async function clean(res){
  if(!res.redirected) return res;
  return new Response(await res.blob(), { status: res.status, statusText: res.statusText,
    headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream' } });
}
const html = text => new Response(text, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const res = await fetch(SHELL, { cache: 'no-cache' });
    if(!res.ok) throw new Error('No se pudo descargar index.html');
    await cache.put(SHELL, html(await res.text()));
    // Los iconos y el manifiesto son opcionales: si faltan, la app funciona igual.
    await Promise.all(OPTIONAL.map(async url => {
      try{ const r = await fetch(url, { cache: 'no-cache' }); if(r.ok) await cache.put(url, await clean(r)); }catch(e){}
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('gymlog-') && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function notifyUpdate(){
  // Pequeña espera para que la página recién abierta ya esté escuchando.
  await new Promise(r => setTimeout(r, 1500));
  const list = await self.clients.matchAll({ type: 'window' });
  list.forEach(c => c.postMessage({ type: 'UPDATE_READY' }));
}

// Descarga la última versión de la app; si cambió, la guarda y avisa a la página.
async function refreshShell(){
  try{
    const cache = await caches.open(CACHE);
    const old = await cache.match(SHELL);
    const res = await fetch(SHELL, { cache: 'no-cache' });
    if(!res.ok) return null;
    const text = await res.text();
    const oldText = old ? await old.text() : null;
    if(text !== oldText){
      await cache.put(SHELL, html(text));
      if(oldText !== null) await notifyUpdate();
    }
    return html(text);
  }catch(e){ return null; } // sin conexión: se queda la copia guardada
}

const OFFLINE_PAGE = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<body style="background:#0b0d10;color:#f3f5f8;font-family:system-ui;padding:40px 24px;text-align:center">
<h2>Sin conexión</h2><p style="color:#8c95a3">Abre Gym Log una vez con internet para poder usarla después sin conexión.</p></body>`;

self.addEventListener('fetch', event => {
  const req = event.request;
  if(req.method !== 'GET') return;
  const url = new URL(req.url);
  if(url.origin !== self.location.origin) return;

  if(req.mode === 'navigate' && (url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'))){
    const refresh = refreshShell();
    event.respondWith(
      caches.open(CACHE).then(c => c.match(SHELL)).then(cached =>
        cached || refresh.then(fresh => fresh || new Response(OFFLINE_PAGE, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } })))
    );
    event.waitUntil(refresh);
    return;
  }

  // Resto de archivos (iconos, manifiesto): copia guardada primero, actualización en segundo plano.
  const network = fetch(req).then(async res => {
    if(res.ok){ const c = await caches.open(CACHE); await c.put(req, await clean(res.clone())); }
    return res;
  }).catch(() => null);
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached =>
      cached || network.then(r => r || new Response('', { status: 504, statusText: 'Offline' })))
  );
  event.waitUntil(network);
});
