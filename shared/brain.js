/*
 * The computer players' trained "brain": a small neural network that learned Guandan by
 * playing millions of hands against itself (trainer: tools/train/brain.cpp, how-to in
 * tools/train/README.md). For any position it scores every legal move by how many levels it
 * expects our side to win or lose on this hand.
 *
 * It only uses what a careful player at that seat could know: its own cards, which cards are
 * still unseen, who has played what and passed on what, card counts and the tribute cards.
 *
 * The move rules and features here must match brain.cpp exactly (tools/train/parity.js checks).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'), require('./brain-weights'));
  else root.GuandanBrain = factory(root.Guandan, root.GuandanBrainWeights);
})(typeof self !== 'undefined' ? self : this, function (G, WEIGHTS) {
  'use strict';

  var SINGLE = 0, FULL = 3, STRAIGHT = 4, TUBE = 5, PLATE = 6, BOMB = 7, SF = 8, JOKERBOMB = 9, PASS = 10, RETURN = 11, WILD = 255;
  var TYPES = ['single', 'pair', 'triple', 'fullhouse', 'straight', 'tube', 'plate', 'bomb', 'sf', 'jokerbomb'];
  var SUIT_NO = { S: 0, H: 1, C: 2, D: 3, J: 0 };
  function P(x) { return x === 1 ? 14 : x; }
  function code(c, level) { return G.isWild(c, level) ? WILD : SUIT_NO[c.suit] * 32 + c.rank; }

  // ---------- positions ----------
  // A hand: c = cards by suit*18+rank, rc = cards by rank, w = wild cards, n = cards in all.
  function newHand() { return { c: new Uint8Array(72), rc: new Uint8Array(18), w: 0, n: 0 }; }
  function copyHand(h) { return { c: h.c.slice(), rc: h.rc.slice(), w: h.w, n: h.n }; }
  function addCard(h, k) { h.n++; if (k === WILD) h.w++; else { h.c[(k >> 5) * 18 + (k & 31)]++; h.rc[k & 31]++; } }
  function dropCard(h, k) { h.n--; if (k === WILD) h.w--; else { h.c[(k >> 5) * 18 + (k & 31)]--; h.rc[k & 31]--; } }

  function tierOf(t, size) { return t === JOKERBOMB ? 9 : t === SF ? 3 : t === BOMB ? (size === 4 ? 1 : size === 5 ? 2 : size - 2) : 0; }
  function strengthOf(a) { return tierOf(a.type, a.size) * 100 + a.rank; }
  function beats(a, b) {
    if (a.type >= BOMB || b.type >= BOMB) return a.type >= BOMB && strengthOf(a) > strengthOf(b);
    return a.type === b.type && a.size === b.size && a.rank > b.rank;
  }

  // Read a game (engine state) as one seat sees it. The other hands are filled in too, but
  // features only ever look at the sum of the unseen cards and at each hand's size.
  function fromState(state, seat) {
    var L = state.level, seen = state.seen, i, s;
    var g = { L: L, declarer: state.levelTeam, h: [], n: [], played: [], passed: [], turn: seat, lastSeat: -1, last: null, passes: 0, fin: state.finished.slice(), known: [], held: 0 };
    for (s = 0; s < 4; s++) {
      var h = newHand();
      state.hands[s].forEach(function (c) { addCard(h, code(c, L)); });
      g.h.push(h);
      g.played.push(seen ? seen.played[s].slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
      g.passed.push(seen ? seen.passed[s].slice() : [99, 99, 99, 99, 99, 99]);
    }
    if (state.trick && state.trick.last && state.trick.last.seat !== seat) {
      var l = state.trick.last;
      g.last = { type: TYPES.indexOf(l.combo.type), rank: l.combo.rank, size: l.combo.size };
      g.lastSeat = l.seat; g.passes = state.trick.passes;
    }
    var tr = state.tribute;
    if (tr && tr.gifts) tr.gifts.forEach(function (gift) {
      if (gift.card) know(gift.card, gift.to);
      if (gift.returned && state.phase !== 'return') know(gift.returned, gift.from);
      else if (gift.returned && gift.to !== seat) g.held = gift.returned.rank; // chosen but still face down
    });
    function know(c, s) { if (!G.isWild(c, L) && state.hands[s].some(function (x) { return x.id === c.id; })) g.known.push({ seat: s, rank: c.rank }); }
    return g;
  }

  // ---------- legal moves ----------
  function sfImportance(h) {
    var imp = new Uint8Array(72);
    for (var s = 0; s < 4; s++) for (var st = 1; st <= 10; st++) {
      var nat = 0, i, x;
      for (i = 0; i < 5; i++) if (h.c[s * 18 + P(st + i)]) nat++;
      if (nat + h.w < 5) continue;
      for (i = 0; i < 5; i++) { x = s * 18 + P(st + i); if (h.c[x] && imp[x] < nat) imp[x] = nat; }
    }
    return imp;
  }
  // k natural cards of a rank, the ones least useful for a straight flush first
  function takeNat(h, imp, r, k) {
    var out = [], i, s;
    if (r >= 16) { for (i = 0; i < k && i < h.rc[r]; i++) out.push(r); return out; }
    for (s = 0; s < 4; s++) { var n = h.c[s * 18 + r]; if (n === 2) out.push(s); if (n) out.push(imp[s * 18 + r] * 4 + s); }
    if (out.length > 1) out.sort(function (a, b) { return a - b; });
    if (out.length > k) out.length = k;
    for (i = 0; i < out.length; i++) out[i] = (out[i] & 3) * 32 + r;
    return out;
  }

  function candidates(h, L, cur) {
    var out = [], imp = sfImportance(h), w = h.w, rc = h.rc, r, m, k, v, nat, i, s, t, x, y;
    function val(q) { return q === L ? 15 : q; }
    function push(type, rank, wu, cards) {
      var a = { type: type, rank: rank, size: cards.length + wu, wu: wu, n: cards.length + wu, cards: cards };
      if (cur && !beats(a, cur)) return;
      for (var z = 0; z < wu; z++) cards.push(WILD);
      out.push(a);
    }
    function nats(q, n) { return takeNat(h, imp, q, n); }
    var group = !cur || cur.type <= 2;
    for (r = 2; r <= 14; r++) {
      k = rc[r]; if (!k) continue;
      v = val(r);
      if (group) for (m = 1; m <= 3; m++) { nat = Math.min(k, m); if (m - nat <= w) push(m - 1, v, m - nat, nats(r, nat)); }
      if (k >= 2 || r === L) for (m = 4; m <= k + w; m++) { nat = Math.min(k, m); push(BOMB, v, m - nat, nats(r, nat)); }
    }
    if (w && !rc[L]) for (m = 1; m <= w; m++) push(m - 1, 15, m, []);
    for (r = 16; r <= 17; r++) for (m = 1; m <= rc[r]; m++) push(m - 1, r, 0, nats(r, m));
    if (rc[16] === 2 && rc[17] === 2) push(JOKERBOMB, 100, 0, [16, 16, 17, 17]);
    // full houses: each triple with up to three pairs (lowest first)
    if (!cur || cur.type === FULL) for (x = 2; x <= 14; x++) {
      k = rc[x]; if (!k || k + w < 3) continue;
      var tn = Math.min(k, 3), tw = 3 - tn, found = 0;
      for (var pass = 0; pass < 2 && found < 3; pass++) for (v = 2; v <= 15 && found < 3; v++) {
        y = v === 15 ? L : v; if (v < 15 && v === L || y === x) continue;
        var ky = rc[y]; if (ky < 2 || (pass === 0) !== (ky < 4)) continue;
        if (tw && v > val(x)) continue;
        push(FULL, val(x), tw, nats(x, tn).concat(nats(y, 2))); found++;
      }
      if (!found && w > tw) for (v = 2; v <= 15; v++) {
        y = v === 15 ? L : v; if (v < 15 && v === L) continue;
        if (y === x || rc[y] !== 1 || (tw && v > val(x))) continue;
        push(FULL, val(x), tw + 1, nats(x, tn).concat(nats(y, 1))); found++; break;
      }
      if (!found && !tw) for (var j = 16; j <= 17; j++) if (rc[j] === 2) { push(FULL, val(x), 0, nats(x, 3).concat([j, j])); break; }
    }
    [[5, 1, 10, STRAIGHT], [3, 2, 12, TUBE], [2, 3, 13, PLATE]].forEach(function (sp) {
      if (cur && cur.type !== sp[3]) return;
      for (s = 1; s <= sp[2]; s++) {
        if (!rc[P(s)] && s < sp[2]) continue;
        var gaps = 0, cs = [];
        for (i = 0; i < sp[0]; i++) gaps += sp[1] - Math.min(rc[P(s + i)], sp[1]);
        if (gaps > w) continue;
        for (i = 0; i < sp[0]; i++) { r = P(s + i); cs = cs.concat(nats(r, Math.min(rc[r], sp[1]))); }
        if (sp[3] === STRAIGHT && !gaps && cs.every(function (q) { return q >> 5 === cs[0] >> 5; })) {
          // all one suit would be a straight flush: swap one card for another suit
          var bi = -1, bs = 0, bk = 999, s0 = cs[0] >> 5;
          for (i = 0; i < cs.length; i++) for (t = 0; t < 4; t++) {
            x = t * 18 + (cs[i] & 31); if (t === s0 || !h.c[x]) continue;
            var key = (h.c[x] === 2 ? 0 : imp[x]) * 4 + t; if (key < bk) { bk = key; bi = i; bs = t; }
          }
          if (bi < 0) continue;
          cs[bi] = bs * 32 + (cs[bi] & 31);
        }
        push(sp[3], s + sp[0] - 1, gaps, cs);
      }
    });
    for (t = 0; t < 4; t++) for (s = 1; s <= 10; s++) {
      if (!h.c[t * 18 + P(s)] && s < 10) continue;
      var g2 = 0, c2 = [];
      for (i = 0; i < 5; i++) { r = P(s + i); if (h.c[t * 18 + r]) c2.push(t * 32 + r); else g2++; }
      if (g2 <= w) push(SF, s + 4, g2, c2);
    }
    return out;
  }
  function passMove() { return { type: PASS, rank: 0, size: 0, wu: 0, n: 0, cards: [] }; }
  // Moves for the seat to act, with "pass" when it may pass.
  function moves(g) {
    var out = candidates(g.h[g.turn], g.L, g.last);
    if (g.last) out.push(passMove());
    return out;
  }
  function returnMoves(g, s) {
    var h = g.h[s], imp = sfImportance(h), out = [], r;
    function add(q) { out.push({ type: RETURN, rank: q === g.L ? 15 : q, size: 1, wu: 0, n: 1, cards: takeNat(h, imp, q, 1) }); }
    for (r = 2; r <= 10; r++) if (r !== g.L && h.rc[r]) add(r); // the level card is high, never a return
    return out;
  }

  // ---------- plan: how many more turns a hand needs, in hundredths ----------
  function groupWeight(n, v) {
    if (n >= 4) return -70 - (n - 4) * 10;
    return v === 17 ? 10 : v === 16 ? 30 : v === 15 ? 45 : v === 14 ? 70 : v === 13 ? (n === 1 ? 90 : 80) : 100;
  }
  var RUNS = [5, 1, 3, 2, 2, 3];
  var pArr = new Int32Array(18), pL = 0, pBest = 0, pNodes = 0, pJc = 0;
  function planRec(wl, acc, tri, low) {
    pNodes++;
    var r = 2, k; while (r <= 14 && !pArr[r]) r++;
    if (r > 14) { var t = acc - Math.min(tri, low) * 100 - wl * 80 + pJc; if (t < pBest) pBest = t; return; }
    if (acc - Math.min(tri, low + 3) * 100 - wl * 80 - 300 >= pBest) return;
    var n = pArr[r], gw = groupWeight(n, r === pL ? 15 : r);
    pArr[r] = 0; planRec(wl, acc + gw, tri + (n === 3 ? 1 : 0), low + (n === 2 && gw >= 90 ? 1 : 0)); pArr[r] = n;
    if (pNodes > 300 || n >= 4) return;
    for (var s = r === 2 ? 1 : r; s <= r; s++) for (var q = 0; q < 6; q += 2) {
      var len = RUNS[q], mult = RUNS[q + 1], gaps = 0, taken = 0;
      if (s + len - 1 > 14 || (s === 1 && !pArr[14])) continue;
      for (k = 0; k < len; k++) gaps += mult - Math.min(pArr[P(s + k)], mult);
      if (gaps > wl || gaps >= len) continue;
      for (k = 0; k < len; k++) { var p = P(s + k), tk = Math.min(pArr[p], mult); taken |= tk << (k * 2); pArr[p] -= tk; }
      planRec(wl - gaps, acc + (s + len - 1 >= 13 ? 70 : 100), tri, low);
      for (k = 0; k < len; k++) pArr[P(s + k)] += taken >> (k * 2) & 3;
    }
  }
  var planCache = new Map();
  function planCounts(rc, w, L) {
    var key = L, r;
    for (r = 2; r <= 14; r++) key = key * 9 + rc[r];
    key = ((key * 3 + rc[16]) * 3 + rc[17]) * 3 + w;
    var hit = planCache.get(key);
    if (hit !== undefined) return hit;
    if (planCache.size > 60000) planCache.clear();
    for (r = 0; r < 18; r++) pArr[r] = rc[r];
    pL = L; pBest = 1 << 30; pNodes = 0;
    pJc = rc[16] === 2 && rc[17] === 2 ? -120 : (rc[16] ? 30 : 0) + (rc[17] ? 10 : 0);
    planRec(w, 0, 0, 0);
    planCache.set(key, pBest);
    return pBest;
  }
  var planSfs = 0; // straight flushes seen by the last planHand call
  function planHand(h, L) {
    var best = planCounts(h.rc, h.w, L), sfs = 0;
    for (var t = 0; t < 4; t++) for (var s = 1; s <= 10; s++) {
      if (!h.c[t * 18 + P(s)] && s < 10) continue;
      var gaps = 0, i;
      for (i = 0; i < 5; i++) if (!h.c[t * 18 + P(s + i)]) gaps++;
      if (gaps > 1 || gaps > h.w) continue;
      if (++sfs > 8) { planSfs = sfs; return best; }
      var rc = h.rc.slice();
      for (i = 0; i < 5; i++) if (h.c[t * 18 + P(s + i)]) rc[P(s + i)]--;
      best = Math.min(best, planCounts(rc, h.w - gaps, L) - 90);
    }
    planSfs = sfs;
    return best;
  }

  // ---------- features (indexes into the first layer; see brain.cpp) ----------
  var PL_ = 136, CN_ = 340, CT_ = 424, CS_ = 604, CW_ = 615, LV_ = 625, AA_ = 638, FF_ = 640, PI_ = 643, KN_ = 715,
    HA_ = 766, TR_ = 868, SZ_ = 1084, WU_ = 1095, AC_ = 1098, PC_ = 1126, PD_ = 1158, BC_ = 1174, BS_ = 1182, EQ_ = 1184, LE_ = 1187, NF = 1190;
  function slotOf(r) { return r >= 16 ? r - 3 : r - 2; }
  function unseenOf(g, seat) {
    var u = { rc: new Uint8Array(18), c: new Uint8Array(72), w: 0 }, i;
    for (var s = 0; s < 4; s++) if (s !== seat) {
      var h = g.h[s];
      for (i = 2; i < 18; i++) u.rc[i] += h.rc[i];
      for (i = 0; i < 72; i++) u.c[i] += h.c[i];
      u.w += h.w;
    }
    if (g.held) u.rc[g.held]++;
    return u;
  }
  function thermo(o, base, rc, w, L, cap) {
    function put(sl, k) { if (k > cap) k = cap; for (var i = 0; i < k; i++) o.push(base + sl * cap + i); }
    for (var r = 2; r < 18; r++) if (r !== 15 && rc[r]) put(slotOf(r), rc[r]);
    put(15, w); put(16, rc[L]);
  }
  function stateFeatures(g, seat, u) {
    var o = [];
    thermo(o, 0, u.rc, u.w, g.L, 8);
    for (var k = 1; k < 4; k++) {
      var s = (seat + k) & 3;
      thermo(o, PL_ + (k - 1) * 68, g.played[s], g.played[s][18], g.L, 4);
      o.push(CN_ + (k - 1) * 28 + Math.min(g.h[s].n, 27));
      for (var t = 0; t < 6; t++) {
        var p = g.passed[s][t], b = PI_ + ((k - 1) * 6 + t) * 4;
        if (p < 99) { o.push(b); if (p <= 12) o.push(b + 1); if (p <= 9) o.push(b + 2); if (p <= 6) o.push(b + 3); }
      }
      if (g.fin.length && g.fin[0] === s) o.push(FF_ + k - 1);
      for (var i = 0; i < g.known.length; i++) if (g.known[i].seat === s) o.push(KN_ + (k - 1) * 17 + slotOf(g.known[i].rank));
    }
    if (g.last) o.push(CT_ + g.last.type * 18 + Math.min(g.last.rank, 17), CS_ + Math.min(g.last.size, 10), CW_ + (((g.lastSeat - seat) & 3) - 1) * 3 + Math.min(g.passes, 2));
    else o.push(CW_ + 9);
    o.push(LV_ + g.L - 2);
    if (g.L === 14) o.push(AA_ + ((g.declarer ^ seat) & 1));
    return o;
  }
  // Could the unseen cards beat this play? (For plain plays: without a bomb.)
  function beatable(a, u, L) {
    var r, s, t, i, gaps, k;
    if (a.type >= BOMB) {
      var st = strengthOf(a);
      if (u.rc[16] === 2 && u.rc[17] === 2 && a.type !== JOKERBOMB) return true;
      for (r = 2; r <= 14; r++) {
        k = u.rc[r]; if (k < 2 && r !== L) continue;
        var m = Math.min(k + u.w, 10);
        if (m >= 4 && tierOf(BOMB, m) * 100 + (r === L ? 15 : r) > st) return true;
      }
      for (t = 0; t < 4; t++) for (s = 1; s <= 10; s++) {
        if (304 + s <= st) continue;
        gaps = 0; for (i = 0; i < 5; i++) if (!u.c[t * 18 + P(s + i)]) gaps++;
        if (gaps <= u.w) return true;
      }
      return false;
    }
    if (a.type <= FULL) {
      k = a.type === FULL ? 3 : a.type + 1;
      for (var v = a.rank + 1; v <= (k === 3 ? 15 : 17); v++) {
        if (v < 15 && v === L) continue;
        var have = u.rc[v === 15 ? L : v];
        if (v >= 16 ? have >= k : (have > 0 || v === 15) && have + u.w >= k) return true;
      }
      return false;
    }
    var len = a.type === STRAIGHT ? 5 : a.type === TUBE ? 3 : 2, mult = a.type === STRAIGHT ? 1 : a.type === TUBE ? 2 : 3;
    for (var top = a.rank + 1; top <= 14; top++) {
      gaps = 0; for (i = 0; i < len; i++) gaps += Math.max(0, mult - u.rc[P(top - i)]);
      if (gaps <= u.w) return true;
    }
    return false;
  }
  function bucket(x, lo, step, n) { return x < lo ? 0 : Math.min(n - 1, Math.floor((x - lo) / step)); }
  function moveFeatures(g, seat, u, a, after, basePlan) {
    var pl = planHand(after, g.L), sfs = planSfs, b = 0, r;
    var o = [TR_ + a.type * 18 + (a.type === PASS ? 0 : Math.min(a.rank, 17)), SZ_ + a.size, WU_ + a.wu, AC_ + after.n, PC_ + bucket(pl, -300, 50, 32), PD_ + bucket(pl - basePlan, -250, 50, 16)];
    for (r = 2; r <= 14; r++) if (after.rc[r] >= 4) b++;
    if (after.rc[16] === 2 && after.rc[17] === 2) b++;
    o.push(BC_ + Math.min(b, 5)); if (sfs) o.push(BC_ + (sfs > 1 ? 7 : 6));
    if (a.type < PASS) {
      if (!beatable(a, u, g.L)) o.push(BS_ + (a.type >= BOMB ? 1 : 0));
      for (var k = 1; k < 4; k++) { var c = g.h[(seat + k) & 3].n; if (c === a.size) o.push(EQ_ + k - 1); if (c >= a.size) o.push(LE_ + k - 1); }
    }
    return o;
  }

  // ---------- network ----------
  // Weights are stored as signed bytes, one scale per row, and unpacked on first use.
  var net = null;
  function unpack() {
    var bin = atob(WEIGHTS.data), bytes = new Uint8Array(bin.length), i, at = 0;
    for (i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    var view = new DataView(bytes.buffer), sizes = WEIGHTS.sizes, layers = [];
    for (var l = 0; l + 1 < sizes.length; l++) {
      var n = sizes[l], m = sizes[l + 1], w = new Float32Array(n * m), b = new Float32Array(m);
      for (i = 0; i < m; i++, at += 4) b[i] = view.getFloat32(at, true);
      for (i = 0; i < n; i++) {
        var sc = view.getFloat32(at, true); at += 4;
        for (var j = 0; j < m; j++, at++) w[i * m + j] = view.getInt8(at) * sc;
      }
      layers.push({ n: n, m: m, w: w, b: b });
    }
    if (sizes[0] !== NF) throw new Error('brain weights do not match');
    return layers;
  }
  function addRow(acc, w, row, m) { for (var j = 0, at = row * m; j < m; j++) acc[j] += w[at + j]; }
  function subRow(acc, w, row, m) { for (var j = 0, at = row * m; j < m; j++) acc[j] -= w[at + j]; }
  function dense(x, L, y) {
    var n = L.n, m = L.m, w = L.w;
    y.set(L.b);
    for (var i = 0; i < n; i++) { var xi = x[i]; if (xi > 0) for (var j = 0, at = i * m; j < m; j++) y[j] += xi * w[at + j]; }
  }
  // what each result is worth: +3 +2 +1 -1 -2 -3 levels; at level A only passing A counts
  var WORTH = [[3, 2, 1, -1, -2, -3], [4, 4, 0, -1, -2, -3], [3, 2, 1, 0, -4, -4]];
  var base, acc, a2, a3, out;

  // Get ready to play (happens on its own at the first move; the online server does it when it starts).
  function warm() {
    var n = unpack();
    base = new Float32Array(n[0].m); acc = new Float32Array(n[0].m); a2 = new Float32Array(n[1].m); a3 = new Float32Array(n[2].m); out = new Float32Array(n[3].m);
    net = n;
  }

  // Expected levels for our side for every move in the list. Pass an array as `wins` to also
  // get each move's chance that our side wins the hand.
  function score(g, seat, list, wins) {
    if (!net) warm();
    var L1 = net[0], w1 = L1.w, m1 = L1.m, i, r, x, h = g.h[seat], u = unseenOf(g, seat), basePlan = planHand(h, g.L);
    var f = stateFeatures(g, seat, u); thermo(f, HA_, h.rc, h.w, g.L, 6);
    base.set(L1.b);
    for (i = 0; i < f.length; i++) addRow(base, w1, f[i], m1);
    var worth = WORTH[g.L === 14 ? 1 + ((g.declarer ^ seat) & 1) : 0];
    function drop(sl, from, to) { for (x = Math.min(to, 6); x < Math.min(from, 6); x++) subRow(acc, w1, HA_ + sl * 6 + x, m1); }
    return list.map(function (a) {
      var after = copyHand(h);
      for (i = 0; i < a.cards.length; i++) dropCard(after, a.cards[i]);
      acc.set(base);
      var mf = moveFeatures(g, seat, u, a, after, basePlan);
      for (i = 0; i < mf.length; i++) addRow(acc, w1, mf[i], m1);
      for (r = 2; r < 18; r++) if (h.rc[r] !== after.rc[r]) drop(slotOf(r), h.rc[r], after.rc[r]);
      if (h.w !== after.w) drop(15, h.w, after.w);
      if (h.rc[g.L] !== after.rc[g.L]) drop(16, h.rc[g.L], after.rc[g.L]);
      dense(acc, net[1], a2); dense(a2, net[2], a3); dense(a3, net[3], out);
      var mx = -Infinity, t = 0, q = 0;
      for (i = 0; i < 6; i++) if (out[i] > mx) mx = out[i];
      for (i = 0; i < 6; i++) { var e = Math.exp(out[i] - mx); t += e; q += e * worth[i]; }
      if (wins) wins.push((Math.exp(out[0] - mx) + Math.exp(out[1] - mx) + Math.exp(out[2] - mx)) / t);
      return q / t;
    });
  }

  // ---------- for the coach ----------
  // Real cards as a move (combo null = a card returned after a tribute).
  function toMove(cards, combo, level) {
    var cs = cards.map(function (c) { return code(c, level); });
    var wu = cs.filter(function (k) { return k === WILD; }).length;
    if (!combo) return { type: RETURN, rank: G.value(cards[0], level), size: 1, wu: 0, n: 1, cards: cs };
    return { type: TYPES.indexOf(combo.type), rank: combo.rank, size: cs.length, wu: wu, n: cs.length, cards: cs };
  }
  // Could the unseen cards beat this move? (For plain plays: without a bomb.)
  function canBeBeaten(state, seat, a) { return a.type < PASS && beatable(a, unseenOf(fromState(state, seat), seat), state.level); }
  // How many more plays these cards need, in hundredths (high cards and bombs count for less).
  function plan(cards, level) { var h = newHand(); cards.forEach(function (c) { addCard(h, code(c, level)); }); return planHand(h, level); }

  // Pick a move for a seat. slip: how freely it settles for a slightly worse move, in levels
  // (0 = always the move it likes best). Returns null when it has no move to offer.
  function choose(state, seat, slip, random) {
    var g = fromState(state, seat), hand = state.hands[seat], i;
    var list = state.phase === 'return' ? returnMoves(g, seat) : moves(g);
    if (!list.length) return null;
    for (i = 0; i < list.length; i++) if (list[i].n === hand.length) return toAction(list[i], hand, state.level); // go out
    if (list.length === 1) return toAction(list[0], hand, state.level);
    var q = score(g, seat, list), top = Math.max.apply(null, q), pick = q.indexOf(top);
    if (slip) {
      var w = q.map(function (v) { return Math.exp((v - top) / slip); }), x = random() * w.reduce(function (a, b) { return a + b; }, 0);
      for (i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) { pick = i; break; } }
    }
    return toAction(list[pick], hand, state.level);
  }

  // Turn a move back into real cards from the hand, as an engine action.
  function toAction(a, hand, level) {
    if (a.type === PASS) return { type: 'pass' };
    var used = {}, ids = a.cards.map(function (k) {
      var c = hand.find(function (x) { return !used[x.id] && code(x, level) === k; });
      used[c.id] = 1; return c.id;
    });
    return a.type === RETURN ? { type: 'return', card: ids[0] } : { type: 'play', cards: ids, combo: TYPES[a.type] };
  }

  return { choose: choose, warm: warm, TYPES: TYPES, PASS: PASS, WILD: WILD, fromState: fromState, moves: moves, returnMoves: returnMoves, score: score, toAction: toAction,
    newHand: newHand, addCard: addCard,
    code: code, toMove: toMove, beatable: canBeBeaten, plan: plan };
});
