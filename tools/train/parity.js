// Checks that shared/brain.js sees and scores positions like the trainer does:
//   ./brain vectors net.bin 400 | node tools/train/parity.js      (after packing the same net)
// Also checks every move against the real rules engine.
const B = require('../../shared/brain'), G = require('../../shared/engine');
const lines = require('fs').readFileSync(0, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
let bad = 0, moves = 0, worst = 0;
const show = (m) => m.type + ':' + m.rank + ':' + m.size + ':' + m.wu + ':' + m.cards.join('.');
lines.forEach((v, n) => {
  const g = { L: v.L, declarer: v.dec, h: v.hands.map((cs) => { const h = B.newHand(); cs.forEach((c) => B.addCard(h, c)); return h; }),
    played: v.played, passed: v.passed, turn: v.seat, lastSeat: v.lastSeat, last: v.last ? { type: v.last[0], rank: v.last[1], size: v.last[2] } : null,
    passes: v.passes, fin: v.fin.slice(0, v.nf), known: v.known.map((k) => ({ seat: k[0], rank: k[1] })), held: 0 };
  const mine = B.moves(g), q = B.score(g, v.seat, mine);
  const theirs = v.moves.map((m) => ({ type: m[0], rank: m[1], size: m[2], wu: m[3], cards: m[5], q: m[4] }));
  if (mine.map(show).join() !== theirs.map(show).join()) { bad++; if (bad < 4) console.log('moves differ at', n, '\n js ', mine.map(show).join(' '), '\n c++', theirs.map(show).join(' ')); return; }
  mine.forEach((m, i) => {
    moves++; worst = Math.max(worst, Math.abs(q[i] - theirs[i].q));
    if (m.type === B.PASS) return;
    let id = 0; const cards = m.cards.map((c) => c === B.WILD ? { id: id++, suit: 'H', rank: v.L } : { id: id++, suit: c < 32 && (c & 31) >= 16 ? 'J' : 'SHCD'[c >> 5], rank: c & 31 });
    if (!G.classify(cards, v.L).some((x) => x.type === B.TYPES[m.type] && x.rank === m.rank)) { bad++; console.log('engine disagrees', show(m), 'level', v.L); }
  });
});
console.log(lines.length + ' positions, ' + moves + ' moves, ' + bad + ' problems, largest score difference ' + worst.toFixed(4) + ' (rounding of the packed weights)');
process.exit(bad ? 1 : 0);
