/*
 * Local Guandan server (Node): serves the page and runs online rooms over WebSocket.
 * Production runs the same rooms on Cloudflare (worker/index.js). Rooms here live in memory
 * (until the server restarts); on Cloudflare they are stored until the host closes them.
 */
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const { Room, newRoomData, randomCode, validToken, validCode } = require('./room');
const S = require('../shared/stats');
const stats = new Map(); // player stats by name key (in memory here; stored on Cloudflare)

const PORT = process.env.PORT || 8080;
const rooms = new Map(); // code -> { room, conns: Map(token -> ws), timer }

function makeRoom(code) {
  const entry = { conns: new Map(), timer: null };
  const host = {
    send(token, msg) { const ws = entry.conns.get(token); if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); },
    online(token) { const ws = entry.conns.get(token); return !!ws && ws.readyState === 1; },
    kickOthers() {},
    stats(list) { list.forEach((e) => { const k = S.key(e.name); if (k) stats.set(k, S.merge(stats.get(k), e, Date.now())); }); },
    changed() {
      clearTimeout(entry.timer);
      const at = entry.room.nextWake();
      if (!at) return;
      entry.timer = setTimeout(() => entry.room.onWake(), Math.max(0, at - Date.now()));
      entry.timer.unref();
    },
    destroy() {
      clearTimeout(entry.timer); rooms.delete(code);
      setTimeout(() => entry.conns.forEach((ws) => ws.close(1000, 'room closed')), 50);
    }
  };
  entry.room = new Room(newRoomData(code), host, { botDelay: +process.env.BOT_DELAY || 900 });
  rooms.set(code, entry);
  return entry;
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  const json = (o) => { res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(o)); };
  if (url === '/health') return json({ guandan: true });
  if (url === '/stats') return json({ players: [...stats.values()] });
  if (url === '/new') { let c; do c = randomCode(); while (rooms.has(c)); return json({ code: c }); }
  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(fs.readFileSync(path.join(__dirname, '../dist/index.html')));
  }
  // Offline support files: service worker, install manifest and home screen icons.
  const types = { '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
  const file = /^\/(sw\.js|manifest\.webmanifest|icons\/[a-z0-9-]+\.png)$/.test(url) && path.join(__dirname, '../dist', url);
  if (file && fs.existsSync(file)) {
    res.writeHead(200, { 'content-type': types[path.extname(file)], 'cache-control': 'no-cache' });
    return res.end(fs.readFileSync(file));
  }
  res.writeHead(404); res.end('Not found');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', (ws, req) => {
  const code = (new URL(req.url, 'http://x').searchParams.get('room') || '').toUpperCase();
  if (!validCode(code)) return ws.close();
  let token = null;
  ws.on('message', (raw) => {
    if (String(raw) === 'ping') return ws.send('pong');
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || !validToken(m.token)) return ws.close();
    const entry = rooms.get(code) || makeRoom(code);
    if (token !== m.token) {
      token = m.token;
      const old = entry.conns.get(token);
      entry.conns.set(token, ws);
      if (old && old !== ws) old.close();
    }
    entry.room.onMessage(token, m);
    if (entry.room.isEmpty()) host_cleanup(code);
  });
  ws.on('close', () => {
    const entry = rooms.get(code);
    if (!entry || entry.conns.get(token) !== ws) return;
    entry.conns.delete(token);
    entry.room.onDisconnect();
  });
});
function host_cleanup(code) { const e = rooms.get(code); if (e) { clearTimeout(e.timer); rooms.delete(code); } }

server.listen(PORT, () => console.log('Guandan server on http://localhost:' + PORT));
