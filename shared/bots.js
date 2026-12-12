/*
 * Computer players for Guandan, in six skill levels (weakest first in SKILLS).
 *  easy        - keeps bombs and wild cards for when they matter, lets its partner win.
 *  normal      - also plans the rest of its hand, watches opponents close to going out,
 *                and feeds its partner when the partner is close to going out.
 *  hard        - finds the best way to split its whole hand into plays, remembers every
 *                card played so it knows which plays nobody can beat, stays out of its
 *                partner's way, and keeps bombs and unbeatable plays to stop an opponent.
 *  expert      - plays like Hard, then checks its choice: it deals the unseen cards out
 *                at random many times and plays each likely move to the end of the hand.
 *                It changes its mind only when another move clearly does better.
 *  master      - the same search with more deals.
 *  grandmaster - the same search with many more deals and more moves considered.
 * The search never looks at another player's cards, only at which cards are still unseen.
 * Team play (all levels from Hard up): never bomb or grab a partner's winning play just to
 * unload cards; cover it when the next opponent is close to going out on it; feed a partner
 * with one or two cards left plays they can follow; when the partner has already had their
 * chance on a trick, be the one to stop the opponent.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'));
  else root.GuandanBots = factory(root.Guandan);
})(typeof self !== 'undefined' ? self : this, function (G) {
  'use strict';

  var SKILLS = ['easy', 'normal', 'hard', 'expert', 'master', 'grandmaster'];
  // Labels and one-line blurbs for menus (optional for the UI).
  var SKILL_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Expert', master: 'Master', grandmaster: 'Grandmaster' };
  var SKILL_INFO = {
    easy: { rank: 0, think: 'Plays sensibly, saves bombs, lets its partner win.' },
    normal: { rank: 1, think: 'Plans its hand and watches players close to going out.' },
    hard: { rank: 2, think: 'Counts every card and plays as a team.' },
    expert: { rank: 3, think: 'Counts cards and tests its moves against likely hands.' },
    master: { rank: 4, think: 'Searches deeper into the likely hands.' },
    grandmaster: { rank: 5, think: 'The strongest: searches the most hands and moves.' }
  };
  // Search settings. worlds: most deals per move; minWorlds: deals before the time
  // budget may stop it; budgetMs: thinking time per move; width: moves compared;
  // z: how sure it must be before overruling the Hard choice.
  var SEARCH = {
    expert: { worlds: 16, minWorlds: 6, budgetMs: 120, width: 5, prior: 0.05, z: 1.5 },
    master: { worlds: 48, minWorlds: 12, budgetMs: 300, width: 6, prior: 0.05, z: 1.5 },
    grandmaster: { worlds: 140, minWorlds: 24, budgetMs: 700, width: 8, prior: 0.05, z: 1.5 }
  };
  // Older internal styles each public level is built on.
  var STYLE = { easy: 'normal', normal: 'hard', hard: 'expert' };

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

  function decide(state, seat, skill, random, opts) {
    random = random || Math.random;
    // a computer paying tribute with a suit choice gives its first highest card
    if (state.phase === 'tribute') return { type: 'tribute', card: G.highestTributeCard(state.hands[seat], state.level).id };
    // 'old-easy' .. 'old-expert' reach the earlier styles directly (for testing).
    if (/^old-/.test(skill)) skill = skill.slice(4);
    else {
      if (SKILLS.indexOf(skill) < 0) skill = 'easy';
      if (SEARCH[skill]) return decideSearch(state, seat, random, Object.assign({}, SEARCH[skill], opts || {}));
      skill = STYLE[skill];
    }
    if (skill === 'expert') return decideExpert(state, seat, random);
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


  // ---------- expert ----------
  // Expert plans its whole hand (best split into plays), counts cards to know
  // which plays nobody can beat, and plays as a team: it keeps out of its
  // partner's way, feeds a partner who is close to going out, and saves bombs
  // and unbeatable plays to stop an opponent who is close to going out.

  // Weight of one planned play: about 1 for a play that needs the lead,
  // less for high cards that win tricks on their own, negative for bombs.
  function groupWeight(n, v) {
    if (n >= 4) return -0.7 - (n - 4) * 0.1;
    if (v === 17) return 0.1;
    if (v === 16) return 0.3;
    if (v === 15) return 0.45;
    if (v === 14) return 0.7;
    if (v === 13) return n === 1 ? 0.9 : 0.8;
    return 1;
  }

  // Effective number of turns this hand still needs (lower is better).
  // Hands with the same ranks plan the same, whatever the suits: cache by ranks.
  var planCache = {}, planCacheSize = 0;
  function planCost(hand, level) {
    var key = level + ':' + hand.map(function (c) { return G.isWild(c, level) ? 'w' : c.rank; }).sort().join('.');
    var hit = planCache[key];
    if (hit !== undefined) return hit;
    if (planCacheSize > 20000) { planCache = {}; planCacheSize = 0; }
    planCacheSize++;
    return (planCache[key] = planHand(hand, level));
  }
  function planHand(hand, level) {
    var arr = [], w = 0, i;
    for (i = 0; i < 18; i++) arr.push(0);
    for (i = 0; i < hand.length; i++) {
      var c = hand[i];
      if (G.isWild(c, level)) w++; else arr[c.rank]++;
    }
    var rv = function (r) { return r === level ? 15 : r; };
    var jokerCost = 0;
    if (arr[16] === 2 && arr[17] === 2) jokerCost = -1.2;
    else {
      if (arr[16]) jokerCost += groupWeight(arr[16], 16);
      if (arr[17]) jokerCost += groupWeight(arr[17], 17);
    }
    var best = Infinity, nodes = 0;
    function pos(x) { return x === 1 ? 14 : x; }
    // try a run of len positions from s, mult cards each; returns cards taken or null
    function tryRun(s, len, mult, wl) {
      var gaps = 0, nat = 0;
      for (var k = 0; k < len; k++) {
        var r = pos(s + k), have = Math.min(arr[r], mult);
        nat += have; gaps += mult - have;
      }
      return gaps <= wl && nat >= len * mult - wl && gaps < len ? gaps : -1;
    }
    function takeRun(s, len, mult, sign) {
      for (var k = 0; k < len; k++) { var r = pos(s + k); var t = sign > 0 ? Math.min(arr[r], mult) : runTaken[runTaken.length - len + k]; if (sign > 0) { runTaken.push(t); arr[r] -= t; } else arr[r] += t; }
      if (sign < 0) runTaken.length -= len;
    }
    var runTaken = [];
    function rec(wl, acc, tri, lowPairs) {
      nodes++;
      var r = 2;
      while (r <= 14 && !arr[r]) r++;
      if (r > 14) {
        var total = acc - Math.min(tri, lowPairs) - wl * 0.8 + jokerCost;
        if (total < best) best = total;
        return;
      }
      if (acc - Math.min(tri, lowPairs + 3) - wl * 0.8 - 3 >= best) return; // cannot improve much
      var n = arr[r], v = rv(r), gw = groupWeight(n, v);
      arr[r] = 0;
      rec(wl, acc + gw, tri + (n === 3 ? 1 : 0), lowPairs + (n === 2 && gw >= 0.9 ? 1 : 0));
      arr[r] = n;
      if (nodes > 300 || n >= 4) return;
      // runs whose lowest natural card is r (A can also sit below 2)
      var starts = r === 2 ? [1, 2] : [r];
      for (var si = 0; si < starts.length; si++) {
        var s = starts[si];
        [[5, 1, 'straight'], [3, 2, 'tube'], [2, 3, 'plate']].forEach(function (t) {
          if (s + t[0] - 1 > 14) return;
          if (s === 1 && !arr[14]) return;
          var g = tryRun(s, t[0], t[1], wl);
          if (g < 0) return;
          takeRun(s, t[0], t[1], 1);
          rec(wl - g, acc + (pos(s + t[0] - 1) >= 13 ? 0.7 : 1), tri, lowPairs);
          takeRun(s, t[0], t[1], -1);
        });
      }
    }
    rec(w, 0, 0, 0);
    return best;
  }

  function otherCards(state, seat) {
    var out = [];
    state.hands.forEach(function (h, i) { if (i !== seat) out = out.concat(h); });
    return out;
  }

  // Could some non-bomb play from these unseen cards beat this combo?
  // (Card counting: the union of the other hands is exactly what has not been played.)
  function beatable(combo, pool, level) {
    if (G.isBomb(combo)) return pool.length >= 4 && hasBombAbove(combo, pool, level);
    var byVal = {}, byRank = {}, w = 0;
    pool.forEach(function (c) {
      if (G.isWild(c, level)) { w++; return; }
      var v = G.value(c, level);
      byVal[v] = (byVal[v] || 0) + 1;
      if (!G.isJoker(c)) byRank[c.rank] = (byRank[c.rank] || 0) + 1;
    });
    var t = combo.type;
    function nOf(v, k) { var h = byVal[v] || 0; if (v >= 16) return h >= k; return (h > 0 || v === 15) && h + w >= k; }
    if (t === 'single' || t === 'pair' || t === 'triple') {
      var k = t === 'single' ? 1 : t === 'pair' ? 2 : 3;
      for (var v = combo.rank + 1; v <= 17; v++) { if (k === 3 && v >= 16) break; if (nOf(v, k)) return true; }
      return false;
    }
    if (t === 'fullhouse') {
      for (var v2 = combo.rank + 1; v2 <= 15; v2++) if (nOf(v2, 3)) return true;
      return false;
    }
    var spec = t === 'straight' ? [5, 1] : t === 'tube' ? [3, 2] : [2, 3];
    for (var top = combo.rank + 1; top <= 14; top++) {
      var gaps = 0;
      for (var k2 = 0; k2 < spec[0]; k2++) {
        var r = top - k2; if (r === 1) r = 14;
        gaps += Math.max(0, spec[1] - (byRank[r] || 0));
      }
      if (gaps <= w) return true;
    }
    return false;
  }
  function hasBombAbove(combo, pool, level) {
    var cands = G.candidates(pool, level);
    return cands.some(function (c) { return G.isBomb(c.combo) && G.beats(c.combo, combo); });
  }

  // The partner's play stands and the next opponent is close to going out.
  // Returns a play that covers it, or null to let the partner keep the trick.
  function guardPlay(state, seat, cur, nonBombs, bombs, boss, after) {
    var nx = -1, i;
    for (i = 1; i <= 3; i++) { var q = (seat + i) % 4; if (state.hands[q].length) { nx = q; break; } }
    if (nx < 0 || nx % 2 === seat % 2) return null;
    var k = state.hands[nx].length, size = cur.combo.size || cur.cards.length;
    if (k > 3 || k < size && k < 4) return null;        // cannot follow it (and too few cards for a bomb)
    if (boss({ combo: cur.combo })) return null;        // nobody can beat the partner's play anyway
    var bossPlays = nonBombs.filter(function (c) { return boss(c); });
    if (bossPlays.length) {
      bossPlays.sort(function (x, y) { return after(x) - after(y) || x.combo.rank - y.combo.rank; });
      return bossPlays[0];
    }
    var goesOut = k === size;
    if (nonBombs.length) {
      var hi = nonBombs.slice().sort(function (x, y) { return y.combo.rank - x.combo.rank || after(x) - after(y); })[0];
      if (hi.combo.rank > cur.combo.rank + 1 || goesOut) return hi;
    }
    if (goesOut && k <= 2 && bombs.length) {
      return bombs.slice().sort(function (x, y) { return G.strength(x.combo) - G.strength(y.combo); })[0];
    }
    return null;
  }

  function decideExpert(state, seat, random) {
    var level = state.level, hand = state.hands[seat];
    if (state.phase === 'return') {
      var opts = G.returnOptions(hand, level, state.rules);
      var bestR = null, bestS = Infinity;
      opts.forEach(function (c) {
        if (G.isWild(c, level) && opts.length > 1) return;
        var s = planCost(hand.filter(function (x) { return x !== c; }), level) + G.value(c, level) * 0.01;
        if (s < bestS) { bestS = s; bestR = c; }
      });
      return { type: 'return', card: (bestR || opts[0]).id };
    }
    if (state.phase !== 'play' || state.turn !== seat) return null;

    var cur = state.trick && state.trick.last && state.trick.last.seat !== seat ? state.trick.last : null;
    var all = G.candidates(hand, level);
    var legal = all.filter(function (c) { return G.beats(c.combo, cur ? cur.combo : null); });
    var finisher = legal.find(function (c) { return c.cards.length === hand.length; });
    if (finisher) return play(finisher);
    if (!legal.length) return { type: 'pass' };

    var counts = state.hands.map(function (h) { return h.length; });
    var partner = G.partner(seat);
    var pc = counts[partner];
    var opps = [(seat + 1) % 4, (seat + 3) % 4].filter(function (o) { return counts[o] > 0; });
    var minOpp = opps.length ? Math.min.apply(null, opps.map(function (o) { return counts[o]; })) : 99;
    var pool = otherCards(state, seat);
    var base = planCost(hand, level);
    var memo = {};
    function after(c) {
      var key = c.cards.map(function (x) { return x.id; }).join(',');
      if (memo[key] == null) memo[key] = planCost(remaining(hand, c), level);
      return memo[key];
    }
    function boss(c) { return !beatable(c.combo, pool, level); }

    if (!cur) {
      var leads = all.filter(function (c) { return !G.isBomb(c.combo); });
      if (!leads.length) leads = all;
      var scored = leads.map(function (c) {
        var a = after(c), s = a + c.combo.rank * 0.01 - c.cards.length * 0.02;
        var isBoss = boss(c);
        // closing out: lead unbeatable plays first, keep the lead, finish with the rest
        if (isBoss && a <= 1.5) s -= 1.5;
        // do not hand an opponent close to going out a play they can finish on
        opps.forEach(function (o) {
          var k = counts[o];
          if (k > 6 || isBoss) return;
          if (c.cards.length === k) s += 3;
          else if (c.cards.length < k && k <= 3) s += 0.8;
          if (k <= 2 && c.combo.type === 'single') s += 2 + (17 - c.combo.rank) * 0.1;
        });
        // feed a partner who is close to going out: low plays of a size they can follow
        if (pc > 0 && pc <= 4) {
          if (c.cards.length <= pc && !G.isBomb(c.combo)) s -= 1.2 + (c.cards.length === pc ? 1 : 0) - c.combo.rank * 0.08;
          if (isBoss && c.cards.length <= pc) s += 1.5;
          // one or two cards left: a play they cannot follow wastes the lead
          if (pc <= 2 && !isBoss && c.cards.length > pc && a > 1.5) s += 1.5 + (pc === 1 ? 1 : 0);
          if (pc <= 2 && c.cards.length <= pc && !G.isBomb(c.combo)) s -= 0.8;
        }
        return { c: c, s: s };
      });
      scored.sort(function (x, y) { return x.s - y.s; });
      return play(scored[0].c);
    }

    var nonBombs = legal.filter(function (c) { return !G.isBomb(c.combo); });
    var bombs = legal.filter(function (c) { return G.isBomb(c.combo); });

    if (cur.seat === partner) {
      // Stay out of the partner's way, unless taking the trick lets us finish.
      var mine = nonBombs.filter(function (c) { return boss(c) && after(c) <= 0.8; });
      if (mine.length && pc > 2) return play(mine[0]);
      // Guard the partner's play: the next opponent is close to going out and could
      // follow it, so cover it with a play they cannot beat (or the highest we have).
      var guard = guardPlay(state, seat, cur, nonBombs, bombs, boss, after);
      if (guard) return play(guard);
      return { type: 'pass' };
    }

    var curCount = counts[cur.seat];
    var danger = curCount <= 5 || minOpp <= 3;
    var helpPartner = pc > 0 && pc <= 3;
    // does the partner still get a turn on this trick after us?
    var partnerLater = pc > 0 && state.trick.passes < activeOthers(state, cur.seat) - 1;
    var opts2 = nonBombs.map(function (c) { return { c: c, d: after(c) - base, boss: boss(c) }; });
    opts2.sort(function (x, y) { return x.d - y.d || x.c.combo.rank - y.c.combo.rank; });
    if (opts2.length) {
      var bestO = opts2[0];
      if (danger && curCount <= 3) {
        // block: prefer a play nobody can beat, else the highest we have
        var bossO = opts2.filter(function (o) { return o.boss; });
        if (bossO.length) return play(bossO[0].c);
        var hi = opts2.slice().sort(function (x, y) { return y.c.combo.rank - x.c.combo.rank; })[0];
        return play(hi.c);
      }
      var limit = danger || helpPartner ? 1.2 : hand.length <= 10 ? 0.4 : 0;
      // the partner has had their chance on this trick: we are the last one who can stop it
      if (!partnerLater) limit += 0.3;
      if (bestO.d <= limit) return play(bestO.c);
    }
    if (bombs.length) {
      bombs.sort(function (x, y) { return G.strength(x.combo) - G.strength(y.combo); });
      var bm = bombs[0], a2 = after(bm);
      var worth = curCount <= 4 || minOpp <= 2 || a2 <= 1.6 || (helpPartner && pc <= 2) ||
        (danger && a2 <= 3);
      if (worth) return play(bm);
    }
    return { type: 'pass' };
  }


  // ---------- master / grandmaster: search over the hidden hands ----------
  // At each real choice, deal the unseen cards out at random many times (keeping
  // what the table knows: card counts, tribute cards, who holds the big jokers in
  // an anti-tribute), play each candidate move out to the end of the hand in every
  // deal with a fast built-in player, and pick the move that wins most. It never
  // looks at the other players' actual cards, only at which cards are still unseen.

  // Count world: a hand is counts by natural rank (2..14, 16, 17) plus wild cards.
  var BT = { jokerbomb: 9, sf: 3 };
  function tierOf(t, n) { return t === 'bomb' ? (n === 4 ? 1 : n === 5 ? 2 : n - 2) : (BT[t] || 0); }
  function cBeats(a, b) {
    if (!b) return true;
    if (a.tier || b.tier) return a.tier > 0 && a.tier * 100 + a.r > b.tier * 100 + b.r;
    return a.t === b.t && a.n === b.n && a.r > b.r;
  }
  function P(x) { return x === 1 ? 14 : x; }
  function mk(t, r, n, take, wu) { return { t: t, r: r, n: n, tier: tierOf(t, n), take: take, wu: wu }; }

  // All plays from a count hand (no straight flushes; suits are not tracked).
  // With `cur`, only plays that could beat it (same type and size, or bombs).
  function cCands(h, w, L, cur) {
    var out = [], r, k, ct = cur && !cur.tier ? cur.t : null, onlyBombs = cur && cur.tier;
    var gS = !cur || ct === 'single', gP = !cur || ct === 'pair', gT = !cur || ct === 'triple';
    var minR = cur && !cur.tier ? cur.r : 0;
    function vv(x) { return x === L ? 15 : x; }
    for (r = 2; r <= 14; r++) {
      k = h[r];
      if (!k) continue;
      var v = vv(r);
      if (v > minR) {
        if (gS) out.push(mk('single', v, 1, [r, 1], 0));
        if (gP) { if (k >= 2) out.push(mk('pair', v, 2, [r, 2], 0)); else if (w) out.push(mk('pair', v, 2, [r, 1], 1)); }
        if (gT) { if (k >= 3) out.push(mk('triple', v, 3, [r, 3], 0)); else if (k + w >= 3) out.push(mk('triple', v, 3, [r, k], 3 - k)); }
      }
      if (k >= 4) out.push(mk('bomb', v, k, [r, k], 0));
      if (w && k >= 2 && k + w >= 4) out.push(mk('bomb', v, k + w, [r, k], w));
    }
    if (h[16] === 2 && h[17] === 2) out.push(mk('jokerbomb', 100, 4, [16, 2, 17, 2], 0));
    if (onlyBombs) return out;
    if (w && 15 > minR) { if (gS) out.push(mk('single', 15, 1, [], 1)); if (gP && w === 2 && !h[L]) out.push(mk('pair', 15, 2, [], 2)); }
    if (gS && h[16] && 16 > minR) out.push(mk('single', 16, 1, [16, 1], 0));
    if (gS && h[17]) out.push(mk('single', 17, 1, [17, 1], 0));
    if (gP && h[16] === 2 && 16 > minR) out.push(mk('pair', 16, 2, [16, 2], 0));
    if (gP && h[17] === 2) out.push(mk('pair', 17, 2, [17, 2], 0));
    // full houses: each triple with the cheapest pair
    for (r = 2; r <= 14 && (!cur || ct === 'fullhouse'); r++) {
      if (r !== L && r <= minR || r === L && 15 <= minR) continue;
      k = h[r];
      if (!k || k >= 4 || k + w < 3) continue;
      var tw = 3 - Math.min(k, 3), y = 0, yw = 0, best = 99;
      for (var q = 2; q <= 14; q++) {
        if (q === r || !h[q] || h[q] >= 4) continue;
        var need = h[q] >= 2 ? 0 : 1;
        if (need + tw > w) continue;
        var cost = vv(q) + need * 20;
        if (cost < best) { best = cost; y = q; yw = need; }
      }
      if (y) out.push(mk('fullhouse', vv(r), 5, [r, 3 - tw, y, 2 - yw], tw + yw));
      else if (h[16] === 2 && tw === 0) out.push(mk('fullhouse', vv(r), 5, [r, 3, 16, 2], 0));
    }
    if (!cur || ct === 'straight') runs(5, 1, 10, 'straight');
    if (!cur || ct === 'tube') runs(3, 2, 12, 'tube');
    if (!cur || ct === 'plate') runs(2, 3, 13, 'plate');
    return out;
    function runs(len, mult, maxS, t) {
      for (var s = Math.max(1, minR - len + 2); s <= maxS; s++) {
        var gaps = 0, take = [];
        for (var i = 0; i < len; i++) {
          var p = P(s + i), have = Math.min(h[p], mult);
          if (h[p] >= 4) { gaps = 99; break; } // never break a bomb for a run in the fast player
          gaps += mult - have;
          if (have) take.push(p, have);
        }
        if (gaps <= w && gaps < len * mult) out.push(mk(t, s + len - 1, len * mult, take, gaps));
      }
    }
  }
  function cApply(h, wArr, s, c, sign) {
    for (var i = 0; i < c.take.length; i += 2) h[c.take[i]] -= sign * c.take[i + 1];
    wArr[s] -= sign * c.wu;
  }
  // rough number of plays left (count version of estTurns)
  function cTurns(h, w, L) {
    var s = 0, p = 0, t = 0, b = 0, run = 0, st = 0;
    for (var r = 2; r <= 14; r++) {
      var n = h[r];
      if (n >= 4) b++; else if (n === 3) t++; else if (n === 2) p++; else if (n === 1) s++;
    }
    for (var x = 1; x <= 14; x++) { var hx = h[P(x)]; run = hx && hx < 4 ? run + 1 : 0; if (run === 5) { st++; run = 0; } }
    if (h[16] === 2 && h[17] === 2) b++;
    else { if (h[16]) (h[16] === 2 ? p++ : s++); if (h[17]) (h[17] === 2 ? p++ : s++); }
    var turns = s + p + t - Math.min(t, p) + b * 0.3 - Math.min(st * 2, s) * 0.8;
    return Math.max(0, turns - w * 0.7);
  }
  function cBreak(h, c) {
    if (c.tier) return 0;
    var pen = 0;
    for (var i = 0; i < c.take.length; i += 2) {
      var r = c.take[i], k = h[r];
      if (k >= 4) pen += 14;
      else if (c.t === 'single' && k >= 2) pen += 3 * (k - 1);
      else if (c.t === 'pair' && k === 3) pen += 2;
    }
    return pen;
  }

  // The fast player used inside the search (about the strength of Normal).
  function cPolicy(W, s) {
    var h = W.h[s], w = W.w[s], L = W.L, n = W.n;
    var cur = W.last && W.last.seat !== s ? W.last : null;
    var all = cCands(h, w, L, cur ? cur.c : null), i, c;
    var legal = cur ? all.filter(function (x) { return cBeats(x, cur.c); }) : all;
    for (i = 0; i < legal.length; i++) if (legal[i].n === n[s]) return legal[i];
    if (!legal.length) return null;
    var pt = (s + 2) % 4, o1 = (s + 1) % 4, o3 = (s + 3) % 4;
    var minOpp = Math.min(n[o1] || 99, n[o3] || 99);
    function cost(x) {
      cApply(h, W.w, s, x, 1);
      var t = cTurns(h, W.w[s], L);
      cApply(h, W.w, s, x, -1);
      var base = t * 6 + x.r * 0.8 + x.wu * 5 + cBreak(h, x);
      if (x.tier) base += 40 + x.tier * 2;
      return base;
    }
    var best = null, bs = Infinity;
    if (!cur) {
      for (i = 0; i < legal.length; i++) {
        c = legal[i];
        if (c.tier && legal.length > 1) continue;
        var sc = cost(c) - c.n * 0.6;
        if (minOpp <= 2 && c.t === 'single') sc += 12 - c.r * 0.5;
        if (minOpp <= 2 && c.n > minOpp) sc -= 6;
        if (n[pt] > 0 && n[pt] <= 2 && c.n === n[pt]) sc -= 8 - c.r * 0.3;
        if (sc < bs) { bs = sc; best = c; }
      }
      return best || legal[0];
    }
    if (cur.seat === pt) {
      // guard the partner's play when the next opponent is close to going out
      var nx = cNextActive(W, s);
      if (nx < 0 || nx === pt || n[nx] > 3 || n[nx] < cur.c.n) return null;
      var hiP = null, bm = null;
      for (i = 0; i < legal.length; i++) {
        c = legal[i];
        if (c.tier) { if (!bm || c.tier * 100 + c.r < bm.tier * 100 + bm.r) bm = c; }
        else if (!hiP || c.r > hiP.r) hiP = c;
      }
      if (hiP && (hiP.r > cur.c.r + 1 || n[nx] === cur.c.n)) return hiP;
      if (bm && n[nx] === cur.c.n && n[nx] <= 2) return bm;
      return null;
    }
    var curCount = n[cur.seat], urgent = curCount <= 6 || minOpp <= 3, bomb = null, bomS = Infinity;
    for (i = 0; i < legal.length; i++) {
      c = legal[i];
      if (c.tier) { var st = c.tier * 100 + c.r; if (st < bomS) { bomS = st; bomb = c; } continue; }
      var cs = cost(c);
      if (cs < bs) { bs = cs; best = c; }
    }
    if (best) {
      var pricey = best.wu > 0 || cBreak(h, best) >= 14 || best.r >= 15;
      if (!pricey || urgent || n[s] <= 8) return best;
      if (best.r < 15 && W.rnd() < 0.5) return best;
    }
    if (bomb) {
      cApply(h, W.w, s, bomb, 1);
      var left = n[s] - bomb.n, et = cTurns(h, W.w[s], L);
      cApply(h, W.w, s, bomb, -1);
      if (urgent || left <= 6 || (cur.c.r >= 14 && n[s] <= 12) || et <= 2) return bomb;
    }
    return null;
  }

  function cNextActive(W, s) { for (var i = 1; i <= 4; i++) { var x = (s + i) % 4; if (W.n[x] > 0) return x; } return -1; }
  // Apply a move (combo, or null to pass). Returns true when the hand is over.
  function cStep(W, s, c) {
    if (!c) {
      W.passes++;
      var others = 0;
      for (var q = 0; q < 4; q++) if (q !== W.last.seat && W.n[q] > 0) others++;
      if (W.passes >= others) {
        var win = W.last.seat;
        W.turn = W.n[win] > 0 ? win : W.n[(win + 2) % 4] > 0 ? (win + 2) % 4 : cNextActive(W, win);
        W.last = null; W.passes = 0;
      } else W.turn = cNextActive(W, s);
      return false;
    }
    cApply(W.h[s], W.w, s, c, 1);
    W.n[s] -= c.n;
    W.last = { seat: s, c: c }; W.passes = 0;
    if (W.n[s] === 0) {
      W.fin.push(s);
      if (W.fin.indexOf((s + 2) % 4) >= 0 || W.fin.length === 3) return true;
    }
    W.turn = cNextActive(W, s);
    return W.turn < 0;
  }
  // Value of a finished hand for seat's team: +levels gained, or minus the levels the others gain.
  function cScore(W, seat) {
    var order = W.fin.slice(), rest = [0, 1, 2, 3].filter(function (x) { return order.indexOf(x) < 0; });
    rest.sort(function (a, b) { return W.n[a] - W.n[b]; });
    order = order.concat(rest);
    var first = order[0], pp = order.indexOf((first + 2) % 4);
    var up = pp === 1 ? 3 : pp === 2 ? 2 : 1;
    return (first % 2 === seat % 2 ? 1 : -1) * up;
  }
  function cRollout(W, seat) {
    for (var steps = 0; steps < 400; steps++) {
      var s = W.turn, c = cPolicy(W, s);
      if (!c && (!W.last || W.last.seat === s)) c = cCands(W.h[s], W.w[s], W.L)[0]; // must lead
      if (cStep(W, s, c)) break;
    }
    return cScore(W, seat);
  }

  function cardsToCounts(cards, level) {
    var h = new Int8Array(18), w = 0;
    for (var i = 0; i < cards.length; i++) { var c = cards[i]; if (G.isWild(c, level)) w++; else h[c.rank]++; }
    return { h: h, w: w };
  }
  function toC(cand, level) {
    var cc = cardsToCounts(cand.cards, level), take = [];
    for (var r = 2; r <= 17; r++) if (cc.h[r]) take.push(r, cc.h[r]);
    var co = cand.combo;
    return { t: co.type, r: co.rank, n: co.size, tier: tierOf(co.type, co.size), take: take, wu: cc.w };
  }

  // Deal the unseen cards to the other seats, keeping what the table knows.
  function sampleWorld(state, seat, random, peek) {
    var level = state.level, pool = otherCards(state, seat), inPool = {}, fixed = [[], [], [], []], i;
    pool.forEach(function (c) { inPool[c.id] = c; });
    function pin(c, s) { if (c && inPool[c.id] && s !== seat && state.hands[s].length > fixed[s].length) { fixed[s].push(c); delete inPool[c.id]; } }
    var tr = state.tribute;
    if (tr && tr.gifts) tr.gifts.forEach(function (g) {
      pin(g.card, g.to);                            // everyone sees the tribute card
      pin(g.returned, g.from);                      // and the card that came back
    });
    if (tr && tr.anti && tr.jokerHolders) {
      var bjs = pool.filter(function (c) { return c.rank === G.BJ && inPool[c.id]; });
      tr.jokerHolders.forEach(function (s) { if (s !== seat && bjs.length) pin(bjs.shift(), s); });
    }
    var rest = [];
    Object.keys(inPool).forEach(function (k) { rest.push(inPool[k]); });
    for (i = rest.length - 1; i > 0; i--) { var j = Math.floor(random() * (i + 1)), t = rest[i]; rest[i] = rest[j]; rest[j] = t; }
    var W = { L: level, h: [], w: [0, 0, 0, 0], n: [0, 0, 0, 0], fin: state.finished.slice(), rnd: random, turn: 0, last: null, passes: 0 };
    var at = 0;
    for (var s = 0; s < 4; s++) {
      var cards = s === seat || peek ? state.hands[s] : fixed[s].concat(rest.slice(at, at += state.hands[s].length - fixed[s].length));
      var cc = cardsToCounts(cards, level);
      W.h[s] = cc.h; W.w[s] = cc.w; W.n[s] = cards.length;
    }
    var tl = state.trick && state.trick.last;
    if (tl) { W.last = { seat: tl.seat, c: toC({ cards: tl.cards, combo: tl.combo }, level) }; W.passes = state.trick.passes; }
    W.turn = seat;
    return W;
  }

  // Slow but strong: play the hand out with the real engine and Expert players.
  function realWorld(state, seat, W) {
    // rebuild card hands from the sampled counts: give each seat real cards matching its counts
    var level = state.level, byKey = {}, hands = [[], [], [], []];
    otherCards(state, seat).concat(state.hands[seat]).forEach(function (c) {
      var k = G.isWild(c, level) ? 'w' : c.rank;
      (byKey[k] = byKey[k] || []).push(c);
    });
    for (var s = 0; s < 4; s++) {
      if (s === seat) { hands[s] = state.hands[s].slice(); continue; }
      for (var r = 2; r <= 17; r++) for (var i = 0; i < W.h[s][r]; i++) hands[s].push(pick(r));
      for (var j = 0; j < W.w[s]; j++) hands[s].push(pick('w'));
    }
    function pick(k) {
      var arr = byKey[k];
      for (var q = 0; q < arr.length; q++) if (state.hands[seat].indexOf(arr[q]) < 0) return arr.splice(q, 1)[0];
      return arr.pop();
    }
    return {
      seed: 1, rngState: 1, seats: state.seats, rules: state.rules, levels: state.levels.slice(), aFailures: state.aFailures.slice(),
      levelTeam: state.levelTeam, level: level, handNo: state.handNo, phase: 'play', hands: hands, turn: state.turn,
      trick: state.trick ? { leader: state.trick.leader, last: state.trick.last, passes: state.trick.passes } : null,
      lastAct: state.lastAct.slice(), finished: state.finished.slice(), tribute: state.tribute, result: null, prev: null, winner: null, log: [], eventId: 0
    };
  }
  function realRollout(st, seat, random) {
    for (var steps = 0; steps < 400 && st.phase === 'play'; steps++) {
      var s = st.turn, a = decideExpert(st, s, random);
      if (!G.applyAction(st, s, a).ok) G.applyAction(st, s, { type: 'pass' });
    }
    var order = st.result ? st.result.order : [0, 1, 2, 3];
    var first = order[0], pp = order.indexOf((first + 2) % 4), up = pp === 1 ? 3 : pp === 2 ? 2 : 1;
    return (first % 2 === seat % 2 ? 1 : -1) * up;
  }
  function cloneW(W) {
    return { L: W.L, h: W.h.map(function (a) { return a.slice(); }), w: W.w.slice(), n: W.n.slice(), fin: W.fin.slice(), rnd: W.rnd, turn: W.turn, last: W.last, passes: W.passes };
  }

  function activeOthers(state, s) { var k = 0; for (var q = 0; q < 4; q++) if (q !== s && state.hands[q].length) k++; return k; }

  var now = typeof performance !== 'undefined' && performance.now ? function () { return performance.now(); } : function () { return Date.now(); };

  function decideSearch(state, seat, random, cfg) {
    var base = decideExpert(state, seat, random);
    if (!base || base.type === 'return' || state.phase !== 'play') return base;
    var level = state.level, hand = state.hands[seat];
    var cur = state.trick && state.trick.last && state.trick.last.seat !== seat ? state.trick.last : null;
    var legal = G.candidates(hand, level).filter(function (c) { return G.beats(c.combo, cur ? cur.combo : null); });
    if (legal.some(function (c) { return c.cards.length === hand.length; })) return base;
    // Guarding the partner's play against an opponent who could go out on it is not up for debate.
    if (cur && cur.seat === G.partner(seat) && base.type === 'play') {
      var nxo = (seat + 1) % 4;
      if (state.hands[nxo].length && state.hands[nxo].length <= cur.cards.length) return base;
    }
    // candidate moves: the Expert choice, passing, the plays that keep the hand in best shape, and the smallest bomb
    var seen = {}, opts = [];
    function sig(c) { var x = toC(c, level); return x.t + x.r + ':' + x.take.join('.') + 'w' + x.wu; }
    function add(c, isPass) {
      var k = isPass ? 'pass' : sig(c);
      if (seen[k]) return; seen[k] = 1;
      opts.push({ c: c, pass: !!isPass, cc: isPass ? null : toC(c, level), sum: 0, vals: [] });
    }
    var baseIds = base.type === 'play' ? base.cards.slice().sort().join(',') : null;
    var baseCand = baseIds && legal.find(function (c) { return c.cards.map(function (x) { return x.id; }).sort().join(',') === baseIds && c.combo.type === base.combo; });
    if (base.type === 'pass') add(null, true); else if (baseCand) add(baseCand); else return base;
    if (cur) add(null, true);
    var scored = legal.filter(function (c) { return !G.isBomb(c.combo); }).map(function (c) {
      return { c: c, s: planCost(remaining(hand, c), level) + c.combo.rank * 0.01 + c.wilds * 0.3 };
    }).sort(function (a, b) { return a.s - b.s; });
    for (var i = 0; i < scored.length && opts.length < cfg.width; i++) add(scored[i].c);
    var bombs = legal.filter(function (c) { return G.isBomb(c.combo); }).sort(function (a, b) { return G.strength(a.combo) - G.strength(b.combo); });
    // never consider bombing the partner's play (the Expert choice may still do it to guard it)
    if (bombs.length && cur && cur.seat !== G.partner(seat)) add(bombs[0]);
    if (opts.length < 2) return base;

    var t0 = now(), worlds = 0;
    while (worlds < cfg.worlds && (worlds < cfg.minWorlds || now() - t0 < cfg.budgetMs)) {
      var W0 = sampleWorld(state, seat, random, cfg.peek);
      for (var k = 0; k < opts.length; k++) {
        var W = cloneW(W0), o = opts[k];
        if (cfg.real) {
          var st = realWorld(state, seat, W0);
          G.applyAction(st, seat, o.pass ? { type: 'pass' } : play(o.c));
          var rv = st.phase === 'play' ? realRollout(st, seat, random) : (function () { var od = st.result.order, f = od[0], pp = od.indexOf((f + 2) % 4); return (f % 2 === seat % 2 ? 1 : -1) * (pp === 1 ? 3 : pp === 2 ? 2 : 1); })();
          o.sum += rv; o.vals.push(rv);
          continue;
        }
        var over = cStep(W, seat, o.pass ? null : o.cc);
        var cv = over ? cScore(W, seat) : cRollout(W, seat);
        o.sum += cv; o.vals.push(cv);
      }
      worlds++;
    }
    if (worlds < 3) return base;
    // Team rules the search may not overrule: when an opponent close to going out would
    // win the trick (everyone else has passed), keep the Expert play that stops them.
    var lastStand = cur && base.type === 'play' && cur.seat % 2 !== seat % 2 &&
      state.hands[cur.seat].length <= 2 && state.trick.passes >= activeOthers(state, cur.seat) - 1;
    // Leave the Hard choice only for a move that does clearly better in the same deals.
    var best = opts[0], bestV = 0;
    for (var m = 1; m < opts.length; m++) {
      var d = 0, d2 = 0;
      for (var q = 0; q < worlds; q++) { var x = opts[m].vals[q] - opts[0].vals[q]; d += x; d2 += x * x; }
      var mean = d / worlds, sd = Math.sqrt(Math.max(0, d2 / worlds - mean * mean)), se = sd / Math.sqrt(worlds) + 0.02;
      var score = mean - cfg.z * se - cfg.prior;
      if (lastStand && opts[m].pass) continue;
      if (score > bestV) { bestV = score; best = opts[m]; }
    }
    return best.pass ? { type: 'pass' } : play(best.c);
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

  return { _c: { cCands: cCands, cBeats: cBeats }, SEARCH: SEARCH, SKILLS: SKILLS, SKILL_LABELS: SKILL_LABELS, SKILL_INFO: SKILL_INFO, decide: decide, hints: hints, estTurns: estTurns, planCost: planCost };
});
