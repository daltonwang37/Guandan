/*
 * One online room: lobby, seats, the game, computer players, and waiting for players who drop off.
 * It does no networking and keeps no clocks of its own, so the same code runs in
 * the local Node server (server/server.js) and in a Cloudflare Durable Object
 * (worker/index.js). The host supplies:
 *   send(token, msg)   deliver a message to that player's phone, if connected
 *   online(token)      is that player connected right now
 *   kickOthers(token)  close older connections of the same player
 *   changed()          room.data changed: save it and re-arm the wake-up (see nextWake)
 *   destroy()          the room is finished: forget it
 *   stats(entries)     optional: add finished-hand counters to the all-time player stats
 *                      (entries are { name, d: { field: n } }, see shared/stats.js)
 * A room is kept (seats, team levels, the hand in progress) until its host closes it, so friends
 * can stop and pick the game up days later with the same code. It is only removed when the host
 * chooses Close room, or when every player has handed their seat to a computer.
 * room.data is plain JSON, so it can be stored and reloaded at any point.
 */
const G = require('../shared/engine');
const B = require('../shared/bots');
const T = require('../shared/banter');
const C = require('../shared/characters');
const Chat = require('../shared/chat');
const S = require('../shared/stats');

const BOT_NAMES = ['Bao', 'Mei', 'Lin', 'Jun'];

function newRoomData(code) {
  return { code, host: null, players: {}, seats: [0, 1, 2, 3].map(() => ({ type: 'open' })), game: null, deadlines: [], touched: Date.now() };
}
// Thinking time per computer move in online rooms. Cloudflare's free plan allows only a
// little CPU time per event, so the search levels stop early and lean on the Hard choice.
const SERVER_THINK_MS = 8;
function skillLabel(k) { return (B.SKILL_LABELS && B.SKILL_LABELS[k]) || k.charAt(0).toUpperCase() + k.slice(1); }
function cleanName(n) { return String(n || 'Player').replace(/[<>&"']/g, '').trim().slice(0, 14) || 'Player'; }

class Room {
  constructor(data, host, opts) { this.data = data; this.host = host; this.botDelay = (opts && opts.botDelay) || 900; this.chatTimes = {}; }

  seatOf(token) { return this.data.seats.findIndex((s) => s.type === 'human' && s.token === token); }
  isEmpty() { return Object.keys(this.data.players).length === 0; }
  fail(token, msg, fatal) { this.host.send(token, { t: 'error', msg, fatal: !!fatal }); }

  // Apply a move, then let a computer player react to it with a line of table talk.
  apply(seat, action) {
    const d = this.data, g = d.game, before = T.snapshot(g), was = S.snapshot(g);
    const res = G.applyAction(g, seat, action);
    if (res.ok) {
      if (S.track(was, g, seat, action, this.statNames(), d.statsBuf || (d.statsBuf = {}))) this.commitStats();
      const line = T.react(before, g, seat, action, d.banter || (d.banter = {}));
      if (line) for (const token of Object.keys(d.players)) this.host.send(token, { t: 'say', seat: line.seat, text: line.text });
    }
    return res;
  }

  // People's names by seat for the stats (null for computers). Solo games never reach the room.
  statNames() { return this.data.seats.map((s) => (s.type === 'human' ? s.name : null)); }
  // A hand ended: its counters go into this game's table stats and to the all-time store.
  commitStats() {
    const d = this.data, list = Object.keys(d.statsBuf || {}).map((k) => d.statsBuf[k]);
    d.statsBuf = {};
    if (!list.length) return;
    const game = d.statsGame || (d.statsGame = {}), now = Date.now();
    list.forEach((e) => { const k = S.key(e.name); game[k] = S.merge(game[k], e, now); });
    if (this.host.stats) this.host.stats(list);
  }

  // When the host should call onWake() next (ms epoch), or null when nothing is due:
  // rooms never expire by themselves.
  nextWake() {
    const d = this.data;
    return d.deadlines.length ? d.deadlines.reduce((m, x) => Math.min(m, x.at), Infinity) : null;
  }

  // Seat swap requests between two people in the lobby: { from, to, fromSeat, toSeat } tokens and
  // seats. A request lapses as soon as either person is no longer in the seat it was made from.
  pruneAsks() {
    const d = this.data;
    if (!d.asks) return;
    d.asks = d.game ? [] : d.asks.filter((a) => this.seatOf(a.from) === a.fromSeat && this.seatOf(a.to) === a.toSeat);
    if (!d.asks.length) delete d.asks;
  }
  askFor(token) {
    const a = (this.data.asks || []).find((x) => x.to === token);
    return a ? { seat: a.fromSeat, name: this.data.seats[a.fromSeat].name } : null;
  }
  askBy(token) { const a = (this.data.asks || []).find((x) => x.from === token); return a ? a.toSeat : null; }

  broadcast() {
    const d = this.data;
    d.touched = Date.now();
    this.pruneAsks();
    const connected = d.seats.map((s) => s.type !== 'human' || this.host.online(s.token));
    for (const token of Object.keys(d.players)) {
      const seat = this.seatOf(token);
      this.host.send(token, { t: 'room', room: {
        code: d.code, started: !!d.game, levels: d.game ? d.game.levels : null, stats: d.statsGame || {},
        seats: d.seats.map((s, i) => ({ type: s.type, name: s.name, skill: s.skill, char: s.char || null, connected: connected[i] })),
        you: { seat, isHost: d.host === token, ask: this.askFor(token), asked: this.askBy(token) }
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
      // No time limit for people: the host deals the next hand when everyone is ready, and if the
      // host has dropped off the table waits for them to come back. Nothing deals by itself.
      for (const seat of G.pendingSeats(g)) {
        const s = d.seats[seat];
        if (s.type === 'bot') d.deadlines.push({ at: now + (g.phase === 'return' ? 3200 : G.tributePause(g) ? Math.max(4200, this.botDelay) : this.botDelay), kind: 'bot', seat, skill: s.skill });
        // People have no turn timer, connected or not: a player who dropped off (often just a phone
        // that went to the background) is waited for. A computer only takes over if they choose Leave.
      }
    }
    this.host.changed();
  }

  onWake() {
    const d = this.data, g = d.game, now = Date.now();
    const due = d.deadlines.filter((x) => x.at <= now).sort((a, b) => a.at - b.at)[0];
    if (!due) return this.host.changed();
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
    d.statsGame = {}; d.statsBuf = {};
    S.track(null, d.game, null, null, this.statNames(), d.statsBuf);
    d.banter = {};
    const hello = T.greet(d.game, d.banter);
    if (hello) for (const token of Object.keys(d.players)) this.host.send(token, { t: 'say', seat: hello.seat, text: hello.text });
    this.advance();
  }

  charsTaken(except) { return this.data.seats.filter((s, i) => i !== except && s.type === 'bot' && s.char).map((s) => s.char); }

  onDisconnect() { if (!this.isEmpty()) this.advance(); }

  // A player on a new phone (or who cleared the browser) has a new token: let them back into
  // their own seat by joining with the same name, as long as that seat is not connected now.
  reclaim(token, name) {
    const d = this.data, want = cleanName(name).toLowerCase();
    const seat = d.seats.findIndex((s) => s.type === 'human' && s.name.toLowerCase() === want && !this.host.online(s.token));
    if (seat < 0) return false;
    const old = d.seats[seat].token;
    d.players[token] = d.players[old] || { name: d.seats[seat].name };
    delete d.players[old];
    d.seats[seat].token = token;
    if (d.host === old) d.host = token;
    return true;
  }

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
      else if (!this.reclaim(token, m.name)) {
        // Before the deal you get an open seat (or a computer's). Once the game is on you come in
        // without a seat and pick a computer to take over (see 'takeOver').
        let free = d.seats.findIndex((s) => s.type === 'open');
        if (free < 0) free = d.seats.findIndex((s) => s.type === 'bot');
        if (free < 0) return this.fail(token, d.game ? 'That game is full: every seat has a person.' : 'That room is full.', true);
        d.players[token] = { name: cleanName(m.name) };
        if (!d.game) d.seats[free] = { type: 'human', token, name: cleanName(m.name) };
      }
      return this.advance();
    }
    if (!d.players[token]) return this.fail(token, 'Join a room first.', true);
    const mySeat = this.seatOf(token), isHost = d.host === token;
    if (m.t === 'close') {
      // only the host removes a room, and with it the team levels and the game in progress
      if (!isHost) return this.fail(token, 'Only the host can close the room.');
      for (const t of Object.keys(d.players)) this.host.send(t, { t: 'error', msg: t === token ? 'Room ' + d.code + ' is closed.' : 'The host closed room ' + d.code + '.', fatal: true, closed: true });
      return this.host.destroy();
    }
    // 'leave' hands your seat to a computer for good. Stepping away (closing the app, or
    // "Leave for now") is just a disconnect: the seat stays yours and the table waits.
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
        : a.type === 'return' || a.type === 'tribute' ? { type: a.type, card: Number(a.card) } : { type: a.type === 'next' ? 'next' : 'pass' };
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
    if (m.t === 'takeOver') {
      // someone who joined after the deal takes a computer's seat: its cards, its team, its level
      const s = d.seats[m.seat];
      if (!d.game || mySeat >= 0 || !s || s.type !== 'bot') return this.fail(token, 'That seat is not free any more.');
      const name = d.players[token].name;
      d.seats[m.seat] = { type: 'human', token, name };
      G.setHuman(d.game, m.seat, name);
      for (const t of Object.keys(d.players)) if (t !== token) this.host.send(t, { t: 'note', msg: name + ' joined and took seat ' + (m.seat + 1) + '.' });
      return this.advance();
    }
    // Table talk from a person: everyone in the room sees it, in the lobby and during the game.
    // Presets and emoji come from a fixed list; typed text is cleaned and length-limited here.
    if (m.t === 'chat') {
      if (mySeat < 0) return;
      const text = Chat.line(m);
      if (!text) return;
      if (!Chat.allow(this.chatTimes[token] || (this.chatTimes[token] = []), Date.now())) return this.fail(token, 'Easy there! Wait a moment before the next message.');
      for (const t of Object.keys(d.players)) this.host.send(t, { t: 'say', seat: mySeat, text, person: true });
      // a computer player may answer; phones show it a moment later, as if it took a second to think
      const reply = d.game && T.answer(d.game, mySeat, text, d.banter || (d.banter = {}));
      if (reply) for (const t of Object.keys(d.players)) this.host.send(t, { t: 'say', seat: reply.seat, text: reply.text, delay: 1500 });
      return;
    }
    if (m.t === 'restart') { if (isHost && d.game && d.game.phase === 'gameOver') this.startGame(); return; }
    if (d.game) return;
    // Before the first deal anyone can move: to an open seat, or to a computer's seat (the computer
    // takes your old seat), or swap with another person if they say yes.
    if (m.t === 'sit') {
      const to = d.seats[m.seat];
      if (!to || to.type === 'human' || mySeat < 0) return;
      d.seats[m.seat] = d.seats[mySeat]; d.seats[mySeat] = to;
      return this.advance();
    }
    if (m.t === 'swapAsk') {
      const to = d.seats[m.seat];
      if (mySeat < 0) return;
      d.asks = (d.asks || []).filter((a) => a.from !== token && (!to || a.to !== to.token));
      if (m.cancel || !to || to.type !== 'human' || m.seat === mySeat) return this.advance();
      d.asks.push({ from: token, to: to.token, fromSeat: mySeat, toSeat: m.seat });
      return this.advance();
    }
    if (m.t === 'swapReply') {
      const a = (d.asks || []).find((x) => x.to === token);
      if (!a) return this.fail(token, 'That swap request is no longer open.');
      d.asks = d.asks.filter((x) => x !== a);
      if (m.yes && this.seatOf(a.from) === a.fromSeat && mySeat === a.toSeat) {
        const mine = d.seats[mySeat];
        d.seats[mySeat] = d.seats[a.fromSeat]; d.seats[a.fromSeat] = mine;
        this.host.send(a.from, { t: 'note', msg: mine.name + ' swapped seats with you.' });
      } else if (!m.yes) this.host.send(a.from, { t: 'note', msg: d.seats[mySeat].name + ' would rather keep their seat.' });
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
