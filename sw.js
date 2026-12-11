/* BetelMIX MyFlow ERP — service worker: guarda o app no aparelho para abrir sem internet.
 * A versão é trocada a cada montagem (montar-site.ps1), o que instala a atualização. */
const VERSION = "611ace9ee659";
const CACHE = "betelmix-erp-" + VERSION;
const SHELL = ["./","./app-icon.png","./app-icon.svg","./config.js","./index.html","./manifest.webmanifest","./privacidade.html","./web-layer.js","./web-os.js","./web.css","./assets/chart.umd.js","./assets/jspdf.plugin.autotable.min.js","./assets/jspdf.umd.min.js","./assets/fonts/instrument-sans-400.ttf","./assets/fonts/instrument-sans-500.ttf","./assets/fonts/instrument-sans-600.ttf","./assets/fonts/instrument-sans-700.ttf","./icons/icon-192.png","./icons/icon-512.png","./icons/icon-maskable-512.png"];

// Na instalação, cada arquivo é baixado novo do servidor: "?v=" + versão evita a cópia antiga do CDN
// e cache:"reload" evita a do navegador. Sem isso, uma atualização podia guardar arquivos da versão anterior.
self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(async u => {
    const res = await fetch(new Request(u + (u.includes("?") ? "&" : "?") + "v=" + VERSION, { cache: "reload" }));
    if (!res.ok) throw new Error("falha ao baixar " + u + " (" + res.status + ")");
    await c.put(u, res);
  }))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("betelmix-erp-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;   // API do Apps Script e login do Google passam direto
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req, { ignoreSearch: true }) || (req.mode === "navigate" ? await cache.match("./index.html") : null);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === "basic") cache.put(req, res.clone());
      return res;
    } catch (_) {
      if (req.mode === "navigate") { const idx = await cache.match("./index.html"); if (idx) return idx; }
      return new Response("Sem conexão", { status: 503, statusText: "offline" });
    }
  })());
});
