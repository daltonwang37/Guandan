/*
 * Table talk between people in an online room: preset taunts and cheers, emoji,
 * and short typed messages. Everyone at the table sees every message.
 * Pure functions, shared by the page (to show the picker) and the room server
 * (which decides what is actually said, so a changed page cannot get around it).
 *
 *   Chat.line({ preset: 3 })        -> 'Too slow! 🐢'
 *   Chat.line({ text: 'gg all' })   -> 'gg all' (cleaned, at most MAX_LEN characters)
 *   Chat.allow(times, now)          -> true if one more message fits the rate limit
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GuandanChat = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MAX_LEN = 60;
  // Family friendly: teasing, cheering and table manners. Kept short so a bubble fits by a seat.
  var PRESETS = [
    'Good luck! 🍀', 'Nice play! 👏', 'Is that all you\'ve got? 😏', 'Too slow! 🐢',
    'Boom! 💥', 'Watch and learn 😎', 'Partner, I got this 💪', 'Help me out, partner! 🙏',
    'Oops 😅', 'Didn\'t see that coming, did you?', 'My cards are terrible 😩', 'We\'re coming for you! 🔥',
    'Hurry up, the tea\'s getting cold ☕', 'Sorry, not sorry 😇', 'Good game! 🤝', 'Rematch? 🔁'
  ];
  var EMOJI = ['👏', '😂', '😮', '😤', '🔥', '😎', '🙈', '💣', '🐢', '🤝'];

  // Words that are swapped for a cartoon curse (#$@&!). Matched on whole words after undoing
  // common disguises (sh1t, a$$, fuuuck). STEMS also match inside longer words.
  var STEMS = ['fuck', 'shit', 'bitch', 'cunt', 'nigg', 'fagg', 'whore', 'slut', 'retard', 'motherf'];
  var WORDS = ['ass', 'asses', 'asshole', 'arse', 'arsehole', 'damn', 'dammit', 'goddamn', 'piss', 'pissed', 'bastard',
    'dick', 'dicks', 'cock', 'cocks', 'pussy', 'twat', 'wanker', 'wank', 'bollocks', 'fag', 'fags', 'wtf', 'stfu', 'kys',
    'porn', 'sex', 'sexy', 'penis', 'vagina', 'boob', 'boobs', 'tits', 'titties', 'crap', 'douche', 'jackass', 'dumbass', 'bullshit'];
  function loose(w) { return w.split('').map(function (ch) { return ch + '+'; }).join(''); }
  var STEM_RE = new RegExp(STEMS.map(loose).join('|'));
  var WORD_RE = new RegExp('^(?:' + WORDS.map(loose).join('|') + ')$');
  var LEET = { '0': 'o', '1': 'i', '!': 'i', '|': 'i', '3': 'e', '4': 'a', '@': 'a', '5': 's', '$': 's', '7': 't', '8': 'b', '9': 'g' };
  function plain(w) {
    return w.toLowerCase().split('').map(function (ch) { return LEET[ch] || ch; }).join('').replace(/[^a-z]/g, '');
  }
  // control characters, zero-width and direction marks: kept out so a message cannot hide or flip text
  var INVISIBLE = new RegExp('[' + [[0, 0x1f], [0x7f, 0x9f], [0x200b, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff]].map(function (r) {
    return String.fromCharCode(r[0]) + '-' + String.fromCharCode(r[1]);
  }).join('') + ']', 'g');
  function rude(w) { var p = plain(w); return p.length > 1 && (STEM_RE.test(p) || WORD_RE.test(p)); }

  // Clean a typed message: one line, no markup, length limit, rude words masked.
  // Returns '' when nothing is left to say.
  function clean(text) {
    var t = String(text == null ? '' : text)
      .replace(INVISIBLE, ' ')
      .replace(/\s+/g, ' ').trim();
    t = Array.from(t).slice(0, MAX_LEN).join('').trim();
    // words are runs of letters, digits and the symbols people use to disguise them
    t = t.replace(/[A-Za-z0-9@$!|]+/g, function (w) { return rude(w) ? '#$@&!' : w; });
    // a rude word spelled out with gaps (f u c k, s.h.i.t)
    t = t.replace(/(?:[A-Za-z0-9@$!|][\s.\-_*]+){2,}[A-Za-z0-9@$!|](?![A-Za-z0-9])/g, function (run) {
      var p = plain(run);
      return STEM_RE.test(p) || WORD_RE.test(p) ? '#$@&!' : run;
    });
    return t;
  }

  // What a chat message says, or null if it says nothing allowed.
  function line(m) {
    if (!m) return null;
    if (m.preset != null) { var p = PRESETS[m.preset]; return typeof p === 'string' ? p : null; }
    if (m.emoji != null) { var e = EMOJI[m.emoji]; return typeof e === 'string' ? e : null; }
    var t = clean(m.text);
    return t || null;
  }

  // Rate limit: at most 4 messages in any 12 seconds, and not two within a second.
  // `times` is the sender's recent send times (ms); a message that is allowed is added to it.
  var WINDOW_MS = 12000, MAX_IN_WINDOW = 4, GAP_MS = 1000;
  function allow(times, now) {
    while (times.length && now - times[0] > WINDOW_MS) times.shift();
    if (times.length >= MAX_IN_WINDOW || (times.length && now - times[times.length - 1] < GAP_MS)) return false;
    times.push(now);
    return true;
  }

  return { MAX_LEN: MAX_LEN, PRESETS: PRESETS, EMOJI: EMOJI, clean: clean, line: line, allow: allow };
});
