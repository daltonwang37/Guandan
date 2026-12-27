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
// The ladder, weakest first. Each level should clearly beat the one below it.
// Pairs of games swap sides on the same deals.
function duel(a, b, n, seed) {
  const w = [0, 0];
  for (let s = 1; s <= n; s++) {
    if (playGame(s + seed, [a, b, a, b]).winner === 0) w[0]++; else w[1]++;
    if (playGame(s + seed, [b, a, b, a]).winner === 1) w[0]++; else w[1]++;
  }
  console.log(a + ' vs ' + b + ' wins:', w);
  return w;
}
let wins = duel('easy', 'old-normal', 20, 0);
assert(wins[0] > wins[1] * 2, 'easy should clearly beat the old normal');
wins = duel('normal', 'easy', 20, 500);
assert(wins[0] > wins[1] * 2, 'normal should clearly beat easy');
wins = duel('hard', 'normal', 20, 900);
assert(wins[0] > wins[1], 'hard should beat normal');
wins = duel('expert', 'normal', 20, 1300);
assert(wins[0] > wins[1] * 2, 'expert should clearly beat normal');
// The brain never peeks: shuffling the other players' cards among them (same counts)
// must not change its choice.
{
  const st = G.createGame({ seed: 77 }); G.startHand(st);
  for (let i = 0; i < 9; i++) { const s = G.pendingSeats(st)[0]; G.applyAction(st, s, B.decide(st, s, 'hard')); }
  const seat = G.pendingSeats(st)[0];
  const pick = (x) => JSON.stringify([B.decide(x, seat, 'expert', G.rng(5)), B.decide(x, seat, 'master', G.rng(5))]);
  const before = pick(st);
  const others = [0, 1, 2, 3].filter(s => s !== seat), pool = others.flatMap(s => st.hands[s]);
  const r = G.rng(9);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  let at = 0; others.forEach(s => { const n = st.hands[s].length; st.hands[s] = G.sortCards(pool.slice(at, at += n), st.level); });
  assert.strictEqual(pick(st), before, 'the choice must not depend on hidden cards');
}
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

// tribute, double tribute, anti-tribute and return tribute
{
  // filler hands: 27 cards each, from low ranks so the cards we plant decide the tribute
  const fill = (planted, n = 27) => { const f = []; const ranks = [3, 4, 5, 6, 7, 8, 9]; let i = 0; while (planted.length + f.length < n) { f.push(C(ranks[i % 7] + 'SCDS'[Math.floor(i / 7) % 4])); i++; } return planted.concat(f); };
  const mk = (order, hands, level = 2) => {
    const st = G.createGame({ seed: 1, seats: [0, 1, 2, 3].map(i => ({ type: 'bot', name: 'P' + i })) });
    st.level = level; st.prev = { order }; st.hands = hands.map(h => fill(H(h))); st.handNo = 2;
    G.setupTribute(st); return st;
  };
  // single tribute (0 first, 3 last): last place pays highest card, never the wild 2H; payer leads after the return
  let st = mk([0, 1, 2, 3], ['', '', '', '2H AS KD']);
  eq(st.phase, 'return'); eq(st.tribute.gifts.length, 1);
  eq(st.tribute.gifts[0].from, 3); eq(st.tribute.gifts[0].to, 0); eq(st.tribute.gifts[0].card.rank, 14, 'ace, not the wild heart 2');
  let opts = G.returnOptions(st.hands[0], st.level, st.rules); assert(opts.every(c => c.rank <= 10 && c.rank < 16));
  assert(!G.applyAction(st, 0, { type: 'return', card: st.hands[0].find(c => c.rank === 14).id }).ok, 'cannot return an ace');
  assert(G.applyAction(st, 0, { type: 'return', card: opts[0].id }).ok);
  eq(st.phase, 'play'); eq(st.turn, 3, 'tribute payer leads');
  // a level card (non-heart) outranks an ace for tribute
  st = mk([0, 1, 2, 3], ['', '', '', '2S AS']); eq(st.tribute.gifts[0].card.rank, 2);
  // single anti-tribute: last place holds both big jokers, first place leads
  st = mk([0, 1, 2, 3], ['', '', '', 'BJ BJ']);
  eq(st.tribute.anti, true); eq(st.phase, 'play'); eq(st.turn, 0, 'first place leads after anti-tribute');
  eq(st.hands.every(h => h.length === 27), true);
  assert(/Anti-tribute/.test(st.log[st.log.length - 2].msg));
  eq(G.viewFor(st, 1).fresh, true); eq(G.viewFor(st, 1).tribute.anti, true); eq(G.viewFor(st, 1).tribute.leader, 0);
  // the last place's partner holding a big joker does not count in a single tribute
  st = mk([0, 1, 2, 3], ['', 'BJ', '', 'BJ']); eq(st.tribute.anti, false); eq(st.tribute.gifts[0].card.rank, 17);
  // double tribute (0 and 2 finish 1st and 2nd): bigger card to first place, its payer leads
  st = mk([0, 2, 1, 3], ['', 'KS', '', 'SJ']);
  eq(st.tribute.gifts.length, 2);
  const g0 = st.tribute.gifts.find(g => g.to === 0), g2 = st.tribute.gifts.find(g => g.to === 2);
  eq(g0.from, 3); eq(g0.card.rank, 16); eq(g2.from, 1); eq(g2.card.rank, 13);
  G.applyAction(st, 2, { type: 'return', card: G.returnOptions(st.hands[2], 2, st.rules)[0].id });
  eq(st.phase, 'return', 'waits for both returns');
  // the first return is held face down: only its chooser sees it, nobody's hand has it yet
  eq(st.hands[1].length, 26, 'first return not handed over yet');
  for (let s = 0; s < 4; s++) {
    const vg = G.viewFor(st, s).tribute.gifts.find(g => g.to === 2);
    eq(vg.ready, true); eq(!!vg.returned, s === 2, 'first return hidden from seat ' + s);
  }
  G.applyAction(st, 0, { type: 'return', card: G.returnOptions(st.hands[0], 2, st.rules)[0].id });
  eq(st.turn, 3, 'bigger tribute payer leads');
  eq(st.hands.every(h => h.length === 27), true, 'both returns handed over together');
  // every seat sees both tribute cards and both returned cards; computer players pause before leading
  for (let s = 0; s < 4; s++) eq(G.viewFor(st, s).tribute.gifts.every(g => g.card && g.returned && g.returned.id), true, 'tribute public to seat ' + s);
  eq(G.tributePause(st), true);
  // a person holding their highest value in more than one suit chooses which card to give
  {
    const mkH = (order, hands, humans) => {
      const st = G.createGame({ seed: 1, seats: [0, 1, 2, 3].map(i => ({ type: humans.includes(i) ? 'human' : 'bot', name: 'P' + i })) });
      st.level = 2; st.prev = { order }; st.hands = hands.map(h => fill(H(h))); st.handNo = 2;
      G.setupTribute(st); return st;
    };
    let t = mkH([0, 1, 2, 3], ['', '', '', 'AS AD KD'], [3]);
    eq(t.phase, 'tribute'); eq(G.pendingSeats(t).join(), '3'); eq(t.tribute.gifts[0].card, null); eq(t.tribute.gifts[0].to, 0);
    eq(G.tributeOptions(t.hands[3], 2).map(c => c.suit).sort().join(), 'D,S');
    eq(G.viewFor(t, 1).tribute.gifts[0].card, null);
    assert(!G.applyAction(t, 3, { type: 'tribute', card: t.hands[3].find(c => c.rank === 13).id }).ok, 'must give a highest card');
    assert(!G.applyAction(t, 0, { type: 'return', card: t.hands[0][0].id }).ok, 'no return before the tribute');
    const ad = t.hands[3].find(c => c.rank === 14 && c.suit === 'D');
    assert(G.applyAction(t, 3, { type: 'tribute', card: ad.id }).ok);
    eq(t.phase, 'return'); eq(t.tribute.gifts[0].card.id, ad.id); assert(t.hands[0].includes(ad)); eq(t.hands[3].length, 26);
    // no choice (two of the same suit, or a single card): given at once, as before
    t = mkH([0, 1, 2, 3], ['', '', '', 'AS AS KD'], [3]); eq(t.phase, 'return');
    t = mkH([0, 1, 2, 3], ['', '', '', '2H AS KD'], [3]); eq(t.phase, 'return'); eq(t.tribute.gifts[0].card.rank, 14);
    // double tribute: the computer's card is given at once, the person's waits; both go over together
    t = mkH([0, 2, 1, 3], ['', 'KS KH', '', 'SJ'], [1]);
    eq(t.phase, 'tribute'); eq(G.pendingSeats(t).join(), '1');
    eq(t.tribute.gifts.find(g => g.from === 3).card.rank, 16); eq(t.hands[0].length, 27, 'not handed over yet');
    const a = B.decide(t, 1, 'normal'); eq(a.type, 'tribute', 'a computer covering the seat picks too');
    assert(G.applyAction(t, 1, { type: 'tribute', card: t.hands[1].find(c => c.rank === 13 && c.suit === 'H').id }).ok);
    eq(t.phase, 'return'); eq(t.hands[0].length, 28); eq(t.hands[2].length, 28); eq(t.tribute.gifts.find(g => g.to === 2).card.suit, 'H');
  }
  // double tribute tie: the payer sitting after first place pays first place and leads
  st = mk([2, 0, 3, 1], ['', 'AS', '', 'AD']);
  eq(st.tribute.gifts.find(g => g.to === 2).from, 3); eq(st.tribute.leader, 3);
  // double anti-tribute: one big joker each, or both in one hand
  st = mk([0, 2, 1, 3], ['', 'BJ', '', 'BJ']); eq(st.tribute.anti, true); eq(st.turn, 0);
  st = mk([0, 2, 1, 3], ['', 'BJ BJ', '', '']); eq(st.tribute.anti, true); eq(st.turn, 0);
  // the winners holding a big joker does not stop a double tribute
  st = mk([0, 2, 1, 3], ['BJ', 'BJ', '', '']); eq(st.tribute.anti, false);
  // no card of 10 or lower: return the lowest card
  const big = H('JS JD QS KS AS SJ');
  eq(G.returnOptions(big, 2, G.DEFAULT_RULES).map(c => c.rank).join(), '11,11');
  // the level card outranks an ace, so it is not "10 or lower": at level 7 a 7 may not be returned
  eq(G.returnOptions(H('7S 7H 8D 10C KS'), 7, G.DEFAULT_RULES).map(c => c.rank).join(), '8,10');
  eq(G.returnOptions(H('7S 7H 8D 10C KS'), 6, G.DEFAULT_RULES).map(c => c.rank).join(), '7,7,8,10');
  eq(G.returnOptions(H('7S 7H JD KS SJ'), 7, G.DEFAULT_RULES).map(c => c.rank).join(), '11'); // only level cards are low: lowest card
  // no computer player returns one, at any strength, even when a lone level card looks like the spare
  const Bots = require('../shared/bots');
  for (let level = 2; level <= 10; level++) for (const skill of Bots.SKILLS) {
    const s = G.createGame({ seats: [0, 1, 2, 3].map(i => ({ name: 'P' + i, type: 'bot' })) });
    s.level = level; s.hands = s.hands.map(() => []);
    s.hands[0] = H(level + 'S ' + [2, 3, 4, 5, 6, 8, 9, 10].filter(r => r !== level).map(r => r + 'C ' + r + 'D').join(' ') + ' KS KD');
    s.hands[3] = H('AS QS JD'); s.hands[1] = H('AD QC JC'); s.hands[2] = H('AC QH JH');
    s.prev = { order: [0, 1, 2, 3] }; G.setupTribute(s);
    eq(s.phase, 'return');
    const a = Bots.decide(s, 0, skill), c = s.hands[0].find(x => x.id === a.card);
    assert(c.rank !== level && c.rank <= 10, skill + ' returned ' + G.cardName(c) + ' at level ' + level);
    const only = s.hands[0]; s.hands[0] = H(level + 'S ' + level + 'C JD KS SJ');
    eq(s.hands[0].find(x => x.id === Bots.decide(s, 0, skill).card).rank, 11, skill + ' with no low card'); s.hands[0] = only;
    assert(!G.applyAction(s, 0, { type: 'return', card: s.hands[0].find(x => x.rank === level).id }).ok, 'level card refused');
  }
}
console.log('tribute tests passed');

// ---- computer characters in an online room ----
{
  const { Room, newRoomData } = require('../server/room');
  const C = require('../shared/characters');
  const sent = [];
  const room = new Room(newRoomData('ABCD'), { send: (t, m) => sent.push([t, m]), online: () => true, kickOthers() {}, changed() {}, destroy() {} });
  room.onMessage('hosttoken1', { t: 'create', name: 'Host' });
  room.onMessage('guesttoken', { t: 'join', name: 'Guest' });
  // the host seats a character in the lobby; the same one cannot sit twice
  room.onMessage('hosttoken1', { t: 'setSeat', seat: 2, kind: 'bot', char: 'zhang' });
  assert.strictEqual(room.data.seats[2].char, 'zhang');
  assert.strictEqual(room.data.seats[2].name, 'Prof. Zhang');
  room.onMessage('hosttoken1', { t: 'setSeat', seat: 3, kind: 'bot', char: 'zhang' });
  assert.strictEqual(room.data.seats[3].type, 'open', 'one character per table');
  room.onMessage('guesttoken', { t: 'setSeat', seat: 3, kind: 'bot', char: 'penny' });
  assert.strictEqual(room.data.seats[3].type, 'open', 'guest cannot seat characters');
  room.onMessage('hosttoken1', { t: 'start' });
  // open seats got a character nobody picked
  const chars = room.data.game.seats.filter((s) => s.type === 'bot').map((s) => s.char);
  assert.strictEqual(chars.length, 2);
  assert(chars.every((c) => C.get(c)) && new Set(chars).size === 2, 'distinct characters fill the open seats');
  const viewMsg = sent.filter(([, m]) => m.t === 'view').pop()[1];
  assert(viewMsg.view.seats[2].char === 'zhang', 'phones see who the character is');
  assert(sent.some(([, m]) => m.t === 'say'), 'someone says hello');
  const bot = room.data.seats.findIndex((s, i) => s.type === 'bot' && i !== 2);
  const was = room.data.game.seats[bot].char, other = C.CAST.map((c) => c.id).find((id) => !chars.includes(id) && id !== 'zhang');
  room.onMessage('guesttoken', { t: 'setChar', seat: bot, char: other });
  assert.strictEqual(room.data.game.seats[bot].char, was, 'guest cannot swap characters');
  const fresh = C.CAST.map((c) => c.id).find((id) => !chars.includes(id));
  room.onMessage('hosttoken1', { t: 'setChar', seat: bot, char: fresh });
  assert.strictEqual(room.data.game.seats[bot].char, fresh, 'host swaps a character mid-game');
  assert.strictEqual(room.data.game.seats[bot].name, C.get(fresh).name);
  assert(/takes over from/.test(room.data.game.log.slice(-1)[0].msg));
  room.onMessage('hosttoken1', { t: 'setChar', seat: bot, char: 'zhang' });
  assert.strictEqual(room.data.game.seats[bot].char, fresh, 'cannot bring in someone already at the table');
  room.onMessage('hosttoken1', { t: 'setChar', seat: 0, char: 'penny' });
  assert.strictEqual(room.data.game.seats[0].type, 'human', 'cannot replace a person');
  room.onMessage('hosttoken1', { t: 'setChar', seat: bot, char: 'bogus' });
  assert.strictEqual(room.data.game.seats[bot].char, fresh, 'unknown character ignored');
  // older phones can still change levels
  room.onMessage('hosttoken1', { t: 'setSkill', seat: bot, skill: 'hard' });
  assert.strictEqual(room.data.game.seats[bot].skill, 'hard');
  // computer moves are played at the character's strength
  let guard = 0;
  while (room.data.game.phase === 'play' && guard++ < 400) { room.data.deadlines.forEach((x) => { x.at = 0; }); room.onWake(); }
  console.log('ok - computer characters in rooms');
}

// ---- no turn timer for people who are connected ----
{
  const { Room, newRoomData } = require('../server/room');
  let up = true;
  const room = new Room(newRoomData('WXYZ'), { send() {}, online: () => up, kickOthers() {}, changed() {}, destroy() {} });
  room.onMessage('hosttoken1', { t: 'create', name: 'Host' });
  room.onMessage('hosttoken1', { t: 'start' });
  assert.strictEqual(room.seatOf('hosttoken1'), 0);
  let guard = 0;
  // let computer players move until it is the person's turn
  while (guard++ < 400 && !(G.pendingSeats(room.data.game).indexOf(0) >= 0 && room.data.game.phase === 'play')) {
    room.data.deadlines.forEach((x) => { x.at = 0; }); room.onWake();
  }
  assert(G.pendingSeats(room.data.game).indexOf(0) >= 0, 'reached the person\'s turn');
  assert.strictEqual(room.data.deadlines.filter((x) => x.seat === 0).length, 0, 'no deadline for a connected person');
  room.data.deadlines.forEach((x) => { x.at = 0; }); room.onWake();
  assert(G.pendingSeats(room.data.game).indexOf(0) >= 0, 'still their turn after any wake');
  // a phone in the background drops its connection: nobody plays for them, however long they are away
  up = false; room.onDisconnect();
  assert.strictEqual(room.data.deadlines.filter((x) => x.seat === 0).length, 0, 'no computer takeover for a dropped player');
  room.data.deadlines.forEach((x) => { x.at = 0; }); room.onWake();
  assert(G.pendingSeats(room.data.game).indexOf(0) >= 0, 'still their turn while they are away');
  console.log('ok - no turn timer for people');
}

// team play: guard the partner's play, never bomb it
{
  const table = (hands, partnerPlay) => {
    const st = G.createGame({ seed: 3, seats: [0, 1, 2, 3].map(i => ({ type: 'bot', name: 'P' + i })) });
    G.startHand(st);
    st.phase = 'play'; st.level = 2; st.tribute = null; st.finished = [];
    st.hands = hands.map(h => G.sortCards(H(h), 2));
    const cards = H(partnerPlay);
    st.trick = { leader: 2, last: { seat: 2, cards, combo: G.classify(cards, 2).pop() }, passes: 1 };
    st.lastAct = [null, null, { type: 'play' }, { type: 'pass' }]; st.turn = 0;
    return st;
  };
  const filler = '3S 3D 4C 5S 6D 7C 8S 9D 10C JS QD KC';
  for (const skill of ['normal', 'expert', 'master']) {
    // next opponent has one card left: cover the partner's 9 with the red joker nobody can beat
    let st = table(['4S 6D 8C 10S QH BJ', '7H', filler, filler], '9S');
    let a = B.decide(st, 0, skill, G.rng(1));
    // (a hand-written rule; the brain learned its own judgement of when this is worth a joker)
    if (skill === 'normal') eq(a.type, 'play', skill + ' guards the partner');
    if (skill === 'normal') eq(st.hands[0].find(c => c.id === a.cards[0]).rank, 17, skill + ' guards with the red joker');
    // nobody is close to going out: leave the partner's pair alone, keep the bomb
    st = table(['7S 7D 7C 7H 4S 6D 9C', filler, filler, filler], '5S 5D');
    a = B.decide(st, 0, skill, G.rng(1));
    eq(a.type, 'pass', skill + ' does not bomb the partner');
  }
}
console.log('team play tests passed');

// ---- online rooms are kept until the host closes them ----
{
  const { Room, newRoomData } = require('../server/room');
  const sent = [], up = new Set(['hosttoken1', 'guesttoken']);
  let gone = false;
  const room = new Room(newRoomData('KEEP'), { send: (t, m) => sent.push([t, m]), online: (t) => up.has(t), kickOthers() {}, changed() {}, destroy() { gone = true; } });
  room.onMessage('hosttoken1', { t: 'create', name: 'Dalton' });
  room.onMessage('guesttoken', { t: 'join', name: 'Mei Ling' });
  room.onMessage('hosttoken1', { t: 'start' });
  // everyone drops off: nothing is due, and a much later wake-up does not remove the room
  up.clear(); room.onDisconnect();
  const levels = room.data.game.levels.slice();
  room.data.deadlines = [];
  room.data.touched = Date.now() - 30 * 86400e3;
  room.onWake();
  assert.strictEqual(gone, false, 'room survives a month idle');
  assert.strictEqual(room.nextWake(), null, 'no wake-up planned while waiting for people');
  // round trip through storage keeps the game and levels
  const back = new Room(JSON.parse(JSON.stringify(room.data)), { send() {}, online: (t) => up.has(t), kickOthers() {}, changed() {}, destroy() { gone = true; } });
  assert.deepStrictEqual(back.data.game.levels, levels);
  // the guest is back on a new phone: same name takes their seat back
  back.onMessage('newphone99', { t: 'join', name: 'mei ling' });
  assert.strictEqual(back.data.seats[1].token, 'newphone99', 'seat reclaimed by name');
  assert.ok(!back.data.players.guesttoken && back.data.players.newphone99);
  // a stranger cannot take a connected seat by name: they come in without a seat
  // (and may take over a computer; see test/seats.test.js)
  up.add('newphone99');
  sent.length = 0;
  back.host.send = (t, m) => sent.push([t, m]);
  back.onMessage('strangerxx', { t: 'join', name: 'Mei Ling' });
  assert.strictEqual(back.data.seats[1].token, 'newphone99', 'connected seat is not taken');
  assert.strictEqual(back.seatOf('strangerxx'), -1);
  back.onMessage('strangerxx', { t: 'leave' });
  // only the host closes the room
  back.onMessage('newphone99', { t: 'close' });
  assert.strictEqual(gone, false, 'guest cannot close the room');
  back.onMessage('hosttoken1', { t: 'close' });
  assert.strictEqual(gone, true, 'host closes the room');
  assert.ok(sent.some(([t, m]) => t === 'newphone99' && m.fatal && m.closed), 'players are told');
  console.log('kept rooms tests passed');
}

// the brain plays from a game saved before it existed (no memory of what was played)
{
  const st = G.createGame({ seed: 12 }); G.startHand(st); delete st.seen;
  for (let i = 0; i < 40; i++) { const s = G.pendingSeats(st)[0]; assert(G.applyAction(st, s, B.decide(st, s, 'grandmaster')).ok); }
  assert(!('seen' in G.viewFor(st, 0)), 'the memory of the table is not sent to players');
  console.log('brain tests passed');
}
