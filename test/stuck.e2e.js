// Browser checks that the table never gets stuck (needs Playwright; skipped when it is not installed).
//   npm run test:stuck
// 1. A solo game resumed in the middle of a hand keeps going when a bomb is played.
// 2. Online, a connection that has silently died is replaced, and an automatic pass that was lost with it is made again.
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('stuck tests skipped: no Playwright'); process.exit(0); }
const fs = require('fs'), path = require('path'), assert = require('assert');
const { spawn } = require('child_process');
const G = require('../shared/engine'), B = require('../shared/bots'), C = require('../shared/characters');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A saved solo game, mid-hand, where the given kind of player is about to play a bomb.
function beforeBomb(byBot) {
  const cast = C.pick(3, []);
  for (let seed = 1; ; seed++) {
    const g = G.createGame({ seed, seats: [{ type: 'human', name: 'You' }].concat(cast.map((c) => C.seat(c))) });
    G.startHand(g); g.banter = {};
    while (g.phase === 'play') {
      const s = g.turn, a = B.decide(g, s, 'grandmaster');
      const fourth = g.lastAct.some(Boolean) && a.type === 'play' && /^(bomb|sf|jokerbomb)$/.test(a.combo) && a.cards.length < g.hands[s].length;
      if (fourth && (s !== 0) === byBot) return { g, a };
      if (!G.applyAction(g, s, a).ok) throw new Error('illegal');
    }
  }
}

async function soloBomb(browser, url, byBot) {
  const { g, a } = beforeBomb(byBot), page = await browser.newPage({ viewport: { width: 390, height: 844 } }), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // the computer about to move plays the bomb, whatever its strength
  await page.addInitScript(([s, move]) => {
    if (!sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('gd.local', s); }
    if (move) window.Worker = function () { const w = this; w.terminate = () => {}; w.postMessage = (d) => { const act = d.coach ? null : w.used ? window.GuandanBots.decide(d.state, d.seat, d.skill) : (w.used = 1, move); setTimeout(() => w.onmessage({ data: { id: d.id, action: act } }), 5); }; };
  }, [JSON.stringify(g), byBot ? a : null]);
  await page.goto(url); await page.evaluate(() => document.getElementById('resume').click());
  if (!byBot) {
    await page.evaluate((ids) => ids.forEach((id) => document.querySelector('.card[data-id="' + id + '"]').click()), a.cards);
    await page.evaluate(() => document.getElementById('btn-play').click());
    await page.evaluate(() => { const b = [...document.querySelectorAll('.overlay .btn')].find((x) => /bomb|flush/i.test(x.textContent)); if (b) b.click(); });
  }
  const events = () => page.evaluate(() => JSON.parse(localStorage.getItem('gd.local')).eventId + ':' + JSON.parse(localStorage.getItem('gd.local')).turn);
  // the bomb, and then at least one more move or our own turn drawn on the table
  let bombed = false, on = false;
  for (let i = 0; i < 40 && !on; i++) {
    await sleep(250);
    const st = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('gd.local')); return { turn: s.turn, trick: s.trick, status: document.getElementById('status').textContent, n: document.querySelectorAll('.fxlayer').length }; });
    if (!bombed && st.trick && st.trick.last && G.isBomb(st.trick.last.combo)) { bombed = true; var at = await events(); var t0 = st.turn; }
    if (bombed) on = (await events()) !== at || (t0 === 0 && /Your turn|Nothing in|can't beat/.test(st.status));
  }
  await page.close();
  return { bombed, on, errors };
}

async function onlineDead(browser, port) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  // sockets we can cut without either end being told, as when a phone changes network
  await page.addInitScript(() => {
    const Real = window.WebSocket; window.socks = [];
    window.WebSocket = function (u) {
      const w = new Real(u), send = w.send.bind(w); socks.push(w);
      w.send = (d) => { if (!w.dead) send(d); };
      w.addEventListener('message', (e) => { if (w.dead) e.stopImmediatePropagation(); });
      return w;
    };
  });
  await page.goto('http://localhost:' + port + '/');
  await page.evaluate(async () => { localStorage.setItem('gd.name', 'Ann'); localStorage.setItem('gd.autopass', '0'); });
  await page.reload();
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /create|friends/i.test(x.textContent)); b.click(); });
  await sleep(700);
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find((x) => /start/i.test(x.textContent)); b.click(); });
  await page.waitForFunction(() => /^Your/.test((document.getElementById('status') || {}).textContent || ''), null, { timeout: 15000 });
  await page.evaluate(() => { socks[socks.length - 1].dead = true; });
  // tap Hint and Play (or Pass): the move is lost with the dead connection
  const act = () => page.evaluate(() => { document.getElementById('btn-hint').click(); const p = document.getElementById('btn-play'); (p.disabled ? document.getElementById('btn-pass') : p).click(); });
  await act();
  let ok = false;
  for (let i = 0; i < 32 && !ok; i++) { await sleep(500); ok = await page.evaluate(() => socks.length > 1 && !socks[socks.length - 1].dead && socks[socks.length - 1].readyState === 1); }
  if (ok) { await sleep(400); await act(); await sleep(600); ok = await page.evaluate(() => !/^Your/.test(document.getElementById('status').textContent)); }
  await page.close();
  return ok;
}

(async () => {
  const port = 8791, srv = spawn(process.execPath, [path.join(__dirname, '../server/server.js')], { env: Object.assign({}, process.env, { PORT: port }) });
  await sleep(700);
  const browser = await chromium.launch(), url = 'http://localhost:' + port + '/';
  const [bot, me, net] = await Promise.all([soloBomb(browser, url, true), soloBomb(browser, url, false), onlineDead(browser, port).catch((e) => String(e))]);
  await browser.close(); srv.kill();
  console.log('computer bombs after a resume:', JSON.stringify(bot)); console.log('you bomb after a resume:', JSON.stringify(me)); console.log('dead connection recovers:', net);
  assert(bot.bombed && bot.on && !bot.errors.length); assert(me.bombed && me.on && !me.errors.length); assert.strictEqual(net, true);
  console.log('stuck tests passed');
})().catch((e) => { console.error(e.message || e); process.exit(1); });
