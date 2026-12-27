// Self-play trainer for the computer players' "brain" (shared/brain.js).
//
//   g++ -O3 -march=native -ffast-math -pthread -o brain tools/train/brain.cpp
//   ./brain train out.bin minutes [start.bin] [lr] [explore]   learn by playing against itself
//   ./brain match a.bin b.bin deals                each deal is played twice, sides swapped
//   ./brain vectors net.bin n                        test positions for tools/train/parity.js
//
// The brain is a small neural network. It scores one possible move at a time: given what a seat
// can know (own cards, cards still unseen, who played and passed on what, card counts, tribute
// cards) and the move, it predicts how the hand will end (+3 +2 +1 -1 -2 -3 levels for our side).
// Learning is plain Monte Carlo: play whole hands with the current brain in all four seats, then
// teach it how each hand really ended. The move rules and features here MUST match
// shared/brain.js line for line; parity.js checks that.
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <cstdint>
#include <cmath>
#include <vector>
#include <thread>
#include <algorithm>
#include <chrono>
#include <string>
using namespace std;
typedef uint8_t u8; typedef uint16_t u16; typedef uint64_t u64;

// ---------- random ----------
struct Rng { u64 s; Rng(u64 x = 1) : s(x * 0x9E3779B97F4A7C15ull + 0x1234567) { for (int i = 0; i < 4; i++) next(); }
  u64 next() { s ^= s << 13; s ^= s >> 7; s ^= s << 17; return s * 0x2545F4914F6CDD1Dull; }
  double u() { return (next() >> 11) * (1.0 / 9007199254740992.0); }
  int below(int n) { return (int)((next() >> 33) % n); } };

// ---------- moves ----------
enum { SINGLE, PAIR, TRIPLE, FULL, STRAIGHT, TUBE, PLATE, BOMB, SF, JOKERBOMB, PASS, RETURN };
const u8 WILD = 255;
struct Act { u8 type, rank, size, wu, n; u8 cards[10]; }; // card code: suit*32 + rank
static inline int tierOf(int t, int size) { return t == JOKERBOMB ? 9 : t == SF ? 3 : t == BOMB ? (size == 4 ? 1 : size == 5 ? 2 : size - 2) : 0; }
static inline int strengthOf(const Act &a) { return tierOf(a.type, a.size) * 100 + a.rank; }
static bool beats(const Act &a, const Act &b) {
  int ta = tierOf(a.type, a.size), tb = tierOf(b.type, b.size);
  if (ta || tb) return ta && strengthOf(a) > strengthOf(b);
  return a.type == b.type && a.size == b.size && a.rank > b.rank;
}
struct Hand { u8 c[4][18]; u8 rc[18]; u8 w, n; }; // jokers are in suit 0 at 16, 17; wilds only in w
static inline int P(int x) { return x == 1 ? 14 : x; }

static void sfImportance(const Hand &h, u8 imp[4][18]) {
  memset(imp, 0, 72);
  for (int s = 0; s < 4; s++) for (int st = 1; st <= 10; st++) {
    int nat = 0;
    for (int i = 0; i < 5; i++) nat += h.c[s][P(st + i)] > 0;
    if (nat + h.w < 5) continue;
    for (int i = 0; i < 5; i++) { int r = P(st + i); if (h.c[s][r] && imp[s][r] < nat) imp[s][r] = nat; }
  }
}
// k natural cards of rank r, the ones least useful for a straight flush first
static int takeNat(const Hand &h, const u8 imp[4][18], int r, int k, u8 *out) {
  int key[8], m = 0;
  if (r >= 16) { int have = min<int>(k, h.c[0][r]); for (int i = 0; i < have; i++) out[i] = r; return have; }
  for (int s = 0; s < 4; s++) { if (h.c[s][r] == 2) key[m++] = s; if (h.c[s][r]) key[m++] = imp[s][r] * 4 + s; }
  sort(key, key + m);
  if (k > m) k = m;
  for (int i = 0; i < k; i++) out[i] = (key[i] & 3) * 32 + r;
  return k;
}

static void candidates(const Hand &h, int L, const Act *cur, vector<Act> &out) {
  out.clear();
  u8 imp[4][18]; sfImportance(h, imp);
  int w = h.w;
  auto val = [&](int r) { return r == L ? 15 : r; };
  auto push = [&](int type, int rank, int wu, const u8 *cards, int nat) {
    Act a; a.type = type; a.rank = rank; a.wu = wu; a.n = a.size = nat + wu;
    if (cur && !beats(a, *cur)) return;
    memset(a.cards, 0, 10);
    for (int i = 0; i < nat; i++) a.cards[i] = cards[i];
    for (int i = 0; i < wu; i++) a.cards[nat + i] = WILD;
    out.push_back(a);
  };
  u8 cs[12];
  for (int r = 2; r <= 14; r++) {
    int k = h.rc[r]; if (!k) continue;
    int v = val(r);
    for (int m = 1; m <= 3; m++) { int nat = min(k, m); if (m - nat <= w) { takeNat(h, imp, r, nat, cs); push(m - 1, v, m - nat, cs, nat); } }
    if (k >= 2 || r == L) for (int m = 4; m <= k + w; m++) { int nat = min(k, m); takeNat(h, imp, r, nat, cs); push(BOMB, v, m - nat, cs, nat); }
  }
  if (w && !h.rc[L]) for (int m = 1; m <= w; m++) push(m - 1, 15, m, cs, 0);
  for (int r = 16; r <= 17; r++) for (int m = 1; m <= h.c[0][r]; m++) { takeNat(h, imp, r, m, cs); push(m - 1, r, 0, cs, m); }
  if (h.c[0][16] == 2 && h.c[0][17] == 2) { cs[0] = cs[1] = 16; cs[2] = cs[3] = 17; push(JOKERBOMB, 100, 0, cs, 4); }
  // full houses: each triple with up to three pairs (lowest first)
  for (int x = 2; x <= 14; x++) {
    int k = h.rc[x]; if (!k || k + w < 3) continue;
    int tn = min(k, 3), tw = 3 - tn, found = 0;
    for (int pass = 0; pass < 2 && found < 3; pass++) for (int v = 2; v <= 15 && found < 3; v++) {
      int y = v == 15 ? L : v; if (v < 15 && v == L) continue;
      if (y == x) continue;
      int ky = h.rc[y]; if (ky < 2 || (pass == 0) != (ky < 4)) continue;
      if (tw && v > val(x)) continue;
      takeNat(h, imp, x, tn, cs); takeNat(h, imp, y, 2, cs + tn); push(FULL, val(x), tw, cs, tn + 2); found++;
    }
    if (!found && w > tw) for (int v = 2; v <= 15; v++) {
      int y = v == 15 ? L : v; if (v < 15 && v == L) continue;
      if (y == x || h.rc[y] != 1 || (tw && v > val(x))) continue;
      takeNat(h, imp, x, tn, cs); takeNat(h, imp, y, 1, cs + tn); push(FULL, val(x), tw + 1, cs, tn + 1); found++; break;
    }
    if (!found && !tw) for (int j = 16; j <= 17; j++) if (h.c[0][j] == 2) { takeNat(h, imp, x, 3, cs); cs[3] = cs[4] = j; push(FULL, val(x), 0, cs, 5); break; }
  }
  static const int spec[3][4] = { { 5, 1, 10, STRAIGHT }, { 3, 2, 12, TUBE }, { 2, 3, 13, PLATE } };
  for (auto &sp : spec) for (int s = 1; s <= sp[2]; s++) {
    if (!h.rc[P(s)] && s < sp[2]) continue;
    int gaps = 0, m = 0;
    for (int i = 0; i < sp[0]; i++) { int r = P(s + i), nat = min<int>(h.rc[r], sp[1]); gaps += sp[1] - nat; if (gaps > w) break; m += takeNat(h, imp, r, nat, cs + m); }
    if (gaps > w) continue;
    if (sp[3] == STRAIGHT) {
      bool same = true; for (int i = 1; i < m; i++) if (cs[i] / 32 != cs[0] / 32) same = false;
      if (same && !gaps) {
        int bi = -1, bs = 0, bk = 999, s0 = cs[0] / 32;
        for (int i = 0; i < m; i++) for (int t = 0; t < 4; t++) { int r = cs[i] & 31; if (t == s0 || !h.c[t][r]) continue; int key = (h.c[t][r] == 2 ? 0 : imp[t][r]) * 4 + t; if (key < bk) { bk = key; bi = i; bs = t; } }
        if (bi < 0) continue;
        cs[bi] = bs * 32 + (cs[bi] & 31);
      }
    }
    push(sp[3], s + sp[0] - 1, gaps, cs, m);
  }
  for (int t = 0; t < 4; t++) for (int s = 1; s <= 10; s++) {
    if (!h.c[t][P(s)] && s < 10) continue;
    int gaps = 0, m = 0;
    for (int i = 0; i < 5; i++) { int r = P(s + i); if (h.c[t][r]) cs[m++] = t * 32 + r; else gaps++; }
    if (gaps <= w) push(SF, s + 4, gaps, cs, m);
  }
}

// ---------- plan: how many more turns a hand needs, in hundredths ----------
static inline int groupWeight(int n, int v) {
  if (n >= 4) return -70 - (n - 4) * 10;
  if (v == 17) return 10; if (v == 16) return 30; if (v == 15) return 45; if (v == 14) return 70;
  if (v == 13) return n == 1 ? 90 : 80;
  return 100;
}
struct Plan { int arr[18], L, best, nodes, jc;
  void rec(int wl, int acc, int tri, int low) {
    nodes++;
    int r = 2; while (r <= 14 && !arr[r]) r++;
    if (r > 14) { int t = acc - min(tri, low) * 100 - wl * 80 + jc; if (t < best) best = t; return; }
    if (acc - min(tri, low + 3) * 100 - wl * 80 - 300 >= best) return;
    int n = arr[r], gw = groupWeight(n, r == L ? 15 : r);
    arr[r] = 0; rec(wl, acc + gw, tri + (n == 3), low + (n == 2 && gw >= 90)); arr[r] = n;
    if (nodes > 300 || n >= 4) return;
    static const int spec[3][2] = { { 5, 1 }, { 3, 2 }, { 2, 3 } };
    for (int s = r == 2 ? 1 : r; s <= r; s++) for (auto &sp : spec) {
      int len = sp[0], mult = sp[1];
      if (s + len - 1 > 14 || (s == 1 && !arr[14])) continue;
      int gaps = 0, taken[5];
      for (int k = 0; k < len; k++) gaps += mult - min(arr[P(s + k)], mult);
      if (gaps > wl || gaps >= len) continue;
      for (int k = 0; k < len; k++) { int p = P(s + k); taken[k] = min(arr[p], mult); arr[p] -= taken[k]; }
      rec(wl - gaps, acc + (s + len - 1 >= 13 ? 70 : 100), tri, low);
      for (int k = 0; k < len; k++) arr[P(s + k)] += taken[k];
    }
  }
};
struct PCache { vector<u64> k; vector<int> v; PCache() : k(1 << 18, ~0ull), v(1 << 18) {} };
static thread_local PCache pcache;
static int planCounts(const u8 *rc, int w, int L) {
  u64 key = L; for (int r = 2; r <= 14; r++) key = key << 4 | rc[r]; key = key << 2 | rc[16]; key = key << 2 | rc[17]; key = key << 2 | w;
  size_t sl = (key * 0x9E3779B97F4A7C15ull) >> 46;
  if (pcache.k[sl] == key) return pcache.v[sl];
  Plan p; for (int r = 0; r < 18; r++) p.arr[r] = rc[r];
  p.L = L; p.best = 1 << 30; p.nodes = 0; p.jc = 0;
  if (rc[16] == 2 && rc[17] == 2) p.jc = -120; else { if (rc[16]) p.jc += 30; if (rc[17]) p.jc += 10; }
  p.rec(w, 0, 0, 0);
  pcache.k[sl] = key; pcache.v[sl] = p.best; return p.best;
}
static int planHand(const Hand &h, int L, int &sfs) {
  int best = planCounts(h.rc, h.w, L); sfs = 0;
  for (int t = 0; t < 4; t++) for (int s = 1; s <= 10; s++) {
    if (!h.c[t][P(s)] && s < 10) continue;
    int gaps = 0; for (int i = 0; i < 5; i++) gaps += !h.c[t][P(s + i)];
    if (gaps > 1 || gaps > h.w) continue;
    if (++sfs > 8) return best;
    u8 rc[18]; memcpy(rc, h.rc, 18);
    for (int i = 0; i < 5; i++) if (h.c[t][P(s + i)]) rc[P(s + i)]--;
    best = min(best, planCounts(rc, h.w - gaps, L) - 90);
  }
  return best;
}

// ---------- the game ----------
struct Known { u8 seat, suit, rank, on; };
struct Game {
  Hand h[4]; int L, declarer; // declarer: team whose level is played
  u8 played[4][18], pw[4]; u8 passed[4][6];
  int turn, lastSeat, passes; Act last; int fin[4], nf; Known kn[4]; int nk; u8 heldRank; // heldRank: a return already chosen, still face down
};
static void removeCard(Game &g, int s, u8 c) {
  Hand &h = g.h[s]; h.n--;
  if (c == WILD) { h.w--; return; }
  h.c[c >> 5][c & 31]--; h.rc[c & 31]--;
  for (int i = 0; i < g.nk; i++) if (g.kn[i].on && g.kn[i].seat == s && g.kn[i].suit == (c >> 5) && g.kn[i].rank == (c & 31) && !h.c[c >> 5][c & 31]) g.kn[i].on = 0;
}
static void addCard(Game &g, int s, u8 c) { Hand &h = g.h[s]; h.n++; if (c == WILD) h.w++; else { h.c[c >> 5][c & 31]++; h.rc[c & 31]++; } }
static int nextActive(const Game &g, int s) { for (int i = 1; i <= 4; i++) if (g.h[(s + i) & 3].n) return (s + i) & 3; return -1; }
static const int passSlot[10] = { 0, 1, 2, 3, 4, 5, 5, -1, -1, -1 };
// returns true when the hand is over
static bool step(Game &g, const Act &a) {
  int s = g.turn;
  if (a.type == PASS) {
    if ((g.lastSeat ^ s) & 1) { int ps = passSlot[g.last.type]; if (ps >= 0 && g.last.rank < g.passed[s][ps]) g.passed[s][ps] = g.last.rank; }
    g.passes++;
    int others = 0; for (int q = 0; q < 4; q++) if (q != g.lastSeat && g.h[q].n) others++;
    if (g.passes >= others) { int win = g.lastSeat; g.turn = g.h[win].n ? win : g.h[win ^ 2].n ? win ^ 2 : nextActive(g, win); g.lastSeat = -1; g.passes = 0; }
    else g.turn = nextActive(g, s);
    return false;
  }
  for (int i = 0; i < a.n; i++) { removeCard(g, s, a.cards[i]); if (a.cards[i] == WILD) g.pw[s]++; else g.played[s][a.cards[i] & 31]++; }
  g.last = a; g.lastSeat = s; g.passes = 0;
  if (!g.h[s].n) {
    g.fin[g.nf++] = s;
    if (!g.h[s ^ 2].n || g.nf == 3) return true;
  }
  g.turn = nextActive(g, s);
  return false;
}
// outcome class for team 0: 0..5 = +3 +2 +1 -1 -2 -3
static int outcome(const Game &g) {
  int f = g.fin[0], up = 1;
  for (int i = 1; i < g.nf; i++) if (g.fin[i] == (f ^ 2)) up = i == 1 ? 3 : 2;
  if (g.nf == 2 && up != 3) up = 1;
  return (f & 1) == 0 ? 3 - up : 2 + up;
}

// ---------- features ----------
enum { U_ = 0, PL_ = 136, CN_ = 340, CT_ = 424, CS_ = 604, CW_ = 615, LV_ = 625, AA_ = 638, FF_ = 640, PI_ = 643, KN_ = 715,
  HA_ = 766, TR_ = 868, SZ_ = 1084, WU_ = 1095, AC_ = 1098, PC_ = 1126, PD_ = 1158, BC_ = 1174, BS_ = 1182, EQ_ = 1184, LE_ = 1187, NF = 1190 };
static inline int slotOf(int r) { return r - 2 - (r >= 16); } // 2..14 -> 0..12, jokers 13, 14; wild 15; level cards again at 16
struct Unseen { int rc[18], c[4][18], w; };
static void unseenOf(const Game &g, int seat, Unseen &u) {
  memset(&u, 0, sizeof u);
  for (int s = 0; s < 4; s++) if (s != seat) { for (int r = 2; r < 18; r++) u.rc[r] += g.h[s].rc[r]; for (int t = 0; t < 4; t++) for (int r = 2; r < 18; r++) u.c[t][r] += g.h[s].c[t][r]; u.w += g.h[s].w; }
  if (g.heldRank) u.rc[g.heldRank]++;
}
static int thermo(u16 *o, int n, int base, const u8 *rc, const int *ri, int w, int L, int cap) {
  auto put = [&](int sl, int k) { if (k > cap) k = cap; for (int i = 0; i < k; i++) o[n++] = base + sl * cap + i; };
  for (int r = 2; r < 18; r++) if (r != 15) put(slotOf(r), rc ? rc[r] : ri[r]);
  put(15, w); put(16, rc ? rc[L] : ri[L]);
  return n;
}
static int stateFeatures(const Game &g, int seat, const Unseen &u, u16 *o) {
  int n = thermo(o, 0, U_, 0, u.rc, u.w, g.L, 8);
  for (int k = 1; k < 4; k++) {
    int s = (seat + k) & 3;
    n = thermo(o, n, PL_ + (k - 1) * 68, g.played[s], 0, g.pw[s], g.L, 4);
    o[n++] = CN_ + (k - 1) * 28 + min<int>(g.h[s].n, 27);
    for (int t = 0; t < 6; t++) { int p = g.passed[s][t]; if (p < 99) { o[n++] = PI_ + ((k - 1) * 6 + t) * 4; if (p <= 12) o[n++] = PI_ + ((k - 1) * 6 + t) * 4 + 1; if (p <= 9) o[n++] = PI_ + ((k - 1) * 6 + t) * 4 + 2; if (p <= 6) o[n++] = PI_ + ((k - 1) * 6 + t) * 4 + 3; } }
    if (g.nf && g.fin[0] == s) o[n++] = FF_ + k - 1;
    for (int i = 0; i < g.nk; i++) if (g.kn[i].on && g.kn[i].seat == s) o[n++] = KN_ + (k - 1) * 17 + slotOf(g.kn[i].rank);
  }
  if (g.lastSeat >= 0) {
    o[n++] = CT_ + g.last.type * 18 + min<int>(g.last.rank, 17); o[n++] = CS_ + min<int>(g.last.size, 10);
    o[n++] = CW_ + (((g.lastSeat - seat) & 3) - 1) * 3 + min(g.passes, 2);
  } else o[n++] = CW_ + 9;
  o[n++] = LV_ + g.L - 2;
  if (g.L == 14) o[n++] = AA_ + ((g.declarer ^ seat) & 1);
  return n;
}
static bool beatable(const Act &a, const Unseen &u, int L) {
  if (a.type >= BOMB) {
    int st = strengthOf(a);
    if (u.rc[16] == 2 && u.rc[17] == 2 && a.type != JOKERBOMB) return true;
    for (int r = 2; r <= 14; r++) { int k = u.rc[r]; if (k < 2 && r != L) continue; int m = min(k + u.w, 10); if (m >= 4 && tierOf(BOMB, m) * 100 + (r == L ? 15 : r) > st) return true; }
    for (int t = 0; t < 4; t++) for (int s = 1; s <= 10; s++) { if (304 + s <= st) continue; int gaps = 0; for (int i = 0; i < 5; i++) gaps += !u.c[t][P(s + i)]; if (gaps <= u.w) return true; }
    return false;
  }
  if (a.type <= FULL) {
    int k = a.type == FULL ? 3 : a.type + 1;
    for (int v = a.rank + 1; v <= (k == 3 ? 15 : 17); v++) {
      if (v < 15 && v == L) continue;
      int have = u.rc[v == 15 ? L : v];
      if (v >= 16 ? have >= k : (have > 0 || v == 15) && have + u.w >= k) return true;
    }
    return false;
  }
  int len = a.type == STRAIGHT ? 5 : a.type == TUBE ? 3 : 2, mult = a.type == STRAIGHT ? 1 : a.type == TUBE ? 2 : 3;
  for (int top = a.rank + 1; top <= 14; top++) { int gaps = 0; for (int k = 0; k < len; k++) gaps += max(0, mult - u.rc[P(top - k)]); if (gaps <= u.w) return true; }
  return false;
}
static inline int bucket(int x, int lo, int step, int n) { int b = (x - lo) / step; if (x < lo) b = 0; return b >= n ? n - 1 : b; }
// Features of a move, without the cards left in hand (those are added separately).
static int moveFeatures(const Game &g, int seat, const Unseen &u, const Act &a, const Hand &after, int basePlan, u16 *o) {
  int n = 0, sfs, pl = planHand(after, g.L, sfs), b = 0;
  o[n++] = TR_ + a.type * 18 + (a.type == PASS ? 0 : min<int>(a.rank, 17));
  o[n++] = SZ_ + a.size; o[n++] = WU_ + a.wu;
  o[n++] = AC_ + after.n; o[n++] = PC_ + bucket(pl, -300, 50, 32); o[n++] = PD_ + bucket(pl - basePlan, -250, 50, 16);
  for (int r = 2; r <= 14; r++) b += after.rc[r] >= 4;
  if (after.rc[16] == 2 && after.rc[17] == 2) b++;
  o[n++] = BC_ + min(b, 5); if (sfs) o[n++] = BC_ + (sfs > 1 ? 7 : 6);
  if (a.type < PASS) {
    if (!beatable(a, u, g.L)) o[n++] = BS_ + (a.type >= BOMB);
    for (int k = 1; k < 4; k++) { int c = g.h[(seat + k) & 3].n; if (c == a.size) o[n++] = EQ_ + k - 1; if (c >= a.size) o[n++] = LE_ + k - 1; }
  }
  return n;
}
static void applyToHand(Hand &h, const Act &a) { for (int i = 0; i < a.n; i++) { h.n--; if (a.cards[i] == WILD) h.w--; else { h.c[a.cards[i] >> 5][a.cards[i] & 31]--; h.rc[a.cards[i] & 31]--; } } }
static int handFeatures(const Hand &h, int L, u16 *o, int n) { return thermo(o, n, HA_, h.rc, 0, h.w, L, 6); }

// ---------- network ----------
const int H1 = 256, H2 = 128, H3 = 64, NO = 6;
struct Net { float w1[NF][H1], b1[H1], w2[H1][H2], b2[H2], w3[H2][H3], b3[H3], w4[H3][NO], b4[NO]; };
const size_t NP = sizeof(Net) / 4;
static inline void layer(const float *x, int n, const float *w, const float *b, float *y, int m) {
  memcpy(y, b, m * 4);
  for (int i = 0; i < n; i++) if (x[i] > 0) { const float *wi = w + i * m; float xi = x[i]; for (int j = 0; j < m; j++) y[j] += xi * wi[j]; }
}
static void forwardFrom(const Net &N, const float *a1, float *p) {
  float a2[H2], a3[H3], o[NO];
  layer(a1, H1, N.w2[0], N.b2, a2, H2); layer(a2, H2, N.w3[0], N.b3, a3, H3); layer(a3, H3, N.w4[0], N.b4, o, NO);
  float m = *max_element(o, o + NO), t = 0; for (int i = 0; i < NO; i++) t += p[i] = expf(o[i] - m); for (int i = 0; i < NO; i++) p[i] /= t;
}
static const float UT[3][NO] = { { 3, 2, 1, -1, -2, -3 }, { 4, 4, 0, -1, -2, -3 }, { 3, 2, 1, 0, -4, -4 } };
struct Sample { u8 n, y; u16 f[240]; };

struct Eval { vector<Act> c; vector<float> q; vector<u16> mf; vector<int> mn; u16 sf[240]; int sn; vector<Hand> after; };
// score every candidate move for the seat to act
static void evaluate(const Net &N, const Game &g, int seat, Eval &e) {
  Unseen u; unseenOf(g, seat, u);
  e.sn = stateFeatures(g, seat, u, e.sf);
  const Hand &h = g.h[seat]; int sfs, bp = planHand(h, g.L, sfs);
  float acc[H1]; memcpy(acc, N.b1, sizeof acc);
  for (int i = 0; i < e.sn; i++) for (int j = 0; j < H1; j++) acc[j] += N.w1[e.sf[i]][j];
  u16 hf[110]; int hn = handFeatures(h, g.L, hf, 0); float acch[H1]; memcpy(acch, acc, sizeof acc);
  for (int i = 0; i < hn; i++) for (int j = 0; j < H1; j++) acch[j] += N.w1[hf[i]][j];
  size_t m = e.c.size(); e.q.resize(m); e.mf.resize(m * 24); e.mn.resize(m); e.after.resize(m);
  const float *ut = UT[g.L == 14 ? 1 + ((g.declarer ^ seat) & 1) : 0];
  for (size_t k = 0; k < m; k++) {
    Hand af = h; applyToHand(af, e.c[k]); e.after[k] = af;
    float a[H1]; memcpy(a, acch, sizeof a);
    u16 *mf = &e.mf[k * 24]; int n = e.mn[k] = moveFeatures(g, seat, u, e.c[k], af, bp, mf);
    for (int i = 0; i < n; i++) for (int j = 0; j < H1; j++) a[j] += N.w1[mf[i]][j];
    auto drop = [&](int sl, int from, int to) { for (int x = min(to, 6); x < min(from, 6); x++) { const float *wx = N.w1[HA_ + sl * 6 + x]; for (int j = 0; j < H1; j++) a[j] -= wx[j]; } };
    for (int r = 2; r < 18; r++) if (h.rc[r] != af.rc[r]) drop(slotOf(r), h.rc[r], af.rc[r]);
    if (h.w != af.w) drop(15, h.w, af.w);
    if (h.rc[g.L] != af.rc[g.L]) drop(16, h.rc[g.L], af.rc[g.L]);
    float p[NO]; forwardFrom(N, a, p);
    float q = 0; for (int i = 0; i < NO; i++) q += p[i] * ut[i];
    e.q[k] = q;
  }
}

// ---------- playing ----------
static void returnMoves(const Game &g, int s, vector<Act> &out) {
  out.clear(); const Hand &h = g.h[s]; u8 imp[4][18]; sfImportance(h, imp);
  auto add = [&](int r) { Act a; memset(&a, 0, sizeof a); a.type = RETURN; a.rank = r == g.L ? 15 : r; a.size = a.n = 1; takeNat(h, imp, r, 1, a.cards); out.push_back(a); };
  for (int r = 2; r <= 10; r++) if (r != g.L && h.rc[r]) add(r); // the level card is high, never a return
  if (out.empty()) { for (int r = 11; r <= 14; r++) if (r != g.L && h.rc[r]) { add(r); return; } add(h.rc[g.L] ? g.L : h.rc[16] ? 16 : 17); }
}
struct Player { const Net *net[2]; double eps, temp; vector<Sample> *rec; vector<int> *owner; Rng *rng; Eval e; };
static const Act &chooseMove(Player &p, const Game &g, int seat) {
  static thread_local Act res;
  if (p.e.c.size() == 1) { res = p.e.c[0]; return res; }
  evaluate(*p.net[seat & 1], g, seat, p.e);
  size_t b = max_element(p.e.q.begin(), p.e.q.end()) - p.e.q.begin();
  if (p.eps > 0) {
    double x = p.rng->u();
    if (x < p.eps) b = p.rng->below(p.e.c.size());
    else if (p.temp > 0) { double t = 0, mx = p.e.q[b]; for (float q : p.e.q) t += exp((q - mx) / p.temp); double y = p.rng->u() * t; for (size_t i = 0; i < p.e.q.size(); i++) { y -= exp((p.e.q[i] - mx) / p.temp); if (y <= 0) { b = i; break; } } }
  }
  if (p.rec) {
    p.rec->emplace_back(); Sample &s = p.rec->back(); memcpy(s.f, p.e.sf, p.e.sn * 2); int n = p.e.sn;
    memcpy(s.f + n, &p.e.mf[b * 24], p.e.mn[b] * 2); n += p.e.mn[b]; n = handFeatures(p.e.after[b], g.L, s.f, n);
    s.n = n; p.owner->push_back(seat & 1);
  }
  res = p.e.c[b]; return res;
}
static bool dealTribute(Game &g, Player &p, Rng &r) { // like setupTribute in the engine; false = nobody owes anything
  int o[4] = { 0, 1, 2, 3 }; for (int i = 3; i > 0; i--) swap(o[i], o[r.below(i + 1)]);
  g.declarer = o[0] & 1;
  bool dbl = ((o[0] ^ o[1]) & 1) == 0;
  int pay[2] = { dbl ? o[2] : o[3], o[3] }, np = dbl ? 2 : 1, bj = 0;
  for (int i = 0; i < np; i++) bj += g.h[pay[i]].rc[17];
  if (bj == 2) { g.turn = o[0]; return true; }
  u8 best[2]; int bv[2];
  for (int i = 0; i < np; i++) {
    const Hand &h = g.h[pay[i]]; int rk = h.rc[17] ? 17 : h.rc[16] ? 16 : h.rc[g.L] ? g.L : 0;
    if (!rk) for (int q = 14; q >= 2; q--) if (h.rc[q]) { rk = q; break; }
    bv[i] = rk == g.L ? 15 : rk;
    vector<int> ss; for (int t = 0; t < 4; t++) if (h.c[t][rk]) ss.push_back(t);
    best[i] = ss[r.below(ss.size())] * 32 + rk;
  }
  if (np == 2) { bool sw = bv[1] > bv[0] || (bv[1] == bv[0] && ((pay[1] - o[0]) & 3) < ((pay[0] - o[0]) & 3)); if (sw) { swap(pay[0], pay[1]); swap(best[0], best[1]); } }
  for (int i = 0; i < np; i++) removeCard(g, pay[i], best[i]);
  for (int i = 0; i < np; i++) { addCard(g, o[i], best[i]); g.kn[g.nk++] = { (u8)o[i], (u8)(best[i] >> 5), (u8)(best[i] & 31), 1 }; }
  u8 ret[2];
  for (int i = 0; i < np; i++) { returnMoves(g, o[i], p.e.c); g.turn = o[i]; Act a = chooseMove(p, g, o[i]); ret[i] = a.cards[0]; removeCard(g, o[i], ret[i]); if (i == 0 && np == 2) g.heldRank = ret[0] & 31; }
  g.heldRank = 0;
  for (int i = 0; i < np; i++) { addCard(g, pay[i], ret[i]); g.kn[g.nk++] = { (u8)pay[i], (u8)(ret[i] >> 5), (u8)(ret[i] & 31), 1 }; }
  g.turn = pay[0];
  return true;
}
static void deal(Game &g, Rng &r) {
  memset(&g, 0, sizeof g); memset(g.passed, 99, sizeof g.passed); g.lastSeat = -1;
  g.L = 2 + r.below(13); if (r.u() < 0.08) g.L = 14;
  u8 d[108]; int n = 0;
  for (int k = 0; k < 2; k++) { for (int s = 0; s < 4; s++) for (int q = 2; q <= 14; q++) d[n++] = s == 1 && q == g.L ? WILD : s * 32 + q; d[n++] = 16; d[n++] = 17; }
  for (int i = 107; i > 0; i--) swap(d[i], d[r.below(i + 1)]);
  for (int i = 0; i < 108; i++) addCard(g, i / 27, d[i]);
}
template <class F> static int playHand(Player &p, Rng &r, F hook) {
  Game g; deal(g, r);
  if (r.u() < 0.15) { g.declarer = r.below(2); g.turn = r.below(4); } else dealTribute(g, p, r);
  for (;;) {
    int s = g.turn;
    candidates(g.h[s], g.L, g.lastSeat >= 0 ? &g.last : 0, p.e.c);
    if (g.lastSeat >= 0) { Act a; memset(&a, 0, sizeof a); a.type = PASS; p.e.c.push_back(a); }
    size_t fi = 0; for (; fi < p.e.c.size(); fi++) if (p.e.c[fi].n == g.h[s].n) break;
    hook(g, s, p.e);
    Act a = fi < p.e.c.size() ? p.e.c[fi] : chooseMove(p, g, s);
    if (step(g, a)) break;
  }
  return outcome(g);
}

// ---------- learning ----------
static float trainBatch(const Net &N, const Sample *const *b, int m, vector<float> &grad) {
  Net &G = *(Net *)grad.data(); float loss = 0;
  for (int k = 0; k < m; k++) {
    const Sample &s = *b[k]; float a1[H1], a2[H2], a3[H3], o[NO];
    memcpy(a1, N.b1, sizeof a1); for (int i = 0; i < s.n; i++) for (int j = 0; j < H1; j++) a1[j] += N.w1[s.f[i]][j];
    layer(a1, H1, N.w2[0], N.b2, a2, H2); layer(a2, H2, N.w3[0], N.b3, a3, H3); layer(a3, H3, N.w4[0], N.b4, o, NO);
    float mx = *max_element(o, o + NO), t = 0, p[NO]; for (int i = 0; i < NO; i++) t += p[i] = expf(o[i] - mx); for (int i = 0; i < NO; i++) p[i] /= t;
    loss -= logf(p[s.y] + 1e-9f); p[s.y] -= 1;
    float g3[H3] = { 0 }, g2[H2] = { 0 }, g1[H1] = { 0 };
    for (int j = 0; j < NO; j++) G.b4[j] += p[j];
    for (int i = 0; i < H3; i++) if (a3[i] > 0) { float x = 0; for (int j = 0; j < NO; j++) { G.w4[i][j] += a3[i] * p[j]; x += N.w4[i][j] * p[j]; } g3[i] = x; }
    for (int j = 0; j < H3; j++) G.b3[j] += g3[j];
    for (int i = 0; i < H2; i++) if (a2[i] > 0) { float x = 0; for (int j = 0; j < H3; j++) { G.w3[i][j] += a2[i] * g3[j]; x += N.w3[i][j] * g3[j]; } g2[i] = x; }
    for (int j = 0; j < H2; j++) G.b2[j] += g2[j];
    for (int i = 0; i < H1; i++) if (a1[i] > 0) { float x = 0; for (int j = 0; j < H2; j++) { G.w2[i][j] += a1[i] * g2[j]; x += N.w2[i][j] * g2[j]; } g1[i] = x; }
    for (int j = 0; j < H1; j++) G.b1[j] += g1[j];
    for (int i = 0; i < s.n; i++) for (int j = 0; j < H1; j++) G.w1[s.f[i]][j] += g1[j];
  }
  return loss;
}
static void initNet(Net &N, Rng &r) {
  float *w = (float *)&N; auto nrm = [&]() { return (float)(sqrt(-2 * log(r.u() + 1e-12)) * cos(6.283185307 * r.u())); };
  memset(w, 0, sizeof N);
  for (int i = 0; i < NF; i++) for (int j = 0; j < H1; j++) N.w1[i][j] = nrm() * 0.12f;
  for (int i = 0; i < H1; i++) for (int j = 0; j < H2; j++) N.w2[i][j] = nrm() * sqrtf(2.f / H1);
  for (int i = 0; i < H2; i++) for (int j = 0; j < H3; j++) N.w3[i][j] = nrm() * sqrtf(2.f / H2);
}
static bool load(Net &N, const char *f) { FILE *p = fopen(f, "rb"); if (!p) { fprintf(stderr, "cannot open %s\n", f); return false; } bool ok = fread(&N, 1, sizeof N, p) == sizeof N; fclose(p); return ok; }
static void save(const Net &N, const char *f) { string t = string(f) + ".tmp"; FILE *p = fopen(t.c_str(), "wb"); fwrite(&N, 1, sizeof N, p); fclose(p); rename(t.c_str(), f); }

static void train(const char *out, double minutes, const char *start, float lr0, double explore) {
  const int T = max(1u, thread::hardware_concurrency()), HANDS = 300, BATCH = 2048;
  Rng r((u64)chrono::steady_clock::now().time_since_epoch().count());
  Net *N = new Net; if (start) { if (!load(*N, start)) exit(1); } else initNet(*N, r);
  vector<float> m(NP), v(NP); vector<vector<float>> gr(T, vector<float>(NP)); long stepNo = 0;
  const int KEEP = 6; vector<vector<Sample>> buf(KEEP * T); long hands = 0; int iter = 0;
  auto t0 = chrono::steady_clock::now(); double el = 0, lastLog = 0, avgLoss = 0; long nl = 0;
  while ((el = chrono::duration<double>(chrono::steady_clock::now() - t0).count()) < minutes * 60) {
    double frac = el / (minutes * 60); float lr = lr0 * (float)(0.05 + 0.95 * 0.5 * (1 + cos(3.14159265 * frac)));
    vector<thread> th; int slot = iter % KEEP;
    for (int t = 0; t < T; t++) { u64 seed = r.next(); th.emplace_back([&, t, seed]() {
      Rng q(seed); vector<Sample> &b = buf[slot * T + t]; b.clear(); vector<int> own; Player p; p.net[0] = p.net[1] = N; p.eps = explore; p.temp = 0.04; p.rec = &b; p.owner = &own; p.rng = &q;
      for (int h = 0; h < HANDS; h++) { size_t from = b.size(); int y = playHand(p, q, [](Game &, int, Eval &) {}); for (size_t i = from; i < b.size(); i++) b[i].y = own[i] == 0 ? y : 5 - y; }
    }); }
    for (auto &x : th) x.join(); th.clear(); hands += HANDS * T; iter++;
    vector<const Sample *> all; size_t fresh = 0;
    for (int t = 0; t < T; t++) { for (auto &s : buf[slot * T + t]) all.push_back(&s); } fresh = all.size();
    if (iter > 1) for (size_t i = 0; i < fresh; i++) { auto &b = buf[r.below(min(iter, KEEP)) * T + r.below(T)]; all.push_back(&b[r.below(b.size())]); }
    for (size_t i = all.size() - 1; i > 0; i--) swap(all[i], all[r.next() % (i + 1)]);
    for (size_t at = 0; at + BATCH <= all.size(); at += BATCH) {
      vector<float> ls(T);
      stepNo++; float c1 = 1 - powf(0.9f, stepNo), c2 = 1 - powf(0.999f, stepNo);
      for (int t = 0; t < T; t++) th.emplace_back([&, t]() { fill(gr[t].begin(), gr[t].end(), 0.f); int q = BATCH / T; ls[t] = trainBatch(*N, &all[at + t * q], q, gr[t]); });
      for (auto &x : th) x.join(); th.clear();
      float *w = (float *)N;
      for (int t = 0; t < T; t++) th.emplace_back([&, t]() { size_t a = NP * t / T, b = NP * (t + 1) / T; for (size_t i = a; i < b; i++) { float g = 0; for (int k = 0; k < T; k++) g += gr[k][i]; g /= BATCH; m[i] = 0.9f * m[i] + 0.1f * g; v[i] = 0.999f * v[i] + 0.001f * g * g; w[i] -= lr * (m[i] / c1 / (sqrtf(v[i] / c2) + 1e-6f) + 1e-4f * w[i]); } });
      for (auto &x : th) x.join(); th.clear();
      for (float l : ls) avgLoss += l; nl += BATCH;
    }
    if (el - lastLog > 30) { printf("%.1f min  hands %ld  loss %.4f  lr %.5f\n", el / 60, hands, avgLoss / nl, lr); fflush(stdout); avgLoss = 0; nl = 0; lastLog = el; save(*N, out); }
  }
  save(*N, out); printf("done: %ld hands\n", hands);
}

int main(int argc, char **argv) {
  string mode = argc > 1 ? argv[1] : "";
  if (mode == "train") train(argv[2], atof(argv[3]), argc > 4 && strcmp(argv[4], "-") ? argv[4] : 0, argc > 5 ? atof(argv[5]) : 1e-3f, argc > 6 ? atof(argv[6]) : 0.02);
  else if (mode == "match") {
    Net *A = new Net, *B = new Net; if (!load(*A, argv[2]) || !load(*B, argv[3])) return 1; int n = atoi(argv[4]);
    const int T = max(1u, thread::hardware_concurrency()); vector<double> s(T), s2(T); vector<thread> th; const float *ut = UT[0];
    for (int t = 0; t < T; t++) th.emplace_back([&, t]() { for (int i = t; i < n; i += T) { double d = 0; for (int side = 0; side < 2; side++) { Rng r(1000 + i); Player p; p.net[side] = A; p.net[1 - side] = B; p.eps = 0; p.rec = 0; p.rng = &r; int y = playHand(p, r, [](Game &, int, Eval &) {}); d += side ? -ut[y] : ut[y]; } d /= 2; s[t] += d; s2[t] += d * d; } });
    for (auto &x : th) x.join(); double a = 0, b = 0; for (int t = 0; t < T; t++) a += s[t], b += s2[t]; a /= n; b = sqrt((b / n - a * a) / n);
    printf("%s vs %s: %+.3f levels per hand (+-%.3f)\n", argv[2], argv[3], a, 2 * b);
  } else if (mode == "vectors") {
    Net *A = new Net; if (!load(*A, argv[2])) return 1; int n = atoi(argv[3]); Rng r(77);
    Player p; p.net[0] = p.net[1] = A; p.eps = 0.2; p.temp = 0.1; p.rec = 0; p.rng = &r;
    while (n > 0) playHand(p, r, [&](Game &g, int s, Eval &e) {
      if (n <= 0 || e.c.size() < 2 || r.u() > 0.15) return; n--;
      Eval x; x.c = e.c; evaluate(*A, g, s, x);
      printf("{\"seat\":%d,\"L\":%d,\"dec\":%d,\"passes\":%d,\"lastSeat\":%d,\"nf\":%d,\"fin\":[%d,%d,%d],", s, g.L, g.declarer, g.passes, g.lastSeat, g.nf, g.fin[0], g.fin[1], g.fin[2]);
      if (g.lastSeat >= 0) printf("\"last\":[%d,%d,%d],", g.last.type, g.last.rank, g.last.size);
      printf("\"hands\":["); for (int q = 0; q < 4; q++) { printf("%s[", q ? "," : ""); bool f = true; for (int t = 0; t < 4; t++) for (int k = 2; k < 18; k++) for (int z = 0; z < g.h[q].c[t][k]; z++) { printf("%s%d", f ? "" : ",", t * 32 + k); f = false; } for (int z = 0; z < g.h[q].w; z++) { printf("%s255", f ? "" : ","); f = false; } printf("]"); }
      printf("],\"played\":["); for (int q = 0; q < 4; q++) { printf("%s[", q ? "," : ""); for (int k = 0; k < 18; k++) printf("%d,", g.played[q][k]); printf("%d]", g.pw[q]); }
      printf("],\"passed\":["); for (int q = 0; q < 4; q++) { printf("%s[", q ? "," : ""); for (int k = 0; k < 6; k++) printf("%s%d", k ? "," : "", g.passed[q][k]); printf("]"); }
      printf("],\"known\":["); bool f = true; for (int i = 0; i < g.nk; i++) if (g.kn[i].on) { printf("%s[%d,%d]", f ? "" : ",", g.kn[i].seat, g.kn[i].rank); f = false; }
      printf("],\"moves\":["); for (size_t i = 0; i < x.c.size(); i++) { const Act &a = x.c[i]; printf("%s[%d,%d,%d,%d,%.4f,[", i ? "," : "", a.type, a.rank, a.size, a.wu, x.q[i]); for (int k = 0; k < a.n; k++) printf("%s%d", k ? "," : "", a.cards[k]); printf("]]"); }
      printf("]}\n");
    });
  } else { fprintf(stderr, "usage: see the top of brain.cpp\n"); return 1; }
}
