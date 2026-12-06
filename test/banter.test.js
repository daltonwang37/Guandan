// Table talk: plays whole matches between computer players and checks the lines.
const assert = require('assert');
const G = require('../shared/engine');
const B = require('../shared/bots');
const T = require('../shared/banter');
const C = require('../shared/characters');

// every line is short and has only known placeholders
Object.keys(T.LINES).forEach((k) => T.LINES[k].forEach((t) => {
  assert(t.length <= 70, 'too long: ' + t);
  assert(!/\{(?!opp\}|partner\})/.test(t), 'unknown placeholder: ' + t);
}));

// every character's own lines follow the same rules, for moments the table talk knows
C.CAST.forEach((c) => Object.keys(c.lines).forEach((k) => {
  assert(T.LINES[k], c.name + ' has lines for an unknown moment: ' + k);
  c.lines[k].forEach((t) => {
    assert(t.length <= 70, 'too long: ' + t);
    assert(!/\{(?!opp\}|partner\})/.test(t), 'unknown placeholder: ' + t);
  });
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

// characters: every one plays at a different strength, weakest first
const powers = C.CAST.map((c) => c.power);
assert.deepStrictEqual(powers.slice().sort((a, b) => a - b), powers, 'cast is ordered weakest first');
assert.strictEqual(new Set(C.CAST.map(C.strength)).size, C.CAST.length, 'strengths are all different');
C.CAST.forEach((c) => {
  for (let i = 0; i < 20; i++) assert(B.SKILLS.includes(C.skillFor(c.id)), 'plays at a known level');
});
assert.strictEqual(C.skillFor(C.CAST[0].id), B.SKILLS[0]);
assert.strictEqual(C.skillFor(C.CAST[C.CAST.length - 1].id), B.SKILLS[B.SKILLS.length - 1]);
assert.strictEqual(C.skillFor('nobody', 'hard'), 'hard', 'old saved seats keep their level');
assert.strictEqual(new Set(C.pick(3)).size, 3);
assert.strictEqual(C.pick(C.CAST.length, C.pick(5)).length, C.CAST.length - 5);
assert(C.CAST.length >= 14, 'the full cast is here');
assert.strictEqual(new Set(C.CAST.map((c) => c.id)).size, C.CAST.length, 'ids are unique');

// characters greet and talk in their own voice in a game
{
  const ids = C.pick(3), seats = [{ type: 'human', name: 'Ann' }].concat(ids.map(C.seat));
  const g = G.createGame({ seed: 7, seats });
  G.startHand(g);
  const hi = T.greet(g, {});
  assert(hi && hi.seat > 0 && hi.text, 'someone says hello');
  const re = (t) => new RegExp('^' + t.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(opp|partner)\}/g, '.+') + '$');
  const own = [];
  ids.forEach((id) => Object.values(C.get(id).lines).forEach((l) => l.forEach((t) => own.push(re(t)))));
  let mine = 0, all = 0, guard = 0;
  const mem = {};
  while (g.phase !== 'gameOver' && guard++ < 20000) {
    let seat, a;
    if (g.phase === 'handOver') { seat = 0; a = { type: 'next' }; }
    else { seat = G.pendingSeats(g)[0]; a = B.decide(g, seat, C.skillFor(g.seats[seat].char, 'normal')); }
    const before = T.snapshot(g);
    let r = G.applyAction(g, seat, a);
    if (!r.ok) { a = { type: 'pass' }; r = G.applyAction(g, seat, a); }
    const line = T.react(before, g, seat, a, mem);
    if (line) { all++; if (own.some((r) => r.test(line.text))) mine++; }
  }
  assert(all > 5 && mine > all * 0.4 && mine < all, 'characters use their own lines');
  console.log('character game: ' + all + ' lines, ' + mine + ' in character');
}
