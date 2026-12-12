/*
 * Player statistics for online rooms, kept by display name (people only, never computers).
 * Pure functions: the room takes a snapshot before each move, then turns what changed into
 * per-name counters. Counters for a hand are held back until the hand ends, so nobody can
 * read a player's dealt cards (jokers) from their stats while the hand is still being played.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'));
  else root.GuandanStats = factory(root.Guandan);
})(typeof self !== 'undefined' ? self : this, function (G) {
  // Counters that add up. MAX keeps the largest value seen instead.
  var FIELDS = ['games', 'wins', 'hands', 'handsWon', 'doubleWins', 'first', 'second', 'third', 'last', 'levelsUp',
    'bj', 'sj', 'wilds', 'fourJokers', 'bombs', 'sf', 'jokerBombs', 'plays', 'tribPaid', 'tribGot', 'antiTrib', 'aTries', 'aFails', 'aPassed'];
  var MAX = ['bigBomb'];

  // The name key: trimmed, case and spacing ignored. 'Player' and 'You' are the app's defaults,
  // shared by everyone who never typed a name, so they are not tracked.
  function key(name) {
    var k = String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();
    return !k || k === 'player' || k === 'you' ? null : k;
  }

  function snapshot(g) {
    return g ? { handNo: g.handNo, phase: g.phase, levels: g.levels.slice(), levelTeam: g.levelTeam, aFailures: g.aFailures.slice() } : null;
  }

  function add(buf, name, field, n) {
    var k = key(name);
    if (!k || !n) return;
    var e = buf[k] || (buf[k] = { name: String(name).trim(), d: {} });
    if (MAX.indexOf(field) >= 0) e.d[field] = Math.max(e.d[field] || 0, n);
    else e.d[field] = (e.d[field] || 0) + n;
  }

  // What each seat was dealt, before any tribute changed hands.
  function dealt(g, seat) {
    var cards = g.hands[seat].slice(), t = g.tribute;
    if (t && !t.anti) t.gifts.forEach(function (gf) {
      if (!gf.card) return; // still being chosen: the card is in the payer's hand
      if (gf.to === seat) cards = cards.filter(function (c) { return c.id !== gf.card.id; });
      if (gf.from === seat) cards.push(gf.card);
    });
    return cards;
  }

  /*
   * Record what one applied action (or a fresh deal) changed. `names[seat]` is the person in that
   * seat, or null for a computer. `buf` collects counters for the hand in progress.
   * Returns true when a hand just ended: the caller then commits the buffer.
   */
  function track(before, g, seat, action, names, buf) {
    if (!g) return false;
    if (!before || g.handNo !== before.handNo) {
      // a new hand was dealt (and any tribute set up)
      for (var s = 0; s < 4; s++) {
        if (!names[s]) continue;
        var cards = dealt(g, s), bj = 0, sj = 0, wilds = 0;
        cards.forEach(function (c) { if (c.rank === G.BJ) bj++; else if (c.rank === G.SJ) sj++; else if (G.isWild(c, g.level)) wilds++; });
        add(buf, names[s], 'hands', 1);
        add(buf, names[s], 'bj', bj); add(buf, names[s], 'sj', sj); add(buf, names[s], 'wilds', wilds);
        if (bj + sj === 4) add(buf, names[s], 'fourJokers', 1);
        var t = g.tribute;
        if (t && t.anti && t.payers.indexOf(s) >= 0) add(buf, names[s], 'antiTrib', 1);
        if (t && !t.anti) t.gifts.forEach(function (gf) {
          if (gf.from === s) add(buf, names[s], 'tribPaid', 1);
          if (gf.to === s) add(buf, names[s], 'tribGot', 1);
        });
      }
      return false;
    }
    if (action && action.type === 'play' && g.lastAct[seat] && g.lastAct[seat].type === 'play' && names[seat]) {
      var combo = g.lastAct[seat].combo;
      add(buf, names[seat], 'plays', 1);
      if (combo.type === 'jokerbomb') { add(buf, names[seat], 'jokerBombs', 1); add(buf, names[seat], 'bombs', 1); }
      else if (combo.type === 'sf') { add(buf, names[seat], 'sf', 1); add(buf, names[seat], 'bombs', 1); }
      else if (combo.type === 'bomb') { add(buf, names[seat], 'bombs', 1); add(buf, names[seat], 'bigBomb', combo.size); }
    }
    var ended = before.phase === 'play' && (g.phase === 'handOver' || g.phase === 'gameOver');
    if (!ended) return false;
    var r = g.result, W = r.winnerTeam, declarer = before.levelTeam, atA = before.levels[declarer] === 14;
    var double = G.team(r.order[1]) === W;
    r.order.forEach(function (st, place) {
      var n = names[st];
      if (!n) return;
      add(buf, n, ['first', 'second', 'third', 'last'][place], 1);
      if (G.team(st) === W) { add(buf, n, 'handsWon', 1); add(buf, n, 'levelsUp', r.up); if (double) add(buf, n, 'doubleWins', 1); }
      if (atA && G.team(st) === declarer) {
        add(buf, n, 'aTries', 1);
        if (r.gameOver) add(buf, n, 'aPassed', 1); else add(buf, n, 'aFails', 1);
      }
      if (r.gameOver) { add(buf, n, 'games', 1); if (G.team(st) === W) add(buf, n, 'wins', 1); }
    });
    return true;
  }

  // Fold counters into a stored record ({ name, first seen, last seen, counters }).
  function merge(rec, entry, now) {
    rec = rec || { name: entry.name, since: now };
    rec.name = entry.name; // latest spelling wins
    rec.seen = now;
    Object.keys(entry.d).forEach(function (f) {
      if (MAX.indexOf(f) >= 0) rec[f] = Math.max(rec[f] || 0, entry.d[f]);
      else if (FIELDS.indexOf(f) >= 0) rec[f] = (rec[f] || 0) + entry.d[f];
    });
    return rec;
  }

  return { FIELDS: FIELDS, MAX: MAX, key: key, snapshot: snapshot, track: track, merge: merge, dealt: dealt };
});
