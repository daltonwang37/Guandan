/*
 * One online room: lobby, seats, the game, computer players, and covering for players who drop off.
 * It does no networking and keeps no clocks of its own, so the same code runs in
 * the local Node server (server/server.js) and in a Cloudflare Durable Object
 * (worker/index.js). The host supplies:
 *   send(token, msg)   deliver a message to that player's phone, if connected
 *   online(token)      is that player connected right now
 *   kickOthers(token)  close older connections of the same player
 *   changed()          room.data changed: save it and re-arm the wake-up (see nextWake)
 *   destroy()          the room is finished
 * room.data is plain JSON, so it can be stored and reloaded at any point.
 */
const G = require('../shared/engine');
const B = require('../shared/bots');
const T = require('../shared/banter');
const C = require('../shared/characters');

// how long the table waits on a player who is away before a computer plays their turn
const AWAY_COVER_MS = 3 * 60 * 1000;
const BOT_NAMES = ['Bao', 'Mei', 'Lin', 'Jun'];
const IDLE_MS = 6 * 3600e3;

function newRoomData(code) {
  return { code, host: null, players: {}, seats: [0, 1, 2, 3].map(() => ({ type: 'open' })), game: null, deadlines: [], touched: Date.now() };
}
// Thinking time per computer move in online rooms. Cloudflare's free plan allows only a
// little CPU time per event, so the search levels stop early and lean on the Hard choice.
const SERVER_THINK_MS = 8;
function skillLabel(k) { return (B.SKILL_LABELS && B.SKILL_LABELS[k]) || k.charAt(0).toUpperCase() + k.slice(1); }
function cleanName(n) { return String(n || 'Player').replace(/[<>&"']/g, '').trim().slice(0, 14) || 'Player'; }

class Room {
  constructor(data, host, opts) { this.data = data; this.host = host; this.botDelay = (opts && opts.botDelay) || 900; }

  seatOf(token) { return this.data.seats.findIndex((s) => s.type === 'human' && s.token === token); }
  isEmpty() { return Object.keys(this.data.players).length === 0; }
  fail(token, msg, fatal) { this.host.send(token, { t: 'error', msg, fatal: !!fatal }); }

  // Apply a move, then let a computer player react to it with a line of table talk.
  apply(seat, action) {
    const d = this.data, g = d.game, before = T.snapshot(g);
    const res = G.applyAction(g, seat, action);
    if (res.ok) {
      const line = T.react(before, g, seat, action, d.banter || (d.banter = {}));
      if (line) for (const token of Object.keys(d.players)) this.host.send(token, { t: 'say', seat: line.seat, text: line.text });
    }
    return res;
  }

  // When the host should call onWake() next (ms epoch).
  nextWake() {
    const d = this.data;
    return d.deadlines.reduce((m, x) => Math.min(m, x.at), d.touched + IDLE_MS);
  }

  broadcast() {
    const d = this.data;
    d.touched = Date.now();
    const connected = d.seats.map((s) => s.type !== 'human' || this.host.online(s.token));
    for (const token of Object.keys(d.players)) {
      const seat = this.seatOf(token);
      this.host.send(token, { t: 'room', room: {
        code: d.code, started: !!d.game,
        seats: d.seats.map((s, i) => ({ type: s.type, name: s.name, skill: s.skill, char: s.char || null, connected: connected[i] })),
        you: { seat, isHost: d.host === token }
      } });
      if (d.game && seat >= 0) {
        d.game.seats.forEach((gs, i) => { gs.connected = connected[i]; });
        this.host.send(token, { t: 'view', view: G.viewFor(d.game, seat) });
      }
    }
  }

  // After every change: tell everyone, then plan computer moves (people have no turn timer).
  advance() {
    const d = this.data, g = d.game, now = Date.now();
    this.broadcast();
    d.deadlines = [];
    if (g) {
      // No time limit for people: the host deals the next hand when everyone is ready.
      // Only if the host has dropped off does the next hand deal itself after a while.
      if (g.phase === 'handOver' && !(d.host && this.host.online(d.host))) d.deadlines.push({ at: now + 30000, kind: 'next' });
      for (const seat of G.pendingSeats(g)) {
        const s = d.seats[seat];
        if (s.type === 'bot') d.deadlines.push({ at: now + (g.phase === 'return' ? 3200 : G.tributePause(g) ? Math.max(4200, this.botDelay) : this.botDelay), kind: 'bot', seat, skill: s.skill });
        // A player who dropped off (often just a phone that went to the background) is waited for;
        // only after AWAY_COVER_MS does a computer player cover the turn, so the table never sticks forever.
        else if (!this.host.online(s.token)) d.deadlines.push({ at: now + AWAY_COVER_MS, kind: 'bot', seat, skill: 'normal' });
        // a connected person has no turn timer: they can take as long as they like
      }
    }
    this.host.changed();
  }

  onWake() {
    const d = this.data, g = d.game, now = Date.now();
    const due = d.deadlines.filter((x) => x.at <= now).sort((a, b) => a.at - b.at)[0];
    if (!due) {
      if (now - d.touched >= IDLE_MS) this.host.destroy(); else this.host.changed();
      return;
    }
    if (!g) { d.deadlines = []; return this.host.changed(); }
    if (due.kind === 'next') { if (g.phase === 'handOver') this.apply(0, { type: 'next' }); }
    else if (due.kind === 'bot' && G.pendingSeats(g).indexOf(due.seat) >= 0) {
      // a computer character plays at its own strength; a player who dropped off is covered at Normal
      const gs = g.seats[due.seat], skill = gs.type === 'bot' ? C.skillFor(gs.char, due.skill) : (due.skill || 'normal');
      // Bots think on the server here, so the search levels get a short time budget (see SERVER_THINK_MS).
      const a = B.decide(g, due.seat, skill, undefined, B.SEARCH[skill] ? { budgetMs: SERVER_THINK_MS, minWorlds: 0 } : undefined);
      if (!a || !this.apply(due.seat, a).ok) this.apply(due.seat, { type: 'pass' });
    }
    this.advance();
  }

  startGame() {
    const d = this.data;
    // open seats get computer characters nobody picked
    const fresh = C.pick(d.seats.filter((s) => s.type === 'open').length, this.charsTaken());
    d.seats.forEach((s, i) => { if (s.type === 'open') d.seats[i] = C.seat(fresh.shift()); });
    d.seats.forEach((s, i) => { if (s.type === 'bot' && !s.char) s.name = BOT_NAMES[i]; });
    d.game = G.createGame({ seats: d.seats.map((s) => ({ type: s.type, skill: s.skill, name: s.name, char: s.char })) });
    G.startHand(d.game);
    d.banter = {};
    const hello = T.greet(d.game, d.banter);
    if (hello) for (const token of Object.keys(d.players)) this.host.send(token, { t: 'say', seat: hello.seat, text: hello.text });
    this.advance();
  }

  charsTaken(except) { return this.data.seats.filter((s, i) => i !== except && s.type === 'bot' && s.char).map((s) => s.char); }

  onDisconnect() { if (!this.isEmpty()) this.advance(); }

  // A message from a connected phone. The host has already attached the connection to `token`.
  onMessage(token, m) {
    const d = this.data;
    if (m.t === 'create') {
      if (!this.isEmpty()) return this.fail(token, 'That room code is taken.', true);
      d.host = token;
      d.players[token] = { name: cleanName(m.name) };
      d.seats[0] = { type: 'human', token, name: cleanName(m.name) };
      return this.advance();
    }
    if (m.t === 'join') {
      if (this.isEmpty()) return this.fail(token, 'No room with that code.', true);
      if (d.players[token]) this.host.kickOthers(token);
      else {
        const open = d.seats.findIndex((s) => s.type === 'open');
        if (d.game || open < 0) return this.fail(token, d.game ? 'That game has already started.' : 'That room is full.', true);
        d.players[token] = { name: cleanName(m.name) };
        d.seats[open] = { type: 'human', token, name: cleanName(m.name) };
      }
      return this.advance();
    }
    if (!d.players[token]) return this.fail(token, 'Join a room first.', true);
    const mySeat = this.seatOf(token), isHost = d.host === token;
    if (m.t === 'leave') {
      delete d.players[token];
      if (mySeat >= 0) {
        if (d.game) { d.seats[mySeat] = { type: 'bot', skill: 'normal', name: d.seats[mySeat].name }; d.game.seats[mySeat].type = 'bot'; d.game.seats[mySeat].skill = 'normal'; }
        else d.seats[mySeat] = { type: 'open' };
      }
      if (isHost) d.host = Object.keys(d.players)[0] || null;
      if (this.isEmpty()) return this.host.destroy();
      return this.advance();
    }
    if (m.t === 'act') {
      if (!d.game || mySeat < 0) return;
      const a = m.action || {};
      if (a.type === 'next' && !isHost) return this.fail(token, 'Only the host deals the next hand.');
      const act = a.type === 'play' ? { type: 'play', cards: (Array.isArray(a.cards) ? a.cards : []).slice(0, 10).map(Number), combo: String(a.combo || '') }
        : a.type === 'return' ? { type: 'return', card: Number(a.card) } : { type: a.type === 'next' ? 'next' : 'pass' };
      const res = this.apply(mySeat, act);
      if (!res.ok) return this.fail(token, res.error);
      return this.advance();
    }
    if (m.t === 'setSkill') {
      // the host can change a computer player's level at any time, before or during the game
      if (!isHost) return this.fail(token, 'Only the host can change computer levels.');
      const s = d.seats[m.seat];
      if (!s || s.type !== 'bot' || !B.SKILLS.includes(m.skill) || s.skill === m.skill) return;
      s.skill = m.skill;
      if (d.game) G.setSkill(d.game, m.seat, m.skill, skillLabel(m.skill));
      return this.advance();
    }
    if (m.t === 'setChar') {
      // the host can swap in a different computer character at any time
      if (!isHost) return this.fail(token, 'Only the host can change computer players.');
      const s = d.seats[m.seat], c = C.get(m.char);
      if (!s || s.type !== 'bot' || !c || s.char === c.id) return;
      if (this.charsTaken(m.seat).includes(c.id)) return this.fail(token, c.name + ' is already at the table.');
      d.seats[m.seat] = C.seat(c.id);
      if (d.game) G.setBot(d.game, m.seat, d.seats[m.seat]);
      return this.advance();
    }
    if (m.t === 'restart') { if (isHost && d.game && d.game.phase === 'gameOver') this.startGame(); return; }
    if (d.game) return;
    if (m.t === 'sit') {
      const to = d.seats[m.seat];
      if (!to || to.type === 'human' || mySeat < 0) return;
      d.seats[m.seat] = d.seats[mySeat]; d.seats[mySeat] = { type: 'open' };
      return this.advance();
    }
    if (m.t === 'setSeat' && isHost) {
      const s = d.seats[m.seat];
      if (!s || s.type === 'human') return;
      const c = m.kind === 'bot' && C.get(m.char);
      if (c && this.charsTaken(m.seat).includes(c.id)) return this.fail(token, c.name + ' is already at the table.');
      d.seats[m.seat] = c ? C.seat(c.id) : m.kind === 'bot' && B.SKILLS.includes(m.skill) ? { type: 'bot', skill: m.skill } : { type: 'open' };
      return this.advance();
    }
    if (m.t === 'start' && isHost) return this.startGame();
  }
}

function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c = ''; for (let i = 0; i < 4; i++) c += A[Math.floor(Math.random() * A.length)];
  return c;
}
function validToken(t) { return typeof t === 'string' && t.length >= 8 && t.length <= 64; }
function validCode(c) { return /^[A-Z]{4}$/.test(c || ''); }

module.exports = { Room, newRoomData, randomCode, validToken, validCode };
