// node tools/duel.js A B [deals] [seed] [shards]   single hands instead of whole games: a much sharper comparison than arena.js.
// Every deal (random level and tribute) is played twice with the sides swapped, in parallel
// processes. Prints the average levels won per hand by A over B.
// 'base:x' plays level x from shared/_base_bots.js, a saved copy of older bots.
const { fork } = require('child_process');
const [A, Bk, nArg, seedArg, shArg, shard] = process.argv.slice(2);
const N = +nArg || 400, S0 = +seedArg || 1, K = +shArg || 4;
if (shard === undefined) {
  const all = []; let left = K; const time = {};
  for (let i = 0; i < K; i++) fork(__filename, [A, Bk, N, S0, K, i]).on('message', (m) => { all.push(...m.d); Object.keys(m.t).forEach((k) => { const t = time[k] = time[k] || [0, 0]; t[0] += m.t[k][0]; t[1] += m.t[k][1]; }); }).on('exit', (c) => {
    if (c) process.exitCode = 1;
    if (--left) return;
    const n = all.length, mean = all.reduce((a, b) => a + b, 0) / n, se = Math.sqrt(all.reduce((a, b) => a + (b - mean) ** 2, 0) / n / n);
    console.log(`${A} vs ${Bk}: ${mean >= 0 ? '+' : ''}${mean.toFixed(3)} levels per hand (+-${(2 * se).toFixed(3)}, ${n} deals)  ` + Object.keys(time).map((k) => k + ' ' + (time[k][0] / time[k][1]).toFixed(1) + 'ms').join(', '));
  });
} else {
  const G = require('../shared/engine'), B = require('../shared/bots');
  let BB = null; try { BB = require('../shared/_base_bots'); } catch (e) {}
  // older bots searched for a fixed time; give them a fixed number of deals
  if (BB && BB.SEARCH && !process.env.TIMED) Object.keys(BB.SEARCH).forEach((k) => { BB.SEARCH[k].minWorlds = BB.SEARCH[k].worlds; });
  const d = [], t = {};
  function hand(seed, skills) {
    const r = G.rng(seed * 31 + 7);
    const st = G.createGame({ seed, seats: skills.map((k, i) => ({ type: 'bot', skill: k, name: 'P' + i })) });
    st.level = 2 + Math.floor(r() * 13);
    if (r() < 0.85) { const o = [0, 1, 2, 3]; for (let i = 3; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } st.prev = { order: o }; st.levelTeam = o[0] % 2; } else st.levelTeam = r() < 0.5 ? 0 : 1;
    st.levels[st.levelTeam] = st.level;
    G.startHand(st);
    while (st.phase !== 'handOver' && st.phase !== 'gameOver') {
      const s = G.pendingSeats(st)[0], k = skills[s], t0 = performance.now();
      const a = /^base:/.test(k) ? BB.decide(st, s, k.slice(5), r) : B.decide(st, s, k, r);
      const x = t[k] = t[k] || [0, 0]; x[0] += performance.now() - t0; x[1]++;
      const res = G.applyAction(st, s, a); if (!res.ok) throw new Error(k + ' illegal: ' + res.error + JSON.stringify(a));
    }
    const o = st.result.order, p = o.indexOf((o[0] + 2) % 4);
    return (o[0] % 2 === 0 ? 1 : -1) * (p === 1 ? 3 : p === 2 ? 2 : 1);
  }
  for (let i = +shard; i < N; i += K) d.push((hand(S0 + i, [A, Bk, A, Bk]) - hand(S0 + i, [Bk, A, Bk, A])) / 2);
  process.send({ d, t }, () => process.disconnect());
}
