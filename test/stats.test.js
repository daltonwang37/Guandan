// Player stats: counters per name from online rooms, held until a hand ends, people only.
const assert = require('assert');
const { Room, newRoomData } = require('../server/room');
const G = require('../shared/engine');
const B = require('../shared/bots');
const S = require('../shared/stats');

assert.strictEqual(S.key('  Dalton  '), 'dalton');
assert.strictEqual(S.key('DALTON'), 'dalton');
assert.strictEqual(S.key('Player'), null);
assert.strictEqual(S.key(''), null);

const pushed = [];
const host = { send() {}, online() { return true; }, kickOthers() {}, changed() {}, destroy() {}, stats(l) { pushed.push(...l); } };
const r = new Room(newRoomData('STAT'), host, { botDelay: 1 });
r.onMessage('aaaaaaaa', { t: 'create', name: 'Ann' });
r.onMessage('bbbbbbbb', { t: 'join', name: 'bob ' });
r.onMessage('aaaaaaaa', { t: 'setSeat', seat: 2, kind: 'bot', skill: 'easy' });
r.onMessage('aaaaaaaa', { t: 'setSeat', seat: 3, kind: 'bot', skill: 'easy' });
r.onMessage('aaaaaaaa', { t: 'start' });
const d = r.data, tok = ['aaaaaaaa', 'bbbbbbbb'];
// nothing is published while the first hand is being played (dealt jokers stay secret)
assert.strictEqual(pushed.length, 0);
assert.deepStrictEqual(d.statsGame, {});
const dealtJ = [0, 1].map((s) => d.game.hands[s].filter((c) => c.rank >= G.SJ).length);
let handsSeen = 0, bombsSeen = [0, 0], steps = 0, jokers = [0, 0];
jokers = dealtJ.slice();
while (d.game.phase !== 'gameOver' && steps++ < 20000) {
  const g = d.game;
  if (g.phase === 'handOver') {
    handsSeen++;
    r.onMessage('aaaaaaaa', { t: 'act', action: { type: 'next' } });
    [0, 1].forEach((s) => { jokers[s] += S.dealt(d.game, s).filter((c) => c.rank >= G.SJ).length; });
    continue;
  }
  const seat = G.pendingSeats(g)[0];
  if (seat >= 2) { d.deadlines.forEach((x) => { x.at = 0; }); r.onWake(); continue; }
  const a = B.decide(g, seat, 'easy');
  r.onMessage(tok[seat], { t: 'act', action: a });
  // count bombs from what the engine actually played
  const done = d.game.lastAct[seat];
  if (a.type === 'play' && done && done.type === 'play' && G.isBomb(done.combo)) bombsSeen[seat]++;
}
assert.strictEqual(d.game.phase, 'gameOver');
handsSeen++;
const ann = d.statsGame.ann, bob = d.statsGame.bob;
assert.ok(ann && bob, 'both people tracked');
assert.strictEqual(Object.keys(d.statsGame).length, 2, 'computers are not tracked');
assert.strictEqual(bob.name, 'bob');
assert.strictEqual(ann.hands, handsSeen);
// a place Ann never finished in is missing, not 0
assert.strictEqual((ann.first || 0) + (ann.second || 0) + (ann.third || 0) + (ann.last || 0), handsSeen);
assert.strictEqual((ann.bj || 0) + (ann.sj || 0), jokers[0]);
assert.strictEqual((bob.bj || 0) + (bob.sj || 0), jokers[1]);
assert.strictEqual(ann.bombs || 0, bombsSeen[0]);
assert.strictEqual(bob.bombs || 0, bombsSeen[1]);
assert.strictEqual(ann.games, 1); assert.strictEqual(bob.games, 1);
assert.strictEqual(ann.wins || 0, d.game.winner === 0 ? 1 : 0);
// everything published adds up to the game's totals
const total = {};
pushed.forEach((e) => { const k = S.key(e.name); total[k] = S.merge(total[k], e, 1); });
['hands', 'bj', 'sj', 'bombs', 'first', 'last', 'games'].forEach((f) => assert.strictEqual(total.ann[f], ann[f], f));
// a new game starts fresh table stats
r.onMessage('aaaaaaaa', { t: 'restart' });
assert.deepStrictEqual(d.statsGame, {});
console.log('stats tests passed (' + handsSeen + ' hands, Ann ' + JSON.stringify(ann) + ')');
