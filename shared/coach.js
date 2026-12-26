/*
 * The coach: shows a person what the trained brain (shared/brain.js) thinks of the moves in
 * their seat, and says in plain words how two moves differ. It knows only what that player
 * could know; the other hands are never looked at.
 *   advise(state, seat, action)  the best moves here and, if an action is given, how it compares
 *   why(better, other, ctx)      short sentences on what the better move has over the other one
 * The reasons are facts about the two moves (it keeps a bomb, an opponent could go out on it).
 * The brain itself only gives numbers, so when no such fact stands out the coach says so.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'), require('./brain'));
  else root.GuandanCoach = factory(root.Guandan, root.GuandanBrain);
})(typeof self !== 'undefined' ? self : this, function (G, Brain) {
  'use strict';

  // How much worse than the best move, in levels per hand.
  var GRADES = [
    { max: 0.05, key: 'best', label: 'Best move' },
    { max: 0.2, key: 'good', label: 'Good move' },
    { max: 0.5, key: 'slip', label: 'Small slip' },
    { max: Infinity, key: 'miss', label: 'Mistake' }
  ];
  function grade(loss) { return GRADES.find(function (g) { return loss <= g.max; }); }

  function countBombs(hand, level) {
    var n = {}, total = 0;
    hand.forEach(function (c) { if (!G.isWild(c, level) && !G.isJoker(c)) n[c.rank] = (n[c.rank] || 0) + 1; });
    Object.keys(n).forEach(function (r) { if (n[r] >= 4) total++; });
    if (hand.filter(G.isJoker).length === 4) total++;
    return total;
  }

  // One scored move with the plain facts about it.
  function describe(state, seat, move, action, q, win) {
    var level = state.level, hand = state.hands[seat], ids = action.cards || (action.card != null ? [action.card] : []);
    var cards = hand.filter(function (c) { return ids.indexOf(c.id) >= 0; }), rest = hand.filter(function (c) { return ids.indexOf(c.id) < 0; });
    var combo = action.type === 'play' ? { type: action.combo, rank: move.rank, size: cards.length } : null;
    var bomb = !!combo && G.isBomb(combo), partner = G.partner(seat);
    var plain = Brain.beatable(state, seat, move);
    return {
      action: action, cards: G.sortCards(cards, level), q: q, win: win,
      name: action.type === 'pass' ? 'Pass' : action.type === 'return' ? 'Return ' + G.cardName(cards[0]) : G.comboName(combo),
      kind: action.type, combo: combo, bomb: bomb, wilds: move.wu, out: action.type === 'play' && !rest.length,
      breaksBomb: !bomb && countBombs(rest, level) < countBombs(hand, level),
      unbeaten: !!combo && !plain,
      plan: Brain.plan(rest, level) / 100,
      // opponents who hold exactly as many cards as this play and could follow it to go out
      oppOut: combo && plain ? [1, 3].map(function (d) { return (seat + d) % 4; }).filter(function (s) { return state.hands[s].length === cards.length; }) : [],
      feeds: !!combo && !bomb && plain && state.hands[partner].length > 0 && state.hands[partner].length <= 4 && cards.length <= state.hands[partner].length
    };
  }

  // Returns null when there was nothing to decide.
  function advise(state, seat, action) {
    var g = Brain.fromState(state, seat), level = state.level, hand = state.hands[seat];
    if (state.phase !== 'return' && (state.phase !== 'play' || state.turn !== seat)) return null;
    var list = state.phase === 'return' ? Brain.returnMoves(g, seat) : Brain.moves(g);
    var acts = list.map(function (m) { return Brain.toAction(m, hand, level); }), mine = -1;
    if (action) {
      var key = function (a) { return a.type + (a.combo || '') + (a.cards || [a.card]).map(function (id) { var c = hand.find(function (x) { return x.id === id; }); return c ? Brain.code(c, level) : ''; }).sort().join(); };
      var want = key(action);
      mine = acts.findIndex(function (a) { return key(a) === want; });
      if (mine < 0) {
        // a play the computer players would not think of: score it too
        var cs = hand.filter(function (c) { return (action.cards || [action.card]).indexOf(c.id) >= 0; });
        var cur = state.trick && state.trick.last && state.trick.last.combo;
        var fits = action.type === 'play' ? G.classify(cs, level).filter(function (c) { return G.beats(c, cur); }) : [];
        var combo = fits.find(function (c) { return c.type === action.combo; }) || fits[fits.length - 1];
        if (action.type === 'play' && !combo) return null;
        list.push(Brain.toMove(cs, combo, level));
        acts.push(combo ? { type: 'play', cards: action.cards, combo: combo.type } : action); mine = list.length - 1;
      }
    }
    if (list.length < 2) return null;
    var wins = [], q = Brain.score(g, seat, list, wins);
    var all = list.map(function (m, i) { var d = describe(state, seat, m, acts[i], q[i], wins[i]); d.i = i; return d; });
    // going out at once is always right
    var order = all.slice().sort(function (a, b) { return b.out - a.out || b.q - a.q; });
    var best = order[0], yours = mine < 0 ? null : all[mine], loss = yours ? (yours.out ? 0 : Math.max(0, best.q - yours.q)) : 0;
    var last = state.trick && state.trick.last;
    return {
      options: order.slice(0, 3), best: best, yours: yours, loss: loss, grade: yours ? grade(yours === best ? 0 : loss).key : null,
      ctx: { seat: seat, handNo: state.handNo, level: level, last: last && last.seat !== seat ? { seat: last.seat, name: G.comboName(last.combo) } : null, counts: state.hands.map(function (h) { return h.length; }) }
    };
  }

  var JUDGEMENT = 'No single reason stands out: in practice, hands simply went better this way.';
  function cardsLeft(n) { return n === 1 ? 'one card' : n + ' cards'; }

  // names: seat -> name. At most two sentences, the most telling first. "It" is always the
  // better move; `other` is what to call the weaker one.
  function why(a, b, ctx, names, other) {
    other = other || 'The other play';
    var out = [], partner = G.partner(ctx.seat), last = ctx.last, opp;
    var low = [1, 3].map(function (d) { return (ctx.seat + d) % 4; }).filter(function (s) { return ctx.counts[s] > 0 && ctx.counts[s] <= 5; });
    function say(t) { if (out.length < 2) out.push(t); }
    if (a.out) return ['It gets you out of the hand right away.'];
    if (a.kind === 'return') {
      if (b.breaksBomb && !a.breaksBomb) say('It leaves your bomb whole.');
      if (b.plan - a.plan >= 0.3) say('It leaves your own hand easier to finish.');
      return out.length ? out : [JUDGEMENT];
    }
    if (b.oppOut.length && !a.oppOut.length) { opp = b.oppOut[0]; say(names[opp] + ' has ' + cardsLeft(ctx.counts[opp]) + ' and could go out on ' + other.charAt(0).toLowerCase() + other.slice(1) + '.'); }
    if (last && last.seat === partner && a.kind === 'pass') say('Your partner is already winning this trick, so you can save your cards.');
    if (last && last.seat === partner && b.kind === 'pass') say(low.length ? 'It covers your partner while ' + names[low[0]] + ' is close to going out.' : 'It takes over the lead from your partner.');
    if (b.breaksBomb && !a.breaksBomb) say(other + ' breaks up a bomb.');
    if (b.bomb && !a.bomb) say('It keeps your bomb for later.');
    if (a.bomb && !b.bomb) say(low.length ? names[low[0]] + ' has only ' + cardsLeft(ctx.counts[low[0]]) + ' left, so this is the time for a bomb.' : 'A bomb takes control of the table here.');
    if (b.wilds > a.wilds) say('It saves your wild card.');
    if (last && last.seat !== partner && b.kind === 'pass' && !a.bomb) say('Passing lets ' + names[last.seat] + ' keep control.');
    if (a.feeds && !b.feeds) say('Your partner has ' + cardsLeft(ctx.counts[partner]) + ' and may be able to follow it.');
    if (a.unbeaten && !b.unbeaten && !a.bomb) say('Only a bomb can still beat it.');
    if (a.combo && b.combo && a.combo.type === b.combo.type && !a.bomb) {
      if (a.combo.rank < b.combo.rank) say('It gets rid of a lower play and keeps the higher one.');
      if (a.combo.rank > b.combo.rank) say('It is harder to beat.');
    }
    if (b.plan - a.plan >= 0.5 && a.kind !== 'pass') say('It leaves you with fewer plays still to make.');
    if (!last && a.cards.length > b.cards.length) say('It gets rid of more cards at once.');
    if (a.kind === 'pass' && last && last.seat !== partner) say('Beating this costs more than the trick is worth.');
    if (!out.length) say(JUDGEMENT);
    return out;
  }

  return { GRADES: GRADES, advise: advise, why: why, label: function (key) { return GRADES.find(function (g) { return g.key === key; }).label; } };
});
