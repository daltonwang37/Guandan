// Self-play arena: node tools/arena.js A B [games] [seed]
// Plays duplicate pairs (each tier takes each side of the same deal sequence).
const G = require('../shared/engine');
const B = require('../shared/bots');
// A tier written 'base:hard' plays with shared/_base_bots.js (a saved copy of the bots before a change), for before/after matches.
let BB = null; try { BB = require('../shared/_base_bots'); } catch (e) {}
// Older bots searched for a fixed time; give them a fixed number of deals so results do not depend on machine speed.
if (BB && BB.SEARCH && !process.env.TIMED) Object.keys(BB.SEARCH).forEach(k => { BB.SEARCH[k].minWorlds = BB.SEARCH[k].worlds; });
const decide = (st, seat, k, r) => /^base:/.test(k) ? BB.decide(st, seat, k.slice(5), r) : B.decide(st, seat, k, r);
const [A, Bk, nArg, seedArg, handsArg] = process.argv.slice(2);
const N = +nArg || 20, S0 = +seedArg || 1, MAXH = +handsArg || 0;
const time = {}, cnt = {}, worst = {};
function game(seed, skills) {
  const st = G.createGame({ seed, seats: skills.map((k, i) => ({ type: 'bot', skill: k, name: 'P' + i })) });
  G.startHand(st);
  const r = G.rng(seed * 7 + 3);
  let hands = 0, pts = [0, 0];
  while (st.phase !== 'gameOver') {
    if (st.phase === 'handOver') {
      hands++;
      if (MAXH && hands >= MAXH) break;
      G.applyAction(st, 0, { type: 'next' }); continue;
    }
    const seat = G.pendingSeats(st)[0], k = st.seats[seat].skill;
    const t0 = process.hrtime.bigint();
    const act = decide(st, seat, k, r);
    const dt = Number(process.hrtime.bigint() - t0) / 1e6;
    time[k] = (time[k] || 0) + dt; cnt[k] = (cnt[k] || 0) + 1; worst[k] = Math.max(worst[k] || 0, dt);
    const res = G.applyAction(st, seat, act);
    if (!res.ok) throw new Error(k + ' illegal: ' + res.error);
  }
  return { winner: st.phase === 'gameOver' ? st.winner : (st.levels[0] > st.levels[1] ? 0 : st.levels[1] > st.levels[0] ? 1 : -1), levels: st.levels };
}
let w = 0, l = 0, lv = 0;
for (let s = S0; s < S0 + N; s++) {
  const g1 = game(s, [A, Bk, A, Bk]); if (g1.winner === 0) w++; else if (g1.winner === 1) l++;
  lv += g1.levels[0] - g1.levels[1];
  const g2 = game(s, [Bk, A, Bk, A]); if (g2.winner === 1) w++; else if (g2.winner === 0) l++;
  lv += g2.levels[1] - g2.levels[0];
}
const ms = k => `${k}: avg ${(time[k] / cnt[k]).toFixed(2)}ms worst ${worst[k].toFixed(0)}ms`;
console.log(`${A} vs ${Bk}: ${w}-${l} of ${2 * N}  (${(100 * w / (w + l || 1)).toFixed(0)}%) levelDiff/game ${(lv / (2 * N)).toFixed(2)} | ${ms(A)} | ${ms(Bk)}`);
