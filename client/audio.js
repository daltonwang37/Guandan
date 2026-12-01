/* Guandan sounds: every effect and the background music are synthesised live with the
   Web Audio API, so there are no audio files to load or license.
   Phones only allow sound after a tap, so the audio context is created (or resumed)
   on the first touch, click or key press. On iPhone the ring/silent switch also mutes it.
   Modes: 'all' (effects and music), 'fx' (effects only), 'off'. The choice is remembered. */
(function (root) {
  'use strict';
  var MODES = ['all', 'fx', 'off'];
  var ctx = null, master = null, fxBus = null, musicBus = null, noiseBuf = null;
  var mode = 'all', listeners = [], unlocked = false;
  try { var saved = localStorage.getItem('gd.sound'); if (MODES.indexOf(saved) >= 0) mode = saved; } catch (e) {}

  function ensure() {
    if (ctx) return ctx;
    var AC = root.AudioContext || root.webkitAudioContext;
    if (!AC) return null;
    try { ctx = new AC(); } catch (e) { return null; }
    master = ctx.createGain(); master.gain.value = 0.9;
    // a gentle limiter keeps stacked bombs and fanfares from clipping on phone speakers
    var comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.2;
    master.connect(comp); comp.connect(ctx.destination);
    fxBus = ctx.createGain(); fxBus.gain.value = mode === 'off' ? 0 : 1; fxBus.connect(master);
    musicBus = ctx.createGain(); musicBus.gain.value = 0; musicBus.connect(master);
    var len = ctx.sampleRate * 1.5;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  // Called from the first user gesture: create or resume the context and play a silent
  // buffer, which is what iOS Safari needs to start audio output.
  function unlock() {
    if (!ensure()) return;
    unlocked = true;
    if (ctx.state !== 'running') { try { ctx.resume(); } catch (e) {} }
    try { var s = ctx.createBufferSource(); s.buffer = ctx.createBuffer(1, 1, 22050); s.connect(ctx.destination); s.start(0); } catch (e) {}
    syncMusic();
  }
  ['pointerdown', 'touchend', 'keydown', 'click'].forEach(function (ev) {
    root.addEventListener(ev, unlock, { capture: true, passive: true });
  });
  document.addEventListener('visibilitychange', function () {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });

  // a context still resuming from this very tap is fine: its sounds start a moment later
  function ready() { return unlocked && ctx.state !== 'closed' && mode !== 'off' && !document.hidden; }

  // ---------- building blocks ----------
  function env(g, t, vol, attack, dur) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + dur);
  }
  // a single oscillator note; to = optional end frequency for a sweep
  function tone(o) {
    var t = o.t, osc = ctx.createOscillator(), g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + (o.sweep || o.dur));
    if (o.detune) osc.detune.value = o.detune;
    env(g, t, o.vol || 0.2, o.attack || 0.005, o.dur);
    var out = g;
    if (o.lp) { var f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = o.lp; g.connect(f); out = f; }
    osc.connect(g); out.connect(o.bus || fxBus);
    osc.start(t); osc.stop(t + (o.attack || 0.005) + o.dur + 0.05);
  }
  function noise(o) {
    var t = o.t, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noiseBuf;
    src.playbackRate.value = o.rate || 1;
    f.type = o.filter || 'bandpass';
    f.frequency.setValueAtTime(o.f || 2000, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    f.Q.value = o.q || 1;
    env(g, t, o.vol || 0.2, o.attack || 0.002, o.dur);
    src.connect(f); f.connect(g); g.connect(o.bus || fxBus);
    src.start(t, Math.random() * 0.5); src.stop(t + (o.attack || 0.002) + o.dur + 0.05);
  }
  // soft bell: sine with a quieter inharmonic partial
  function bell(f, t, vol, dur) {
    tone({ t: t, f: f, vol: vol, dur: dur || 0.6, attack: 0.004 });
    tone({ t: t, f: f * 2.76, vol: vol * 0.18, dur: (dur || 0.6) * 0.4, attack: 0.002 });
  }
  // brassy note for fanfares: two detuned saws through a lowpass
  function brass(f, t, vol, dur) {
    tone({ t: t, f: f, type: 'sawtooth', vol: vol, dur: dur, attack: 0.03, lp: 1800, detune: -6 });
    tone({ t: t, f: f, type: 'sawtooth', vol: vol * 0.8, dur: dur, attack: 0.03, lp: 1800, detune: 7 });
  }
  function hz(midi) { return 440 * Math.pow(2, (midi - 69) / 12); }
  function jitter(x, amt) { return x * (1 + (Math.random() - 0.5) * amt); }

  // ---------- effects ----------
  var FX = {
    // a card hitting the felt: a papery snap and a small low thump
    card: function (t, o) {
      var n = (o && o.count) || 1, loud = (o && o.mine) ? 1 : 0.8;
      var hits = Math.min(n, 4);
      for (var i = 0; i < hits; i++) {
        var ti = t + i * 0.028;
        noise({ t: ti, f: jitter(2600, 0.3), q: 0.8, vol: 0.45 * loud, dur: 0.07 });
        noise({ t: ti, f: 900, filter: 'lowpass', vol: 0.18 * loud, dur: 0.05 });
      }
      tone({ t: t, f: jitter(150, 0.1), to: 70, vol: 0.3 * loud, dur: 0.09 });
    },
    // cards being dealt around the table
    deal: function (t) {
      for (var i = 0; i < 14; i++) {
        var ti = t + i * 0.055 + Math.random() * 0.01;
        noise({ t: ti, f: jitter(3200, 0.25), q: 1.2, vol: 0.13, dur: 0.045 });
      }
      noise({ t: t + 14 * 0.055, f: 1400, q: 0.7, vol: 0.12, dur: 0.12 }); // squaring the pile
    },
    select: function (t) { tone({ t: t, f: jitter(1700, 0.05), vol: 0.05, dur: 0.03 }); },
    deselect: function (t) { tone({ t: t, f: 1250, vol: 0.04, dur: 0.03 }); },
    // a soft knuckle knock on the table
    pass: function (t) {
      tone({ t: t, f: 210, to: 160, vol: 0.3, dur: 0.08, type: 'triangle' });
      noise({ t: t, f: 600, q: 2, vol: 0.1, dur: 0.04 });
    },
    // it's your move
    turn: function (t) { bell(hz(76), t, 0.13, 0.5); bell(hz(83), t + 0.11, 0.12, 0.7); },
    // ordinary bomb: a deep boom with a rumble tail
    bomb: function (t, o) {
      var big = (o && o.size) ? Math.min(1.5, 0.8 + (o.size - 4) * 0.12) : 1;
      tone({ t: t, f: 120, to: 32, sweep: 0.5, vol: 0.55 * big, dur: 0.7, type: 'sine' });
      tone({ t: t, f: 70, to: 28, sweep: 0.8, vol: 0.3 * big, dur: 1.0, type: 'triangle' });
      noise({ t: t, f: 2400, to: 90, filter: 'lowpass', vol: 0.5 * big, dur: 0.9, q: 0.7 });
      noise({ t: t, f: 5000, q: 0.5, vol: 0.18, dur: 0.06 });
    },
    // straight flush: bomb plus a rising sparkle
    sf: function (t) {
      FX.bomb(t, { size: 6 });
      [72, 76, 79, 84, 88].forEach(function (m, i) { bell(hz(m), t + 0.15 + i * 0.07, 0.1, 0.5); });
    },
    // four jokers: two booms and a fanfare
    jokerbomb: function (t) {
      FX.bomb(t, { size: 8 });
      FX.bomb(t + 0.32, { size: 8 });
      [60, 64, 67, 72].forEach(function (m, i) { brass(hz(m), t + 0.55 + i * 0.1, 0.07, 0.35); });
      brass(hz(72), t + 0.95, 0.08, 0.9); brass(hz(76), t + 0.95, 0.06, 0.9); brass(hz(79), t + 0.95, 0.06, 0.9);
      [84, 88, 91, 96].forEach(function (m, i) { bell(hz(m), t + 1.0 + i * 0.06, 0.07, 0.5); });
    },
    // you or your partner went out
    outGood: function (t) { [72, 76, 79, 84].forEach(function (m, i) { tone({ t: t + i * 0.075, f: hz(m), type: 'triangle', vol: 0.16, dur: 0.35 }); }); },
    // an opponent went out
    outBad: function (t) { [67, 63].forEach(function (m, i) { tone({ t: t + i * 0.13, f: hz(m), type: 'triangle', vol: 0.15, dur: 0.35 }); }); },
    // tribute handed over: a coin-like double ding
    tribute: function (t) { bell(hz(83), t, 0.12, 0.25); bell(hz(88), t + 0.09, 0.14, 0.6); },
    // a card returned
    returned: function (t) { bell(hz(79), t, 0.18, 0.35); },
    // anti-tribute: the big jokers refuse the tribute, a defiant brass call
    anti: function (t) {
      brass(hz(55), t, 0.09, 0.22); brass(hz(62), t, 0.07, 0.22);
      brass(hz(55), t + 0.24, 0.09, 0.14); brass(hz(62), t + 0.24, 0.07, 0.14);
      brass(hz(60), t + 0.4, 0.1, 0.7); brass(hz(64), t + 0.4, 0.08, 0.7); brass(hz(67), t + 0.4, 0.08, 0.7);
      tone({ t: t, f: 90, to: 50, vol: 0.3, dur: 0.3 });
    },
    handWin: function (t) {
      [60, 64, 67].forEach(function (m, i) { brass(hz(m), t + i * 0.12, 0.08, 0.2); });
      [60, 64, 67, 72].forEach(function (m) { brass(hz(m), t + 0.38, 0.07, 0.9); });
      [79, 84, 88].forEach(function (m, i) { bell(hz(m), t + 0.42 + i * 0.08, 0.06, 0.6); });
    },
    handLose: function (t) {
      [64, 62, 60].forEach(function (m, i) { tone({ t: t + i * 0.22, f: hz(m), type: 'triangle', vol: 0.14, dur: 0.35, lp: 1400 }); });
      tone({ t: t + 0.66, f: hz(55), type: 'triangle', vol: 0.12, dur: 0.8, lp: 1200 });
    },
    matchWin: function (t) {
      var seq = [[60, 0], [64, 0.13], [67, 0.26], [72, 0.39], [67, 0.6], [72, 0.73]];
      seq.forEach(function (s) { brass(hz(s[0]), t + s[1], 0.08, 0.18); });
      [60, 64, 67, 72, 76].forEach(function (m) { brass(hz(m), t + 0.95, 0.06, 1.6); });
      for (var i = 0; i < 10; i++) bell(hz(84 + [0, 4, 7, 12, 16][i % 5]), t + 1.0 + i * 0.09, 0.05, 0.6);
      tone({ t: t + 0.95, f: 80, to: 40, vol: 0.25, dur: 0.6 });
    },
    matchLose: function (t) {
      // a gentle "wah wah wah wahhh"
      [[63, 0], [62, 0.38], [61, 0.76]].forEach(function (s) { brass(hz(s[0] - 12), t + s[1], 0.09, 0.3); });
      var o = ctx.createOscillator(), g = ctx.createGain(), lfo = ctx.createOscillator(), lg = ctx.createGain(), f = ctx.createBiquadFilter();
      o.type = 'sawtooth'; o.frequency.value = hz(48); f.type = 'lowpass'; f.frequency.value = 1100;
      lfo.frequency.value = 6; lg.gain.value = 4; lfo.connect(lg); lg.connect(o.frequency);
      env(g, t + 1.14, 0.12, 0.05, 1.2);
      o.connect(f); f.connect(g); g.connect(fxBus);
      o.start(t + 1.14); lfo.start(t + 1.14); o.stop(t + 2.5); lfo.stop(t + 2.5);
    }
  };

  function play(name, opts) {
    if (!ready() || !FX[name]) return;
    if (root.__gdSoundLog) root.__gdSoundLog.push(name); // used by tests
    try { FX[name](ctx.currentTime + 0.01 + ((opts && opts.delay) || 0), opts); } catch (e) {}
  }

  // ---------- background music ----------
  // A slow, quiet loop in A minor pentatonic: a soft pad, a plucked bass and a sparse
  // melody that is re-rolled every bar, so it never repeats exactly.
  var music = { want: false, timer: null, next: 0, step: 0 };
  var BPM = 84, EIGHTH = 60 / BPM / 2;
  var CHORDS = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // Am F C G
  var SCALE = [69, 72, 74, 76, 79, 81, 84];
  var lastNote = 3;

  function schedule() {
    var horizon = ctx.currentTime + 0.4;
    while (music.next < horizon) {
      var t = music.next, s = music.step, bar = Math.floor(s / 8) % 4, beat = s % 8, chord = CHORDS[bar];
      if (beat === 0) {
        chord.forEach(function (m) { tone({ t: t, f: hz(m), type: 'triangle', vol: 0.05, attack: 0.5, dur: 8 * EIGHTH, bus: musicBus, lp: 900 }); });
        tone({ t: t, f: hz(chord[0] - 12), vol: 0.16, dur: 1.1, bus: musicBus });
      }
      if (beat === 4) tone({ t: t, f: hz(chord[0] - 12 + 7), vol: 0.1, dur: 0.8, bus: musicBus });
      if (beat === 2 || beat === 6) noise({ t: t, f: 7000, q: 0.6, vol: 0.025, dur: 0.03, bus: musicBus });
      var p = beat % 2 === 0 ? 0.55 : 0.25;
      if (Math.random() < p) {
        lastNote = Math.max(0, Math.min(SCALE.length - 1, lastNote + [-2, -1, -1, 1, 1, 2, 0][Math.floor(Math.random() * 7)]));
        var f = hz(SCALE[lastNote]);
        tone({ t: t, f: f, type: 'triangle', vol: 0.08, dur: 0.5, bus: musicBus });
        tone({ t: t, f: f * 2, vol: 0.02, dur: 0.25, bus: musicBus });
      }
      music.step++;
      music.next += EIGHTH;
    }
  }
  function syncMusic() {
    if (!ctx) return;
    var on = music.want && mode === 'all' && unlocked;
    var now = ctx.currentTime;
    musicBus.gain.cancelScheduledValues(now);
    musicBus.gain.setTargetAtTime(on ? 0.55 : 0, now, on ? 0.6 : 0.15);
    if (on && !music.timer) {
      music.next = now + 0.1; music.step = 0;
      music.timer = setInterval(function () { if (ctx.state === 'running') schedule(); }, 120);
    } else if (!on && music.timer) {
      var stopAt = setTimeout(function () { if (!(music.want && mode === 'all')) { clearInterval(music.timer); music.timer = null; } }, 800);
      void stopAt;
    }
  }
  function setMusic(on) { if (music.want === !!on) return; music.want = !!on; syncMusic(); }

  // ---------- settings ----------
  function setMode(m) {
    if (MODES.indexOf(m) < 0) return;
    mode = m;
    try { localStorage.setItem('gd.sound', m); } catch (e) {}
    if (ctx) fxBus.gain.setTargetAtTime(m === 'off' ? 0 : 1, ctx.currentTime, 0.02);
    syncMusic();
    listeners.forEach(function (fn) { fn(m); });
  }
  function cycle() { setMode(MODES[(MODES.indexOf(mode) + 1) % MODES.length]); return mode; }

  // ---------- game events ----------
  // Compares the previous table view with the new one and plays what happened in between.
  // Works the same for local games and online rooms, since both deliver views.
  function actKey(a) { return a ? a.type + ':' + (a.cards ? a.cards.map(function (c) { return c.id; }).join(',') : '') : ''; }
  function react(prev, v, team) {
    if (!ready() || !v) return;
    var me = v.seat, mine = team(me), d = 0;
    var returnsToMe = v.phase === 'return' && v.tribute && v.tribute.gifts.some(function (g) { return g.to === me && !g.returned; });
    var fresh = !prev || prev.handNo !== v.handNo;
    if (fresh) {
      var untouched = v.lastAct.every(function (a) { return !a; }) && !v.finished.length;
      if (!untouched) return; // joined or resumed mid-hand: stay quiet
      play('deal'); d = 0.95;
      if (v.tribute && v.tribute.anti) { play('anti', { delay: d }); d += 1.2; }
      else if (v.tribute && v.tribute.gifts.length) { play('tribute', { delay: d }); d += 0.7; }
      if ((v.phase === 'play' && v.turn === me) || returnsToMe) play('turn', { delay: d });
      return;
    }
    // return tribute
    var nRet = function (x) { return x.tribute ? x.tribute.gifts.filter(function (g) { return g.returned; }).length : 0; };
    if (nRet(v) > nRet(prev)) play('returned');
    // plays and passes
    var played = false;
    for (var s = 0; s < 4; s++) {
      var a = v.lastAct[s];
      if (!a || actKey(a) === actKey(prev.lastAct[s])) continue;
      played = true;
      if (a.type === 'pass') { play('pass'); continue; }
      var type = a.combo && a.combo.type;
      if (type === 'jokerbomb' || type === 'sf') play(type);
      else if (type === 'bomb') play('bomb', { size: a.cards.length });
      else play('card', { count: a.cards.length, mine: s === me });
      d = type === 'jokerbomb' ? 1.4 : type === 'bomb' || type === 'sf' ? 0.5 : 0.15;
    }
    // the last pass of a trick clears the table at once, so it never shows up as an act
    if (!played && v.phase === 'play' && prev.phase === 'play' && prev.trick && prev.trick.last && !v.trick) { play('pass'); d = 0.15; }
    // someone went out
    if (v.finished.length > prev.finished.length) {
      var who = v.finished[v.finished.length - 1];
      play(team(who) === mine ? 'outGood' : 'outBad', { delay: d + 0.1 }); d += 0.55;
    }
    // end of the hand or the match
    if (v.result && v.phase !== prev.phase && (v.phase === 'handOver' || v.phase === 'gameOver')) {
      var won = v.result.winnerTeam === mine;
      play(v.phase === 'gameOver' ? (won ? 'matchWin' : 'matchLose') : (won ? 'handWin' : 'handLose'), { delay: d + 0.2 });
      return;
    }
    // your move
    var myTurn = v.phase === 'play' && v.turn === me && v.hand.length;
    var wasMyTurn = prev.phase === 'play' && prev.turn === me;
    if ((myTurn && !wasMyTurn) || (returnsToMe && prev.phase !== 'return')) play('turn', { delay: d + 0.1 });
  }

  root.GuandanAudio = {
    play: play, unlock: unlock, react: react, setMusic: setMusic, setMode: setMode, cycle: cycle,
    mode: function () { return mode; },
    icon: function () { return mode === 'all' ? '🔊' : mode === 'fx' ? '🔉' : '🔇'; },
    label: function () { return mode === 'all' ? 'Sound and music on' : mode === 'fx' ? 'Sound effects only' : 'Sound off'; },
    onChange: function (fn) { listeners.push(fn); },
    names: Object.keys(FX)
  };
})(window);
