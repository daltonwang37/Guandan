const assert = require('assert');
const G = require('../shared/engine');
const B = require('../shared/bots');
let id = 1000;
// "5S" "10H" "AS" "SJ" "BJ"
function C(s) {
  if (s === 'SJ') return { id: id++, suit: 'J', rank: 16 };
  if (s === 'BJ') return { id: id++, suit: 'J', rank: 17 };
  const suit = s.slice(-1), r = s.slice(0, -1);
  const rank = { J: 11, Q: 12, K: 13, A: 14 }[r] || +r;
  return { id: id++, suit, rank };
}
const H = (str) => str.split(' ').map(C);
const types = (str, lvl = 2) => G.classify(H(str), lvl).map(c => c.type + ':' + c.rank).join(',');
const eq = (a, b, m) => assert.strictEqual(a, b, m);

// basics (level 2, so 2H is wild and other 2s are level cards worth 15)
eq(types('5S'), 'single:5');
eq(types('2S'), 'single:15');
eq(types('2H'), 'single:15');
eq(types('5S 5D'), 'pair:5');
eq(types('5S 6D'), '');
eq(types('5S 2H'), 'pair:5', 'wild completes a pair');
eq(types('SJ SJ'), 'pair:16');
eq(types('SJ BJ'), '');
eq(types('SJ 2H'), '', 'wild cannot stand in for a joker');
eq(types('5S 5D 5C'), 'triple:5');
eq(types('5S 5D 5C 5H'), 'bomb:5');
eq(types('5S 5D 2H 2H'), 'bomb:5');
eq(types('SJ SJ BJ BJ'), 'jokerbomb:100');
eq(types('5S 5D 5C 9H 9S'), 'fullhouse:5');
eq(types('5S 5D 9C 9H 2H'), 'fullhouse:9', 'wild makes the higher triple');
eq(types('5S 5D 5C 9H 8S'), '');
eq(types('3S 4D 5C 6H 7S'), 'straight:7');
eq(types('AS 2D 3C 4H 5S', 9), 'straight:5', 'A low');
eq(types('10S JD QC KH AS'), 'straight:14');
eq(types('JS QD KC AH 2S', 9), '', 'no wrap');
eq(types('3S 4S 5S 6S 7S'), 'sf:7', 'natural straight flush is never a plain straight');
eq(types('8S 8D 8C BJ BJ'), 'fullhouse:8');
eq(types('8S 8D 2H BJ BJ'), 'fullhouse:8');
eq(types('8S 8D 8C SJ BJ'), '');
eq(types('SJ SJ BJ 2H'), '', 'wild cannot join the joker bomb');
eq(types('7S 7D 7C 7H 7H', 7), 'bomb:15,fullhouse:15');
eq(types('KS AD 2C 3H 4S', 9), '');
eq(types('6S 8D 9C 10H JS', 7), '');
eq(types('3S 4S 5S 6S 2H'), 'straight:7,sf:7', 'wild in straight flush');
eq(types('3S 4S 6S 7S 2H'), 'straight:7,sf:7', 'wild fills the gap');
eq(types('3S 3D 4S 4D 5S 5D'), 'tube:5');
eq(types('AS AD 2S 2D 3S 3D', 9), 'tube:3');
eq(types('QS QD KS KD AS AD'), 'tube:14');
eq(types('3S 3D 3C 4S 4D 4C'), 'plate:4');
eq(types('3S 3D 4S 4D 2H 2H'), 'tube:5,plate:4');
eq(types('KS KD KC AS AD AC'), 'plate:14');
eq(types('3S 4D 5C 6H 7S 8S'), '', 'straights are exactly five cards');
// level card sits at its natural rank inside a straight
eq(types('3S 4D 5C 6H 7S', 5), 'straight:7');
eq(types('5S 5D', 5), 'pair:15');

// comparisons
const c1 = (s, l = 2) => { const x = G.classify(H(s), l); return x[x.length - 1]; };
assert(G.beats(c1('6S 6D'), c1('5S 5D')));
assert(!G.beats(c1('6S 6D 6C'), c1('5S 5D')));
assert(G.beats(c1('2S'), c1('AS')), 'level card beats ace');
assert(G.beats(c1('SJ'), c1('2S')));
assert(G.beats(c1('5S 5D 5C 5H'), c1('BJ BJ')));
assert(G.beats(c1('3S 3D 3C 3H 3S'), c1('AS AD AC AH')), '5 bomb beats 4 bomb');
assert(G.beats(c1('3S 4S 5S 6S 7S'), c1('AS AD AC AH AS')), 'straight flush beats 5 bomb');
assert(G.beats(c1('3S 3D 3C 3H 3S 3D'), c1('10S JS QS KS AS')), '6 bomb beats straight flush');
assert(G.beats(c1('SJ SJ BJ BJ'), c1('3S 3D 3C 3H 3S 3D 3C 3H')));
assert(!G.beats(c1('4S 4D 4C 4H'), c1('5S 5D 5C 5H')));

// candidates all classify, and include a known straight flush
const hand = H('3S 4S 5S 6S 7S 9D 9C 9H KS KD 2H SJ');
const cands = G.candidates(hand, 2);
cands.forEach(c => assert(G.classify(c.cards, 2).some(x => x.type === c.combo.type)));
assert(cands.some(c => c.combo.type === 'sf'));
assert(cands.some(c => c.combo.type === 'fullhouse'));

// full games bot vs bot
function playGame(seed, skills) {
  const st = G.createGame({ seed, seats: skills.map((s, i) => ({ type: 'bot', skill: s, name: 'B' + i })) });
  let r = G.rng(seed + 7);
  G.startHand(st);
  let steps = 0, hands = 0;
  while (st.phase !== 'gameOver') {
    if (++steps > 200000) throw new Error('game did not finish, seed ' + seed);
    if (st.phase === 'handOver') {
      hands++;
      const total = st.hands.reduce((a, h) => a + h.length, 0);
      assert(total < 108);
      G.applyAction(st, 0, { type: 'next' });
      assert.strictEqual(st.hands.reduce((a, h) => a + h.length, 0), 108, 'cards conserved after tribute');
      const ids = new Set(st.hands.flat().map(c => c.id)); assert.strictEqual(ids.size, 108);
      continue;
    }
    const seat = G.pendingSeats(st)[0];
    const act = B.decide(st, seat, st.seats[seat].skill, r);
    const res = G.applyAction(st, seat, act);
    assert(res.ok, 'bot made illegal move: ' + res.error + ' ' + JSON.stringify(act));
  }
  return { winner: st.winner, hands: hands + 1 };
}
let wins = [0, 0], totalHands = 0, N = 60;
for (let s = 1; s <= N; s++) { const g = playGame(s, ['hard', 'easy', 'hard', 'easy']); wins[g.winner]++; totalHands += g.hands; }
console.log('hard vs easy wins:', wins, 'avg hands', (totalHands / N).toFixed(1));
wins = [0, 0];
for (let s = 1; s <= N; s++) { const g = playGame(s + 500, ['normal', 'easy', 'normal', 'easy']); wins[g.winner]++; }
console.log('normal vs easy wins:', wins);
wins = [0, 0];
for (let s = 1; s <= N; s++) { const g = playGame(s + 900, ['hard', 'normal', 'hard', 'normal']); wins[g.winner]++; }
console.log('hard vs normal wins:', wins);
console.log('all tests passed');
// level A: win, fail, and drop after three failures
{
  const mk = () => { const st = G.createGame({ seed: 5 }); st.levels = [14, 9]; st.levelTeam = 0; st.level = 14; G.startHand(st); return st; };
  const finish = (st, order) => { // force a finishing order through the public end-of-hand path
    st.finished = []; st.phase = 'play';
    order.forEach((s, i) => { st.turn = s; st.trick = null; const c = st.hands[s][0]; st.hands[s] = [c]; const r = G.applyAction(st, s, { type: 'play', cards: [c.id] }); assert(r.ok, r.error); });
  };
  let st = mk(); finish(st, [0, 1, 2]); assert.strictEqual(st.phase, 'gameOver'); assert.strictEqual(st.winner, 0);
  st = mk(); finish(st, [0, 1, 3]); assert.strictEqual(st.phase, 'handOver'); assert.strictEqual(st.levels[0], 14); assert.strictEqual(st.aFailures[0], 1);
  st = mk(); st.aFailures = [2, 0]; finish(st, [1, 3]); assert.strictEqual(st.levels[0], 2); assert.strictEqual(st.levels[1], 12); assert.strictEqual(st.level, 12);
  st = mk(); st.levels = [14, 14]; finish(st, [1, 3]); assert.strictEqual(st.phase, 'handOver', 'opponents at A do not win on a hand they did not declare');
  st = mk(); st.levels = [12, 5]; st.level = 12; finish(st, [0, 2]); assert.strictEqual(st.levels[0], 14, 'capped at A');
}
console.log('level A tests passed');
