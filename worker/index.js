/*
 * Guandan on Cloudflare: a Worker serves the page (static assets) and routes each
 * room to its own Durable Object, which holds the game and the players' WebSockets.
 * Sockets use the hibernation API and timers use alarms, so an idle room costs nothing.
 * A room's state stays in Durable Object storage until the host closes it.
 * Player stats (people in online rooms, by name) live in one more Durable Object, GuandanStats.
 */
import { DurableObject } from 'cloudflare:workers';
import roomLib from '../server/room.js';
import statsLib from '../shared/stats.js';

const { Room, newRoomData, randomCode, validToken, validCode } = roomLib;
const json = (o, status) => new Response(JSON.stringify(o), { status: status || 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') return json({ guandan: true });
    if (url.pathname === '/new') {
      for (let i = 0; i < 6; i++) {
        const code = randomCode();
        const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/free?room=' + code);
        if (r.ok) return json({ code });
      }
      return json({ error: 'busy' }, 503);
    }
    if (url.pathname === '/stats') return statsStub(env).fetch('https://stats/list');
    if (url.pathname === '/ws') {
      const code = (url.searchParams.get('room') || '').toUpperCase();
      if (!validCode(code) || request.headers.get('Upgrade') !== 'websocket') return new Response('Bad request', { status: 400 });
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/ws?room=' + code, request);
    }
    return env.ASSETS.fetch(request);
  }
};

const statsStub = (env) => env.STATS.get(env.STATS.idFromName('all'));

export class GuandanRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    // phones check that their connection is alive; answered without waking the room
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  sockets(token) { return this.ctx.getWebSockets().filter((ws) => (ws.deserializeAttachment() || {}).token === token); }

  async load(code) {
    if (this.room) return this.room;
    const data = (await this.ctx.storage.get('room')) || newRoomData(code);
    const self = this;
    this.room = new Room(data, {
      send(token, msg) { const s = JSON.stringify(msg); self.sockets(token).forEach((ws) => { try { ws.send(s); } catch (e) {} }); },
      online(token) { return self.sockets(token).length > 0; },
      kickOthers(token) { self.sockets(token).forEach((ws) => { if (ws !== self.current) { try { ws.close(1000, 'replaced'); } catch (e) {} } }); },
      changed() { self.dirty = true; },
      stats(list) { (self.statsOut || (self.statsOut = [])).push(...list); },
      destroy() { self.gone = true; }
    });
    return this.room;
  }

  // Persist after each event so the object can be evicted from memory at any time.
  async flush() {
    if (this.statsOut) {
      const list = this.statsOut; this.statsOut = null;
      // stats are a bonus: a failure here must never get in the way of the game
      try { await statsStub(this.env).fetch('https://stats/add', { method: 'POST', body: JSON.stringify(list) }); } catch (e) {}
    }
    if (this.gone) {
      this.ctx.getWebSockets().forEach((ws) => { try { ws.close(1000, 'room closed'); } catch (e) {} });
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      this.room = null; this.gone = false; this.dirty = false;
      return;
    }
    if (this.dirty && this.room) {
      this.dirty = false;
      if (this.room.isEmpty()) return; // never joined: keep nothing
      await this.ctx.storage.put('room', this.room.data);
      const at = this.room.nextWake();
      if (at) await this.ctx.storage.setAlarm(at); else await this.ctx.storage.deleteAlarm();
    }
  }

  async fetch(request) {
    const url = new URL(request.url), code = url.searchParams.get('room');
    if (url.pathname === '/free') {
      const taken = this.room ? !this.room.isEmpty() : !!(await this.ctx.storage.get('room'));
      return new Response(taken ? 'taken' : 'free', { status: taken ? 409 : 200 });
    }
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ code });
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 16384) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || !validToken(m.token)) return ws.close(1008, 'bad request');
    const att = ws.deserializeAttachment() || {};
    const room = await this.load(att.code);
    if (att.token !== m.token) { att.token = m.token; ws.serializeAttachment(att); }
    this.current = ws;
    room.onMessage(m.token, m);
    this.current = null;
    await this.flush();
  }

  async webSocketClose(ws) {
    const att = ws.deserializeAttachment() || {};
    try { ws.close(); } catch (e) {}
    if (!att.token) return;
    const room = await this.load(att.code);
    // getWebSockets may still list the closing socket; only report offline if no other is open
    const others = this.sockets(att.token).filter((x) => x !== ws && x.readyState === 1);
    if (!others.length) { ws.serializeAttachment({ code: att.code }); room.onDisconnect(); }
    await this.flush();
  }
  async webSocketError(ws) { return this.webSocketClose(ws); }

  async alarm() {
    const data = await this.ctx.storage.get('room');
    if (!data) return;
    const room = await this.load(data.code);
    room.onWake();
    await this.flush();
  }
}

// All-time stats for people who play in online rooms, one record per name (see shared/stats.js).
export class GuandanStats extends DurableObject {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/add' && request.method === 'POST') {
      let list; try { list = JSON.parse(await request.text()); } catch (e) { return new Response('bad', { status: 400 }); }
      if (!Array.isArray(list)) return new Response('bad', { status: 400 });
      const now = Date.now();
      for (const e of list.slice(0, 16)) {
        const k = e && statsLib.key(e.name);
        if (!k || !e.d) continue;
        const id = 'p:' + k;
        await this.ctx.storage.put(id, statsLib.merge(await this.ctx.storage.get(id), e, now));
      }
      return new Response('ok');
    }
    if (url.pathname === '/list') {
      const all = await this.ctx.storage.list({ prefix: 'p:', limit: 2000 });
      return json({ players: [...all.values()] });
    }
    return new Response('Not found', { status: 404 });
  }
}
