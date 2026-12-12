// Service worker do CareLife: cache dos arquivos da interface para abrir sem internet.
// Dados de pacientes NUNCA são guardados aqui; eles vêm da camada de dados.
// Ativo em hospedagem própria (fase 2). No Claude Pages o navegador não o registra.
const CACHE = 'carelife-v1.0.0';
const SHELL = [
  './', './index.html', './css/app.css', './manifest.webmanifest', './icons/icon.svg',
  './js/app.js', './js/core/ctx.js', './js/core/util.js', './js/core/reminders.js',
  './js/data/store.js', './js/data/adapter-claude.js',
  './js/domain/schedule.js', './js/domain/records.js', './js/domain/pdf.js',
  './js/ui/icons.js', './js/ui/kit.js',
  './js/views/dashboard.js', './js/views/patients.js', './js/views/agenda.js', './js/views/reports.js',
  './js/views/profile.js', './js/views/emergency.js', './js/views/editors.js', './js/views/items.js',
];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // rede primeiro (versão mais nova), cache como reserva offline
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    if (r.ok && SHELL.some((p) => url.pathname.endsWith(p.slice(1)))) caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
