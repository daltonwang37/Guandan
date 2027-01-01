/* Guandan client: menu, online lobby and the table. Works in two modes:
   local (engine runs in the page, computer players fill three seats) and
   online (a room on the game server, friends on their own phones). */
(function () {
  'use strict';
  var G = window.Guandan, B = window.GuandanBots, A = window.GuandanAudio, T = window.GuandanBanter, Coach = window.GuandanCoach;
  var C = window.GuandanCharacters, F = window.GuandanFaces, Chat = window.GuandanChat;
  var app = document.getElementById('app');
  var ctrl = null, view = null, room = null;
  var selected = {}, hintIdx = -1, hintList = null, dismissedResult = 0, seenTribute = 0;
  // Level names come from the bots module, so a new level shows up everywhere without changes here.
  function skillLabel(k) { return (B.SKILL_LABELS && B.SKILL_LABELS[k]) || (k ? k.charAt(0).toUpperCase() + k.slice(1) : ''); }
  var bubbles = {}, bubbleTimer = null; // seat -> { text, at, until, person }: table talk by each seat
  var talkLog = []; // recent table talk in this room, oldest first: { seat, name, text, person, at }

  // ---------- table effects ----------
  // Animations use a negative delay worked out from when the event happened, so the table can
  // re-render at any moment without restarting them.
  var fx = { tribSeen: {}, played: {}, linger: null, dealAt: 0, turnAt: 0, stats: null, lingerTimer: null };
  function since(t) { return Date.now() - t; }
  function animDelay(t, extra) { return (-(since(t)) + (extra || 0)) + 'ms'; }
  function actKey(a) { return a ? a.type + ':' + (a.cards ? a.cards.map(function (c) { return c.id; }).join(',') : '') : ''; }
  var BOMB_TYPES = { bomb: 1, sf: 1, jokerbomb: 1 };
  function bombTitle(c) { return c.type === 'jokerbomb' ? 'JOKER BOMB!' : c.type === 'sf' ? 'STRAIGHT FLUSH!' : c.size >= 6 ? 'MEGA BOMB!' : 'BOMB!'; }
  var SHORT = { single: '', pair: 'Pair', triple: 'Triple', fullhouse: 'Full house', straight: 'Straight', tube: 'Three pairs', plate: 'Two triples' };
  function comboChip(c) { return BOMB_TYPES[c.type] ? (c.type === 'bomb' ? '💣 ' + c.size + '-card bomb' : c.type === 'sf' ? '💣 Straight flush' : '💥 Joker bomb') : SHORT[c.type] || ''; }

  function noteEvents(prev, v) {
    var now = Date.now();
    var sameHand = prev && prev.handNo === v.handNo, live = sameHand;
    if (!sameHand) {
      fx.played = {}; fx.linger = null;
      fx.stats = { handNo: v.handNo, bombs: 0, best: null, tricks: [0, 0, 0, 0] };
      var untouched = v.lastAct.every(function (a) { return !a; }) && !v.finished.length;
      if (untouched && v.hand.length) fx.dealAt = now;
      live = untouched; // joined or resumed mid-hand: no fireworks for old plays
      if (!live) fx.stats = null; // and no recap for a hand we did not see from the start
    }
    var newPlay = false;
    for (var s = 0; s < 4; s++) {
      var a = v.lastAct[s];
      if (!a || a.type !== 'play' || (sameHand && actKey(a) === actKey(prev.lastAct[s]))) continue;
      if (!live) continue;
      newPlay = true;
      fx.played[s] = now;
      if (BOMB_TYPES[a.combo.type]) {
        bombFx(a.combo, s, v);
        if (!fx.stats) continue; // a hand resumed part-way has no recap to count for
        fx.stats.bombs++;
        if (!fx.stats.best || G.strength(a.combo) > G.strength(fx.stats.best.combo)) fx.stats.best = { seat: s, combo: a.combo };
      }
    }
    if (newPlay) fx.linger = null;
    // the last pass of a trick clears the table at once: keep it in view for a moment,
    // with the winner marked, so everyone sees who took it
    if (sameHand && prev.phase === 'play' && prev.trick && prev.trick.last && !v.trick) {
      var w = prev.trick.last.seat;
      if (fx.stats) fx.stats.tricks[w]++;
      fx.linger = { seat: w, acts: prev.lastAct.slice(), at: now, until: now + 1500 };
      clearTimeout(fx.lingerTimer);
      fx.lingerTimer = setTimeout(function () { fx.linger = null; if (view) renderGame(); }, 1550);
    }
    if (sameHand && v.finished.length > prev.finished.length && v.phase === 'play') {
      var out = v.finished[v.finished.length - 1];
      setTimeout(function () { if (view && view.handNo === v.handNo) outFx(out, v.finished.length, v); }, app.querySelector('.fxlayer') ? 1100 : 0);
    }
    var myTurn = v.phase === 'play' && v.turn === v.seat && v.hand.length;
    var picking = function (x) {
      return x && x.tribute && (x.phase === 'return' && x.tribute.gifts.some(function (g) { return g.to === x.seat && !g.returned; }) ||
        x.phase === 'tribute' && x.tribute.gifts.some(function (g) { return g.from === x.seat && !g.card; }));
    };
    var returning = picking(v), wasReturning = picking(prev);
    if (myTurn && !(prev && prev.phase === 'play' && prev.turn === v.seat)) { fx.turnAt = now; yourTurnFx(v, false); }
    else if (returning && !wasReturning) yourTurnFx(v, true);
    turnTitle(myTurn || returning);
  }
  // With other people at the table, a turn can come round after a long wait, so make it
  // impossible to miss: a big "Your turn" banner and a short buzz on phones that support it.
  function withPeople(v) {
    return ctrl && ctrl.mode === 'online' && v.seats.some(function (s, i) { return i !== v.seat && s.type === 'human'; });
  }
  function yourTurnFx(v, ret) {
    if (!withPeople(v)) return;
    try { if (A.mode() !== 'off' && navigator.vibrate) navigator.vibrate([70, 50, 70]); } catch (e) { /* not supported */ }
    var show = function () {
      if (!view || view.handNo !== v.handNo) return;
      var layer = h('div', { class: 'fxlayer turnfx', 'aria-hidden': 'true' }, [
        h('div', { class: 'boom' }, [h('b', { text: 'Your turn' }), ret ? h('span', { text: v.phase === 'tribute' ? 'Pick your tribute card' : 'Pick a card to return' }) : null])
      ]);
      app.appendChild(layer);
      setTimeout(function () { layer.remove(); }, 1650);
    };
    // let a bomb or "out" banner finish first
    if (app.querySelector('.fxlayer')) setTimeout(show, 1200); else show();
  }
  // If the page is in the background when your turn comes, say so in the tab title too.
  var baseTitle = document.title || 'Guandan';
  function turnTitle(mine) {
    var t = mine && view && withPeople(view) ? '\u25CF Your turn \u00B7 ' + baseTitle : baseTitle;
    if (document.title !== t) document.title = t;
  }
  function lingerAct(s) { return fx.linger && fx.linger.until > Date.now() ? fx.linger.acts[s] : null; }

  // A short banner when someone plays their last card (the hand-over screen covers the last one).
  function outFx(s, place, v) {
    var mine = G.team(s) === G.team(v.seat);
    var who = s === v.seat ? 'You are' : v.seats[s].name + ' is';
    var medal = ['🥇', '🥈', '🥉'][place - 1] || '';
    var line = place === 1 ? (s === v.seat ? 'Great hand!' : s === G.partner(v.seat) ? 'Now help your partner by getting out next.' : 'Stop the other one from getting out!')
      : place === 2 && mine ? 'Your team is set for a big win.' : '';
    var layer = h('div', { class: 'fxlayer out ' + (mine ? 'good' : 'bad'), 'aria-hidden': 'true' }, [
      h('div', { class: 'boom' }, [h('b', { text: medal + ' ' + who + ' out' }), line ? h('span', { text: line }) : null])
    ]);
    var old = app.querySelector('.fxlayer'); if (old) old.remove();
    app.appendChild(layer);
    setTimeout(function () { layer.remove(); }, 1500);
  }
  function bombFx(combo, s, v) {
    var old = app.querySelector('.fxlayer'); if (old) old.remove();
    var mine = G.team(s) === G.team(v.seat);
    var who = s === v.seat ? 'You' : v.seats[s].name;
    var big = combo.type === 'jokerbomb' || combo.type === 'sf' || combo.size >= 6;
    var layer = h('div', { class: 'fxlayer ' + (mine ? 'good' : 'bad') + (big ? ' huge' : ''), 'aria-hidden': 'true' }, [
      h('div', { class: 'flash' }),
      h('div', { class: 'boom' }, [h('b', { text: bombTitle(combo) }), h('span', { text: who + (s === v.seat ? ' bomb' : ' bombs') + (mine ? '' : ' you') + (combo.type === 'bomb' ? ' with ' + combo.size + ' of a kind' : '') })])
    ]);
    app.appendChild(layer);
    app.classList.remove('shake', 'shake-big'); void app.offsetWidth;
    app.classList.add(big ? 'shake-big' : 'shake');
    setTimeout(function () { layer.remove(); app.classList.remove('shake', 'shake-big'); }, big ? 1900 : 1400);
  }

  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== false && attrs[k] != null) e.setAttribute(k, attrs[k]);
    });
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { return null; } }
  // Online rooms this phone has a seat in. Rooms are kept until their host closes them, so the
  // menu lists them to pick the game up later: [{ code, note, at }], most recent first.
  function myRooms() { try { var l = JSON.parse(store('gd.rooms') || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
  function rememberRoom(code, note) {
    var l = myRooms(), old = l.filter(function (r) { return r.code === code; })[0];
    l = l.filter(function (r) { return r.code !== code; });
    l.unshift({ code: code, note: note || (old && old.note) || '', at: Date.now() });
    store('gd.rooms', JSON.stringify(l.slice(0, 6)));
  }
  function forgetRoom(code) { store('gd.rooms', JSON.stringify(myRooms().filter(function (r) { return r.code !== code; }))); }
  function toast(msg) {
    var old = app.querySelector('.toast'); if (old) old.remove();
    var t = h('div', { class: 'toast', role: 'alert', text: msg });
    app.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }
  // ---------- hand zoom and card colours ----------
  // Pinch your hand with two fingers (or ctrl + scroll, or the 🔍 button) to see the cards bigger; drag to pan.
  var ZMIN = 1, ZMAX = 2.6;
  var zoom = Math.min(ZMAX, Math.max(ZMIN, parseFloat(store('gd.zoom')) || 1));
  var pinch = null, pinchEnded = 0, zoomAnchor = null;
  function fourColor() { return store('gd.twocolor') !== '1'; }
  function clampZ(z) { z = Math.min(ZMAX, Math.max(ZMIN, z)); return z < 1.08 ? 1 : z; }
  // Zoom to z keeping the content under the client point (x, y) where it is now.
  function zoomAt(z, x, y, ox, oy) {
    z = clampZ(z);
    var sc = app.querySelector('.handscroll'), hand = sc && sc.querySelector('.hand');
    if (sc && hand && view) {
      var r = sc.getBoundingClientRect(), z0 = zoom;
      var px = sc.scrollLeft + (ox == null ? x : ox) - r.left, py = sc.scrollTop + (oy == null ? y : oy) - r.top;
      var db = (hand.offsetHeight - py) * z / z0, vy = y - r.top;
      zoomAnchor = { l: px * z / z0 - (x - r.left), b: db + vy - sc.clientHeight };
    }
    zoom = z; store('gd.zoom', z === 1 ? null : z.toFixed(2));
    if (view) renderGame();
  }
  function setZoom(z) {
    var sc = app.querySelector('.handscroll');
    if (!sc) { zoom = clampZ(z); return; }
    var r = sc.getBoundingClientRect();
    zoomAt(z, r.left + r.width / 2, r.bottom - 10);
  }
  function touchesInHand(ts) {
    for (var i = 0; i < ts.length; i++) { var t = ts[i].target; if (!t || !t.closest || !t.closest('.handscroll')) return false; }
    return true;
  }
  function dist(a, b) { return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1; }
  function mid(a, b) { return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }; }
  document.addEventListener('touchstart', function (e) {
    if (e.touches.length !== 2 || pinch || !view || !touchesInHand(e.touches)) return;
    var sc = app.querySelector('.handscroll'), hand = sc && sc.querySelector('.hand');
    if (!hand) return;
    e.preventDefault();
    var r = sc.getBoundingClientRect(), m = mid(e.touches[0], e.touches[1]);
    pinch = { d0: dist(e.touches[0], e.touches[1]), m0: m, m: m, s: 1, hand: hand, sc: sc,
      px: sc.scrollLeft + m.x - r.left, py: sc.scrollTop + m.y - r.top };
    sc.classList.add('pinch-clip');
    hand.classList.add('pinching');
    hand.style.transformOrigin = pinch.px + 'px ' + pinch.py + 'px';
  }, { passive: false });
  document.addEventListener('touchmove', function (e) {
    if (!pinch) return;
    e.preventDefault();
    if (e.touches.length < 2) return;
    pinch.m = mid(e.touches[0], e.touches[1]);
    pinch.s = clampZ(zoom * dist(e.touches[0], e.touches[1]) / pinch.d0) / zoom;
    if (zoom * dist(e.touches[0], e.touches[1]) / pinch.d0 < 1.08) pinch.s = Math.max(1 / zoom, dist(e.touches[0], e.touches[1]) / pinch.d0); // follow the fingers on the way down
    pinch.hand.style.transform = 'translate(' + (pinch.m.x - pinch.m0.x) + 'px,' + (pinch.m.y - pinch.m0.y) + 'px) scale(' + pinch.s + ')';
  }, { passive: false });
  function endPinch(e) {
    if (!pinch || (e && e.touches.length >= 2)) return;
    var p = pinch; pinch = null; pinchEnded = Date.now();
    p.hand.style.transform = ''; p.hand.classList.remove('pinching'); p.sc.classList.remove('pinch-clip');
    zoomAt(zoom * p.s, p.m.x, p.m.y, p.m0.x, p.m0.y);
  }
  document.addEventListener('touchend', endPinch);
  document.addEventListener('touchcancel', endPinch);
  // iPhone Safari: keep a pinch on the hand from zooming the whole page
  document.addEventListener('gesturestart', function (e) { if (e.target && e.target.closest && e.target.closest('.handscroll')) e.preventDefault(); });
  // laptops: trackpad pinch and ctrl + mouse wheel arrive as wheel events with ctrlKey
  document.addEventListener('wheel', function (e) {
    if (!e.ctrlKey || !view || !e.target.closest || !e.target.closest('.handscroll')) return;
    e.preventDefault();
    zoomAt(zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
  }, { passive: false });
  function zoomTip() {
    if (store('gd.zoomtip') || !window.matchMedia || !window.matchMedia('(pointer: coarse)').matches) return;
    store('gd.zoomtip', '1');
    setTimeout(function () { toast('Tip: pinch your cards with two fingers to zoom in.'); }, 900);
  }
  // ---------- computer characters ----------
  function faceEl(charId, size, cls) {
    var c = C.get(charId), e = h('span', { class: 'face' + (cls ? ' ' + cls : ''), 'aria-hidden': 'true' });
    if (c) e.innerHTML = F.svg(c.face, size, c.name); else { e.textContent = '🤖'; e.classList.add('robot'); }
    return e;
  }
  // Strength as a row of 10 pips, with the number for screen readers.
  function meterEl(c) {
    var n = C.strength(c), pips = [];
    for (var i = 1; i <= 10; i++) pips.push(h('i', { class: i <= n ? 'on' + (n >= 8 ? ' hot' : '') : i - 0.5 === n ? 'half' + (n >= 8 ? ' hot' : '') : '' }));
    return h('span', { class: 'meter', role: 'img', 'aria-label': 'Strength ' + n + ' of 10', title: 'Strength ' + n + ' of 10' }, pips);
  }
  // The cast, weakest first. Picking one calls back with its id (or 'open' when allowed).
  function pickCharacter(opts, done) {
    var list = C.CAST.map(function (c) {
      var taken = opts.taken.indexOf(c.id) >= 0, cur = c.id === opts.current;
      return h('button', { class: 'charcard' + (cur ? ' cur' : '') + (taken ? ' taken' : ''), disabled: taken ? '' : null, 'data-char': c.id, onclick: function () { done(c.id); } }, [
        faceEl(c.id, 56),
        h('span', { class: 'info' }, [
          h('span', { class: 'nmrow' }, [h('b', { text: c.name }), h('span', { class: 'title', text: c.title })]),
          meterEl(c),
          h('span', { class: 'bio', text: taken ? 'Already at the table.' : cur ? 'In this seat now.' : c.bio })
        ])
      ]);
    });
    overlay([
      h('h2', { text: opts.heading }),
      h('p', { class: 'note', text: 'Weakest at the top, strongest at the bottom.' }),
      h('div', { class: 'charlist' }, list),
      opts.allowOpen ? h('button', { class: 'btn', text: 'Leave the seat open', onclick: function () { done('open'); } }) : null,
      h('button', { class: 'btn', text: 'Cancel', onclick: function () { closeOverlay(); if (opts.cancel) opts.cancel(); } })
    ], 'pick');
  }

  function teamTag(t, mine) { return h('span', { class: 'tag t' + (t === mine ? 0 : 1), text: t === mine ? 'Your team' : 'Opponents' }); }

  // ---------- online availability ----------
  var serverBase = null; // '' when the page is served by the game server
  function probeServer(cb) {
    if (location.protocol.indexOf('http') !== 0) return cb(false);
    fetch('health').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      serverBase = j && j.guandan ? '' : null; cb(serverBase !== null);
    }).catch(function () { cb(false, true); }); // no answer at all: the phone is offline
  }

  // ---------- menu ----------
  // Solo opponents and partner: seats 1 (right), 2 (partner), 3 (left), remembered between games.
  function soloCast() {
    var ids = (store('gd.chars') || '').split(',');
    var ok = ids.length === 3 && ids.every(function (id) { return C.get(id); }) && ids[0] !== ids[1] && ids[1] !== ids[2] && ids[0] !== ids[2];
    if (!ok) { ids = C.pick(3); store('gd.chars', ids.join(',')); }
    return ids;
  }
  var SOLO_SEATS = [[2, 'Your partner', 'partner'], [1, 'Opponent on your right', 'right'], [3, 'Opponent on your left', 'left']];
  function soloPanelKids(redraw) {
    var ids = soloCast();
    var rows = SOLO_SEATS.map(function (x) {
      var seat = x[0], c = C.get(ids[seat - 1]);
      return h('button', { class: 'castrow', id: 'cast-' + x[2], 'aria-label': x[1] + ': ' + c.name + ', strength ' + C.strength(c) + ' of 10. Tap to change.', onclick: function () {
        pickCharacter({ heading: x[1], current: c.id, taken: ids.filter(function (id) { return id !== c.id; }), cancel: redraw }, function (id) {
          ids[seat - 1] = id; store('gd.chars', ids.join(',')); closeOverlay(); redraw();
        });
      } }, [
        faceEl(c.id, 44),
        h('span', { class: 'info' }, [h('span', { class: 'nmrow' }, [h('b', { text: c.name }), h('span', { class: 'title', text: c.title })]),
          h('span', { class: 'nmrow' }, [h('span', { class: 'tag t' + (seat === 2 ? 0 : 1), text: x[2] }), meterEl(c)])]),
        h('span', { class: 'chev', text: '›' })
      ]);
    });
    // how hard the table looks, from the two opponents
    var opp = (C.strength(C.get(ids[0])) + C.strength(C.get(ids[2]))) / 2, pt = C.strength(C.get(ids[1]));
    var feel = opp <= 3 ? 'A gentle table' : opp <= 5.5 ? 'A fair fight' : opp <= 8 ? 'A tough table' : 'Brace yourself';
    if (opp - pt >= 4) feel += ', and your partner is outmatched';
    else if (pt - opp >= 4) feel += ', but your partner has your back';
    rows.push(h('p', { class: 'castsum', id: 'cast-sum' }, [h('b', { text: feel }), '.']));
    return rows.concat([h('button', { class: 'btn small', id: 'shuffle-cast', text: '🎲 Someone new', onclick: function () {
      store('gd.chars', C.pick(3, ids).join(','));
      redraw();
    } })]);
  }
  function showMenu() {
    stopCtrl();
    var name = store('gd.name') || '';
    var saved = store('gd.local');
    var nameInput = h('input', { type: 'text', id: 'player-name', maxlength: '14', placeholder: 'Your name', value: name, autocomplete: 'off' });
    function getName() { var n = nameInput.value.trim() || 'You'; store('gd.name', n); return n; }
    var castBox = h('div', { class: 'cast' });
    function drawCast() { castBox.replaceChildren.apply(castBox, soloPanelKids(drawCast)); }
    drawCast();
    var online = h('div', { class: 'panel', id: 'online-panel' }, [
      h('h2', { text: 'Play with friends' }),
      h('p', { id: 'online-note', text: 'Checking for the game server…' })
    ]);
    app.replaceChildren(h('div', { class: 'screen menu' }, [
      h('div', { class: 'brand' }, [h('h1', { text: 'Guandan' }), h('span', { class: 'han', text: '掼蛋' })]),
      h('p', { class: 'tagline', text: 'Two decks, two teams, bombs welcome. First team to pass level A wins.' }),
      h('div', { class: 'panel' }, [h('div', { class: 'field' }, [h('label', { for: 'player-name', text: 'Name' }), nameInput])]),
      h('div', { class: 'panel' }, [
        h('h2', { text: 'Play against the computer' }),
        h('p', { text: 'Pick who sits at your table. Tap someone to swap them.' }),
        castBox,
        h('div', { class: 'row' }, [
          saved ? h('button', { class: 'btn', id: 'resume', text: 'Resume game', onclick: function () { startLocal(null, saved); } }) : null,
          h('button', { class: 'btn primary', id: 'start-solo', text: 'New game', onclick: function () {
            var ids = soloCast();
            startLocal([{ type: 'human', name: getName() }].concat(ids.map(C.seat)));
          } })
        ])
      ]),
      online,
      h('button', { class: 'btn', text: 'How to play', onclick: showRules })
    ]));
    probeServer(function fillOnline(ok, offline) {
      var note = document.getElementById('online-note');
      if (!note) return;
      if (offline) {
        // Saved copy of the game, no internet: solo play works, rooms come back with the connection.
        note.textContent = 'You are offline. Playing against the computer works without internet. Online rooms come back when you reconnect.';
        addEventListener('online', function retry() { removeEventListener('online', retry); if (document.getElementById('online-note') === note) probeServer(fillOnline); });
        return;
      }
      if (!ok) { note.textContent = 'Online rooms need the Guandan game server. This page is running without one, so only play against the computer is available here.'; return; }
      note.textContent = 'Create a room and share the code. Empty seats are filled by computer players.';
      var code = h('input', { type: 'text', id: 'room-code', maxlength: '4', placeholder: 'Room code', autocapitalize: 'characters', autocomplete: 'off', value: (new URLSearchParams(location.search).get('room') || '').toUpperCase() });
      online.appendChild(h('button', { class: 'btn primary', id: 'create-room', text: 'Create a room', onclick: function () { startOnline({ t: 'create', name: getName() }); } }));
      online.appendChild(h('div', { class: 'row' }, [code, h('button', { class: 'btn', id: 'join-room', text: 'Join', onclick: function () {
        var c = code.value.trim().toUpperCase(); if (c.length !== 4) return toast('Enter the 4-letter room code.');
        startOnline({ t: 'join', code: c, name: getName() });
      } })]));
      online.appendChild(h('button', { class: 'btn', id: 'stats-menu', text: '📊 Player stats', onclick: showStats }));
      var mine = myRooms();
      if (mine.length) {
        online.appendChild(h('p', { class: 'note', text: 'Your rooms (kept until the host closes them)' }));
        mine.forEach(function (r) {
          online.appendChild(h('button', { class: 'btn', id: 'rejoin-' + r.code, text: 'Back to room ' + r.code + (r.note ? ' · ' + r.note : ''), onclick: function () { startOnline({ t: 'join', code: r.code, name: getName() }); } }));
        });
      }
    });
    var last = store('gd.room');
    if (last && !showMenu.triedRejoin) { showMenu.triedRejoin = true; probeServer(function (ok) { if (ok) startOnline({ t: 'join', code: last, name: getName(), quiet: true }); }); }
  }

  // ---------- player stats (online rooms only, kept by name on the server) ----------
  function statKey(n) { return String(n || '').trim().replace(/\s+/g, ' ').toLowerCase(); }
  function loadStats(cb) {
    fetch('stats', { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { cb(j && Array.isArray(j.players) ? j.players : null); }).catch(function () { cb(null); });
  }
  function pct(a, b) { return b ? Math.round(100 * a / b) + '%' : '–'; }
  function per(a, b) { return b ? (Math.round(10 * a / b) / 10).toFixed(1) : '–'; }
  var STAT_ROWS = [
    ['Games', [
      ['Games finished', function (r) { return r.games || 0; }],
      ['Games won', function (r) { return (r.wins || 0) + ' (' + pct(r.wins || 0, r.games) + ')'; }]]],
    ['Hands', [
      ['Hands played', function (r) { return r.hands || 0; }],
      ['Hands won by your team', function (r) { return (r.handsWon || 0) + ' (' + pct(r.handsWon || 0, r.hands) + ')'; }],
      ['Finished 1st / 2nd / 3rd / 4th', function (r) { return [r.first, r.second, r.third, r.last].map(function (x) { return x || 0; }).join(' / '); }],
      ['Double wins (双上, 1st and 2nd)', function (r) { return r.doubleWins || 0; }],
      ['Levels gained', function (r) { return r.levelsUp || 0; }]]],
    ['Cards dealt', [
      ['Big jokers', function (r) { return r.bj || 0; }],
      ['Small jokers', function (r) { return r.sj || 0; }],
      ['Jokers per hand', function (r) { return per((r.bj || 0) + (r.sj || 0), r.hands); }],
      ['Red level cards (wild)', function (r) { return r.wilds || 0; }],
      ['Dealt all four jokers', function (r) { return r.fourJokers || 0; }]]],
    ['Bombs', [
      ['Bombs played', function (r) { return r.bombs || 0; }],
      ['Bombs per hand', function (r) { return per(r.bombs || 0, r.hands); }],
      ['Straight flushes', function (r) { return r.sf || 0; }],
      ['Joker bombs', function (r) { return r.jokerBombs || 0; }],
      ['Biggest bomb', function (r) { return r.bigBomb ? r.bigBomb + ' cards' : '–'; }]]],
    ['Tribute', [
      ['Tribute paid (贡)', function (r) { return r.tribPaid || 0; }],
      ['Tribute received', function (r) { return r.tribGot || 0; }],
      ['Anti-tribute (抗贡)', function (r) { return r.antiTrib || 0; }]]],
    ['Level A', [
      ['Tries at A', function (r) { return r.aTries || 0; }],
      ['Passed A', function (r) { return r.aPassed || 0; }],
      ['Failed at A', function (r) { return r.aFails || 0; }]]]
  ];
  function statTable(cols) {
    // cols: [{ head, rec }]
    var kids = [];
    STAT_ROWS.forEach(function (sec) {
      kids.push(h('tr', { class: 'sechead' }, [h('th', { text: sec[0] })].concat(cols.map(function (c) { return h('th', { text: c.head }); }))));
      sec[1].forEach(function (row) {
        kids.push(h('tr', null, [h('td', { text: row[0] })].concat(cols.map(function (c) { return h('td', { class: 'num', text: c.rec ? String(row[1](c.rec)) : '–' }); }))));
      });
    });
    return h('table', { class: 'stattable' }, kids);
  }
  var statsBack = null;
  function showPlayerStats(name, players, back) {
    var k = statKey(name), all = (players || []).filter(function (p) { return statKey(p.name) === k; })[0];
    var game = room && room.started && room.stats ? room.stats[k] : null;
    var cols = [];
    if (game) cols.push({ head: 'This game', rec: game });
    cols.push({ head: 'All time', rec: all });
    var none = !all && !game;
    overlay([
      h('h2', { text: '📊 ' + ((all || game || {}).name || name) }),
      none ? h('p', { text: 'No stats for ' + name + ' yet. They start counting once a hand ends in an online room.' }) : statTable(cols),
      all && all.since ? h('p', { class: 'note', text: 'Tracked since ' + new Date(all.since).toLocaleDateString() + (game ? '. All time counts finished hands only.' : '.') }) : null,
      back ? h('button', { class: 'btn', text: 'All players', onclick: back }) : null,
      h('button', { class: 'btn primary', text: view ? 'Back to the table' : 'Close', onclick: closeOverlay })
    ], 'stats');
  }
  function showStatsFor(name) {
    overlay([h('h2', { text: '📊 ' + name }), h('p', { text: 'Loading stats…' })], 'stats');
    loadStats(function (players) { if (app.querySelector('.overlay[data-kind=stats]')) showPlayerStats(name, players || [], null); });
  }
  function showStats() {
    overlay([h('h2', { text: '📊 Player stats' }), h('p', { text: 'Loading stats…' })], 'stats');
    loadStats(function (players) {
      if (!app.querySelector('.overlay[data-kind=stats]')) return;
      if (!players) return overlay([h('h2', { text: '📊 Player stats' }), h('p', { text: 'Could not reach the game server. Try again in a moment.' }), h('button', { class: 'btn primary', text: 'Close', onclick: closeOverlay })], 'stats');
      var me = statKey(store('gd.name'));
      var here = room && room.seats ? room.seats.filter(function (s) { return s.type === 'human'; }).map(function (s) { return statKey(s.name); }) : [];
      players.sort(function (a, b) {
        var ha = here.indexOf(statKey(a.name)) >= 0, hb = here.indexOf(statKey(b.name)) >= 0;
        return (hb - ha) || ((b.hands || 0) - (a.hands || 0)) || String(a.name).localeCompare(b.name);
      });
      var rows = players.map(function (p) {
        var k = statKey(p.name);
        return h('button', { class: 'statrow' + (k === me ? ' me' : '') + (here.indexOf(k) >= 0 ? ' here' : ''), onclick: function () { showPlayerStats(p.name, players, showStats); } }, [
          h('b', { class: 'nm', text: p.name + (k === me ? ' (you)' : '') }),
          h('span', { class: 'sub', text: (p.wins || 0) + '/' + (p.games || 0) + ' games won · ' + (p.hands || 0) + ' hands · 💣 ' + (p.bombs || 0) + ' · 🃏 ' + per((p.bj || 0) + (p.sj || 0), p.hands) + ' jokers a hand' })
        ]);
      });
      overlay([
        h('h2', { text: '📊 Player stats' }),
        h('p', { text: 'People in online rooms, counted by the name they play under. Computers and solo games are not counted.' }),
        rows.length ? h('div', { class: 'statlist' }, rows) : h('p', { class: 'note', text: 'Nobody yet. Stats start once a hand ends in an online room.' }),
        h('p', { class: 'note', text: 'Names are not accounts: anyone who plays as the same name (capitals and spaces ignored) adds to the same stats.' }),
        h('button', { class: 'btn primary', text: view ? 'Back to the table' : 'Close', onclick: closeOverlay })
      ], 'stats');
    });
  }

  function showRules() {
    overlay([
      h('h2', { text: 'How to play' }),
      h('ul', null, [
        'You and the player across from you are partners. Be the first to play all your cards.',
        'Lead any combination. Others must beat it with the same kind, higher, or pass.',
        'Combinations: single, pair, triple, full house, straight of five, three consecutive pairs, two consecutive triples.',
        'Bombs beat everything: four or more of a kind, a straight flush, or all four jokers.',
        'The level card ranks just below the jokers. The heart level card (gold) is wild.',
        'The winning team goes up 1 to 3 levels. Pass level A to win the match.',
        'The loser of a hand gives their best card (not the wild) to the winner, who returns a card of 10 or lower (never a level card, which ranks above an ace). If one team finishes 3rd and 4th, both pay, and the bigger card goes to first place.',
        'Anti-tribute (抗贡): if the player(s) who owe tribute hold both big jokers, no tribute is paid and first place leads.'
      ].map(function (t) { return h('li', { text: t }); })),
      h('button', { class: 'btn primary', text: 'Close', onclick: closeOverlay })
    ]);
  }

  // ---------- controllers ----------
  // ---------- table talk ----------
  // Computer players chatter on their own (shared/banter.js); people in an online room send
  // presets, emoji or a short typed message (shared/chat.js) that everyone at the table sees.
  function chatterOn() { return store('gd.quiet') !== '1'; }
  function talkOn() { return store('gd.nochat') !== '1'; }
  function seatName(s) {
    var seat = (view && view.seats && view.seats[s]) || (room && room.seats && room.seats[s]);
    if (!seat) return 'Seat ' + (s + 1);
    return seat.name || (C.get(seat.char) || {}).name || 'Computer';
  }
  // A computer's line is called just before the view that goes with it arrives, so it does not
  // render itself. A person's message comes on its own, so the caller redraws.
  function showSay(line) {
    if (!line || !line.text || !(line.person ? talkOn() : chatterOn())) return false;
    var now = Date.now();
    bubbles[line.seat] = { text: line.text, at: now, until: now + (line.person ? 5500 : 4200), person: !!line.person };
    talkLog.push({ seat: line.seat, name: seatName(line.seat), text: line.text, person: !!line.person, at: now });
    if (talkLog.length > 30) talkLog.shift();
    pruneBubbles();
    return true;
  }
  // Each bubble goes away on its own clock; redraw when the next one is due to go.
  function pruneBubbles() {
    var now = Date.now(), next = Infinity;
    Object.keys(bubbles).forEach(function (s) { if (bubbles[s].until <= now) delete bubbles[s]; else next = Math.min(next, bubbles[s].until); });
    clearTimeout(bubbleTimer);
    if (next < Infinity) bubbleTimer = setTimeout(function () { pruneBubbles(); redrawTalk(); }, next - now + 60);
  }
  function redrawTalk() {
    if (view && ctrl && (ctrl.mode === 'local' || (room && room.started))) renderGame();
    else if (room && !room.started && ctrl && ctrl.mode === 'online') showLobby();
  }
  function bubbleFor(s) {
    var b = bubbles[s];
    return b && b.until > Date.now() && view && (s !== view.seat || b.person) ? b : null;
  }
  function bubbleEl(b) { return h('div', { class: 'bubble' + (b.person ? ' person' : '') + (Date.now() - b.at < 400 ? ' fresh' : ''), role: 'status', text: b.text }); }
  function chatterQuote() {
    var lines = Object.keys(bubbles).map(Number).filter(bubbleFor).map(function (s) {
      return h('p', { class: 'quote' }, [faceEl(view.seats[s].char, 24), ' ' + (s === view.seat ? 'You' : view.seats[s].name) + ' “' + bubbles[s].text + '”']);
    });
    return lines.length ? h('div', null, lines) : null;
  }
  function talkLines(n) {
    var mine = room && room.you ? room.you.seat : view ? view.seat : -1;
    return talkLog.slice(-n).map(function (l) {
      return h('div', { class: 'talkline' + (l.person ? ' person' : '') }, [h('b', { class: 't' + (l.seat % 2), text: (l.seat === mine ? 'You' : seatName(l.seat)) + ' ' }), l.text]);
    });
  }
  function sendTalk(m) {
    if (!ctrl || !ctrl.talk) return;
    if (!talkOn()) { store('gd.nochat', null); toast('Player chat is back on.'); }
    closeOverlay(); ctrl.talk(m);
  }
  // A computer's answer to a person arrives with a short delay, so it reads like a reply.
  function sayLater(line, ms) {
    var c = ctrl;
    setTimeout(function () { if (ctrl === c && showSay(line)) redrawTalk(); }, ms || 1500);
  }
  // The chat sheet: quick emoji, preset taunts and cheers, and a short message of your own.
  function showTalk() {
    var input = h('input', { type: 'text', id: 'talk-text', maxlength: String(Chat.MAX_LEN), placeholder: 'Type a message…', autocomplete: 'off', enterkeyhint: 'send', 'aria-label': 'Your message' });
    function typed() { var t = Chat.clean(input.value); if (t) sendTalk({ text: t }); }
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); typed(); } });
    var recent = talkLines(5);
    overlay([
      h('h2', { text: 'Say something to the table' }),
      h('p', { class: 'talknote', text: ctrl.mode === 'local' ? 'The computer players hear you, and they may answer back!' : 'Everyone in the room sees it. Keep it friendly!' }),
      recent.length ? h('div', { class: 'talklog', id: 'talk-log' }, recent) : null,
      h('div', { class: 'talkrow' }, [input, h('button', { class: 'btn primary', id: 'talk-send', text: 'Send', onclick: typed })]),
      h('div', { class: 'emojirow' }, Chat.EMOJI.map(function (e, i) {
        return h('button', { class: 'emo', text: e, 'aria-label': 'Send ' + e, onclick: function () { sendTalk({ emoji: i }); } });
      })),
      h('div', { class: 'presets' }, Chat.PRESETS.map(function (p, i) {
        return h('button', { class: 'preset', id: 'talk-preset-' + i, text: p, onclick: function () { sendTalk({ preset: i }); } });
      })),
      h('button', { class: 'btn small', text: 'Close', onclick: closeOverlay })
    ], 'talk');
  }

  function stopCtrl() { clearTimeout(autoTimer); autoTimer = null; autoKey = null; autoNote = false; fx.confettiFor = null; fx.dealAt = 0; A.setMusic(false); bubbles = {}; talkLog = []; clearTimeout(bubbleTimer); if (ctrl && ctrl.stop) ctrl.stop(); ctrl = null; view = null; room = null; selected = {}; groups = []; groupsKey = ''; closeOverlay(); }

  // Computer players wait a little longer after a trick is won or a bomb goes off,
  // so the moment can be seen before the next card lands.
  function localDelay(state) {
    // after a tribute, give everyone time to see the cards face up on the table
    if (state.phase === 'return') return 3200;
    if (state.phase === 'tribute') return 1350;
    if (G.tributePause(state)) return 4200;
    if (!state.trick) return 1350;
    var c = state.trick.last && state.trick.last.combo;
    if (c && BOMB_TYPES[c.type]) return c.type === 'bomb' && c.size < 6 ? 1300 : 1800;
    return 850;
  }
  // Computer players think in a background worker, so the page never freezes while they do:
  // getting the trained brain ready takes a phone a moment, and it would hold up taps and
  // animations. The worker is built from the engine, brain, bot and coach code already in the
  // page. Where a worker can't start, thinking falls back to the page itself.
  var thinker = null, thinkerFailed = false;
  function getThinker() {
    if (thinker || thinkerFailed) return thinker;
    try {
      var src = ['gd-engine', 'gd-brain', 'gd-bots', 'gd-coach'].map(function (id) { var el = document.getElementById(id); if (!el || !el.textContent) throw new Error('no ' + id); return el.textContent; });
      src.push('self.onmessage = function (e) { var d = e.data, a = null; try { a = d.coach ? self.GuandanCoach.advise(d.state, d.seat, d.action) : self.GuandanBots.decide(d.state, d.seat, d.skill); } catch (err) {} self.postMessage({ id: d.id, action: a }); };');
      var url = URL.createObjectURL(new Blob([src.join('\n;\n')], { type: 'text/javascript' }));
      thinker = new Worker(url);
      thinker.onerror = function () { thinkerFailed = true; if (thinker) thinker.terminate(); thinker = null; if (thinkJob) { var j = thinkJob; dropThinking(); j.fallback(); } };
      thinker.onmessage = function (e) { if (coachJobs[e.data.id]) return coachJobs[e.data.id](e.data.action); if (thinkJob && thinkJob.id === e.data.id) { var j = thinkJob; dropThinking(); j.done(e.data.action); } };
    } catch (e) { thinkerFailed = true; thinker = null; }
    return thinker;
  }
  var thinkJob = null, thinkSeq = 0, coachJobs = {};
  // Ask the coach about a position (and a move made in it). done(advice) is called once; advice
  // is null when there was nothing to decide. Works it out on the page if the worker is silent.
  function askCoach(state, seat, action, done) {
    var id = ++thinkSeq, w = getThinker(), timer;
    function finish(a) { if (!coachJobs[id]) return; clearTimeout(timer); delete coachJobs[id]; done(a); }
    function inline() { var a = null; try { a = Coach.advise(state, seat, action); } catch (e) {} finish(a); }
    coachJobs[id] = finish;
    timer = setTimeout(inline, w ? 2500 : 0);
    if (w) try { w.postMessage({ id: id, coach: true, state: state, seat: seat, action: action }); } catch (e) {}
  }
  // Ask for a move; done(action) is called once, unless the job is dropped by a newer one.
  // A phone can pause or drop the worker (for example while the app sits in the background
  // for a long time). If it has not answered in a few seconds, it is replaced and this move is
  // worked out on the page, so a computer player is never left waiting for an answer that won't come.
  var THINK_WATCHDOG_MS = 4000;
  function think(state, seat, skill, done) {
    var id = ++thinkSeq, inline = function () { done(B.decide(state, seat, skill)); };
    var w = getThinker();
    if (!w) { dropThinking(); return inline(); }
    dropThinking();
    var job = thinkJob = { id: id, done: done, fallback: inline };
    job.watch = setTimeout(function () {
      if (thinkJob !== job) return;
      thinkJob = null;
      if (thinker === w) { try { w.terminate(); } catch (e) {} thinker = null; }
      inline();
    }, THINK_WATCHDOG_MS);
    try { w.postMessage({ id: id, state: state, seat: seat, skill: skill }); } catch (e) { dropThinking(); inline(); }
  }
  function dropThinking() { if (thinkJob) clearTimeout(thinkJob.watch); thinkJob = null; }

  function startLocal(seats, savedJson) {
    stopCtrl();
    var state, timer = null, talkTimes = [];
    if (savedJson) { try { state = JSON.parse(savedJson); } catch (e) { state = null; } }
    var hello = null;
    if (!state) { state = G.createGame({ seats: seats }); G.startHand(state); state.banter = {}; hello = T.greet(state, state.banter); }
    dismissedResult = 0; coachLast = null; coachLog = [];
    function apply(s, a) {
      var before = T.snapshot(state), r = G.applyAction(state, s, a || { type: 'pass' });
      if (r.ok) showSay(T.react(before, state, s, a, state.banter || (state.banter = {})));
      return r;
    }
    function emit() {
      store('gd.local', state.phase === 'gameOver' ? null : JSON.stringify(state));
      onView(G.viewFor(state, 0));
      if (timer) clearTimeout(timer.t); timer = null; dropThinking();
      var bots = G.pendingSeats(state).filter(function (s) { return state.seats[s].type === 'bot'; });
      if (!bots.length) return;
      // The computer starts thinking right away (in the background) and plays once the pause
      // is over, so the thinking time comes out of the pause instead of adding to it.
      var s = bots[0], ready = null, waited = false, gen = timer = {};
      function go() {
        if (timer !== gen) return;
        timer = null;
        var r = apply(s, ready.a);
        if (!r.ok) apply(s, { type: 'pass' });
        emit();
      }
      think(state, s, C.skillFor(state.seats[s].char, state.seats[s].skill), function (a) {
        if (timer !== gen) return;
        ready = { a: a };
        if (waited) go();
      });
      gen.t = setTimeout(function () { if (timer !== gen) return; waited = true; if (ready) go(); }, Math.max(250, localDelay(state)));
    }
    ctrl = {
      mode: 'local',
      // you talk to the computer players; one of them may answer back
      talk: function (m) {
        var text = Chat.line(m);
        if (!text) return;
        if (!Chat.allow(talkTimes, Date.now())) return toast('Easy there! Wait a moment before the next message.');
        if (showSay({ seat: 0, text: text, person: true })) redrawTalk();
        var reply = T.answer(state, 0, text, state.banter || (state.banter = {}));
        if (reply) sayLater(reply, 1500);
      },
      act: function (a) {
        var before = coachOn() && /^(play|pass|return)$/.test(a.type) ? JSON.parse(JSON.stringify(state)) : null;
        var r = apply(0, a);
        if (!r.ok) { toast(r.error); return false; }
        coachLast = null;
        if (before) askCoach(before, 0, a, noteMove);
        emit();
        return true;
      },
      coach: function (done) { askCoach(state, 0, null, done); },
      canSetSkill: function () { return true; },
      setChar: function (seat, id) {
        if (!G.setBot(state, seat, C.seat(id))) return;
        // the next solo game starts with the same people
        var ids = soloCast(); ids[seat - 1] = id;
        if (ids.filter(function (x) { return x === id; }).length === 1) store('gd.chars', ids.join(','));
        emit();
      },
      stop: function () { if (timer) clearTimeout(timer.t); timer = null; dropThinking(); },
      // back from the background: start the computer's move afresh in case it was lost meanwhile
      resume: function () { if (timer) emit(); },
      leave: function () { showMenu(); },
      restart: function () { store('gd.local', null); startLocal(state.seats); }
    };
    showSay(hello);
    emit();
  }

  function startOnline(first) {
    stopCtrl();
    var token = store('gd.token');
    if (!token) { token = Math.random().toString(36).slice(2) + Date.now().toString(36); store('gd.token', token); }
    var ws, closed = false, retries = 0, quiet = first.quiet;
    // A phone that changes network can be left with a connection that looks open but is dead: taps go
    // nowhere and no moves arrive. So a quiet connection is pinged (the server answers 'pong' without
    // waking the room), and one that does not answer is replaced. The table itself is on the server.
    var heardAt = Date.now(), askedAt = 0, QUIET_MS = 15000, ANSWER_MS = 5000;
    function probe() { if (!askedAt) { askedAt = Date.now(); if (ws && ws.readyState === 1) ws.send('ping'); } }
    function rejoin() {
      var old = ws;
      askedAt = 0; heardAt = Date.now();
      connect({ t: 'join', code: room.code, name: store('gd.name') || 'You' });
      try { old.close(); } catch (e) {}
    }
    var beat = setInterval(function () {
      if (closed || document.hidden || !room || !ws || ws.readyState > 1) return; // closed sockets: see onclose
      if (askedAt) { if (Date.now() - askedAt > ANSWER_MS) rejoin(); }
      else if (ws.readyState === 0 || Date.now() - heardAt > QUIET_MS) probe();
    }, 1000);
    function connect(msg) {
      if (msg.t === 'create' && !msg.code) {
        // ask the server for a free room code first; the code decides which room we connect to
        fetch('new').then(function (r) { return r.json(); }).then(function (j) {
          if (!j.code) throw new Error('no code');
          msg.code = j.code; if (!closed) connect(msg);
        }).catch(function () { showMenu(); toast('Could not create a room. Try again.'); });
        return;
      }
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + location.pathname.replace(/[^/]*$/, '') + 'ws?room=' + encodeURIComponent(msg.code));
      var sock = ws;
      autoKey = null; // an automatic pass may have been lost with the old connection: allow it again
      ws.onopen = function () { if (sock !== ws) return; retries = 0; askedAt = 0; send(msg); };
      ws.onmessage = function (ev) {
        if (sock !== ws) return; // an older socket, already replaced
        heardAt = Date.now(); askedAt = 0;
        if (ev.data === 'pong') return;
        var m = JSON.parse(ev.data);
        if (m.t === 'room') { room = m.room; store('gd.room', room.code); rememberRoom(room.code, room.started ? '' : 'in the lobby'); if (!room.started) showLobby(); else if (room.you.seat < 0) showTakeover(); }
        else if (m.t === 'view') {
          if (room) rememberRoom(room.code, 'you ' + G.rankName(m.view.levels[G.team(m.view.seat)]) + ', them ' + G.rankName(m.view.levels[1 - G.team(m.view.seat)]));
          onView(m.view);
        }
        else if (m.t === 'say') { if (m.delay) sayLater(m, m.delay); else if (showSay(m) && m.person) redrawTalk(); }
        else if (m.t === 'note') { toast(m.msg); }
        else if (m.t === 'error') {
          if (m.fatal) {
            store('gd.room', null); forgetRoom(first.code || (room && room.code)); closed = true; ws.close();
            showMenu(); if (!quiet || m.closed) toast(m.msg);
          }
          else toast(m.msg);
        }
        quiet = false;
      };
      ws.onclose = function () {
        if (closed || sock !== ws) return; // an older socket, already replaced
        if (document.hidden) return; // in the background: rejoin when the page comes back (see resume)
        if (retries++ < 8 && room) setTimeout(function () { if (!closed && sock === ws) rejoin(); }, 600 * retries);
        else { showMenu(); toast('Lost the connection to the game server.'); }
      };
    }
    function send(m) { m.token = token; if (ws.readyState === 1) ws.send(JSON.stringify(m)); }
    ctrl = {
      mode: 'online', send: send,
      talk: function (m) { m.t = 'chat'; send(m); },
      act: function (a) { send({ t: 'act', action: a }); probe(); return true; },
      canSetSkill: function () { return !!(room && room.you && room.you.isHost); },
      setChar: function (seat, id) { send({ t: 'setChar', seat: seat, char: id }); },
      stop: function () { closed = true; clearInterval(beat); try { ws.close(); } catch (e) {} },
      // back from the background: phones often drop the socket, so rejoin straight away
      resume: function () {
        if (closed || !room) return;
        askedAt = 0;
        if (ws && ws.readyState <= 1) return probe(); // it may only look open
        retries = 0; rejoin();
      },
      // step away: the seat stays yours and the table waits; come back from the menu any time
      leave: function () { store('gd.room', null); showMenu(); },
      // hand the seat to a computer for good
      giveUp: function () { send({ t: 'leave' }); store('gd.room', null); if (room) forgetRoom(room.code); setTimeout(showMenu, 50); },
      closeRoom: function () { send({ t: 'close' }); },
      restart: function () { send({ t: 'restart' }); }
    };
    delete first.quiet;
    connect(first);
  }

  // ---------- lobby ----------
  // Seats are shown as the two teams: partners are the two seats in the same column. Before the
  // first deal anyone can move to an open or computer seat, or ask another person to swap.
  function showLobby() {
    var me = room.you;
    var taken = room.seats.map(function (s) { return s.type === 'bot' && s.char; }).filter(Boolean);
    function tile(i) {
      var s = room.seats[i], c = s.type === 'bot' ? C.get(s.char) : null, mine = i === me.seat;
      var partner = me.seat >= 0 && !mine && s.type !== 'open' && i % 2 === me.seat % 2;
      var pic = c ? faceEl(c.id, 44) : h('span', { class: 'seatpic' + (s.type === 'open' ? ' empty' : ' t' + (i % 2)), text: s.type === 'human' ? (s.name || '?').charAt(0).toUpperCase() : s.type === 'open' ? '+' : '🤖' });
      var name = s.type === 'human' ? s.name : c ? c.name : s.type === 'bot' ? 'Computer' : 'Open seat';
      var sub = mine ? 'You' : partner ? 'Your partner' : '';
      if (s.type === 'human' && !s.connected) sub = (sub ? sub + ' · ' : '') + 'offline';
      if (!sub) sub = c ? c.title : s.type === 'bot' ? skillLabel(s.skill) : s.type === 'open' ? 'Empty' : 'Opponent';
      var controls = [];
      if (s.type !== 'human' && me.seat >= 0) controls.push(h('button', { class: 'btn small primary', id: 'sit-' + i, text: 'Sit here', 'aria-label': 'Sit in seat ' + (i + 1), onclick: function () { ctrl.send({ t: 'sit', seat: i }); } }));
      if (s.type === 'human' && !mine && me.seat >= 0) {
        var asked = me.asked === i;
        controls.push(h('button', { class: 'btn small', id: 'swap-' + i, text: asked ? 'Asked · cancel' : 'Ask to swap', 'aria-label': (asked ? 'Cancel asking ' : 'Ask ') + s.name + ' to swap seats', onclick: function () {
          ctrl.send(asked ? { t: 'swapAsk', seat: i, cancel: true } : { t: 'swapAsk', seat: i });
          if (!asked) toast('Asked ' + s.name + ' to swap seats with you.');
        } }));
      }
      if (s.type === 'human') controls.push(h('button', { class: 'btn small', id: 'stats-' + i, text: '📊 Stats', 'aria-label': 'Stats for ' + s.name, onclick: function () { showStatsFor(s.name); } }));
      if (s.type !== 'human' && me.isHost) controls.push(h('button', { class: 'btn small', id: 'seat-pick-' + i, text: c ? 'Change' : 'Add computer', 'aria-label': (c ? 'Change' : 'Add') + ' computer player in seat ' + (i + 1), onclick: function () {
        pickCharacter({ heading: 'Seat ' + (i + 1) + ' · ' + (i % 2 === 0 ? 'Team A' : 'Team B'), current: c && c.id, taken: taken.filter(function (id) { return !c || id !== c.id; }), allowOpen: s.type === 'bot' }, function (id) {
          closeOverlay();
          ctrl.send(id === 'open' ? { t: 'setSeat', seat: i, kind: 'open' } : { t: 'setSeat', seat: i, kind: 'bot', char: id });
        });
      } }));
      return h('div', { class: 'seattile' + (mine ? ' mine' : '') + (s.type === 'open' ? ' open' : ''), 'data-seat': i }, [
        h('span', { class: 'seatno', text: 'Seat ' + (i + 1) }),
        pic,
        h('b', { class: 'nm', text: name }),
        h('span', { class: 'sub', text: sub }),
        c ? meterEl(c) : null,
        controls.length ? h('span', { class: 'ctl' }, controls) : null
      ]);
    }
    var cols = [0, 1].map(function (t) {
      var ours = me.seat >= 0 && me.seat % 2 === t;
      return h('div', { class: 'teamcol' + (ours ? ' ours' : '') }, [
        h('div', { class: 'teamhead' }, [h('span', { class: 'tag t' + t, text: t === 0 ? 'Team A' : 'Team B' }), ours ? h('span', { class: 'yours', text: 'your team' }) : null]),
        tile(t), tile(t + 2)
      ]);
    });
    var ask = me.ask && room.seats[me.ask.seat] ? h('div', { class: 'panel swapask', id: 'swap-ask' }, [
      h('h2', { text: me.ask.name + ' wants to swap seats with you' }),
      h('p', { text: 'You would move to seat ' + (me.ask.seat + 1) + ' on ' + (me.ask.seat % 2 === 0 ? 'Team A' : 'Team B') + (function () {
        var p = room.seats[(me.ask.seat + 2) % 4];
        return p && p.type !== 'open' ? ', partnered with ' + (p.type === 'human' ? p.name : (C.get(p.char) || { name: 'a computer' }).name) + '.' : '.';
      })() }),
      h('div', { class: 'row' }, [
        h('button', { class: 'btn', id: 'swap-no', text: 'Keep my seat', onclick: function () { ctrl.send({ t: 'swapReply', yes: false }); } }),
        h('button', { class: 'btn primary', id: 'swap-yes', text: 'Swap seats', onclick: function () { ctrl.send({ t: 'swapReply', yes: true }); } })
      ])
    ]) : null;
    var link = location.origin + location.pathname + '?room=' + room.code;
    var talk = me.seat >= 0 ? h('div', { class: 'panel talkpanel' }, [
      h('div', { class: 'talkhead' }, [h('h2', { text: 'Table talk' }), h('button', { class: 'btn small primary', id: 'lobby-talk', text: '💬 Say something', onclick: showTalk })]),
      talkLog.length ? h('div', { class: 'talklog', id: 'lobby-talk-log' }, talkLines(4)) : h('p', { class: 'note', text: 'Cheer, tease or say hi. Everyone in the room sees it.' })
    ]) : null;
    // keep the chat or stats sheet (and any toast) open when the lobby changes underneath it
    var keepOpen = [].slice.call(app.querySelectorAll('.overlay[data-kind="talk"], .overlay[data-kind=stats], .toast'));
    app.replaceChildren.apply(app, [h('div', { class: 'screen menu' }, [
      h('div', { class: 'panel' }, [
        h('p', { text: 'Room code' }),
        h('div', { class: 'code', id: 'room-code-show', text: room.code }),
        h('button', { class: 'btn small', text: 'Copy invite link', onclick: function () {
          var done = function () { toast('Invite link copied.'); };
          try { navigator.clipboard.writeText(link).then(done, function () { toast(link); }); } catch (e) { toast(link); }
        } })
      ]),
      ask,
      h('div', { class: 'panel' }, [
        h('h2', { text: 'Pick your seat' }),
        h('p', { text: 'Each column is a team, and your partner sits across from you. Tap Sit here to move, or ask someone to swap. Empty seats get a surprise computer player at the start.' }),
        h('div', { class: 'teamgrid' }, cols)
      ]),
      talk,
      me.isHost ? h('button', { class: 'btn primary', id: 'start-room', text: 'Start game', onclick: function () { ctrl.send({ t: 'start' }); } })
        : h('p', { class: 'note', text: 'Waiting for the host to start the game.' })
    ].concat(roomExits(false)))].concat(keepOpen));
  }

  // Joined after the deal: pick a computer player to take over. You get its cards, its partner
  // and its team's level, and play on from wherever the hand is.
  function showTakeover() {
    var lv = room.levels || [2, 2];
    function who(s) { var c = s.type === 'bot' ? C.get(s.char) : null; return s.type === 'human' ? s.name : c ? c.name : s.name || 'Computer'; }
    var bots = room.seats.map(function (s, i) { return { s: s, i: i }; }).filter(function (x) { return x.s.type === 'bot'; });
    var rows = bots.map(function (x) {
      var i = x.i, s = x.s, c = C.get(s.char), t = i % 2, partner = room.seats[(i + 2) % 4];
      return h('div', { class: 'seatrow' + (c ? ' bot' : '') }, [
        c ? faceEl(c.id, 40) : h('span', { class: 'seatpic t' + t, text: '🤖' }),
        h('span', { class: 'who' }, [
          h('span', { class: 'nmrow' }, [h('b', { text: who(s) }), h('span', { class: 'tag t' + t, text: (t === 0 ? 'Team A' : 'Team B') + ' · ' + G.rankName(lv[t]) })]),
          h('span', { class: 'title', text: 'Partner: ' + who(partner) + (partner.type === 'bot' ? ' (computer)' : '') })
        ]),
        h('span', { class: 'ctl' }, [h('button', { class: 'btn small primary', id: 'take-' + i, text: 'Take this seat', 'aria-label': 'Take over seat ' + (i + 1) + ' from ' + who(s), onclick: function () { ctrl.send({ t: 'takeOver', seat: i }); } })])
      ]);
    });
    app.replaceChildren(h('div', { class: 'screen menu' }, [
      h('div', { class: 'panel' }, [h('p', { text: 'Room code' }), h('div', { class: 'code', id: 'room-code-show', text: room.code })]),
      h('div', { class: 'panel', id: 'takeover' }, [
        h('h2', { text: 'This game has already started' }),
        h('p', { text: bots.length ? 'Take over from a computer player. You get their cards, their partner and their team\'s level, and play on from where the hand is now.' : 'Every seat has a person now. Wait here, or come back later.' }),
        h('div', { class: 'seatlist' }, rows)
      ])
    ].concat(roomExits(false))));
  }

  // ---------- table ----------
  function cardEl(c, cls, atLevel) {
    var level = atLevel || view.level, wild = G.isWild(c, level), joker = G.isJoker(c);
    var red = c.suit === 'H' || c.suit === 'D';
    var e = h('div', { class: cls + (joker ? (c.rank === G.BJ ? ' joker-big' : ' joker-small') : (red ? ' red' : '') + ' s-' + c.suit) + (wild ? ' wild' : '') });
    var rank = joker ? 'JK' : G.rankName(c.rank), suit = joker ? (c.rank === G.BJ ? '★' : '☆') : G.SUIT_SYMBOL[c.suit];
    if (cls === 'mini') { e.appendChild(h('span', { text: rank })); e.appendChild(h('span', { class: 's', text: suit })); }
    else {
      e.appendChild(h('span', { class: 'idx' + (joker ? ' jk' : '') }, [h('span', { class: 'r' + (rank === '10' ? ' ten' : ''), text: joker ? (c.rank === G.BJ ? 'BIG' : 'SML') : rank }), h('span', { class: 's', text: suit })]));
      e.appendChild(h('span', { class: 'pip', text: suit }));
      if (wild) e.appendChild(h('span', { class: 'wildtag', text: 'WILD' }));
      else if (!joker && c.rank === level) e.appendChild(h('span', { class: 'lv', text: 'LV', title: 'Level card' }));
    }
    e.setAttribute('aria-label', G.cardName(c) + (wild ? ', wild' : ''));
    return e;
  }
  function playedEl(act, winning, maxW, s, pos) {
    if (!act && s != null) { var tb = tributeSlot(s); if (tb) return tb; }
    var ghost = false;
    if (!act && s != null && lingerAct(s)) { act = lingerAct(s); ghost = true; winning = fx.linger.seat === s; }
    var bomb = act && act.type === 'play' && BOMB_TYPES[act.combo.type];
    var box = h('div', { class: 'played' + (winning ? ' win' : '') + (ghost ? ' ghost' : '') + (bomb ? ' bomb' : '') });
    if (!act) return box;
    if (act.type === 'pass') { if (!ghost) box.appendChild(h('span', { class: 'passed' + (s === view.seat && autoNote ? ' auto' : ''), text: s === view.seat && autoNote ? 'Auto pass' : 'Pass' })); return box; }
    var mw = big() ? 34 : 27;
    var row = h('div', { class: 'cards' });
    var n = act.cards.length, step = n > 1 ? Math.min(mw + 2, (maxW - mw) / (n - 1)) : 0;
    var t = !ghost && s != null && fx.played[s] && since(fx.played[s]) < 700 ? fx.played[s] : 0;
    arrange(act).forEach(function (c, i) {
      var m = cardEl(c, 'mini'); if (i) m.style.marginLeft = (step - mw) + 'px';
      if (t) { m.classList.add('fly', 'from-' + pos); m.style.animationDelay = animDelay(t, i * 30); }
      row.appendChild(m);
    });
    box.appendChild(row);
    var chip = comboChip(act.combo);
    if (chip) box.appendChild(h('span', { class: 'chip' + (bomb ? ' boom' : ''), text: chip }));
    if (ghost && winning) box.appendChild(h('span', { class: 'chip took', text: (s === view.seat ? 'You take' : view.seats[s].name + ' takes') + ' it' }));
    box.title = G.comboName(act.combo);
    return box;
  }
  // Show wild cards in the slot they fill: inside a straight's gap, or with the triple of a full house.
  var SEQ = { straight: [5, 1], sf: [5, 1], tube: [3, 2], plate: [2, 3] };
  function arrange(act) {
    var cards = act.cards, c = act.combo, lv = view.level;
    var wilds = cards.filter(function (x) { return G.isWild(x, lv); });
    if (!wilds.length && c.type !== 'fullhouse') return cards;
    var normals = cards.filter(function (x) { return !G.isWild(x, lv); }), w = wilds.slice(), out = [];
    var take = function (r, n) {
      var got = normals.filter(function (x) { return x.rank === r || (r === 1 && x.rank === 14); }).slice(0, n);
      got.forEach(function (x) { normals.splice(normals.indexOf(x), 1); out.push(x); });
      for (var i = got.length; i < n && w.length; i++) out.push(w.shift());
    };
    if (SEQ[c.type]) {
      var len = SEQ[c.type][0], mult = SEQ[c.type][1];
      for (var r = c.rank - len + 1; r <= c.rank; r++) take(r, mult);
    } else if (c.type === 'fullhouse') {
      take(c.rank === G.LEVEL_VALUE ? lv : c.rank, 3);
      var rest = normals.slice(); normals = [];
      out = out.concat(rest);
    } else return cards;
    return out.concat(normals, w);
  }
  function big() { return (window.innerHeight || 700) >= 720; }
  function plateEl(s) {
    var myTeam = G.team(view.seat), seat = view.seats[s], cnt = view.counts[s];
    var place = view.finished.indexOf(s);
    var took = fx.linger && fx.linger.seat === s && fx.linger.until > Date.now();
    var turn = view.phase === 'play' && view.turn === s && place < 0;
    var tappable = ctrl && ctrl.mode === 'online' && seat.type === 'human';
    var p = h('div', { class: 'plate t' + (G.team(s) === myTeam ? 0 : 1) + (turn ? ' turn' : '') + (took ? ' took' : '') + (seat.connected === false ? ' off' : '') + (tappable ? ' tap' : ''),
      onclick: tappable ? function () { showStatsFor(seat.name); } : null, 'aria-label': tappable ? seat.name + ': tap for stats' : null }, [
      turn ? h('span', { class: 'turnmark', 'aria-hidden': 'true', text: '⏳' }) : null,
      turn ? h('span', { class: 'turntag', text: seat.type === 'human' ? 'THEIR TURN' : 'THINKING' }) : null,
      seat.type === 'bot' ? faceEl(seat.char, big() ? 30 : 26, 'pf') : null,
      h('span', { class: 'nm', text: seat.name }),
      seat.type === 'bot' && seat.skill && !C.get(seat.char) ? h('span', { class: 'sk', text: skillLabel(seat.skill) }) : null,
      place >= 0 ? h('span', { class: 'place', text: ['1st', '2nd', '3rd', '4th'][place] })
        : cntEl(cnt, s !== view.seat),
    ]);
    return p;
  }
  // Card count on a seat. From 7 cards down it turns into a warning that grows more urgent:
  // amber at 6-7, red at 3-5, and a pulsing "N cards!" at 1-2 (the pulse is only on other players).
  function cntEl(cnt, other) {
    if (cnt == null) return h('span', { class: 'cnt', text: '10+' });
    if (cnt > 7) return h('span', { class: 'cnt', text: String(cnt) });
    var tier = cnt <= 2 ? 'low last' + (other ? ' pulse' : '') : cnt <= 5 ? 'low' : 'warn';
    var text = cnt <= 2 ? cnt + (cnt === 1 ? ' card!' : ' cards!') : cnt + ' left';
    return h('span', { class: 'cnt ' + tier, title: cnt + (cnt === 1 ? ' card' : ' cards') + ' left', text: text });
  }
  function seatEl(s, pos, maxW) {
    var winning = view.trick && view.trick.last && view.trick.last.seat === s;
    var b = bubbleFor(s);
    return h('div', { class: 'seat ' + pos }, [
      h('div', { class: 'platewrap' }, [plateEl(s), b && pos !== 'top' ? bubbleEl(b) : null]),
      playedEl(view.lastAct[s], winning, maxW, s, pos),
      b && pos === 'top' ? bubbleEl(b) : null // partner across: under their cards, in the open middle of the table
    ]);
  }

  function pendingReturn() {
    if (!view || view.phase !== 'return' || !view.tribute) return null;
    return view.tribute.gifts.find(function (g) { return g.to === view.seat && !g.returned; }) || null;
  }
  // You owe tribute and hold your highest card in more than one suit: you choose which to give.
  function pendingTribute() {
    if (!view || view.phase !== 'tribute' || !view.tribute) return null;
    return view.tribute.gifts.find(function (g) { return g.from === view.seat && !g.card; }) || null;
  }
  // Whether this card may be given (tribute) or sent back (return) right now.
  function pickOk(c) {
    var opts = pendingTribute() ? G.tributeOptions(view.hand, view.level) : pendingReturn() ? G.returnOptions(view.hand, view.level, view.rules) : [];
    return opts.some(function (o) { return o.id === c.id; });
  }
  function selectedCards() { return view.hand.filter(function (c) { return selected[c.id]; }); }
  // ---------- auto pass ----------
  // When you can't beat the play on the table, the game passes for you after a short pause
  // (shown as "Auto pass"). Never when you lead. Two cases:
  // - too few cards: you hold fewer cards than any play that could beat it needs (3 cards against a
  //   5-card straight, say). This is always on, since nothing you hold could change it.
  // - nothing in your hand beats it: a menu switch. On by default in solo games (gd.autopass=0 turns
  //   it off); off by default in online rooms with other people (gd.autopass.people=1 turns it on).
  var autoTimer = null, autoKey = null, autoNote = false;
  function autoPassKey(v) { return withPeople(v) ? 'gd.autopass.people' : 'gd.autopass'; }
  function autoPassOn(v) { return withPeople(v) ? store('gd.autopass.people') === '1' : store('gd.autopass') !== '0'; }
  function toBeat(v) { return v.trick && v.trick.last && v.trick.last.seat !== v.seat ? v.trick.last : null; }
  // The fewest cards any play that beats `last` can have: a 4-card bomb beats every plain play,
  // and every bomb has at least 4 cards.
  function cardsNeeded(last) { return G.isBomb(last.combo) ? 4 : Math.min(4, last.cards.length); }
  function tooFew(v) { var last = toBeat(v); return !!last && v.hand.length < cardsNeeded(last); }
  function cannotBeat(v) {
    var last = toBeat(v);
    if (!last) return false;
    return !G.candidates(v.hand, v.level).some(function (c) { return G.beats(c.combo, last.combo); });
  }
  function autoPassWaiting(v) {
    if (v.phase !== 'play' || v.turn !== v.seat || !v.hand.length || !toBeat(v)) return false;
    return tooFew(v) || autoPassOn(v) && cannotBeat(v);
  }
  function autoPassStatus(v) {
    var last = toBeat(v), n = v.hand.length;
    if (tooFew(v)) return 'You can\'t beat ' + (G.isBomb(last.combo) ? 'a bomb' : 'a ' + last.cards.length + '-card play') + ' with ' + n + (n === 1 ? ' card' : ' cards') + '. Passing for you…';
    return 'Nothing in your hand beats ' + G.comboName(last.combo) + '. Passing for you…';
  }
  function checkAutoPass(v) {
    if (v.turn === v.seat || v.lastAct[v.seat] && v.lastAct[v.seat].type !== 'pass' || !v.lastAct[v.seat]) autoNote = false;
    if (!autoPassWaiting(v)) { clearTimeout(autoTimer); autoTimer = null; autoKey = null; return; }
    var last = v.trick.last, key = v.handNo + ':' + last.seat + ':' + last.combo.type + ':' + last.combo.rank + ':' + v.hand.length;
    if (key === autoKey) return;
    clearTimeout(autoTimer); autoKey = key;
    autoTimer = setTimeout(function () {
      autoTimer = null;
      if (!ctrl || !view || autoKey !== key || !autoPassWaiting(view)) return;
      selected = {}; autoNote = true;
      ctrl.act({ type: 'pass' });
    }, 1300);
  }

  function currentToBeat() { return view.trick && view.trick.last && view.trick.last.seat !== view.seat ? view.trick.last.combo : null; }
  function legalFor(cards) { var cur = currentToBeat(); return G.classify(cards, view.level).filter(function (c) { return G.beats(c, cur); }); }

  function onView(v) {
    var prev = view;
    view = v;
    // tell everyone at the table when a computer player's level changes
    if (prev && prev.seats && prev.handNo === v.handNo) {
      var msgs = [];
      v.seats.forEach(function (s, i) {
        var p = prev.seats[i];
        if (s.type !== 'bot' || !p || p.type !== 'bot') return;
        if (s.char && p.char !== s.char) msgs.push(s.name + ' takes over from ' + p.name);
        else if (!s.char && p.skill !== s.skill) msgs.push(s.name + ' is now ' + skillLabel(s.skill));
      });
      if (msgs.length) setTimeout(function () { toast(msgs.join('. ') + '.'); }, 0);
    }
    // Sounds and effects are extras: a fault in them must never stop the table from being drawn
    // or the next computer player from moving. It is still reported to the console.
    try { A.react(prev, v, G.team); A.setMusic(true); noteEvents(prev, v); } catch (e) { console.error(e); }
    if (prev && prev.handNo === v.handNo && prev.phase === 'return' && v.phase !== 'return' && v.tribute && !v.tribute.anti) {
      fx.tribDone = { hand: v.handNo, at: Date.now() };
      setTimeout(function () { if (view && view.handNo === fx.tribDone.hand) renderGame(); }, STAGE_MS + 50);
    }
    syncGroups(prev, v);
    // keep only selections still in hand
    var ids = {}; v.hand.forEach(function (c) { ids[c.id] = 1; });
    Object.keys(selected).forEach(function (k) { if (!ids[k]) delete selected[k]; });
    if (!prev || prev.turn !== v.turn || prev.phase !== v.phase || prev.hand.length !== v.hand.length) { hintIdx = -1; hintList = null; }
    checkAutoPass(v);
    renderGame();
    if (v.phase === 'handOver' || v.phase === 'gameOver') {
      // someone choosing to show their cards must not pull you out of another panel, or back from the table
      var open = app.querySelector('.overlay'), same = prev && prev.handNo === v.handNo && prev.phase === v.phase;
      if (dismissedResult !== v.handNo && !(same && open && open.getAttribute('data-kind') !== 'result')) showResult();
      else if (same && v.left) {
        var showed = v.left.map(function (l, s) { return l && l.state === 'shown' && s !== v.seat && prev.left && prev.left[s] && prev.left[s].state !== 'shown' ? v.seats[s].name : null; }).filter(Boolean);
        if (showed.length) setTimeout(function () { toast(showed.join(' and ') + ' showed their cards. See the hand result.'); }, 0);
      }
    }
    else if (app.querySelector('.overlay[data-kind=result]')) closeOverlay();
    // announce a tribute card a person chose (the suit was theirs to pick) to the whole table
    if (v.tribute && !v.tribute.anti && prev && prev.handNo === v.handNo && prev.phase === 'tribute' && prev.tribute) {
      var gave = v.tribute.gifts.filter(function (g, i) { return g.card && !(prev.tribute.gifts[i] || {}).card; });
      if (gave.length) setTimeout(function () {
        toast(gave.map(function (g) { return '贡 ' + (g.from === v.seat ? 'You' : v.seats[g.from].name) + ' gave ' + G.cardName(g.card) + ' to ' + toName(g.to); }).join(' · '));
      }, 0);
    }
    // announce every return tribute to the whole table
    if (v.tribute && !v.tribute.anti && prev && prev.handNo === v.handNo && prev.tribute) {
      var news = v.tribute.gifts.filter(function (g, i) { return g.returned && !(prev.tribute.gifts[i] || {}).returned; });
      if (news.length) setTimeout(function () {
        toast(news.map(function (g) { return '还 ' + (g.to === v.seat ? 'You' : v.seats[g.to].name) + ' returned ' + G.cardName(g.returned) + ' to ' + toName(g.from); }).join(' · '));
      }, 0);
    }
    // announce an anti-tribute once per hand, to every player
    if (v.tribute && v.tribute.anti && v.fresh && seenTribute !== v.handNo) {
      seenTribute = v.handNo;
      showAntiTribute();
    }
  }

  function who(s) { return s === view.seat ? 'You' : view.seats[s].name; }
  function tributeSummary(v) {
    var t = v.tribute;
    if (!t) return '';
    if (t.anti) return '抗贡 Anti-tribute: no tribute this hand. ' + who(t.leader) + (t.leader === v.seat ? ' lead.' : ' leads.');
    return t.gifts.map(function (g) {
      if (!g.card) return who(g.from) + (g.from === v.seat ? ' are' : ' is') + ' choosing a tribute card for ' + toName(g.to);
      var back = g.returned ? ', got back ' + G.cardName(g.returned) : '';
      if (g.to === v.seat && !g.returned) return 'Tribute from ' + who(g.from) + ': ' + G.cardName(g.card) + ' (marked 贡 in your hand)';
      return who(g.from) + ' gave ' + G.cardName(g.card) + ' to ' + who(g.to) + back;
    }).join(' · ');
  }
  // The tribute is face up on the table for everyone: from the deal until the first card is played,
  // each payer's spot shows the card they gave (贡) and each receiver's spot the card they sent back (还).
  function tributeOnTable(v) { return v && v.tribute && !v.tribute.anti && (v.phase === 'tribute' || v.phase === 'return' || v.fresh); }
  function toName(s) { return s === view.seat ? 'you' : view.seats[s].name; }
  function tribCardEl(c, mark, cls) {
    var m = cardEl(c, 'mini ' + cls), t = fx.tribSeen[c.id] || (fx.tribSeen[c.id] = Date.now());
    m.appendChild(h('span', { class: 'gong', text: mark }));
    if (since(t) < 5300) { m.classList.add('tribpop'); m.style.animationDelay = animDelay(t) + ', ' + animDelay(t, 500); }
    return m;
  }
  function tributeSlot(s) {
    var v = view;
    if (!tributeOnTable(v)) return null;
    var gave = v.tribute.gifts.find(function (g) { return g.from === s; });
    var got = v.tribute.gifts.find(function (g) { return g.to === s; });
    if (!gave && !got) return null;
    var box = h('div', { class: 'played trib' }), row = h('div', { class: 'cards' }), label;
    if (gave && !gave.card) label = 'Choosing a tribute…';
    else if (gave) {
      row.appendChild(tribCardEl(gave.card, '贡', 'tribcard'));
      label = '贡 Tribute to ' + toName(gave.to);
      box.title = (s === v.seat ? 'You' : v.seats[s].name) + ' gave ' + G.cardName(gave.card) + ' as tribute to ' + toName(gave.to);
    } else if (got.returned) {
      row.appendChild(tribCardEl(got.returned, '还', 'retcard'));
      label = '还 Return to ' + toName(got.from);
      box.title = (s === v.seat ? 'You' : v.seats[s].name) + ' returned ' + G.cardName(got.returned) + ' to ' + toName(got.from);
    } else if (got.ready) {
      // chosen but face down: in a double tribute every return is revealed at the same time
      row.appendChild(h('span', { class: 'mini retcard blank ready', text: '✓' }));
      label = '还 Chosen · shown when all are in';
    } else label = 'Choosing a return…';
    if (row.childNodes.length) box.appendChild(row);
    box.appendChild(h('span', { class: 'chip ' + (gave ? 'tribchip' : 'retchip'), text: label }));
    return box;
  }
  // A big tribute stage in the middle of the table that every player sees: each 贡 tribute and
  // each 还 return with large cards and who gave it to whom. It stays up through the return phase
  // and for a few seconds after the last return (tap to hide); the seat tags stay after it.
  var STAGE_MS = 4000;
  function stageOn(v) {
    if (!tributeOnTable(v) || fx.stageHidden === v.handNo) return false;
    return v.phase === 'return' || v.phase === 'tribute' || (fx.tribDone && fx.tribDone.hand === v.handNo && since(fx.tribDone.at) < STAGE_MS);
  }
  function stageWho(s) {
    var seat = view.seats[s];
    return h('div', { class: 'sw t' + (G.team(s) === G.team(view.seat) ? 0 : 1) }, [
      seat.type === 'bot' ? faceEl(seat.char, 24, 'pf') : null,
      h('span', { text: s === view.seat ? 'You' : seat.name })
    ]);
  }
  function tributeStage() {
    var v = view, rows = [];
    v.tribute.gifts.forEach(function (g) {
      rows.push(h('div', { class: 'srow gift' }, [
        h('span', { class: 'tag', text: '贡' }), stageWho(g.from), h('span', { class: 'arrow', text: '→' }),
        g.card ? tribCardEl(g.card, '贡', 'scard tribcard') : h('span', { class: 'mini scard blank', text: '?' }), h('span', { class: 'arrow', text: '→' }), stageWho(g.to)
      ]));
      rows.push(h('div', { class: 'srow ret' + (g.returned ? '' : ' wait') }, [
        h('span', { class: 'tag', text: '还' }), stageWho(g.to), h('span', { class: 'arrow', text: '→' }),
        g.returned ? tribCardEl(g.returned, '还', 'scard retcard') : h('span', { class: 'mini scard blank' + (g.ready ? ' ready' : ''), text: g.ready ? '✓' : '?' }),
        h('span', { class: 'arrow', text: '→' }), stageWho(g.from)
      ]));
    });
    var done = v.phase !== 'return' && v.phase !== 'tribute', choosing = v.phase === 'tribute';
    var payer = v.tribute.gifts.filter(function (g) { return !g.card; }).map(function (g) { return g.from === v.seat ? 'you' : v.seats[g.from].name; });
    return h('div', { class: 'tribstage', role: 'status', 'aria-label': 'Tribute this hand', onclick: function () { fx.stageHidden = v.handNo; renderGame(); } }, [
      h('div', { class: 'stitle' }, [h('b', { text: '贡 Tribute' }), h('span', { text: choosing ? ' · waiting for ' + payer.join(' and ') + ' to choose…' : done ? ' · all returned' : v.tribute.gifts.length > 1 ? ' · both returns shown together…' : ' · waiting for the return…' })]),
      h('div', { class: 'srows' }, rows),
      pendingTribute() ? h('div', { class: 'shint you', text: '↓ Pick which card to give ' + v.seats[pendingTribute().to].name })
        : pendingReturn() ? h('div', { class: 'shint you', text: '↓ Pick a card below to return to ' + v.seats[pendingReturn().from].name })
        : h('div', { class: 'shint', text: 'Tap to hide · 贡 button shows it again' })
    ]);
  }
  // The whole hand's tribute, any time during the hand, from the 贡 button.
  function showTributeInfo() {
    var v = view, t = v && v.tribute;
    if (!t) return;
    if (t.anti) return showAntiTribute();
    if (tributeOnTable(v) && fx.stageHidden === v.handNo && (v.phase === 'return' || v.phase === 'tribute')) { fx.stageHidden = 0; return renderGame(); }
    var Who = function (s) { return s === v.seat ? 'You' : v.seats[s].name; };
    var rows = [];
    t.gifts.forEach(function (g) {
      rows.push(h('div', { class: 'tribrow' }, [
        h('span', { class: 'gong', text: '贡' }), g.card ? cardEl(g.card, 'mini') : h('span', { class: 'mini blank', text: '?' }),
        h('span', { class: 'who', text: g.card ? Who(g.from) + ' gave ' + G.cardName(g.card) + ' to ' + toName(g.to) : (g.from === v.seat ? 'You are' : Who(g.from) + ' is') + ' choosing which card to give ' + toName(g.to) })
      ]));
      rows.push(h('div', { class: 'tribrow' }, [
        h('span', { class: 'gong ret', text: '还' }), g.returned ? cardEl(g.returned, 'mini') : h('span', { class: 'mini blank' + (g.ready ? ' ready' : ''), text: g.ready ? '✓' : '?' }),
        h('span', { class: 'who', text: g.returned ? Who(g.to) + (v.phase === 'return' ? ' will return ' : ' returned ') + G.cardName(g.returned) + ' to ' + toName(g.from) + (v.phase === 'return' ? ' (shown to all when every return is in)' : '')
          : g.ready ? Who(g.to) + ' has chosen a card for ' + toName(g.from) + ': shown when every return is in'
          : (g.to === v.seat ? 'You are' : Who(g.to) + ' is') + ' choosing a card to return to ' + toName(g.from) })
      ]));
    });
    var leads = v.phase === 'return' || v.phase === 'tribute' || v.fresh;
    overlay([
      h('h2', { text: 'Tribute this hand' }),
      h('div', { class: 'tribrows' }, rows),
      h('p', { text: (t.leader === v.seat ? 'You ' + (leads ? 'lead' : 'led') : v.seats[t.leader].name + (leads ? ' leads' : ' led')) + ' the first trick' + (t.gifts.length > 1 ? ' (gave the bigger tribute).' : ' (paid the tribute).') }),
      h('button', { class: 'btn primary', text: 'Close', onclick: closeOverlay })
    ], 'trib');
  }
  function showAntiTribute() {
    var v = view, t = v.tribute, hs = t.jokerHolders || [];
    var holder = hs.length && hs[0] === hs[1]
      ? (hs[0] === v.seat ? 'You hold' : v.seats[hs[0]].name + ' holds') + ' both big jokers'
      : hs.map(who).join(' and ') + ' hold one big joker each';
    overlay([
      h('div', { class: 'anti-badge', text: '抗贡' }),
      h('h2', { text: 'Anti-tribute! No tribute this hand' }),
      h('p', { class: 'big', text: holder + ', so the tribute is refused.' }),
      h('p', { text: t.payers.length === 2 ? 'In a double tribute, the two losing players can refuse when they hold both big jokers between them.' : 'The player in last place can refuse to pay tribute when they hold both big jokers.' }),
      h('p', { class: 'big', text: (t.leader === v.seat ? 'You lead' : v.seats[t.leader].name + ' (first place last hand) leads') + ' the first trick.' }),
      h('button', { class: 'btn primary', text: 'Got it', onclick: closeOverlay })
    ], 'anti');
  }

  function renderGame() {
    if (pinch) { pinch.pending = true; return; } // finish the pinch first; redraw when the fingers lift
    var v = view, me = v.seat, myTeam = G.team(me);
    var right = (me + 1) % 4, top = (me + 2) % 4, left = (me + 3) % 4;
    var W = Math.min(app.clientWidth || 375, 520) - 16;
    var myTurn = v.phase === 'play' && v.turn === me;
    var ret = pendingReturn(), trib = pendingTribute(), pick = ret || trib;
    var lv = G.rankName(v.level);

    var status, you = false, waitTeam = -1;
    if (ret) { status = 'Choose a card of ' + (v.rules.returnTributeMaxRank >= 14 ? 'any rank' : G.rankName(v.rules.returnTributeMaxRank) + ' or lower' + (v.level <= v.rules.returnTributeMaxRank ? ' (not a ' + lv + ')' : '')) + ' to return to ' + v.seats[ret.from].name + '.'; you = true; }
    else if (trib) { var tb = G.highestTributeCard(v.hand, v.level); status = 'Your tribute to ' + v.seats[trib.to].name + ': choose which ' + (G.isJoker(tb) ? 'joker' : G.rankName(tb.rank)) + ' to give.'; you = true; }
    else if (v.phase === 'tribute') status = 'Waiting for ' + v.tribute.gifts.filter(function (g) { return !g.card; }).map(function (g) { return v.seats[g.from].name; }).join(' and ') + ' to choose a tribute card…';
    else if (v.phase === 'return') status = 'Waiting for the return tribute…';
    else if (myTurn && autoPassWaiting(v)) { status = autoPassStatus(v); you = true; }
    else if (myTurn) { status = currentToBeat() ? 'Your turn. Beat ' + G.comboName(currentToBeat()) + ' or pass.' : 'Your lead. Play any combination.'; you = true; }
    else if (v.phase === 'play') {
      // name who we are waiting for, and point at their seat
      var ts = v.seats[v.turn], arrow = v.turn === left ? '← ' : v.turn === right ? '→ ' : v.turn === top ? '↑ ' : '';
      var wait = ts.type === 'human' ? 'Waiting for ' + ts.name + '…' : ts.name + ' is thinking…';
      status = v.hand.length ? arrow + wait : 'You are out. ' + arrow + wait;
      waitTeam = G.team(v.turn) === myTeam ? 0 : 1;
    }
    else status = '';

    var sel = selectedCards(), info = '', bad = false, legal = [];
    if (sel.length && v.phase === 'play') {
      var all = G.classify(sel, v.level); legal = legalFor(sel);
      if (!all.length) { info = 'Not a valid combination'; bad = true; }
      else if (!legal.length && myTurn) { info = G.comboName(all[all.length - 1]) + ' does not beat the play'; bad = true; }
      else info = (legal.length ? legal : all).map(G.comboName).join(' or ');
    } else if (pick && sel.length > 1) {
      info = 'Pick one card to ' + (trib ? 'give' : 'return') + ', or group these';
    } else if (pick && sel.length === 1 && !pickOk(sel[0])) {
      info = trib ? 'Give one of your highest cards' : 'You cannot return that card'; bad = true;
    } else if (v.tribute && v.tribute.anti && v.fresh) {
      // keep the anti-tribute visible until the first card of the hand is played
      // (a real tribute is shown face up on the table instead)
      info = tributeSummary(v);
    }
    // say plainly when the selection uses the wild, so it is never played by accident
    var usesWild = v.phase === 'play' && sel.some(function (c) { return G.isWild(c, v.level); });

    var gact = v.hand.length ? groupAction(sel) : '';
    var game = h('div', { class: 'screen' + (big() ? ' bigcards' : '') + (fourColor() ? ' four' : ''), id: 'game' }, [
      h('div', { class: 'score' }, [
        h('div', { class: 'team us' + (v.levelTeam === myTeam ? ' declarer' : ''), title: 'Your team level' }, ['Us ', h('b', { text: G.rankName(v.levels[myTeam]) })]),
        h('div', { class: 'team them' + (v.levelTeam !== myTeam ? ' declarer' : ''), title: 'Opponents level' }, ['Them ', h('b', { text: G.rankName(v.levels[1 - myTeam]) })]),
        h('div', { class: 'mid' }, ['Hand ' + v.handNo + ' · level ', h('strong', { text: lv }), h('br'), h('span', { text: 'wild ' }), h('strong', { text: lv + '♥' })]),
        v.tribute ? h('button', { class: 'iconbtn tribbtn' + (v.tribute.anti ? ' anti' : ''), id: 'trib-btn', 'aria-label': v.tribute.anti ? 'Anti-tribute this hand' : 'Tribute cards this hand', text: v.tribute.anti ? '抗' : '贡', onclick: showTributeInfo }) : null,
        h('button', { class: 'iconbtn talkbtn', id: 'talk-btn', 'aria-label': 'Chat with the table', text: '💬', onclick: showTalk }),
        soundBtn(),
        h('button', { class: 'iconbtn', id: 'menu-btn', 'aria-label': 'Menu', text: '☰', onclick: showGameMenu })
      ]),
      h('div', { class: 'table' + (v.phase === 'play' ? ' someone' : '') }, [
        stageOn(v) ? tributeStage() : null,
        seatEl(top, 'top', W * 0.8),
        h('div', { class: 'sides' }, [seatEl(left, 'left', W / 2 - 8), seatEl(right, 'right', W / 2 - 8)]),
        h('div', { class: 'mine' }, [
          bubbleFor(me) ? bubbleEl(bubbleFor(me)) : null,
          playedEl(v.lastAct[me], v.trick && v.trick.last && v.trick.last.seat === me, W * 0.8, me, 'bottom'),
          h('div', { class: 'status' + (you ? ' you' : '') + (waitTeam >= 0 ? ' wait t' + waitTeam : ''), id: 'status', text: status, 'aria-live': 'polite', style: you && fx.turnAt ? 'animation-delay:' + animDelay(fx.turnAt) : null })
        ])
      ]),
      h('div', { class: 'handbar' + (gact ? ' hasgrp' : '') + (coachOn() ? ' hascoach' : '') }, [
        coachOn() ? coachBtn() : null,
        v.phase === 'play' && v.counts[me] > 0 && v.counts[me] <= 7 && v.finished.indexOf(me) < 0 ? h('span', { class: 'mycnt' }, ['You ', cntEl(v.counts[me], false)]) : null,
        h('div', { class: 'selinfo' + (bad ? ' bad' : '') + (!sel.length && v.tribute && v.tribute.anti && v.fresh ? ' anti' : ''), id: 'selinfo' }, usesWild ? [info + ' · ', h('span', { class: 'wnote', text: 'uses wild ' + lv + '♥' })] : [info]),
        gact ? h('button', { class: 'grpbtn', id: 'btn-group', text: gact === 'group' ? 'Group' : 'Ungroup', 'aria-label': gact === 'group' ? 'Group the selected cards' : 'Ungroup these cards', onclick: function () { doGroup(sel); } }) : null,
        h('button', { class: 'zoombtn' + (zoom > 1.01 ? ' on' : ''), id: 'btn-zoom', 'aria-label': zoom > 1.01 ? 'Zoom out to see your whole hand' : 'Zoom in on your cards', text: zoom > 1.01 ? '1×' : '🔍', onclick: function () { setZoom(zoom > 1.01 ? 1 : 1.7); } })
      ]),
      handWrapEl(W, ret, myTurn, trib),
      pick ? h('div', { class: 'actions' }, [
        h('span'), h('span'),
        h('button', { class: 'btn primary', id: trib ? 'btn-tribute' : 'btn-return', text: trib ? 'Give tribute' : 'Return card', disabled: sel.length === 1 && pickOk(sel[0]) ? null : '', onclick: function () { ctrl.act({ type: trib ? 'tribute' : 'return', card: sel[0].id }); selected = {}; } })
      ]) : h('div', { class: 'actions' }, [
        h('button', { class: 'btn', id: 'btn-pass', text: 'Pass', disabled: myTurn && currentToBeat() ? null : '', onclick: function () { selected = {}; ctrl.act({ type: 'pass' }); } }),
        h('button', { class: 'btn', id: 'btn-hint', text: sel.length && !myTurn ? 'Clear' : 'Hint', disabled: v.phase === 'play' && v.hand.length ? null : '', onclick: myTurn ? doHint : function () { selected = {}; renderGame(); } }),
        h('button', { class: 'btn primary' + (usesWild ? ' usewild' : ''), id: 'btn-play', 'aria-label': usesWild ? 'Play, using your wild card' : null, disabled: myTurn && legal.length ? null : '', onclick: function () { doPlay(sel, legal); } }, usesWild ? ['Play', h('span', { class: 'wtag', text: 'WILD' })] : ['Play'])
      ])
    ]);
    var ov = [].slice.call(app.querySelectorAll('.overlay, .toast, .fxlayer'));
    var oldScroll = app.querySelector('.handscroll'), keep = oldScroll && oldScroll.classList.contains('zoomed') ? { l: oldScroll.scrollLeft, b: oldScroll.scrollHeight - oldScroll.scrollTop - oldScroll.clientHeight } : null;
    var sheet = app.querySelector('.overlay .sheet'), sheetAt = sheet ? sheet.scrollTop : 0;
    app.replaceChildren.apply(app, [game].concat(ov));
    if (sheetAt) sheet.scrollTop = sheetAt; // moving an open panel would otherwise jump it to the top
    var sc = app.querySelector('.handscroll');
    if (sc && sc.classList.contains('zoomed')) {
      if (zoomAnchor) { sc.scrollLeft = zoomAnchor.l; sc.scrollTop = sc.scrollHeight - sc.clientHeight - zoomAnchor.b; zoomAnchor = null; }
      else if (keep) { sc.scrollLeft = keep.l; sc.scrollTop = sc.scrollHeight - sc.clientHeight - keep.b; }
      else sc.scrollTop = sc.scrollHeight;
    }
    zoomTip();
  }

  // ---------- card groups ----------
  // Select cards and tap Group to pull them into their own column on the left of your hand (a bomb or
  // straight flush you are saving, say). Tapping a grouped card selects the whole group. Groups belong
  // to this phone only: they are kept in localStorage for this room, seat and hand, so a reload or a
  // reconnect keeps them, and they end with the hand.
  var groups = [], groupsKey = '';
  function groupsKeyFor(v) { return (room && room.code ? room.code : 'solo') + ':' + v.seat + ':' + v.handNo; }
  function saveGroups() {
    if (!view) return;
    store('gd.groups', groups.length ? JSON.stringify({ k: groupsKey, snap: view.hand.map(function (c) { return c.id; }), g: groups }) : null);
  }
  // Called with every new view: load groups for a new hand (or after a reload), drop cards that left the hand.
  function syncGroups(prev, v) {
    var key = groupsKeyFor(v), inHand = {};
    v.hand.forEach(function (c) { inHand[c.id] = 1; });
    if (key !== groupsKey || !prev) {
      groupsKey = key; groups = [];
      var saved = null; try { saved = JSON.parse(store('gd.groups') || 'null'); } catch (e) { saved = null; }
      if (saved && saved.k === key && saved.g) {
        // the same room, seat and hand number could still be a new deal (a new solo game): card ids repeat
        // every deal, so only trust the save if this hand is the saved hand (give or take a tribute card)
        var snap = {}; (saved.snap || []).forEach(function (id) { snap[id] = 1; });
        var fresh = v.hand.filter(function (c) { return !snap[c.id]; }).length;
        if (fresh <= 1) groups = saved.g;
      }
    }
    var before = JSON.stringify(groups);
    groups = groups.map(function (g) { return g.filter(function (id) { return inHand[id]; }); }).filter(function (g) { return g.length > 1; });
    if (JSON.stringify(groups) !== before || !prev) saveGroups();
  }
  // order inside a group: natural rank (so a straight reads in order), the wild last, then suit
  function cardOrder(c, level) { return (G.isWild(c, level) ? 99 : c.rank) * 8 + 'SHCDJ'.indexOf(c.suit); }
  function groupOf(id) { for (var i = 0; i < groups.length; i++) if (groups[i].indexOf(id) >= 0) return i; return -1; }
  // What the Group button does for the cards selected now: 'group', 'ungroup' or nothing.
  function groupAction(sel) {
    if (sel.length < 2 && !(sel.length === 1 && groupOf(sel[0].id) >= 0)) return '';
    var ids = {}; sel.forEach(function (c) { ids[c.id] = 1; });
    var whole = sel.every(function (c) { var g = groupOf(c.id); return g >= 0 && groups[g].every(function (id) { return ids[id]; }); });
    return whole ? 'ungroup' : sel.length > 1 ? 'group' : '';
  }
  function doGroup(sel) {
    var act = groupAction(sel), ids = sel.map(function (c) { return c.id; }), was = {};
    ids.forEach(function (id) { was[id] = 1; });
    groups = groups.map(function (g) { return g.filter(function (id) { return !was[id]; }); }).filter(function (g) { return g.length > 1; });
    if (act === 'group') groups.push(ids);
    selected = {};
    saveGroups();
    A.play(act === 'group' ? 'select' : 'deselect');
    toast(act === 'group' ? 'Grouped. Tap the group to select it.' : 'Ungrouped.');
    renderGame();
  }
  function ungroupAll() { groups = []; saveGroups(); selected = {}; renderGame(); }

  // ---------- your hand: layout, zoom ----------
  // Height of the hand area: more of a tall phone's screen goes to your cards.
  function handHeight() {
    var ih = window.innerHeight || 700;
    if (ih <= 640) return 200;
    return Math.round(Math.max(big() ? 262 : 236, Math.min(330, ih * 0.35)));
  }
  function handWrapEl(W, ret, myTurn, trib) {
    var H = handHeight();
    var scroller = h('div', { class: 'handscroll' + (zoom > 1.01 ? ' zoomed' : '') }, [handEl(W, H, ret, trib)]);
    return h('div', { class: 'handwrap' + (myTurn || ret || trib ? ' myturn' : ''), style: 'height:' + H + 'px' }, [scroller]);
  }
  function handEl(W, wrapH, ret, trib) {
    var v = view, level = v.level, z = zoom;
    var hand = h('div', { class: 'hand', id: 'hand' });
    // grouped cards first, one column per group (read top to bottom, low to high), then the rest by rank
    var cols = [], keyOf = {}, inGroup = {}, byId = {}, nGroups = 0;
    v.hand.forEach(function (c) { byId[c.id] = c; });
    groups.forEach(function (g) {
      var col = g.map(function (id) { return byId[id]; }).filter(Boolean);
      if (col.length < 2) return;
      col.sort(function (a, b) { return cardOrder(b, level) - cardOrder(a, level); });
      col.forEach(function (c) { inGroup[c.id] = 1; });
      col.grp = true; cols.push(col); nGroups++;
    });
    v.hand.forEach(function (c) {
      if (inGroup[c.id]) return;
      var k = G.isWild(c, level) ? 99 : G.value(c, level);
      if (keyOf[k] == null) { keyOf[k] = cols.length; cols.push([]); }
      cols[keyOf[k]].push(c);
    });
    // Lay the hand out to fit the screen, then scale every position and size by the zoom.
    var small = (window.innerHeight || 700) <= 640;
    var cw = big() ? 54 : small ? 46 : 48, ch = Math.round(cw * (small ? 1.3 : 1.42)), cs = cw / 46, n = cols.length;
    var dealing = fx.dealAt && since(fx.dealAt) < 1600 ? fx.dealAt : 0, k = 0;
    // a little gap after the groups sets them apart from the rest of the hand
    var gap = nGroups && n > nGroups ? Math.round(10 * cs) : 0;
    var stepX = n > 1 ? Math.min(cw + 3, (W - cw - gap) / (n - 1)) : 0;
    var x0 = (W - (stepX * (n - 1) + cw + gap)) / 2;
    function colX(ci) { return x0 + ci * stepX + (ci >= nGroups ? gap : 0); }
    var maxLen = cols.reduce(function (m, c) { return Math.max(m, c.length); }, 1);
    // a full index (rank over suit) shows on every card when there is room for it
    var stepY = maxLen > 1 ? Math.min(Math.round(42 * cs), (wrapH - ch - 14) / (maxLen - 1)) : 0;
    var used = ch + (maxLen - 1) * stepY + 14;
    var contentW = W * z, contentH = Math.max(wrapH, used * z);
    hand.style.width = contentW + 'px'; hand.style.height = contentH + 'px';
    hand.style.setProperty('--cs', String(cs * z));
    var options = trib ? G.tributeOptions(v.hand, level) : ret ? G.returnOptions(v.hand, level, v.rules) : null;
    var pick = !!(ret || trib);
    cols.forEach(function (col, ci) {
      if (col.grp) {
        // a tinted tray behind each group
        var tray = h('div', { class: 'grptray' });
        tray.style.left = ((colX(ci) - 3) * z) + 'px';
        tray.style.width = ((cw + 6) * z) + 'px';
        tray.style.top = (contentH - (ch + 5 + (col.length - 1) * stepY) * z) + 'px';
        tray.style.height = ((ch + 8 + (col.length - 1) * stepY) * z) + 'px';
        tray.style.zIndex = String(ci * 20);
        hand.appendChild(tray);
      }
      col.forEach(function (c, ri) {
        var e = cardEl(c, 'card');
        // stack upward: first card of a column sits at the bottom, on top
        e.style.left = (colX(ci) * z) + 'px';
        e.style.top = (contentH - (ch + 2 + ri * stepY) * z) + 'px';
        e.style.width = (cw * z) + 'px'; e.style.height = (ch * z) + 'px';
        e.style.zIndex = String(ci * 20 + (20 - ri));
        e.dataset.id = c.id;
        var tag = ri && e.querySelector('.lv'); if (tag) tag.remove(); // the LV tag once per column, on the front card (WILD shows on every wild)
        e.setAttribute('role', 'button'); e.tabIndex = 0;
        if (col.grp) { e.classList.add('grp'); if (!pick) e.setAttribute('aria-label', G.cardName(c) + ', in a group of ' + col.length); }
        if (selected[c.id]) e.classList.add('sel');
        if (dealing) { e.classList.add('dealt'); e.style.animationDelay = animDelay(dealing, (k++) * 28); }
        if (options && options.indexOf(c) < 0) e.classList.add('dim');
        // mark the tribute card you just received until you have given the return tribute
        if (ret && ret.card && ret.card.id === c.id) { e.classList.add('tribute'); e.appendChild(h('span', { class: 'gong', text: '贡' })); e.setAttribute('aria-label', G.cardName(c) + ', tribute card received'); }
        e.addEventListener('click', function () { if (Date.now() - pinchEnded < 350) return; toggle(c, pick); });
        e.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(c, pick); } });
        hand.appendChild(e);
      });
    });
    return hand;
  }
  // While choosing a tribute or return card (`picking`), each tap selects one card, even inside a
  // group, so any card can be picked; selecting several still lets you Group them.
  function toggle(c, picking) {
    var gi = picking ? -1 : groupOf(c.id);
    if (gi >= 0) {
      // a grouped card selects or clears its whole group
      var on = !groups[gi].every(function (id) { return selected[id]; });
      groups[gi].forEach(function (id) { if (on) selected[id] = 1; else delete selected[id]; });
    }
    else if (selected[c.id]) delete selected[c.id]; else selected[c.id] = 1;
    A.play(selected[c.id] ? 'select' : 'deselect');
    hintIdx = -1;
    renderGame();
  }
  function doHint() {
    if (!hintList) hintList = B.hints(view, view.seat);
    if (!hintList.length) { toast('Nothing in your hand beats that. Pass.'); return; }
    hintIdx = (hintIdx + 1) % hintList.length;
    selected = {};
    hintList[hintIdx].cards.forEach(function (c) { selected[c.id] = 1; });
    var keep = hintIdx; renderGame(); hintIdx = keep;
  }
  function doPlay(sel, legal) {
    var ids = sel.map(function (c) { return c.id; });
    if (legal.length > 1) {
      overlay([
        h('h2', { text: 'Play these cards as…' }),
        h('p', { text: 'Your wild card allows more than one reading.' })
      ].concat(legal.slice().reverse().map(function (c) {
        return h('button', { class: 'btn', text: G.comboName(c), onclick: function () { closeOverlay(); selected = {}; ctrl.act({ type: 'play', cards: ids, combo: c.type }); } });
      })).concat([h('button', { class: 'btn', text: 'Cancel', onclick: closeOverlay })]));
      return;
    }
    selected = {};
    ctrl.act({ type: 'play', cards: ids, combo: legal[0].type });
  }

  // ---------- coach ----------
  // Solo games only: against other people it would not be fair play. On your turn the button shows
  // what the trained brain would do in your seat; after your move it says how that move compares.
  var coachLast = null, coachLog = [];
  function coachOn() { return !!ctrl && ctrl.mode === 'local' && store('gd.coach') === '1'; }
  function seatNames() { return view.seats.map(function (s, i) { return i === view.seat ? 'You' : s.name; }); }
  function myDecision(v) { return (v.phase === 'play' && v.turn === v.seat) || (v.phase === 'return' && !!pendingReturn()); }
  function noteMove(a) {
    if (!a || !a.yours || !view || a.ctx.handNo !== view.handNo) return;
    if (coachLog.length && coachLog[0].ctx.handNo !== a.ctx.handNo) coachLog = [];
    coachLog.push(a); coachLast = a;
    var b = document.getElementById('btn-coach'), sum = document.getElementById('coach-sum');
    if (b) b.replaceWith(coachBtn());
    if (sum) sum.textContent = coachSummary();
  }
  function coachBtn() {
    var mine = myDecision(view), k = !mine && coachLast ? coachLast.grade : '', text = k ? Coach.label(k) : 'Coach';
    return h('button', { class: 'coachbtn' + (k ? ' g-' + k : mine ? ' ready' : ''), id: 'btn-coach', 'aria-label': k ? 'Coach says: ' + text + '. Tap for details' : 'Ask the coach', text: (k === 'best' || k === 'good' ? '✓ ' : '🎓 ') + text, onclick: openCoach });
  }
  function openCoach() {
    if (!myDecision(view)) return coachLast ? showVerdicts([coachLast], 'Your last move') : toast('Ask the coach on your turn, or tap here after a move to see how it did.');
    var hand = view.handNo, n = view.hand.length;
    ctrl.coach(function (a) {
      if (!view || view.handNo !== hand || view.hand.length !== n || !myDecision(view)) return;
      if (!a) return toast(view.phase === 'return' ? 'Only one card can be returned.' : 'Nothing to decide here: you can only pass.');
      showAdvice(a);
    });
  }
  function pct(x) { return Math.max(1, Math.min(99, Math.round(x * 100))) + '%'; }
  function levelsText(q) { var r = Math.round(q * 10) / 10; return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r).toFixed(1) + ' levels'; }
  function coachMove(m, level) {
    return [h('b', { text: m.name }), m.cards.length ? h('span', { class: 'cmini' }, m.cards.map(function (c) { var e = cardEl(c, 'mini'); e.classList.toggle('wild', G.isWild(c, level)); return e; })) : null,
      h('span', { class: 'odds', text: 'Win chance ' + pct(m.win) + ' · about ' + levelsText(m.q) })];
  }
  function showAdvice(a) {
    var next = a.options[1];
    overlay([h('h2', { text: '🎓 What the coach would do' })].concat(a.options.map(function (m, i) {
      var why = i === 0 ? h('span', { class: 'why', text: (next.q > m.q - 0.05 && !m.out ? 'Very close to the next choice. ' : '') + Coach.why(m, next, a.ctx, seatNames(), 'The next choice').join(' ') }) : null;
      return h('button', { class: 'coachrow' + (i === 0 ? ' top' : ''), id: 'coach-pick-' + i, onclick: function () {
        closeOverlay(); selected = {}; m.cards.forEach(function (c) { selected[c.id] = 1; }); renderGame();
        if (m.kind === 'pass') toast('Tap Pass to go with this.');
      } }, coachMove(m, a.ctx.level).concat([why]));
    })).concat([
      h('p', { class: 'note', text: 'Tap a choice to pick up those cards. The coach sees only what you can see.' }),
      coachLast ? h('button', { class: 'btn small', text: 'How was my last move?', onclick: function () { showVerdicts([coachLast], 'Your last move'); } }) : null,
      h('button', { class: 'btn', text: 'Close', onclick: closeOverlay })
    ]), 'coach');
  }
  function showVerdicts(list, title, back) {
    var names = seatNames();
    overlay([h('h2', { text: '🎓 ' + title })].concat(list.map(function (a) {
      var fine = a.grade === 'best';
      return h('div', { class: 'coachrow verdict' }, [
        h('span', { class: 'grade g-' + a.grade, text: Coach.label(a.grade) }),
        h('span', { class: 'when', text: a.yours.kind === 'return' ? 'Returning a tribute card' : a.ctx.last ? 'On ' + (names[a.ctx.last.seat]) + '\'s ' + a.ctx.last.name : 'You had the lead' })
      ].concat([h('span', { class: 'lab', text: 'You' })], coachMove(a.yours, a.ctx.level), fine ? [h('span', { class: 'why', text: 'The coach would do the same, or something just as good.' })]
        : [h('span', { class: 'lab', text: 'Coach' })].concat(coachMove(a.best, a.ctx.level), [h('span', { class: 'why', text: Coach.why(a.best, a.yours, a.ctx, names, 'Your play').join(' ') })])));
    })).concat([h('button', { class: 'btn primary', text: back ? 'Back' : 'Close', onclick: back || closeOverlay })]), 'coach');
  }
  function handMoves() { return coachLog.filter(function (a) { return a.ctx.handNo === view.handNo; }); }
  function coachSummary() {
    var all = handMoves(), ok = all.filter(function (a) { return a.grade === 'best' || a.grade === 'good'; }).length;
    return '🎓 Coach: ' + ok + ' of your ' + all.length + (all.length === 1 ? ' decision was' : ' decisions were') + ' good or best.';
  }
  function reviewHand() {
    var worst = handMoves().filter(function (a) { return a.grade === 'slip' || a.grade === 'miss'; }).sort(function (x, y) { return y.loss - x.loss; }).slice(0, 4);
    if (!worst.length) return toast('Nothing to fix: every decision this hand was good or best.');
    showVerdicts(worst, worst.length === 1 ? 'The move that cost most' : 'The moves that cost most', showResult);
  }

  // ---------- overlays ----------
  function overlay(kids, kind) {
    closeOverlay();
    app.appendChild(h('div', { class: 'overlay', 'data-kind': kind || 'info', role: 'dialog', 'aria-modal': 'true' }, [h('div', { class: 'sheet' }, kids)]));
  }
  function closeOverlay() { var o = app.querySelector('.overlay'); if (o) o.remove(); }

  // Both teams' climb from 2 to A. The team that just moved slides from its old level to the new one.
  var TRACK = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  function levelTrack(v, r) {
    var myTeam = G.team(v.seat);
    return h('div', { class: 'track' }, [myTeam, 1 - myTeam].map(function (t) {
      var now = v.levels[t], from = t === r.winnerTeam && !r.gameOver ? now - r.up : now;
      var row = h('div', { class: 'trackrow t' + (t === myTeam ? 0 : 1) }, [h('span', { class: 'who', text: t === myTeam ? 'Us' : 'Them' })]);
      var pips = h('div', { class: 'pips' });
      TRACK.forEach(function (lv, i) {
        var cls = 'pip' + (lv <= from ? ' on' : lv <= now ? ' on rise' : '') + (lv === now ? ' here' : '') + (lv === 14 ? ' goal' : '');
        var e = h('span', { class: cls, text: lv === now || lv === 14 ? G.rankName(lv) : '' });
        if (lv > from && lv <= now) e.style.animationDelay = (350 + (lv - from) * 220) + 'ms';
        pips.appendChild(e);
      });
      row.appendChild(pips);
      return row;
    }));
  }
  function confetti(n) {
    var colors = ['#e9b949', '#6fc3ff', '#ff9d7a', '#fbf8ef', '#7be0a6', '#c2262e'];
    var box = h('div', { class: 'confetti', 'aria-hidden': 'true' });
    for (var i = 0; i < n; i++) {
      var p = h('i');
      p.style.left = (Math.random() * 100) + '%';
      p.style.background = colors[i % colors.length];
      p.style.animationDelay = (Math.random() * 0.6) + 's';
      p.style.animationDuration = (1.6 + Math.random() * 1.4) + 's';
      p.style.setProperty('--x', (Math.random() * 120 - 60) + 'px');
      p.style.setProperty('--r', (Math.random() * 720 - 360) + 'deg');
      box.appendChild(p);
    }
    return box;
  }
  function recap(v, r) {
    var st = fx.stats && fx.stats.handNo === v.handNo ? fx.stats : null;
    if (!st) return null;
    var bits = [];
    bits.push(st.bombs === 0 ? 'No bombs this hand.' : st.bombs === 1 ? '1 bomb this hand.' : st.bombs + ' bombs this hand!');
    if (st.best) bits.push('Biggest blast: ' + G.comboName(st.best.combo) + ' by ' + (st.best.seat === v.seat ? 'you' : v.seats[st.best.seat].name) + '.');
    var most = 0, top = -1;
    st.tricks.forEach(function (n, s) { if (n > most) { most = n; top = s; } });
    if (most >= 3) bits.push((top === v.seat ? 'You' : v.seats[top].name) + ' took the most tricks (' + most + ').');
    return h('p', { class: 'recap', text: bits.join(' ') });
  }

  // The cards each player was still holding. Computers' are always open; a person chooses.
  function leftCards(v, r) {
    if (!v.left) return null;
    var level = r.level || v.level, rows = [];
    function cards(list) { return h('div', { class: 'leftcards' }, list.map(function (c) { return cardEl(c, 'mini', level); })); }
    function row(s, note, kids) { rows.push(h('div', { class: 'leftrow', 'data-seat': s }, [h('div', { class: 'lefthead' }, [h('b', { text: s === v.seat ? 'Your ' + count(v.hand.length) : v.seats[s].name }), h('span', { text: note })])].concat(kids || []))); }
    function count(n) { return n + (n === 1 ? ' card' : ' cards'); }
    r.order.forEach(function (s) {
      var l = v.left[s];
      if (!l || s === v.seat) return;
      if (l.cards) row(s, count(l.n), [cards(l.cards)]);
      else row(s, l.state === 'ask' ? 'choosing whether to show ' + count(l.n) : 'kept ' + count(l.n) + ' private');
    });
    var me = v.left[v.seat];
    if (me && withPeople(v)) {
      var choose = function (yes) { return function () { ctrl.act({ type: 'show', yes: yes }); }; };
      row(v.seat, me.state === 'shown' ? 'everyone can see them' : me.state === 'hidden' ? 'only you can see them' : 'show them to everyone?', [
        cards(v.hand),
        me.state === 'shown' ? null : h('div', { class: 'row' }, [
          me.state === 'ask' ? h('button', { class: 'btn small', id: 'btn-hide-left', text: 'Keep private', onclick: choose(false) }) : null,
          h('button', { class: 'btn small', id: 'btn-show-left', text: me.state === 'ask' ? 'Show my cards' : 'Show them after all', onclick: choose(true) })
        ])
      ]);
    }
    return rows.length ? h('div', { class: 'leftbox' }, [h('h3', { text: 'Cards left in hand' })].concat(rows)) : null;
  }

  function showResult() {
    var v = view, r = v.result, myTeam = G.team(v.seat);
    if (!r) return;
    // redrawn when someone shows their cards: stay scrolled where you were, without replaying the climb
    var old = app.querySelector('.overlay[data-kind=result] .sheet'), at = old ? old.scrollTop : 0;
    var won = r.winnerTeam === myTeam;
    var double = r.order.length > 1 && G.team(r.order[1]) === r.winnerTeam;
    var title = r.gameOver ? (won ? '🏆 Your team passed A. You win the match!' : 'The opponents passed A and win the match.')
      : won ? (double && r.up ? '🎉 Double win! Your team goes up ' + r.up : '🎉 Your team wins the hand') : (double ? 'Ouch. The opponents finish 1st and 2nd' : 'The opponents win the hand');
    var detail = r.gameOver ? '' : r.up ? (won ? 'Your team goes' : 'They go') + ' up ' + r.up + (r.up === 1 ? ' level' : ' levels') + '. Next hand is played at level ' + G.rankName(v.level) + '.'
      : (won ? 'Your team' : 'They') + ' now ' + (won ? 'calls' : 'call') + ' the level. Next hand is played at level ' + G.rankName(v.level) + '.';
    if (!r.gameOver && won && v.levels[myTeam] === 14) detail += ' Now win a hand at A to take the match!';
    else if (!r.gameOver && !won && v.levels[1 - myTeam] === 14) detail += ' They are at A. Stop them!';
    var canNext = ctrl.mode === 'local' || (room && room.you.isHost);
    overlay([
      h('h2', { class: won ? 'won' : '', text: title }),
      h('ol', null, r.order.map(function (s, i) {
        var tied = i >= v.finished.length && r.order.length - v.finished.length === 2;
        var nm = s === v.seat ? (v.seats[s].name === 'You' ? 'You' : v.seats[s].name + ' (you)') : v.seats[s].name;
        return h('li', { class: 'big' }, [nm + (tied ? ' · still holding cards' : '') + ' ', teamTag(G.team(s), myTeam)]);
      })),
      leftCards(v, r),
      levelTrack(v, r),
      detail ? h('p', { text: detail }) : null,
      recap(v, r),
      chatterQuote(),
      coachOn() && handMoves().length ? h('div', { class: 'coachsum' }, [h('p', { id: 'coach-sum', text: coachSummary() }), h('button', { class: 'btn small', id: 'btn-review', text: 'Review my moves', onclick: reviewHand })]) : null,
      r.note ? h('p', { text: r.note }) : null,
      r.gameOver
        ? h('div', { class: 'row' }, [h('button', { class: 'btn', text: 'Menu', onclick: function () { ctrl.leave(); } }), canNext ? h('button', { class: 'btn primary', id: 'btn-again', text: 'Play again', onclick: function () { ctrl.restart(); } }) : null])
        : (canNext ? h('button', { class: 'btn primary', id: 'btn-next', text: 'Deal next hand', onclick: function () { ctrl.act({ type: 'next' }); } })
          : h('p', { text: 'Waiting for the host to deal the next hand.' })),
      h('button', { class: 'btn small', text: 'Look at the table', onclick: function () { dismissedResult = v.handNo; closeOverlay(); showPeekBar(); } })
    ], 'result');
    if (old) { var sheet = app.querySelector('.overlay .sheet'); sheet.classList.add('again'); sheet.scrollTop = at; }
    // confetti falls over the whole table once per result, not again when the result is reopened
    if (won && fx.confettiFor !== v.handNo) { fx.confettiFor = v.handNo; app.querySelector('.overlay').prepend(confetti(r.gameOver ? 90 : double ? 60 : 36)); }
  }
  function showPeekBar() { toast('Open the menu (☰) to bring the result back.'); }

  // Who the computer players are, swappable mid-game (solo, or by the host of an online room).
  function botLevels(v) {
    var bots = [1, 2, 3].map(function (d) { return (v.seat + d) % 4; }).filter(function (s) { return v.seats[s].type === 'bot'; });
    if (!bots.length) return null;
    var can = ctrl.canSetSkill();
    var where = function (s) { return s === G.partner(v.seat) ? 'partner' : (s === (v.seat + 1) % 4 ? 'right' : 'left'); };
    var taken = v.seats.map(function (s) { return s.type === 'bot' && s.char; }).filter(Boolean);
    return h('div', { class: 'botlevels' }, [h('p', { text: can ? 'Computer players (tap Swap to bring in someone else)' : 'Computer players (the host can swap them)' })].concat(bots.map(function (s) {
      var seat = v.seats[s], c = C.get(seat.char);
      var who = h('span', { class: 'who' }, [h('span', { class: 'nmrow' }, [h('span', { class: 'tag t' + (G.team(s) === G.team(v.seat) ? 0 : 1), text: where(s) }), h('b', { text: ' ' + seat.name })]),
        c ? meterEl(c) : h('span', { class: 'title', text: skillLabel(seat.skill) })]);
      var row = [faceEl(seat.char, 40), who];
      if (can) row.push(h('button', { class: 'btn small', id: 'swap-seat-' + s, text: 'Swap', onclick: function () {
        pickCharacter({ heading: 'Who should play ' + (where(s) === 'partner' ? 'as your partner' : 'on your ' + where(s)) + '?', current: c && c.id, taken: taken.filter(function (id) { return !c || id !== c.id; }), cancel: showGameMenu }, function (id) {
          ctrl.setChar(s, id); closeOverlay();
        });
      } }));
      return h('div', { class: 'seatrow' }, row);
    })));
  }

  // speaker button: cycles sound and music, effects only, and off
  function soundBtn() {
    return h('button', { class: 'iconbtn', id: 'sound-btn', 'aria-label': A.label(), title: A.label(), text: A.icon(), onclick: function (e) {
      A.cycle(); e.currentTarget.textContent = A.icon(); e.currentTarget.setAttribute('aria-label', A.label()); toast(A.label());
    } });
  }

  function showGameMenu() {
    var v = view;
    overlay([
      h('h2', { text: 'Game menu' }),
      (v.phase === 'handOver' || v.phase === 'gameOver') ? h('button', { class: 'btn primary', text: 'Show hand result', onclick: function () { dismissedResult = 0; showResult(); } }) : null,
      groups.length ? h('button', { class: 'btn', id: 'btn-ungroup-all', text: 'Ungroup all my cards (' + groups.length + (groups.length > 1 ? ' groups)' : ' group)'), onclick: function () { closeOverlay(); ungroupAll(); } }) : null,
      botLevels(v),
      ctrl.mode === 'online' && room && v.seats.some(function (s) { return s.type === 'bot'; }) ? h('button', { class: 'btn', id: 'invite-mid', text: 'Invite a friend to take a computer\'s seat', onclick: function () {
        var link = location.origin + location.pathname + '?room=' + room.code;
        var done = function () { toast('Invite link copied. Your friend can take over any computer player.'); };
        try { navigator.clipboard.writeText(link).then(done, function () { toast(link); }); } catch (e) { toast(link); }
      } }) : null,
      ctrl.mode === 'online' ? h('button', { class: 'btn', id: 'stats-game', text: '📊 Player stats', onclick: showStats }) : null,
      h('p', { text: 'Recent plays' }),
      h('div', null, v.log.slice(-12).reverse().map(function (l) { return h('div', { class: 'logline', text: l.msg }); })),
      h('button', { class: 'btn', text: 'How to play', onclick: showRules }),
      h('button', { class: 'btn', id: 'sound-menu', text: A.icon() + ' ' + A.label() + ' (tap to change)', onclick: function (e) { A.cycle(); e.currentTarget.textContent = A.icon() + ' ' + A.label() + ' (tap to change)'; renderGame(); } }),
      h('button', { class: 'btn', id: 'btn-suits', text: 'Suit colours: ' + (fourColor() ? 'four (♦ blue, ♣ green)' : 'two (red and black)'), onclick: function () {
        store('gd.twocolor', fourColor() ? '1' : null); renderGame(); showGameMenu();
      } }),
      h('button', { class: 'btn', id: 'btn-autopass', text: 'Auto pass when nothing in your hand beats the play: ' + (autoPassOn(v) ? 'on' : 'off'), onclick: function () {
        var on = !autoPassOn(v), people = withPeople(v);
        store(autoPassKey(v), people ? (on ? '1' : null) : (on ? null : '0')); checkAutoPass(view); renderGame(); showGameMenu();
      } }),
      h('p', { class: 'note', text: 'You always pass automatically when you have too few cards to beat the play.' + (withPeople(v) ? ' With other people at the table this switch starts off.' : '') }),
      ctrl.mode === 'local' ? h('button', { class: 'btn', id: 'btn-coach-toggle', text: '🎓 Coach: ' + (coachOn() ? 'on' : 'off'), onclick: function () {
        store('gd.coach', coachOn() ? '0' : '1'); coachLast = null; renderGame(); showGameMenu();
      } }) : null,
      h('button', { class: 'btn', id: 'btn-chatter', text: 'Computer chatter: ' + (chatterOn() ? 'on' : 'off'), onclick: function () {
        store('gd.quiet', chatterOn() ? '1' : null);
        if (!chatterOn()) Object.keys(bubbles).forEach(function (s) { if (!bubbles[s].person) delete bubbles[s]; });
        showGameMenu();
      } }),
      ctrl.mode === 'online' ? h('button', { class: 'btn', id: 'btn-talk-toggle', text: 'Player chat: ' + (talkOn() ? 'on' : 'off'), onclick: function () {
        store('gd.nochat', talkOn() ? '1' : null);
        if (!talkOn()) Object.keys(bubbles).forEach(function (s) { if (bubbles[s].person) delete bubbles[s]; });
        showGameMenu();
      } }) : null,
    ].concat(ctrl.mode === 'local' ? [h('button', { class: 'btn', text: 'Save and go to menu', onclick: function () { ctrl.leave(); } })] : roomExits(true))
      .concat([h('button', { class: 'btn primary', text: 'Back to the table', onclick: closeOverlay })]));
  }

  // Ways out of an online room. Leaving for now keeps your seat and the team levels; the room
  // stays until the host closes it. Giving up the seat and closing the room each ask first.
  function roomExits(inGame) {
    var isHost = room && room.you && room.you.isHost, back = inGame ? showGameMenu : closeOverlay;
    function ask(title, text, yes, go) {
      overlay([h('h2', { text: title }), h('p', { text: text }), h('div', { class: 'row' }, [
        h('button', { class: 'btn', text: 'Cancel', onclick: back }),
        h('button', { class: 'btn primary danger', text: yes, onclick: function () { closeOverlay(); go(); } })
      ])]);
    }
    return [
      h('button', { class: 'btn', id: 'leave-for-now', text: 'Leave for now (keep my seat)', onclick: function () { var code = room.code; ctrl.leave(); toast('Room ' + code + ' is saved. Come back from the menu any time.'); } }),
      inGame ? h('button', { class: 'btn small', id: 'give-seat', text: 'Hand my seat to a computer', onclick: function () {
        ask('Hand your seat to a computer?', 'A computer player takes over your cards for the rest of this game, and you leave the room.', 'Hand it over', ctrl.giveUp);
      } }) : (!isHost ? h('button', { class: 'btn small', id: 'give-seat', text: 'Give up my seat', onclick: ctrl.giveUp }) : null),
      isHost ? h('button', { class: 'btn small', id: 'close-room', text: 'Close room for everyone', onclick: function () {
        ask('Close room ' + room.code + '?', 'This removes the room for everyone, including the team levels' + (inGame ? ' and the hand in progress' : '') + '. It cannot be undone.', 'Close room', ctrl.closeRoom);
      } }) : null
    ];
  }

  window.addEventListener('resize', function () { if (view) renderGame(); });

  // ---------- minimized or switched away ----------
  // While the page is hidden nothing on the table may act for the player, and the
  // first moment back is guarded too: taps and key presses that were queued while
  // the app was in the background (or the tap that brought it back) are dropped.
  var shownAt = 0, GUARD_MS = 700;
  function inputBlocked() { return document.hidden || Date.now() - shownAt < GUARD_MS; }
  function guard(e) {
    if (!inputBlocked() || !view) return;
    var t = e.target;
    if (t && t.closest && t.closest('#app')) { e.preventDefault(); e.stopPropagation(); }
  }
  ['click', 'keydown', 'touchstart', 'pointerdown'].forEach(function (k) { document.addEventListener(k, guard, true); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      // a focused Pass or Play button would otherwise answer Enter or Space later
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      if (pinch) endPinch();
    } else {
      shownAt = Date.now();
      if (ctrl && ctrl.resume) ctrl.resume();
    }
  });
  window.addEventListener('pagehide', function () { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); });
  showMenu();
})();
