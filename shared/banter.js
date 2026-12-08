/*
 * Table talk for computer players: short, family friendly teasing that reacts to
 * what just happened at the table. Pure functions, no timers or networking, so the
 * same code runs in the page (solo games) and in the room server (online games).
 *
 *   var before = Banter.snapshot(state);
 *   G.applyAction(state, seat, action);
 *   var line = Banter.react(before, state, seat, action, mem);  // { seat, text } or null
 *
 * `mem` is a small plain object kept with the game (it is saved as JSON). It holds
 * the cooldown so the bots do not chatter on every move, and recent lines so they
 * do not repeat themselves.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine'), require('./characters'));
  else root.GuandanBanter = factory(root.Guandan, root.GuandanCharacters);
})(typeof self !== 'undefined' ? self : this, function (G, C) {
  'use strict';

  // Each character (shared/characters.js) also has lines of its own for these moments,
  // which it uses most of the time, so every character sounds like itself.
  // {opp} is the name of the player being teased, {partner} the speaker's partner.
  var LINES = {
    hello: ['Good luck, everyone!', 'Let\'s have a good game!', 'Shuffle up and deal!'],
    bombMine: [
      'Boom! 💥', '炸! Hope you weren\'t attached to that trick.', 'Special delivery: one bomb.',
      'Sorry, did that scare you?', 'I was saving that just for you, {opp}.', 'Kaboom! Your turn to think.',
      'Bombs away! 💣', 'That one was for the snacks you didn\'t share, {opp}.'
    ],
    bombedMe: [
      'Hey! I was using that trick!', 'Wow, a bomb? I\'m flattered, {opp}.', 'Okay, okay, you win this round.',
      'My poor cards never saw it coming. 😅', 'Rude! …but nice play.', 'I\'ll remember that, {opp}. 🤨'
    ],
    beatOpp: [
      'Not so fast, {opp}!', 'Thanks for the warm-up, {opp}.', 'Mine now. 😎', 'Cute play. Mine\'s cuter.',
      'Is that all you\'ve got?', 'Ooh, so close, {opp}.', 'I\'ll take that, thank you.', '管上! Over the top.'
    ],
    forcedPass: [
      'Pass… for now.', 'I\'m just letting you feel good about yourself.', 'Saving my good cards for later. Really.',
      'Pass. Don\'t get used to it.', '要不起… can\'t touch that.', 'Hmm. I\'ll allow it.'
    ],
    partnerGood: [
      'Nice one, {partner}! 👏', 'That\'s my partner!', 'Teamwork makes the dream work.',
      'Beautiful, {partner}. Keep it coming.', '好牌! Great play, {partner}.'
    ],
    lowCards: [
      'Almost there… 👀', 'Better hurry, everyone.', 'Who wants to stop me? Anyone?', 'I can smell victory. Smells like dumplings.'
    ],
    outFirst: [
      '头游! First one out! 🥇', 'See you all at the finish line. I\'ll wait.', 'And that\'s how it\'s done!',
      'Out first! Somebody take notes.', 'Too easy. 😎'
    ],
    oppOutFirst: [
      'Lucky cards, {opp}. Lucky, lucky cards.', 'Fine, {opp}, enjoy it while it lasts.', 'Okay, {opp}, that was pretty good.',
      'Hmph. Beginner\'s luck, {opp}.'
    ],
    handWon: [
      'Up we go! 📈', 'Another level for the good guys.', 'Smooth sailing, partner!', '升级! Level up!', 'Too good. Too good.'
    ],
    lastPlace: [
      '末游 again… my cards are on strike.', 'Last place? I was being generous.', 'I meant to do that.',
      'Next hand, I\'m serious this time.', 'Somebody shuffled against me. 😤'
    ],
    payTribute: [
      'Here\'s your tribute. Don\'t spend it all at once.', '上供… my best card. Take good care of it.',
      'Ouch. Okay, fine. Enjoy, {opp}.', 'I\'ll be wanting that back.'
    ],
    getTribute: [
      'Ooh, a gift! You shouldn\'t have, {opp}.', 'Thank you for your generous tribute. 🙏', 'Mmm, the good stuff.',
      'Tribute accepted. You may continue.'
    ],
    antiTribute: [
      '抗贡! Two big jokers say no tribute today. 🃏🃏', 'No tribute for you! The jokers have spoken.',
      'Ha! We keep our cards this time.'
    ],
    gameWon: [
      'Past A! Champions! 🏆', 'GG everyone. Rematch? 😄', 'What a match! We\'ll go easy on you next time.'
    ],
    gameLost: [
      'GG. You got lucky… this time. 😉', 'Well played. I demand a rematch!', 'Okay, okay, you earned it. GG!'
    ],
    // answers to what a person says at the table (see answer() below); {opp} is the person
    answerTaunt: [
      'Big words, {opp}! Let\'s see the cards. 😏', 'Talk is cheap, {opp}. Bombs are not. 💣', 'Oh, it\'s ON now.',
      'We\'ll see who\'s laughing at the end, {opp}.', 'Careful, {opp}. I remember everything. 🤨', 'Cute. Very cute.',
      'I\'ve heard scarier things from a goldfish. 🐟', 'Says the one holding those cards, {opp}. 😉'
    ],
    answerNice: [
      'Thank you, {opp}! Same to you. 😊', 'Aw, {opp}, you\'re too kind.', 'Good manners! I like it.',
      'Right back at you, {opp}! 🤝', 'Such a polite table today. 😄'
    ],
    answerPartner: [
      'I\'ve got your back, {opp}! 💪', 'On it, partner!', 'Trust me, {opp}. I have a plan. Probably.',
      'Together we\'re unstoppable! 🙌', 'Say no more, {opp}.'
    ],
    cheerPartner: ['Ha! You tell them, {opp}! 😂', 'That\'s my partner! 🔥', 'Ooh, {opp} is fired up today!', 'What they said! 👆']
  };

  // How often each kind of moment gets a line, and whether it may break the cooldown.
  var CHANCE = {
    bombMine: [0.55, true], bombedMe: [0.45, true], beatOpp: [0.12, false], forcedPass: [0.07, false],
    partnerGood: [0.12, false], lowCards: [0.25, false], outFirst: [0.8, true], oppOutFirst: [0.5, true],
    handWon: [0.6, true], lastPlace: [0.5, true], payTribute: [0.5, true], getTribute: [0.5, true],
    antiTribute: [0.9, true], gameWon: [0.9, true], gameLost: [0.8, true]
  };
  var COOLDOWN = 8;     // moves after a line before an ordinary moment can trigger another
  var MIN_GAP = 3;      // moves after a line before even a big moment can trigger another

  function snapshot(state) {
    var last = state.trick && state.trick.last;
    return {
      phase: state.phase, handNo: state.handNo, finished: state.finished.length,
      last: last ? { seat: last.seat, bomb: G.isBomb(last.combo) } : null,
      counts: state.hands.map(function (h) { return h.length; })
    };
  }

  function isBot(state, s) { return s != null && state.seats[s] && state.seats[s].type === 'bot'; }
  function name(state, s) { return (state.seats[s] && state.seats[s].name) || 'friend'; }

  // Moments worth a line, best first: [kind, speaker seat, teased seat]
  function moments(before, state, seat, action) {
    var out = [], P = G.partner;
    function add(kind, speaker, target) { if (isBot(state, speaker)) out.push([kind, speaker, target]); }

    // a new hand was dealt: tribute or anti-tribute
    if (state.handNo !== before.handNo && state.tribute) {
      if (state.tribute.anti && state.prev) {
        var o = state.prev.order, payers = G.team(o[1]) === G.team(o[0]) ? [o[2], o[3]] : [o[3]];
        payers.forEach(function (p) { add('antiTribute', p, o[0]); });
      } else {
        state.tribute.gifts.forEach(function (g) { add('payTribute', g.from, g.to); add('getTribute', g.to, g.from); });
      }
      return out;
    }

    // the hand (or match) just ended
    if (state.result && (state.phase === 'handOver' || state.phase === 'gameOver') && before.phase === 'play') {
      var r = state.result, order = r.order;
      if (r.gameOver) {
        [0, 1, 2, 3].forEach(function (s) { add(G.team(s) === r.winnerTeam ? 'gameWon' : 'gameLost', s, order[0]); });
      } else {
        add('handWon', order[0], order[3]); add('handWon', P(order[0]), order[3]);
        add('lastPlace', order[3], order[0]);
      }
      return out;
    }

    if (state.phase !== 'play' || before.phase !== 'play') return out;

    if (action.type === 'play') {
      var played = state.lastAct[seat] && state.lastAct[seat].combo;
      var beaten = before.last && before.last.seat !== seat ? before.last.seat : null;
      if (state.finished.length > before.finished && state.finished.length === 1) {
        add('outFirst', seat, null);
        add('oppOutFirst', (seat + 1) % 4, seat); add('oppOutFirst', (seat + 3) % 4, seat);
      }
      if (played && G.isBomb(played)) {
        if (beaten != null && G.team(beaten) !== G.team(seat)) add('bombedMe', beaten, seat);
        add('bombMine', seat, beaten != null && G.team(beaten) !== G.team(seat) ? beaten : (seat + 1) % 4);
      }
      if (beaten != null && G.team(beaten) !== G.team(seat)) {
        add('beatOpp', seat, beaten);
        add('partnerGood', P(seat), null);
      }
      var left = state.hands[seat].length;
      if (left > 0 && left <= 3 && before.counts[seat] > 3) add('lowCards', seat, null);
    } else if (action.type === 'pass' && before.last && G.team(before.last.seat) !== G.team(seat)) {
      add('forcedPass', seat, before.last.seat);
    }
    return out;
  }

  function voice(state, s) { var c = C && state.seats[s] && C.get(state.seats[s].char); return c || null; }
  function linePool(state, speaker, kind, mem, random) {
    var c = voice(state, speaker), own = c && c.lines && c.lines[kind];
    var list = own && own.length && random() < 0.7 ? own : LINES[kind];
    var pool = list.filter(function (t) { return mem.recent.indexOf(t) < 0; });
    return pool.length ? pool : list;
  }
  function say(state, speaker, target, kind, mem, random) {
    var pool = linePool(state, speaker, kind, mem, random);
    var text = pool[Math.floor(random() * pool.length)];
    mem.recent.push(text);
    if (mem.recent.length > 12) mem.recent.shift();
    mem.quiet = 0;
    return { seat: speaker, text: fill(text, state, speaker, target) };
  }

  function fill(text, state, speaker, target) {
    return text.replace(/\{opp\}/g, target != null ? name(state, target) : 'friend')
      .replace(/\{partner\}/g, name(state, G.partner(speaker)));
  }

  function react(before, state, seat, action, mem, random) {
    random = random || Math.random;
    mem = mem || {};
    if (typeof mem.quiet !== 'number') mem.quiet = COOLDOWN;
    if (!Array.isArray(mem.recent)) mem.recent = [];
    mem.quiet++;
    var list = moments(before, state, seat, action || {});
    for (var i = 0; i < list.length; i++) {
      var kind = list[i][0], speaker = list[i][1], target = list[i][2], c = CHANCE[kind];
      if (mem.quiet < (c[1] ? MIN_GAP : COOLDOWN)) continue;
      var chat = (voice(state, speaker) || {}).chat || 1;
      if (random() >= Math.min(0.95, c[0] * chat)) continue;
      return say(state, speaker, target, kind, mem, random);
    }
    return null;
  }

  // A computer player answers what a person said at the table. Teasing gets a comeback from an
  // opponent (or a cheer from the person's partner), kind words get thanks, and a call for help
  // gets the partner's answer. Returns { seat, text } or null when nobody answers this time.
  var NICE = /luck|nice|good game|\bgg\b|well played|thank|sorry|great|bravo|hello|\bhi\b|\bhey\b|rematch|👏|🤝|🍀|🙏/i;
  var HELP = /partner|help|team|got this|carry/i;
  function answer(state, from, text, mem, random) {
    random = random || Math.random;
    mem = mem || {};
    if (!Array.isArray(mem.recent)) mem.recent = [];
    var bots = [0, 1, 2, 3].filter(function (s) { return s !== from && isBot(state, s); });
    if (!bots.length || random() < 0.15) return null;
    var mate = G.partner(from), foes = bots.filter(function (s) { return G.team(s) !== G.team(from); });
    function pick(list) {
      // chattier characters speak up more often
      var w = list.map(function (s) { return (voice(state, s) || {}).chat || 1; }), sum = w.reduce(function (a, b) { return a + b; }, 0), r = random() * sum;
      for (var i = 0; i < list.length; i++) { r -= w[i]; if (r < 0) return list[i]; }
      return list[list.length - 1];
    }
    var t = String(text || '');
    if (HELP.test(t) && isBot(state, mate)) return say(state, mate, from, 'answerPartner', mem, random);
    if (NICE.test(t)) return say(state, pick(bots), from, 'answerNice', mem, random);
    if (isBot(state, mate) && (!foes.length || random() < 0.25)) return say(state, mate, from, 'cheerPartner', mem, random);
    return say(state, pick(foes.length ? foes : bots), from, 'answerTaunt', mem, random);
  }

  // A hello from one computer player when a game starts.
  function greet(state, mem, random) {
    random = random || Math.random;
    mem = mem || {};
    if (!Array.isArray(mem.recent)) mem.recent = [];
    var bots = [0, 1, 2, 3].filter(function (s) { return isBot(state, s); });
    if (!bots.length) return null;
    return say(state, bots[Math.floor(random() * bots.length)], null, 'hello', mem, random);
  }

  return { LINES: LINES, snapshot: snapshot, react: react, greet: greet, answer: answer };
});
