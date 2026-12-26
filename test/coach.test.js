const assert = require('assert');
const G = require('../shared/engine'), B = require('../shared/bots'), Coach = require('../shared/coach');
const names = ['You', 'Rosa', 'Dev', 'Ace'];
const grades = {};
const rnd = G.rng(4);
let asked = 0;
for (let seed = 1; seed <= 12; seed++) {
  const st = G.createGame({ seed, seats: names.map((name) => ({ type: 'bot', name })) });
  st.level = 2 + seed; st.levels[0] = st.level; st.prev = { order: [0, 1, 2, 3] };
  G.startHand(st);
  while (st.phase !== 'handOver' && st.phase !== 'gameOver') {
    const seat = G.pendingSeats(st)[0];
    const act = B.decide(st, seat, seat ? 'easy' : ['easy', 'grandmaster'][seed % 2], rnd);
    if (seat === 0) {
      const was = JSON.stringify(st), a = Coach.advise(st, 0, act);
      assert.strictEqual(JSON.stringify(st), was, 'asking changes nothing');
      if (a) {
        asked++; grades[a.grade] = (grades[a.grade] || 0) + 1;
        assert(a.options.length >= 2 && a.options.length <= 3 && a.loss >= 0);
        if (seed % 2) assert.strictEqual(a.grade, 'best', 'the brain agrees with itself');
        const why = Coach.why(a.best, a.yours, a.ctx, names, 'Your play');
        assert(why.length >= 1 && why.length <= 2 && why.every((t) => t.length > 10 && !/undefined|NaN/.test(t)), why.join());
        // every suggestion is a legal move
        a.options.forEach((o) => { const x = JSON.parse(was); assert(G.applyAction(x, 0, o.action).ok, o.name + ' is legal'); });
      }
    }
    assert(G.applyAction(st, seat, act).ok);
  }
}
assert(asked > 100 && grades.best && (grades.slip || grades.miss), JSON.stringify(grades));
// an odd play the computer players would never list still gets a verdict, whatever suits are used
{
  const st = G.createGame({ seed: 5, seats: names.map((name) => ({ type: 'bot', name })) }); G.startHand(st);
  st.turn = 0; st.trick = null;
  G.candidates(st.hands[0], st.level).concat(st.hands[0].map((c) => ({ cards: [c], combo: { type: 'single' } }))).forEach((c) => {
    const a = Coach.advise(st, 0, { type: 'play', cards: c.cards.map((x) => x.id), combo: c.combo.type });
    assert(a && a.yours && a.grade && a.yours.cards.length === c.cards.length);
  });
  assert.strictEqual(Coach.advise(st, 1, null), null, 'only on your own turn');
}
console.log('coach tests passed', JSON.stringify(grades));
