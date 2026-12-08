/* Guandan offline support. Keeps a copy of the game on the phone so play against the
   computer works with no internet. Online rooms (/ws, /new, /health, /stats) always go to the network.
   When online, the page is fetched fresh (so new versions arrive); offline, the saved copy is used. */
var VERSION = 'b7b399d8b9cc';
var CACHE = 'guandan-' + VERSION;
var CORE = ['./', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(CORE); }).then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k.indexOf('guandan-') === 0 && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function timeout(ms, p) {
  return new Promise(function (ok, fail) { var t = setTimeout(function () { fail(new Error('timeout')); }, ms); p.then(function (r) { clearTimeout(t); ok(r); }, function (e) { clearTimeout(t); fail(e); }); });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  var same = url.origin === self.location.origin;
  if (same && /\/(ws|new|health|stats)$/.test(url.pathname)) return; // live game server only
  var fonts = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (!same && !fonts) return;

  if (req.mode === 'navigate') {
    // Fresh page when the network answers quickly; the saved copy otherwise (plane mode, weak signal).
    e.respondWith(timeout(4000, fetch(req)).then(function (res) {
      if (res && res.ok) { var copy = res.clone(); caches.open(CACHE).then(function (c) { c.put('./', copy); }); }
      return res;
    }).catch(function () {
      return caches.match('./', { cacheName: CACHE }).then(function (r) { return r || caches.match('./'); });
    }));
    return;
  }
  // Icons, manifest and fonts: saved copy first, refreshed in the background.
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(req).then(function (hit) {
      var net = fetch(req).then(function (res) { if (res && (res.ok || res.type === 'opaque')) c.put(req, res.clone()); return res; });
      if (hit) { net.catch(function () {}); return hit; }
      return net;
    });
  }));
});
