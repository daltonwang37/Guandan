// Table talk: plays whole matches between computer players and checks the lines.
const assert = require('assert');
const G = require('../shared/engine');
const B = require('../shared/bots');
const T = require('../shared/banter');

// every line is short and has only known placeholders
Object.keys(T.LINES).forEach((k) => T.LINES[k].forEach((t) => {
  assert(t.length <= 70, 'too long: ' + t);
  assert(!/\{(?!opp\}|partner\})/.test(t), 'unknown placeholder: ' + t);
}));

let moves = 0, said = 0;
const kinds = {};
for (let m = 0; m < 8; m++) {
  const seats = [0, 1, 2, 3].map((i) => ({ type: i === 0 ? 'human' : 'bot', skill: 'normal', name: ['Ann', 'Bao', 'Mei', 'Lin'][i] }));
  const g = G.createGame({ seed: 100 + m, seats });
  G.startHand(g);
  const mem = {};
  let guard = 0;
  while (g.phase !== 'gameOver' && guard++ < 20000) {
    let seat, a;
    if (g.phase === 'handOver') { seat = 0; a = { type: 'next' }; }
    else { seat = G.pendingSeats(g)[0]; a = B.decide(g, seat, 'normal'); }
    const before = T.snapshot(g);
    let r = G.applyAction(g, seat, a);
    if (!r.ok) { a = { type: 'pass' }; r = G.applyAction(g, seat, a); }
    assert(r.ok);
    moves++;
    const line = T.react(before, g, seat, a, mem);
    if (line) {
      said++;
      assert.strictEqual(g.seats[line.seat].type, 'bot', 'only computer players talk');
      assert(!/[{}]/.test(line.text), 'placeholder left in: ' + line.text);
      assert(!/Ann/.test(line.text) || line.seat !== 0);
      kinds[line.text] = (kinds[line.text] || 0) + 1;
    }
    JSON.parse(JSON.stringify(mem)); // saved with the room
  }
  assert.strictEqual(g.phase, 'gameOver');
}
const rate = said / moves;
console.log('banter: ' + said + ' lines in ' + moves + ' moves (' + (rate * 100).toFixed(1) + '%), ' + Object.keys(kinds).length + ' different lines');
assert(rate > 0.02 && rate < 0.15, 'chatter rate out of range');
console.log('banter tests passed');
