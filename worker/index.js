/*
 * Guandan on Cloudflare: a Worker serves the page (static assets) and routes each
 * room to its own Durable Object, which holds the game and the players' WebSockets.
 * Sockets use the hibernation API and timers use alarms, so an idle room costs nothing.
 * A room's state stays in Durable Object storage until the host closes it.
 */
import { DurableObject } from 'cloudflare:workers';
import roomLib from '../server/room.js';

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
    if (url.pathname === '/ws') {
      const code = (url.searchParams.get('room') || '').toUpperCase();
      if (!validCode(code) || request.headers.get('Upgrade') !== 'websocket') return new Response('Bad request', { status: 400 });
      return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch('https://room/ws?room=' + code, request);
    }
    return env.ASSETS.fetch(request);
  }
};

export class GuandanRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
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
      destroy() { self.gone = true; }
    });
    return this.room;
  }

  // Persist after each event so the object can be evicted from memory at any time.
  async flush() {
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
