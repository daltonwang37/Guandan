/*
 * Guandan rules engine. Pure JavaScript, runs in the browser and in Node.
 * The server is authoritative in online play; the same engine runs locally
 * for single-device play against computer players.
 *
 * Rule choices that vary between tables, or that are our best guess, are
 * marked with "RULE GUESS" and listed in RULES.md.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Guandan = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SUITS = ['S', 'H', 'C', 'D'];
  var SJ = 16, BJ = 17; // small and big joker ranks
  var LEVEL_VALUE = 15; // single value of a level card: above A, below jokers

  // ---------- random ----------
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---------- cards ----------
  function makeDeck() {
    var cards = [], id = 0;
    for (var d = 0; d < 2; d++) {
      for (var s = 0; s < 4; s++)
        for (var r = 2; r <= 14; r++) cards.push({ id: id++, suit: SUITS[s], rank: r });
      cards.push({ id: id++, suit: 'J', rank: SJ });
      cards.push({ id: id++, suit: 'J', rank: BJ });
    }
    return cards;
  }

  function isJoker(c) { return c.rank >= SJ; }
  function isWild(c, level) { return c.suit === 'H' && c.rank === level; }
  // value used for singles, pairs, triples, full houses and bombs
  function value(c, level) {
    if (isJoker(c)) return c.rank;
    return c.rank === level ? LEVEL_VALUE : c.rank;
  }
  function sortKey(c, level) {
    if (isWild(c, level)) return 15.5 * 10;
    return value(c, level) * 10 + SUITS.indexOf(c.suit);
  }
  function sortCards(cards, level) {
    return cards.slice().sort(function (a, b) { return sortKey(a, level) - sortKey(b, level) || a.id - b.id; });
  }

  var RANK_NAMES = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A', 16: 'Joker', 17: 'JOKER' };
  function rankName(r) { return RANK_NAMES[r] || String(r === 1 ? 'A' : r); }
  var SUIT_SYMBOL = { S: '♠', H: '♥', C: '♣', D: '♦', J: '' };
  function cardName(c) {
    if (c.rank === SJ) return 'Small Joker';
    if (c.rank === BJ) return 'Big Joker';
    return rankName(c.rank) + SUIT_SYMBOL[c.suit];
  }

  // ---------- combinations ----------
  // Bomb strength tiers. RULE GUESS (common modern ranking):
  // 4 < 5 < straight flush < 6 < 7 < 8 < 9 < 10 < four jokers.
  function bombTier(combo) {
    if (combo.type === 'jokerbomb') return 9;
    if (combo.type === 'sf') return 3;
    if (combo.type === 'bomb') return combo.size === 4 ? 1 : combo.size === 5 ? 2 : combo.size - 2;
    return 0;
  }
  function isBomb(combo) { return bombTier(combo) > 0; }
  function strength(combo) { return bombTier(combo) * 100 + combo.rank; }

  var TYPE_NAMES = {
    single: 'Single', pair: 'Pair', triple: 'Triple', fullhouse: 'Full house',
    straight: 'Straight', tube: 'Three pairs', plate: 'Two triples',
    bomb: 'Bomb', sf: 'Straight flush', jokerbomb: 'Joker bomb'
  };
  function comboName(combo) {
    var t = TYPE_NAMES[combo.type];
    if (combo.type === 'bomb') return combo.size + '-card bomb (' + valueName(combo.rank) + ')';
    if (combo.type === 'jokerbomb') return t;
    if (combo.type === 'straight' || combo.type === 'sf' || combo.type === 'tube' || combo.type === 'plate')
      return t + ' to ' + rankName(combo.rank);
    return t + ' (' + valueName(combo.rank) + ')';
  }
  function valueName(v) { return v === LEVEL_VALUE ? 'level' : rankName(v); }

  function seqPosRank(x) { return x === 1 ? 14 : x; }

  // Try to fit normal cards into a run of `len` positions starting at s,
  // each position holding `mult` cards; the rest is filled with wild cards.
  function fitsSequence(normals, wildCount, s, len, mult) {
    var idx = {};
    for (var i = 0; i < len; i++) idx[seqPosRank(s + i)] = i;
    var counts = new Array(len).fill(0);
    for (var j = 0; j < normals.length; j++) {
      var p = idx[normals[j].rank];
      if (p === undefined) return false;
      if (++counts[p] > mult) return false;
    }
    return normals.length + wildCount === len * mult;
  }

  // All legal interpretations of a set of cards, strongest last within type,
  // keeping only the highest rank per type.
  function classify(cards, level) {
    var n = cards.length;
    if (n === 0) return [];
    var jokers = [], wilds = [], normals = [];
    cards.forEach(function (c) {
      if (isJoker(c)) jokers.push(c);
      else if (isWild(c, level)) wilds.push(c);
      else normals.push(c);
    });
    var w = wilds.length;
    var out = [];
    function add(type, rank) { out.push({ type: type, rank: rank, size: n }); }

    if (jokers.length) {
      // Jokers form singles, pairs of the same joker, the pair of a full house,
      // and the four-joker bomb. Wild cards never stand in for a joker.
      if (n === 1) add('single', jokers[0].rank);
      else if (n === 2 && jokers.length === 2 && jokers[0].rank === jokers[1].rank) add('pair', jokers[0].rank);
      else if (n === 4 && jokers.length === 4) add('jokerbomb', 100);
      else if (n === 5 && jokers.length === 2 && jokers[0].rank === jokers[1].rank) {
        var tv = {};
        normals.forEach(function (c) { tv[value(c, level)] = 1; });
        var tk = Object.keys(tv);
        if (tk.length <= 1) add('fullhouse', tk.length ? +tk[0] : LEVEL_VALUE);
      }
      return out;
    }

    // same-value groups: single, pair, triple, bomb
    var vals = {};
    normals.forEach(function (c) { vals[value(c, level)] = (vals[value(c, level)] || 0) + 1; });
    var distinct = Object.keys(vals).map(Number);
    if (distinct.length <= 1) {
      var v = distinct.length ? distinct[0] : LEVEL_VALUE;
      if (n === 1) add('single', v);
      else if (n === 2) add('pair', v);
      else if (n === 3) add('triple', v);
      else if (n >= 4 && n <= 10) add('bomb', v);
    }

    if (n === 5) {
      // full house: triple + pair of a different value
      var best = -1;
      for (var X = 2; X <= LEVEL_VALUE; X++) {
        if (X === level) continue;
        for (var Y = 2; Y <= LEVEL_VALUE; Y++) {
          if (Y === X || Y === level) continue;
          var cx = vals[X] || 0, cy = vals[Y] || 0;
          if (cx + cy !== normals.length || cx > 3 || cy > 2) continue;
          if ((3 - cx) + (2 - cy) !== w) continue;
          if (X > best) best = X;
        }
      }
      if (best > 0) add('fullhouse', best);
      // straights and straight flushes (exactly five cards; A may be low or high)
      var bestS = -1;
      for (var s = 1; s <= 10; s++) if (fitsSequence(normals, w, s, 5, 1)) bestS = s;
      if (bestS > 0) {
        var flush = normals.every(function (c) { return c.suit === normals[0].suit; });
        // Five natural same-suit cards are always a straight flush. With a wild
        // card in it, the player may choose either reading.
        if (!flush || w > 0) add('straight', bestS + 4);
        if (flush) add('sf', bestS + 4);
      }
    }
    if (n === 6) {
      var bestT = -1, bestP = -1;
      for (var t = 1; t <= 12; t++) if (fitsSequence(normals, w, t, 3, 2)) bestT = t;
      for (var p = 1; p <= 13; p++) if (fitsSequence(normals, w, p, 2, 3)) bestP = p;
      if (bestT > 0) add('tube', bestT + 2);
      if (bestP > 0) add('plate', bestP + 1);
    }
    return out;
  }

  function beats(a, b) {
    if (!b) return true;
    var ab = isBomb(a), bb = isBomb(b);
    if (ab || bb) return ab && strength(a) > strength(b);
    return a.type === b.type && a.size === b.size && a.rank > b.rank;
  }

  // ---------- candidate generation (bots and hints) ----------
  function groupHand(hand, level) {
    var byVal = {}, byRank = {}, wilds = [], jokers = { 16: [], 17: [] };
    hand.forEach(function (c) {
      if (isJoker(c)) jokers[c.rank].push(c);
      else if (isWild(c, level)) wilds.push(c);
      else {
        var v = value(c, level);
        (byVal[v] = byVal[v] || []).push(c);
        (byRank[c.rank] = byRank[c.rank] || []).push(c);
      }
    });
    return { byVal: byVal, byRank: byRank, wilds: wilds, jokers: jokers };
  }

  function candidates(hand, level) {
    var g = groupHand(hand, level), W = g.wilds;
    var out = [], seen = {};
    function push(cards, type) {
      if (!cards) return;
      var key = cards.map(function (c) { return c.id; }).sort(function (a, b) { return a - b; }).join(',');
      if (seen[key + type]) return;
      var cs = classify(cards, level).filter(function (x) { return !type || x.type === type; });
      if (!cs.length) return;
      seen[key + type] = 1;
      var combo = cs[cs.length - 1];
      out.push({ cards: cards, combo: combo, wilds: cards.filter(function (c) { return isWild(c, level); }).length });
    }
    function take(v, k) { // k cards of value v, topping up with wilds
      var have = g.byVal[v] || [];
      var nat = have.slice(0, Math.min(k, have.length));
      var need = k - nat.length;
      if (need > W.length) return null;
      if (nat.length === 0 && v !== LEVEL_VALUE) return null;
      return nat.concat(W.slice(0, need));
    }
    var values = Object.keys(g.byVal).map(Number).sort(function (a, b) { return a - b; });
    if (W.length && values.indexOf(LEVEL_VALUE) < 0) values.push(LEVEL_VALUE);

    values.forEach(function (v) {
      var cnt = (g.byVal[v] || []).length;
      push(take(v, 1), 'single');
      push(take(v, 2), 'pair');
      push(take(v, 3), 'triple');
      for (var k = 4; k <= cnt + W.length && k <= 10; k++) if (cnt >= 2 || v === LEVEL_VALUE) push(take(v, k), 'bomb');
    });
    [SJ, BJ].forEach(function (r) {
      if (g.jokers[r].length) push([g.jokers[r][0]], 'single');
      if (g.jokers[r].length >= 2) push(g.jokers[r].slice(0, 2), 'pair');
    });
    if (g.jokers[SJ].length === 2 && g.jokers[BJ].length === 2) push(g.jokers[SJ].concat(g.jokers[BJ]), 'jokerbomb');

    // full houses: each triple with the cheapest pair of another value
    values.forEach(function (X) {
      var tri = take(X, 3);
      if (!tri) return;
      var usedW = tri.filter(function (c) { return isWild(c, level); }).length;
      for (var i = 0; i < values.length; i++) {
        var Y = values[i];
        if (Y === X || Y === LEVEL_VALUE && !(g.byVal[Y] || []).length) continue;
        var have = g.byVal[Y] || [];
        var nat = have.slice(0, 2), need = 2 - nat.length;
        if (nat.length === 0 || need > W.length - usedW) continue;
        push(tri.concat(nat, W.slice(usedW, usedW + need)), 'fullhouse');
        if (need === 0) break;
      }
    });

    // runs: straights (5x1), tubes (3x2), plates (2x3)
    function runs(len, mult, maxStart, type, pool) {
      for (var s = 1; s <= maxStart; s++) {
        var cards = [], gaps = 0;
        for (var i = 0; i < len; i++) {
          var r = seqPosRank(s + i);
          var have = (pool[r] || []).filter(function (c) { return !isWild(c, level); });
          var nat = have.slice(0, mult);
          cards = cards.concat(nat);
          gaps += mult - nat.length;
        }
        if (gaps <= W.length && gaps < len * mult) push(cards.concat(W.slice(0, gaps)), type);
      }
    }
    runs(5, 1, 10, 'straight', g.byRank);
    runs(3, 2, 12, 'tube', g.byRank);
    runs(2, 3, 13, 'plate', g.byRank);
    SUITS.forEach(function (suit) {
      var pool = {};
      Object.keys(g.byRank).forEach(function (r) {
        var f = g.byRank[r].filter(function (c) { return c.suit === suit; });
        if (f.length) pool[r] = f;
      });
      runs(5, 1, 10, 'sf', pool);
    });
    return out;
  }

  // ---------- game state ----------
  // House-rule switches, with the defaults from the project's rules spec (section 9).
  var DEFAULT_RULES = {
    doubleWinLevels: 3,        // levels gained for finishing 1st and 2nd (some tables play 4)
    returnTributeMaxRank: 10,  // highest rank allowed as return tribute (14 = any card)
    aMaxFailures: 3            // failed hands as declarer at A before dropping to 2 (0 = unlimited)
  };
  function team(seat) { return seat % 2; }
  function partner(seat) { return (seat + 2) % 4; }

  function createGame(opts) {
    opts = opts || {};
    var seed = opts.seed != null ? opts.seed : Math.floor(Math.random() * 2147483647);
    var state = {
      seed: seed,
      rngState: seed,
      seats: (opts.seats || []).slice(0, 4),
      rules: Object.assign({}, DEFAULT_RULES, opts.rules || {}),
      levels: [2, 2],
      aFailures: [0, 0],
      levelTeam: 0,
      level: 2,
      handNo: 0,
      phase: 'idle',
      hands: [[], [], [], []],
      turn: null,
      trick: null,
      lastAct: [null, null, null, null],
      finished: [],
      tribute: null,
      result: null,
      prev: null,
      winner: null,
      log: [],
      eventId: 0
    };
    while (state.seats.length < 4) state.seats.push({ type: 'bot', skill: 'normal', name: 'Bot' });
    return state;
  }

  function nextRandom(state) {
    var r = rng(state.rngState)();
    state.rngState = Math.floor(r * 2147483647) + 1;
    return r;
  }

  function log(state, msg) {
    state.log.push({ id: ++state.eventId, msg: msg });
    if (state.log.length > 60) state.log.shift();
  }
  function seatName(state, s) { return state.seats[s].name || ('Seat ' + (s + 1)); }

  function startHand(state) {
    state.handNo++;
    var deck = makeDeck();
    for (var i = deck.length - 1; i > 0; i--) {
      var j = Math.floor(nextRandom(state) * (i + 1));
      var t = deck[i]; deck[i] = deck[j]; deck[j] = t;
    }
    var level = state.level;
    state.hands = [0, 1, 2, 3].map(function (s) { return sortCards(deck.slice(s * 27, s * 27 + 27), level); });
    state.finished = [];
    state.trick = null;
    state.lastAct = [null, null, null, null];
    state.result = null;
    state.reveal = null;
    state.tribute = null;
    state.seen = newSeen();
    log(state, 'Hand ' + state.handNo + ' dealt. Playing level ' + rankName(level) + ' (team ' + (state.levelTeam === 0 ? 'A' : 'B') + ').');

    if (!state.prev) {
      // RULE GUESS: first hand leader is chosen at random (tables often flip a card).
      beginPlay(state, Math.floor(nextRandom(state) * 4));
      return;
    }
    setupTribute(state);
  }

  // What everyone at the table has seen this hand, for the computer players' memory: the cards
  // each seat has played (by rank, wild cards last) and, for each kind of play, the lowest one
  // of an opponent's that the seat passed on (99 = never).
  var PASS_SLOT = { single: 0, pair: 1, triple: 2, fullhouse: 3, straight: 4, tube: 5, plate: 5 };
  function newSeen() {
    return {
      played: [0, 1, 2, 3].map(function () { return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; }),
      passed: [0, 1, 2, 3].map(function () { return [99, 99, 99, 99, 99, 99]; })
    };
  }

  function highestTributeCard(hand, level) {
    var best = null;
    hand.forEach(function (c) {
      if (isWild(c, level)) return; // the wild heart level card is never given as tribute
      if (!best || value(c, level) > value(best, level)) best = c;
    });
    return best;
  }

  // Every card the payer may give: the non-wild cards of their highest value. With two decks
  // these can differ in suit (A♠ or A♦); a person chooses which, a computer takes the first.
  function tributeOptions(hand, level) {
    var best = highestTributeCard(hand, level);
    if (!best) return [];
    return hand.filter(function (c) { return !isWild(c, level) && value(c, level) === value(best, level); });
  }
  // True when the choice matters: the options come in more than one suit.
  function tributeChoice(hand, level) {
    var suits = {};
    tributeOptions(hand, level).forEach(function (c) { suits[c.suit] = 1; });
    return Object.keys(suits).length > 1;
  }

  function setupTribute(state) {
    var prev = state.prev.order, level = state.level;
    var first = prev[0];
    var doubleDown = team(prev[1]) === team(first);
    var payers = doubleDown ? [prev[2], prev[3]] : [prev[3]];
    var receivers = doubleDown ? [prev[0], prev[1]] : [prev[0]];
    // Anti-tribute (抗贡): the player(s) who owe tribute hold both big jokers between them
    // (in a double tribute one may hold both, or each may hold one). No tribute, first place leads.
    var holders = [];
    payers.forEach(function (p) { state.hands[p].forEach(function (c) { if (c.rank === BJ) holders.push(p); }); });
    if (holders.length >= 2) {
      var who = holders[0] === holders[1] ? seatName(state, holders[0]) + ' holds' : seatName(state, holders[0]) + ' and ' + seatName(state, holders[1]) + ' hold';
      log(state, 'Anti-tribute (抗贡): ' + who + ' both big jokers, so no tribute this hand. ' + seatName(state, first) + ' (first place) leads.');
      state.tribute = { anti: true, gifts: [], payers: payers, jokerHolders: holders, leader: first };
      beginPlay(state, first);
      return;
    }
    // Who gives to whom only depends on the value of each payer's best card, so it is settled now.
    // A person holding that value in more than one suit picks the suit first (phase 'tribute').
    var gifts = payers.map(function (p) {
      var c = highestTributeCard(state.hands[p], level);
      return { from: p, best: c, card: null, pick: state.seats[p].type === 'human' && tributeChoice(state.hands[p], level) };
    });
    if (doubleDown) {
      // The bigger tribute goes to first place. RULE GUESS: on a tie, the payer
      // sitting after first place (in turn order) gives to first place.
      gifts.sort(function (a, b) {
        var d = value(b.best, level) - value(a.best, level);
        if (d) return d;
        return ((a.from - first + 4) % 4) - ((b.from - first + 4) % 4);
      });
    }
    gifts.forEach(function (gft, i) {
      gft.to = receivers[i];
      gft.returned = null;
      if (!gft.pick) giveTribute(state, gft, gft.best);
      delete gft.best; delete gft.pick;
    });
    state.tribute = { anti: false, gifts: gifts, payers: payers, leader: gifts[0].from };
    state.turn = null;
    state.phase = 'tribute';
    finishTribute(state);
  }

  // The payer's chosen card leaves their hand at once (it is shown face up to the table).
  function giveTribute(state, gft, card) {
    removeCards(state.hands[gft.from], [card.id]);
    gft.card = card;
  }
  // Once every tribute card is chosen they are handed over together and the returns begin.
  function finishTribute(state) {
    if (!state.tribute.gifts.every(function (g) { return g.card; })) return;
    state.tribute.gifts.forEach(function (gft) {
      state.hands[gft.to].push(gft.card);
      state.hands[gft.to] = sortCards(state.hands[gft.to], state.level);
      log(state, seatName(state, gft.from) + ' gives ' + cardName(gft.card) + ' as tribute to ' + seatName(state, gft.to) + '.');
    });
    state.phase = 'return';
  }

  // The returned card must be 10 or lower (rules.returnTributeMaxRank). The level card outranks
  // an ace, so it never counts as low: at level 7, a 7 may not be returned.
  // If the receiver has no such card, they return their lowest card (competition rule).
  function returnOptions(hand, level, rules) {
    var max = (rules || DEFAULT_RULES).returnTributeMaxRank;
    var low = hand.filter(function (c) { return !isJoker(c) && c.rank <= max && (max >= 14 || c.rank !== level); });
    if (low.length) return low;
    var min = Math.min.apply(null, hand.map(function (c) { return value(c, level); }));
    return hand.filter(function (c) { return value(c, level) === min; });
  }

  // True right after a tribute, before the first card is played: computer players wait a
  // little longer then so everyone can see the tribute and returned cards on the table.
  function tributePause(state) {
    return state.phase === 'play' && !!state.tribute && !state.tribute.anti && !state.trick &&
      state.hands.every(function (h) { return h.length === 27; });
  }

  function beginPlay(state, leader) {
    state.phase = 'play';
    state.turn = leader;
    state.trick = null;
    state.lastAct = [null, null, null, null];
    log(state, seatName(state, leader) + ' leads.');
  }

  function removeCards(hand, ids) {
    ids.forEach(function (id) {
      var i = hand.findIndex(function (c) { return c.id === id; });
      if (i >= 0) hand.splice(i, 1);
    });
  }

  function active(state, s) { return state.hands[s].length > 0; }
  function nextActive(state, s) {
    for (var i = 1; i <= 4; i++) { var n = (s + i) % 4; if (active(state, n)) return n; }
    return null;
  }

  // Legal interpretations of these cards for this seat right now.
  function legalCombos(state, seat, cards) {
    var combos = classify(cards, state.level);
    var cur = state.trick && state.trick.last && state.trick.last.seat !== seat ? state.trick.last.combo : null;
    return combos.filter(function (c) { return beats(c, cur); });
  }

  function mustBeat(state) { return state.trick && state.trick.last ? state.trick.last.combo : null; }

  function applyAction(state, seat, action) {
    if (state.phase === 'tribute') {
      if (action.type !== 'tribute') return err('Waiting for the tribute.');
      var tg = state.tribute.gifts.find(function (g) { return g.from === seat && !g.card; });
      if (!tg) return err('You have no tribute to give.');
      var tc = state.hands[seat].find(function (c) { return c.id === action.card; });
      if (!tc) return err('That card is not in your hand.');
      if (tributeOptions(state.hands[seat], state.level).indexOf(tc) < 0) return err('Give one of your highest cards (never the wild heart).');
      giveTribute(state, tg, tc);
      if (state.phase === 'tribute' && state.tribute.gifts.some(function (g) { return !g.card; })) log(state, seatName(state, seat) + ' has chosen a tribute card.');
      finishTribute(state);
      return ok();
    }
    if (state.phase === 'return') {
      if (action.type !== 'return') return err('Waiting for return tribute.');
      var gift = state.tribute.gifts.find(function (g) { return g.to === seat && !g.returned; });
      if (!gift) return err('You have no card to return.');
      var hand = state.hands[seat];
      var card = hand.find(function (c) { return c.id === action.card; });
      if (!card) return err('That card is not in your hand.');
      if (returnOptions(hand, state.level, state.rules).indexOf(card) < 0) return err('Return a card of ' + rankName(state.rules.returnTributeMaxRank) + ' or lower, not a level card (or your lowest card if you have none).');
      // The chosen card is held face down until every return is in, then all returns are
      // revealed and handed over together (in a double tribute neither return is seen early).
      removeCards(hand, [card.id]);
      gift.returned = card;
      if (state.tribute.gifts.every(function (g) { return g.returned; })) {
        state.tribute.gifts.forEach(function (g) {
          state.hands[g.from].push(g.returned);
          state.hands[g.from] = sortCards(state.hands[g.from], state.level);
          log(state, seatName(state, g.to) + ' returns ' + cardName(g.returned) + ' to ' + seatName(state, g.from) + '.');
        });
        beginPlay(state, state.tribute.leader);
      } else log(state, seatName(state, seat) + ' has chosen a card to return.');
      return ok();
    }
    if (state.phase === 'handOver' && action.type === 'next') { startHand(state); return ok(); }
    if (state.phase !== 'play') return err('Not playing right now.');
    if (state.turn !== seat) return err('Not your turn.');

    var trick = state.trick;
    if (action.type === 'pass') {
      if (!trick || !trick.last || trick.last.seat === seat) return err('You lead, so you cannot pass.');
      state.lastAct[seat] = { type: 'pass' };
      var slot = PASS_SLOT[trick.last.combo.type];
      if (state.seen && slot !== undefined && team(trick.last.seat) !== team(seat))
        state.seen.passed[seat][slot] = Math.min(state.seen.passed[seat][slot], trick.last.combo.rank);
      trick.passes++;
      var others = 0;
      for (var s = 0; s < 4; s++) if (s !== trick.last.seat && active(state, s)) others++;
      if (trick.passes >= others) {
        var winner = trick.last.seat, lead;
        if (active(state, winner)) lead = winner;
        else if (active(state, partner(winner))) lead = partner(winner); // partner takes over the lead
        else lead = nextActive(state, winner);
        log(state, seatName(state, winner) + ' wins the trick.');
        beginPlay(state, lead);
      } else {
        state.turn = nextActive(state, seat);
      }
      return ok();
    }
    if (action.type !== 'play') return err('Unknown action.');
    var hand2 = state.hands[seat];
    var cards = [];
    for (var i = 0; i < action.cards.length; i++) {
      var c = hand2.find(function (x) { return x.id === action.cards[i]; });
      if (!c || cards.indexOf(c) >= 0) return err('Those cards are not in your hand.');
      cards.push(c);
    }
    var legal = legalCombos(state, seat, cards);
    if (!legal.length) {
      return err(classify(cards, state.level).length ? 'That does not beat the current play.' : 'Not a valid combination.');
    }
    var combo = legal[legal.length - 1];
    if (action.combo) {
      var pick = legal.find(function (x) { return x.type === action.combo; });
      if (pick) combo = pick;
    }
    if (!trick || !trick.last || trick.last.seat === seat) {
      state.trick = trick = { leader: seat, last: null, passes: 0 };
      state.lastAct = [null, null, null, null];
    }
    removeCards(hand2, action.cards);
    if (state.seen) cards.forEach(function (c) { state.seen.played[seat][isWild(c, state.level) ? 18 : c.rank]++; });
    trick.last = { seat: seat, combo: combo, cards: sortCards(cards, state.level) };
    trick.passes = 0;
    state.lastAct[seat] = { type: 'play', combo: combo, cards: trick.last.cards };
    log(state, seatName(state, seat) + ' plays ' + comboName(combo) + '.');

    if (hand2.length === 0) {
      state.finished.push(seat);
      log(state, seatName(state, seat) + ' is out (place ' + state.finished.length + ').');
      var f = state.finished;
      var teamDone = f.indexOf(partner(seat)) >= 0;
      if (teamDone || f.length === 3) { endHand(state); return ok(); }
    }
    // next player; if nobody else is active the trick resolves on passes
    var nxt = nextActive(state, seat);
    state.turn = nxt;
    if (nxt === null) endHand(state);
    return ok();
  }

  function endHand(state) {
    var order = state.finished.slice();
    // remaining players fill the last places; RULE GUESS: fewer cards left places higher
    var rest = [0, 1, 2, 3].filter(function (s) { return order.indexOf(s) < 0; });
    rest.sort(function (a, b) { return state.hands[a].length - state.hands[b].length; });
    order = order.concat(rest);
    var first = order[0], W = team(first), L = 1 - W;
    var partnerPlace = order.indexOf(partner(first)); // 1 = second place
    var up = partnerPlace === 1 ? state.rules.doubleWinLevels : partnerPlace === 2 ? 2 : 1;
    var declarer = state.levelTeam, atA = state.levels[declarer] === 14;
    var result = { order: order, winnerTeam: W, up: 0, gameOver: false, note: '', level: state.level };
    var tn = function (t) { return t === 0 ? 'A' : 'B'; };

    if (atA && declarer === W && partnerPlace <= 2) {
      // Passing A: win a hand as declarers at A with the partner 2nd or 3rd.
      result.gameOver = true;
      state.winner = W;
      state.phase = 'gameOver';
      log(state, 'Team ' + tn(W) + ' passes level A and wins the match!');
    } else {
      if (atA) {
        // A failed try at A: declarers lost the hand, or won it with the partner last.
        state.aFailures[declarer]++;
        var max = state.rules.aMaxFailures;
        if (max && state.aFailures[declarer] >= max) {
          state.levels[declarer] = 2;
          state.aFailures[declarer] = 0;
          result.note = 'Team ' + tn(declarer) + ' failed at A ' + max + ' times and drops back to 2.';
        } else {
          result.note = 'Team ' + tn(declarer) + ' failed to pass A (' + state.aFailures[declarer] + (max ? ' of ' + max : '') + ').';
        }
        log(state, result.note);
      }
      var before = state.levels[W];
      state.levels[W] = Math.min(14, before + up);
      result.up = state.levels[W] - before;
      state.levelTeam = W;
      state.level = state.levels[W];
      state.phase = 'handOver';
      log(state, 'Team ' + tn(W) + ' wins the hand, goes up ' + result.up + ' and declares level ' + rankName(state.level) + '.');
    }
    state.result = result;
    state.reveal = [0, 1, 2, 3].map(function (s) { return firstReveal(state, s); });
    state.prev = { order: order };
    state.turn = null;
  }

  // Cards still held when a hand ends: a computer's are laid open, a person chooses ('ask' until then).
  function firstReveal(state, s) { return !state.hands[s].length ? null : state.seats[s].type === 'bot' ? 'shown' : 'ask'; }
  function handEnded(state) { return state.phase === 'handOver' || state.phase === 'gameOver'; }
  // A person shows their remaining cards to the table, or keeps them private. Someone who kept
  // them private may still show them later; cards once shown stay shown.
  function showHand(state, seat, yes) {
    if (!handEnded(state) || !state.hands[seat] || !state.hands[seat].length) return err('There are no cards to show now.');
    if (!state.reveal) state.reveal = [0, 1, 2, 3].map(function (s) { return firstReveal(state, s); });
    if (state.reveal[seat] !== 'shown') state.reveal[seat] = yes ? 'shown' : 'hidden';
    return ok();
  }
  // What everyone may see of the cards left: [{ n, state: 'shown' | 'hidden' | 'ask', cards }], null
  // for a player who went out. The cards themselves are only included once shown.
  function cardsLeft(state) {
    if (!handEnded(state)) return null;
    return state.hands.map(function (h, s) {
      if (!h.length) return null;
      var r = state.reveal ? state.reveal[s] : firstReveal(state, s);
      if (r === 'ask' && state.seats[s].type === 'bot') r = 'hidden'; // left without choosing: stays private
      return { n: h.length, state: r, cards: r === 'shown' ? h.slice() : null };
    });
  }

  function ok() { return { ok: true }; }
  function err(m) { return { ok: false, error: m }; }

  // Who needs to act now (for driving bots and prompting humans).
  function pendingSeats(state) {
    if (state.phase === 'play') return [state.turn];
    if (state.phase === 'tribute')
      return state.tribute.gifts.filter(function (g) { return !g.card; }).map(function (g) { return g.from; });
    if (state.phase === 'return')
      return state.tribute.gifts.filter(function (g) { return !g.returned; }).map(function (g) { return g.to; });
    return [];
  }

  // What a given seat may see. Other hands are reduced to card counts.
  function viewFor(state, seat) {
    return {
      seat: seat,
      seats: state.seats.map(function (s) { return { name: s.name, type: s.type, skill: s.skill, char: s.char || null, connected: s.connected !== false }; }),
      levels: state.levels.slice(),
      aFailures: state.aFailures.slice(),
      rules: state.rules,
      level: state.level,
      levelTeam: state.levelTeam,
      handNo: state.handNo,
      phase: state.phase,
      hand: seat != null && seat >= 0 ? state.hands[seat].slice() : [],
      // like at the table, a count is only revealed once it is 10 or fewer
      counts: state.hands.map(function (h, i) { return i === seat || h.length <= 10 || state.phase !== 'play' ? h.length : null; }),
      turn: state.turn,
      trick: state.trick ? { leader: state.trick.leader, last: state.trick.last } : null,
      lastAct: state.lastAct.slice(),
      finished: state.finished.slice(),
      tribute: state.tribute ? {
        anti: state.tribute.anti,
        payers: state.tribute.payers || [],
        jokerHolders: state.tribute.jokerHolders || [],
        leader: state.tribute.leader,
        // the tribute card and the card returned are both shown face up to the whole table;
        // a return chosen while another is still pending stays hidden (ready: true) from all
        // but the player who chose it, so every return is revealed at the same moment
        gifts: state.tribute.gifts.map(function (g) {
          var shown = g.returned && (state.phase !== 'return' || g.to === seat) ? g.returned : null;
          return { from: g.from, to: g.to, card: g.card, returned: shown, ready: !!g.returned };
        })
      } : null,
      // true until the first card of the hand is played
      fresh: state.phase === 'play' && state.hands.every(function (h) { return h.length === 27; }),
      result: state.result,
      left: cardsLeft(state),
      winner: state.winner,
      log: state.log.slice(-30)
    };
  }

  // Change a computer player's skill level mid-game. `label` is the name shown in the log.
  function setSkill(state, seat, skill, label) {
    var s = state.seats[seat];
    if (!s || s.type !== 'bot' || !skill || s.skill === skill) return false;
    s.skill = skill;
    log(state, seatName(state, seat) + ' now plays at ' + (label || skill) + ' level.');
    return true;
  }

  // Put a different computer character in a seat mid-game: bot = { char, name, skill }.
  function setBot(state, seat, bot) {
    var s = state.seats[seat];
    if (!s || s.type !== 'bot' || !bot || !bot.char || s.char === bot.char) return false;
    var old = seatName(state, seat);
    s.char = bot.char; s.name = bot.name; s.skill = bot.skill;
    log(state, bot.name + ' takes over from ' + old + '.');
    return true;
  }

  // A person takes over a computer's seat mid-game, keeping its cards and its team's level.
  function setHuman(state, seat, name) {
    var s = state.seats[seat];
    if (!s || s.type !== 'bot') return false;
    var old = seatName(state, seat);
    state.seats[seat] = { type: 'human', name: name };
    log(state, name + ' takes over from ' + old + '.');
    return true;
  }

  return {
    setupTribute: setupTribute, // exported for tests
    DEFAULT_RULES: DEFAULT_RULES, SJ: SJ, BJ: BJ, LEVEL_VALUE: LEVEL_VALUE, SUIT_SYMBOL: SUIT_SYMBOL,
    rng: rng, makeDeck: makeDeck, isJoker: isJoker, isWild: isWild, value: value,
    sortCards: sortCards, rankName: rankName, cardName: cardName, comboName: comboName,
    classify: classify, beats: beats, isBomb: isBomb, strength: strength, candidates: candidates,
    groupHand: groupHand, team: team, partner: partner, createGame: createGame, startHand: startHand,
    applyAction: applyAction, legalCombos: legalCombos, mustBeat: mustBeat, returnOptions: returnOptions,
    pendingSeats: pendingSeats, viewFor: viewFor, showHand: showHand, setSkill: setSkill, setBot: setBot, setHuman: setHuman, highestTributeCard: highestTributeCard, tributeOptions: tributeOptions, tributeChoice: tributeChoice, tributePause: tributePause
  };
});
