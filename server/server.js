/*
 * Guandan game server: serves the page and runs online rooms over WebSocket.
 * The server owns the game state. Each phone only ever receives its own hand.
 * Rooms live in memory; a restart ends running games.
 */
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');
const G = require('../shared/engine');
const B = require('../shared/bots');

const PORT = process.env.PORT || 8080;
const BOT_DELAY = +process.env.BOT_DELAY || 900;
const rooms = new Map();
const BOT_NAMES = ['Bao', 'Mei', 'Lin', 'Jun'];

const index = () => fs.readFileSync(path.join(__dirname, '../dist/index.html'));
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ guandan: true, rooms: rooms.size })); }
  if (url === '/' || url === '/index.html') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }); return res.end(index()); }
  res.writeHead(404); res.end('Not found');
});
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

function newCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)]; if (!rooms.has(c)) return c; }
}
function cleanName(n) { return String(n || 'Player').replace(/[<>&"']/g, '').trim().slice(0, 14) || 'Player'; }

function createRoom(token, name) {
  const room = { code: newCode(), host: token, players: new Map(), seats: [0, 1, 2, 3].map(() => ({ type: 'open' })), game: null, timers: {}, touched: Date.now() };
  rooms.set(room.code, room);
  return room;
}
function seatOf(room, token) { return room.seats.findIndex((s) => s.type === 'human' && s.token === token); }
function send(ws, m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }
function fail(ws, msg, fatal) { send(ws, { t: 'error', msg, fatal: !!fatal }); }

function broadcast(room) {
  room.touched = Date.now();
  for (const [token, p] of room.players) {
    const seat = seatOf(room, token);
    send(p.ws, { t: 'room', room: {
      code: room.code, started: !!room.game,
      seats: room.seats.map((s) => ({ type: s.type, name: s.name, skill: s.skill, connected: s.type !== 'human' || !!(room.players.get(s.token) || {}).ws })),
      you: { seat, isHost: room.host === token }
    } });
    if (room.game) {
      room.game.seats.forEach((gs, i) => { gs.connected = room.seats[i].type !== 'human' || !!(room.players.get(room.seats[i].token) || {}).ws; });
      send(p.ws, { t: 'view', view: G.viewFor(room.game, seat >= 0 ? seat : 0) });
    }
  }
}

function startGame(room) {
  room.seats.forEach((s, i) => { if (s.type === 'open') room.seats[i] = { type: 'bot', skill: 'normal' }; });
  room.seats.forEach((s, i) => { if (s.type === 'bot') s.name = BOT_NAMES[i]; });
  room.game = G.createGame({ seats: room.seats.map((s) => ({ type: s.type, skill: s.skill, name: s.name })) });
  G.startHand(room.game);
  advance(room);
}

// After every state change: tell everyone, then schedule computer players and turn timers.
function advance(room) {
  broadcast(room);
  const g = room.game;
  Object.values(room.timers).forEach(clearTimeout); room.timers = {};
  if (!g) return;
  if (g.phase === 'handOver') { room.timers.next = setTimeout(() => { G.applyAction(g, 0, { type: 'next' }); advance(room); }, 30000); return; }
  for (const seat of G.pendingSeats(g)) {
    const s = room.seats[seat];
    const online = s.type === 'human' && (room.players.get(s.token) || {}).ws;
    if (s.type === 'bot') room.timers[seat] = setTimeout(() => botMove(room, seat, s.skill), g.phase === 'return' ? 600 : BOT_DELAY);
    // a player who dropped off gets a short grace period, then a computer player covers the turn
    else if (!online) room.timers[seat] = setTimeout(() => botMove(room, seat, 'normal'), 8000);
    else if (g.rules.turnTimerSec) room.timers[seat] = setTimeout(() => timeoutMove(room, seat), g.rules.turnTimerSec * 1000);
  }
}
function botMove(room, seat, skill) {
  const g = room.game; if (!g || G.pendingSeats(g).indexOf(seat) < 0) return;
  const a = B.decide(g, seat, skill);
  if (!a || !G.applyAction(g, seat, a).ok) G.applyAction(g, seat, { type: 'pass' });
  advance(room);
}
// Turn timer ran out: pass when following, play the lowest single when leading.
function timeoutMove(room, seat) {
  const g = room.game; if (!g || G.pendingSeats(g).indexOf(seat) < 0) return;
  if (g.phase === 'return') return botMove(room, seat, 'normal');
  if (!G.applyAction(g, seat, { type: 'pass' }).ok) G.applyAction(g, seat, { type: 'play', cards: [g.hands[seat][0].id] });
  advance(room);
}

wss.on('connection', (ws) => {
  let room = null, token = null;
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.token !== 'string' || m.token.length < 8 || m.token.length > 64) return fail(ws, 'Bad request.', true);
    token = m.token;
    if (m.t === 'create') {
      room = createRoom(token, m.name);
      room.players.set(token, { ws, name: cleanName(m.name) });
      room.seats[0] = { type: 'human', token, name: cleanName(m.name) };
      return broadcast(room);
    }
    if (m.t === 'join') {
      const r = rooms.get(String(m.code || '').toUpperCase());
      if (!r) return fail(ws, 'No room with that code.', true);
      room = r;
      const known = room.players.get(token);
      if (known) { if (known.ws && known.ws !== ws) known.ws.close(); known.ws = ws; }
      else {
        const open = room.seats.findIndex((s) => s.type === 'open');
        if (room.game || open < 0) { room = null; return fail(ws, r.game ? 'That game has already started.' : 'That room is full.', true); }
        room.players.set(token, { ws, name: cleanName(m.name) });
        room.seats[open] = { type: 'human', token, name: cleanName(m.name) };
      }
      return room.game ? advance(room) : broadcast(room);
    }
    if (!room || !room.players.has(token)) return fail(ws, 'Join a room first.', true);
    const mySeat = seatOf(room, token), isHost = room.host === token;
    if (m.t === 'leave') {
      room.players.delete(token);
      if (!room.game && mySeat >= 0) room.seats[mySeat] = { type: 'open' };
      if (room.game && mySeat >= 0) { room.seats[mySeat] = { type: 'bot', skill: 'normal', name: room.seats[mySeat].name }; room.game.seats[mySeat].type = 'bot'; }
      if (isHost) room.host = room.players.keys().next().value || null;
      if (!room.players.size) { Object.values(room.timers).forEach(clearTimeout); rooms.delete(room.code); }
      else room.game ? advance(room) : broadcast(room);
      room = null; return;
    }
    if (m.t === 'act') {
      if (!room.game || mySeat < 0) return;
      const a = m.action || {};
      if (a.type === 'next' && !isHost) return fail(ws, 'Only the host deals the next hand.');
      const act = a.type === 'play' ? { type: 'play', cards: (Array.isArray(a.cards) ? a.cards : []).slice(0, 10).map(Number), combo: String(a.combo || '') }
        : a.type === 'return' ? { type: 'return', card: Number(a.card) } : { type: a.type === 'next' ? 'next' : 'pass' };
      const res = G.applyAction(room.game, mySeat, act);
      if (!res.ok) return fail(ws, res.error);
      return advance(room);
    }
    if (m.t === 'restart') { if (isHost && room.game && room.game.phase === 'gameOver') startGame(room); return; }
    if (room.game) return;
    if (m.t === 'sit') {
      const to = room.seats[m.seat];
      if (!to || to.type === 'human' || mySeat < 0) return;
      room.seats[m.seat] = room.seats[mySeat]; room.seats[mySeat] = { type: 'open' };
      return broadcast(room);
    }
    if (m.t === 'setSeat' && isHost) {
      const s = room.seats[m.seat];
      if (!s || s.type === 'human') return;
      room.seats[m.seat] = m.kind === 'bot' && B.SKILLS.includes(m.skill) ? { type: 'bot', skill: m.skill } : { type: 'open' };
      return broadcast(room);
    }
    if (m.t === 'start' && isHost) return startGame(room);
  });
  ws.on('close', () => {
    if (!room || !rooms.has(room.code)) return;
    const p = room.players.get(token);
    if (p && p.ws === ws) { p.ws = null; room.game ? advance(room) : broadcast(room); }
  });
});

// drop rooms nobody has touched for six hours
setInterval(() => { for (const [c, r] of rooms) if (Date.now() - r.touched > 6 * 3600e3) { Object.values(r.timers).forEach(clearTimeout); rooms.delete(c); } }, 600e3).unref();

server.listen(PORT, () => console.log('Guandan server on http://localhost:' + PORT));
