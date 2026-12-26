/*
 * Computer players for Guandan, in six skill levels (weakest first in SKILLS).
 * The first two follow hand-written rules:
 *  easy        - plans the rest of its hand, watches opponents close to going out,
 *                and feeds its partner when the partner is close to going out.
 *  normal      - finds the best way to split its whole hand into plays, remembers every
 *                card played so it knows which plays nobody can beat, stays out of its
 *                partner's way, and keeps bombs and unbeatable plays to stop an opponent.
 * The other four use a brain that taught itself by playing millions of hands against itself
 * (shared/brain.js). They differ only in how often they settle for a slightly worse move than
 * the best one they see: hard fairly often, expert sometimes, master rarely, grandmaster never.
 * No level ever looks at another player's cards, only at which cards are still unseen.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'), require('./brain'));
  else root.GuandanBots = factory(root.Guandan, root.GuandanBrain);
})(typeof self !== 'undefined' ? self : this, function (G, Brain) {
  'use strict';

  var SKILLS = ['easy', 'normal', 'hard', 'expert', 'master', 'grandmaster'];
  // Labels and one-line blurbs for menus (optional for the UI).
  var SKILL_LABELS = { easy: 'Easy', normal: 'Normal', hard: 'Hard', expert: 'Expert', master: 'Master', grandmaster: 'Grandmaster' };
  var SKILL_INFO = {
    easy: { rank: 0, think: 'Plans its hand and watches players close to going out.' },
    normal: { rank: 1, think: 'Counts every card and plays as a team.' },
    hard: { rank: 2, think: 'Learned from millions of hands, but slips now and then.' },
    expert: { rank: 3, think: 'Learned from millions of hands and rarely slips.' },
    master: { rank: 4, think: 'Very close to the best move it knows, every turn.' },
    grandmaster: { rank: 5, think: 'The strongest: the best move it knows, every time.' }
  };
  // How freely each brain level settles for a slightly worse move, in levels won per hand
  // (see choose in shared/brain.js).
  var SLIP = { hard: 0.1, expert: 0.07, master: 0.04, grandmaster: 0 };
  // Older internal styles the rule-based levels are built on.
  var STYLE = { easy: 'hard', normal: 'expert' };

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
    // a computer paying tribute with a suit choice gives its first highest card
    if (state.phase === 'tribute') return { type: 'tribute', card: G.highestTributeCard(state.hands[seat], state.level).id };
    // 'old-easy' .. 'old-expert' reach the hand-written styles directly (for testing).
    if (/^old-/.test(skill)) skill = skill.slice(4);
    else {
      if (SKILLS.indexOf(skill) < 0) skill = 'easy';
      if (!STYLE[skill]) return Brain.choose(state, seat, SLIP[skill], random) || decideExpert(state, seat, random);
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


  function activeOthers(state, s) { var k = 0; for (var q = 0; q < 4; q++) if (q !== s && state.hands[q].length) k++; return k; }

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

  return { SKILLS: SKILLS, SKILL_LABELS: SKILL_LABELS, SKILL_INFO: SKILL_INFO, decide: decide, hints: hints, estTurns: estTurns, planCost: planCost };
});
