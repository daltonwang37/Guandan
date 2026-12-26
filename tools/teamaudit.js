// Team-play audit: node tools/teamaudit.js SKILL [games] [seed]
// Plays games with SKILL in all four seats and counts partner-play situations.
const G = require('../shared/engine');
const B = require(process.env.BASE ? '../shared/_base_bots' : '../shared/bots');
if (B.SEARCH && !process.env.TIMED) Object.keys(B.SEARCH).forEach(k => { B.SEARCH[k].minWorlds = B.SEARCH[k].worlds; });
const [K, nArg, seedArg] = process.argv.slice(2);
const N = +nArg || 10, S0 = +seedArg || 1;
const C = {}; const ex = {};
function bump(k, e) { C[k] = (C[k] || 0) + 1; if (e && (!ex[k] || ex[k].length < 6)) (ex[k] = ex[k] || []).push(e); }
function pool(st, seat) { let o = []; st.hands.forEach((h, i) => { if (i !== seat) o = o.concat(h); }); return o; }
function canBeat(st, seat, combo) {
  return G.candidates(st.hands[seat], st.level).filter(c => G.beats(c.combo, combo));
}
function desc(cards) { return cards.map(c => G.cardName ? G.cardName(c) : c.rank).join(' '); }
for (let g = S0; g < S0 + N; g++) {
  const st = G.createGame({ seed: g, seats: [0,1,2,3].map(i => ({ type: 'bot', skill: K, name: 'P' + i })) });
  G.startHand(st);
  const r = G.rng(g * 7 + 3);
  let hands = 0, pending = [];
  while (st.phase !== 'gameOver' && hands < 12) {
    if (st.phase === 'handOver') { hands++; G.applyAction(st, 0, { type: 'next' }); continue; }
    const seat = G.pendingSeats(st)[0];
    const act = B.decide(st, seat, K, r);
    if (st.phase === 'play') {
      const n = st.hands.map(h => h.length), p = (seat + 2) % 4, nx = (seat + 1) % 4, pv = (seat + 3) % 4;
      const cur = st.trick && st.trick.last && st.trick.last.seat !== seat ? st.trick.last : null;
      const playing = act.type === 'play';
      const finishing = playing && act.cards.length === n[seat];
      if (cur && cur.seat === p) {
        bump('onPartner');
        if (playing) {
          const bomb = /bomb|sf/.test(act.combo);
          bump(finishing ? 'onPartner.play.finish' : bomb ? 'onPartner.BOMB' : 'onPartner.play' + (n[nx] <= 3 ? '.guard' : n[p] >= 10 ? '.unload' : '.other'), { lvl: st.level, hand: st.hands[seat].map(c=>c.rank).join(','), play: st.hands[seat].filter(c=>act.cards.includes(c.id)).map(c=>c.rank).join(','), pc: n[p], cur: cur.combo.type + cur.combo.rank, opp: [n[nx], n[pv]] });
        } else if (n[nx] > 0 && n[nx] <= 3) {
          // did next opponent then take partner's trick?
          const bt = canBeat(st, seat, cur.combo);
          pending.push({ kind: 'protect', seat, cur: cur.combo, nx, had: bt.filter(c => !G.isBomb(c.combo)).length, bomb: bt.some(c => G.isBomb(c.combo)), top: bt.filter(c => !G.isBomb(c.combo)).map(c=>c.combo.rank).sort((a,b)=>b-a)[0], cur: cur.combo.type+cur.combo.rank, me: n[seat] });
        }
      }
      if (!cur && n[p] > 0 && n[p] <= 2 && !finishing) {
        bump('leadPartnerLow');
        if (playing && act.cards.length > n[p]) {
          const small = G.candidates(st.hands[seat], st.level).filter(c => c.cards.length <= n[p] && !G.isBomb(c.combo));
          bump('leadPartnerLow.tooBig' + (small.length ? '.hadSmall' : '.noSmall'), { lvl: st.level, hand: st.hands[seat].map(c=>c.rank).join(','), play: st.hands[seat].filter(c=>act.cards.includes(c.id)).map(c=>c.rank).join(','), pc: n[p], opp: [n[nx], n[pv]], partner: st.hands[p].map(c=>c.rank).join(',') });
        }
      }
      if (cur && cur.seat === nx && n[nx] > 0 && n[nx] <= 4 && !playing) {
        const opts = canBeat(st, seat, cur.combo);
        if (opts.length) bump('lastChancePass(opp<=4)' + (B.decide(st, seat, 'hard', r).type === 'pass' ? '.basePass' : '.searchPass'), { cur: cur.combo.type + cur.combo.rank, hand: st.hands[seat].map(c=>c.rank).join(','), lvl: st.level, pc: n[p], opp: n[nx], hadBomb: opts.some(c => G.isBomb(c.combo)), hadPlain: opts.some(c => !G.isBomb(c.combo)), me: n[seat] });
      }
    }
    const before = st.trick && st.trick.leader, lastSeat = st.trick && st.trick.last && st.trick.last.seat;
    const res = G.applyAction(st, seat, act);
    if (!res.ok) throw new Error('illegal ' + res.error);
    // resolve pending protect checks: next opponent acted
    pending = pending.filter(pd => {
      if (seat !== pd.nx) return true;
      if (act.type === 'play') bump('protect.oppBeatPartner' + (st.hands[pd.nx].length === 0 ? '+WENT_OUT' : ''), { had: pd.had, bomb: pd.bomb, top: pd.top, cur: pd.cur, oppPlayed: act.combo + '/' + act.cards.length, me: pd.me });
      else bump('protect.oppPassed');
      return false;
    });
  }
}
console.log(K, N, 'games');
Object.keys(C).sort().forEach(k => console.log(k.padEnd(34), C[k], ex[k] ? '\n   ' + ex[k].map(x=>JSON.stringify(x)).join('\n   ') : ''));
