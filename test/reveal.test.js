// After a hand: computers' cards are open, people choose, and unchosen or private cards never leave the server.
const assert = require('assert');
const G = require('../shared/engine'), B = require('../shared/bots');
const { Room, newRoomData } = require('../server/room');

function playOut(g) { while (!/handOver|gameOver/.test(g.phase)) { const s = G.pendingSeats(g)[0]; if (!G.applyAction(g, s, B.decide(g, s, 'easy')).ok) throw new Error('illegal'); } }

const sent = {};
const host = { send(t, m) { (sent[t] = sent[t] || []).push(JSON.parse(JSON.stringify(m))); }, online() { return true; }, kickOthers() {}, changed() {}, destroy() {} };
const names = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'];
const view = (t) => sent[t].filter((m) => m.t === 'view').pop().view;

// a room of three people and a computer, at the end of a hand where the given seats still hold cards
function ended(want) {
  for (let i = 0; i < 3000; i++) {
    const r = new Room(newRoomData('ABCD'), host);
    r.onMessage(names[0], { t: 'create', name: 'Ann' });
    r.onMessage(names[1], { t: 'join', name: 'Bob' });
    r.onMessage(names[2], { t: 'join', name: 'Cat' });
    r.onMessage(names[0], { t: 'start' });
    assert.strictEqual(view(names[0]).left, null);
    playOut(r.data.game);
    if (want.every((s) => r.data.game.hands[s].length)) { r.advance(); return r; }
  }
  throw new Error('no such hand');
}

// Bob (1) and the computer (3) lost: the computer's cards are open, Bob's wait for Bob
let r = ended([1, 3]), g = r.data.game;
let left = view(names[0]).left;
assert.deepStrictEqual(left[3].cards, g.hands[3]);
assert.deepStrictEqual(left[1], { n: g.hands[1].length, state: 'ask', cards: null });
assert.ok(view(names[0]).result.level >= 2);
// nobody else can answer for Bob, and only a clear yes shows the cards
r.onMessage(names[0], { t: 'act', action: { type: 'show', yes: true, seat: 1 } });
r.onMessage(names[1], { t: 'act', action: { type: 'show', yes: 'no' } });
assert.deepStrictEqual(view(names[0]).left[1], { n: g.hands[1].length, state: 'hidden', cards: null });
// Bob changes his mind; shown cards stay shown
r.onMessage(names[1], { t: 'act', action: { type: 'show', yes: true } });
assert.deepStrictEqual(view(names[2]).left[1].cards, g.hands[1]);
r.onMessage(names[1], { t: 'act', action: { type: 'show', yes: false } });
assert.strictEqual(view(names[2]).left[1].state, 'shown');
// the next hand starts closed again
if (g.phase === 'handOver') {
  r.onMessage(names[0], { t: 'act', action: { type: 'next' } });
  assert.strictEqual(view(names[0]).left, null);
  r.onMessage(names[1], { t: 'act', action: { type: 'show', yes: true } });
  assert.strictEqual(view(names[0]).left, null);
}

// someone who leaves without choosing keeps their cards private, though a computer now has the seat
r = ended([1]); g = r.data.game;
r.onMessage(names[1], { t: 'leave' });
assert.strictEqual(g.seats[1].type, 'bot');
assert.deepStrictEqual(view(names[0]).left[1], { n: g.hands[1].length, state: 'hidden', cards: null });

// a room saved mid-result by the previous version
r = ended([1]); g = r.data.game; delete g.reveal;
assert.strictEqual(G.viewFor(g, 0).left[1].state, 'ask');
assert.ok(G.showHand(g, 1, true).ok);
assert.ok(G.viewFor(g, 0).left[1].cards);
console.log('reveal tests passed');
