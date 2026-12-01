/*
 * Computer players for Guandan, in three skill levels.
 *  easy   - plays the cheapest legal move, ignores its partner, bombs at random.
 *  normal - keeps bombs and wild cards for when they matter, lets its partner win.
 *  hard   - also plans the rest of its hand, watches opponents close to going out,
 *           and feeds its partner when the partner is close to going out.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'));
  else root.GuandanBots = factory(root.Guandan);
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';

  var SKILLS = ['easy', 'normal', 'hard'];

  function natCounts(hand, level) {
    var counts = {};
    hand.forEach(function (c) {
      if (G.isWild(c, level)) return;
      var v = G.value(c, level);
      counts[v] = (counts[v] || 0) + 1;
    });
    return counts;
  }

  // Rough number of plays needed to empty a hand.
  function estTurns(hand, level) {
    var counts = natCounts(hand, level), s = 0, p = 0, t = 0, b = 0;
    Object.keys(counts).forEach(function (v) {
      var n = counts[v];
      if (n >= 4) b++;
      else if (n === 3) t++;
      else if (n === 2) p++;
      else s++;
    });
    var wild = hand.filter(function (c) { return G.isWild(c, level); }).length;
    // straights soak up singles: count runs of 5 distinct ranks among singles/pairs
    var ranks = {};
    hand.forEach(function (c) { if (!G.isJoker(c) && !G.isWild(c, level)) ranks[c.rank] = 1; });
    var run = 0, straights = 0;
    for (var r = 1; r <= 14; r++) {
      var has = ranks[r === 1 ? 14 : r];
      run = has ? run + 1 : 0;
      if (run === 5) { straights++; run = 0; }
    }
    var fh = Math.min(t, p);
    var turns = s + p + t - fh + b * 0.3 - Math.min(straights * 2, s) * 0.8;
    return Math.max(0, turns - wild * 0.7);
  }

  function breakPenalty(cand, hand, level) {
    if (G.isBomb(cand.combo)) return 0;
    var counts = natCounts(hand, level), pen = 0, used = {};
    cand.cards.forEach(function (c) {
      if (G.isWild(c, level)) return;
      var v = G.value(c, level);
      used[v] = (used[v] || 0) + 1;
    });
    Object.keys(used).forEach(function (v) {
      if (counts[v] >= 4) pen += 14;
      else if (cand.combo.type === 'single' && counts[v] >= 2) pen += 3 * (counts[v] - 1);
      else if (cand.combo.type === 'pair' && counts[v] === 3) pen += 2;
    });
    return pen;
  }

  function remaining(hand, cand) {
    var ids = {};
    cand.cards.forEach(function (c) { ids[c.id] = 1; });
    return hand.filter(function (c) { return !ids[c.id]; });
  }

  function chooseReturn(hand, level, rules) {
    var opts = G.returnOptions(hand, level, rules).filter(function (c, i, a) { return !G.isWild(c, level) || a.every(function (x) { return G.isWild(x, level); }); });
    var counts = natCounts(hand, level);
    opts = opts.slice().sort(function (a, b) {
      var sa = counts[G.value(a, level)] === 1 ? 0 : 1, sb = counts[G.value(b, level)] === 1 ? 0 : 1;
      return sa - sb || G.value(a, level) - G.value(b, level);
    });
    return opts[0];
  }

  function decide(state, seat, skill, random) {
    random = random || Math.random;
    skill = SKILLS.indexOf(skill) >= 0 ? skill : 'normal';
    var level = state.level;
    var hand = state.hands[seat];

    if (state.phase === 'return') return { type: 'return', card: chooseReturn(hand, level, state.rules).id };
    if (state.phase !== 'play' || state.turn !== seat) return null;

    var cur = state.trick && state.trick.last && state.trick.last.seat !== seat ? state.trick.last : null;
    var all = G.candidates(hand, level);
    var legal = all.filter(function (c) { return G.beats(c.combo, cur ? cur.combo : null); });

    // Go out at once when possible.
    var finisher = legal.find(function (c) { return c.cards.length === hand.length; });
    if (finisher) return play(finisher);
    if (!legal.length) return { type: 'pass' };

    var counts = state.hands.map(function (h) { return h.length; });
    var partner = G.partner(seat);
    var opps = [(seat + 1) % 4, (seat + 3) % 4];
    var minOpp = Math.min.apply(null, opps.map(function (o) { return counts[o] || 99; }));

    if (skill === 'easy') {
      legal.sort(function (a, b) { return G.strength(a.combo) - G.strength(b.combo) || a.cards.length - b.cards.length; });
      if (!cur) {
        var nonBomb = legal.filter(function (c) { return !G.isBomb(c.combo); });
        var pool = nonBomb.length ? nonBomb : legal;
        return play(pool[Math.floor(random() * Math.min(3, pool.length))]);
      }
      var nb = legal.filter(function (c) { return !G.isBomb(c.combo); });
      if (nb.length) return random() < 0.85 ? play(nb[0]) : { type: 'pass' };
      return random() < 0.4 ? play(legal[0]) : { type: 'pass' };
    }

    var hard = skill === 'hard';
    function cost(c) {
      var r = c.combo.rank, after = remaining(hand, c);
      var base = hard ? estTurns(after, level) * 6 + r * 0.8 : r;
      base += c.wilds * (hard ? 5 : 7) + breakPenalty(c, hand, level);
      if (G.isBomb(c.combo)) base += 40 + G.strength(c.combo) / 20;
      return base;
    }

    if (!cur) {
      var leads = all.filter(function (c) { return !G.isBomb(c.combo); });
      if (!leads.length) leads = all;
      var scored = leads.map(function (c) {
        var s = cost(c) - c.cards.length * (hard ? 0.6 : 1.4);
        if (hard) {
          // an opponent about to go out: avoid leading what they can follow cheaply
          if (minOpp <= 2 && c.combo.type === 'single') s += 12 - c.combo.rank * 0.5;
          if (minOpp <= 2 && c.cards.length > minOpp) s -= 6;
          // partner nearly out: feed small singles or pairs they can beat
          if (counts[partner] > 0 && counts[partner] <= 2 && c.cards.length === counts[partner]) s -= 8 - c.combo.rank * 0.3;
        }
        return { c: c, s: s };
      });
      scored.sort(function (a, b) { return a.s - b.s; });
      return play(scored[0].c);
    }

    var fromPartner = cur.seat === partner;
    if (fromPartner) {
      // Let the partner keep the trick unless we can take it cheaply and the
      // partner is not close to going out.
      if (!hard || counts[partner] <= 8) return { type: 'pass' };
      var cheap = legal.filter(function (c) { return !G.isBomb(c.combo) && c.wilds === 0 && c.combo.rank <= 10 && breakPenalty(c, hand, level) === 0; });
      if (!cheap.length) return { type: 'pass' };
      cheap.sort(function (a, b) { return cost(a) - cost(b); });
      return play(cheap[0]);
    }

    var curCount = counts[cur.seat];
    var urgent = curCount <= 6 || minOpp <= 3;
    var nonBombs = legal.filter(function (c) { return !G.isBomb(c.combo); });
    nonBombs.sort(function (a, b) { return cost(a) - cost(b); });
    if (nonBombs.length) {
      var best = nonBombs[0];
      var pricey = best.wilds > 0 || breakPenalty(best, hand, level) >= 14 || best.combo.rank >= 15;
      if (!pricey || urgent || hand.length <= 8) {
        if (hard && urgent) {
          // block hard: play the strongest non-bomb so the opponent cannot follow
          var top = nonBombs.slice().sort(function (a, b) { return b.combo.rank - a.combo.rank; })[0];
          if (curCount <= 2) return play(top);
        }
        return play(best);
      }
      if (best.combo.rank < 15 && random() < 0.5) return play(best);
    }
    var bombs = legal.filter(function (c) { return G.isBomb(c.combo); });
    if (bombs.length) {
      bombs.sort(function (a, b) { return G.strength(a.combo) - G.strength(b.combo); });
      var afterBomb = remaining(hand, bombs[0]);
      var worth = urgent || afterBomb.length <= 6 || (cur.combo.rank >= 14 && hand.length <= 12) ||
        (hard && estTurns(afterBomb, level) <= 2);
      if (worth) return play(bombs[0]);
    }
    return { type: 'pass' };
  }

  function play(c) { return { type: 'play', cards: c.cards.map(function (x) { return x.id; }), combo: c.combo.type }; }

  // Hints for a human: every legal play from cheapest to strongest.
  function hints(state, seat) {
    var hand = state.hands ? state.hands[seat] : state.hand;
    var level = state.level;
    var last = state.trick && state.trick.last && state.trick.last.seat !== seat ? state.trick.last.combo : null;
    var all = G.candidates(hand, level).filter(function (c) { return G.beats(c.combo, last); });
    all.sort(function (a, b) {
      return (G.isBomb(a.combo) - G.isBomb(b.combo)) || (a.wilds - b.wilds) || G.strength(a.combo) - G.strength(b.combo) || b.cards.length - a.cards.length;
    });
    return all;
  }

  return { SKILLS: SKILLS, decide: decide, hints: hints, estTurns: estTurns };
});
