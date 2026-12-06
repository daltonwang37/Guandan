/*
 * Faces for the computer characters, drawn as small SVG pictures from the `face`
 * description in shared/characters.js. Everything is plain shapes, so the faces stay
 * sharp at any size and need no image files (the game also works offline).
 *   GuandanFaces.svg(face, size) -> '<svg …>' markup
 */
(function (root) {
  'use strict';

  function shade(hex, amt) {
    var n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    function f(c) { return Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt))); }
    return '#' + ((1 << 24) + (f(r) << 16) + (f(g) << 8) + f(b)).toString(16).slice(1);
  }
  function has(f, x) { return (f.extra || []).indexOf(x) >= 0; }

  // Hair drawn behind the head (long hair, sides of a bob) and in front of it (fringe, top).
  function hairBack(f) {
    var c = f.hairColor;
    switch (f.hair) {
      case 'pigtails':
        return '<circle cx="22" cy="54" r="9" fill="' + c + '"/><circle cx="78" cy="54" r="9" fill="' + c + '"/>' +
          '<path d="M25 56 Q23 26 50 23 Q77 26 75 56 Z" fill="' + c + '"/>';
      case 'bun':
        return '<circle cx="50" cy="18" r="10" fill="' + c + '"/>';
      case 'curly':
        var s = '';
        [[26, 40, 11], [24, 56, 10], [26, 70, 9], [74, 40, 11], [76, 56, 10], [74, 70, 9], [32, 76, 7], [68, 76, 7]].forEach(function (p) {
          s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + p[2] + '" fill="' + c + '"/>';
        });
        return s;
      case 'gray-curls':
        return '<circle cx="28" cy="46" r="9" fill="' + c + '"/><circle cx="72" cy="46" r="9" fill="' + c + '"/>';
      case 'bob':
        return '<path d="M24 66 Q20 22 50 21 Q80 22 76 66 Q70 70 64 66 L36 66 Q30 70 24 66 Z" fill="' + c + '"/>';
      case 'ponytail':
        return '<path d="M66 30 Q86 34 84 58 Q83 72 76 80 Q78 62 70 44 Z" fill="' + c + '"/>' +
          '<circle cx="70" cy="32" r="4" fill="' + shade(c, 0.35) + '"/>';
      default: return '';
    }
  }
  function hairFront(f) {
    var c = f.hairColor, d = shade(c, -0.25);
    switch (f.hair) {
      case 'pigtails':
        return '<path d="M28 46 Q28 25 50 25 Q72 25 72 46 Q66 36 54 37 Q48 31 40 38 Q32 40 28 46 Z" fill="' + c + '"/>';
      case 'spiky':
        return '<path d="M27 47 L25 32 L32 34 L31 22 L40 28 L44 17 L50 26 L57 16 L60 27 L69 21 L68 33 L75 31 L73 47 Q66 35 50 35 Q34 35 27 47 Z" fill="' + c + '"/>';
      case 'bun':
        return '<path d="M27 50 Q25 24 50 24 Q75 24 73 50 Q70 36 58 33 Q50 38 42 33 Q30 36 27 50 Z" fill="' + c + '"/>' +
          '<path d="M44 21 Q50 25 56 21" stroke="' + d + '" stroke-width="1.6" fill="none"/>';
      case 'short':
        return '<path d="M27 48 Q24 22 50 22 Q76 22 73 48 Q72 36 64 33 Q52 37 40 32 Q30 36 27 48 Z" fill="' + c + '"/>';
      case 'curly':
        var s = '';
        [[34, 30, 9], [44, 25, 9], [56, 25, 9], [66, 30, 9], [29, 39, 7], [71, 39, 7], [50, 28, 8]].forEach(function (p) {
          s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + p[2] + '" fill="' + c + '"/>';
        });
        return s;
      case 'buzz':
        return '<path d="M28 44 Q27 24 50 24 Q73 24 72 44 Q70 33 50 32 Q30 33 28 44 Z" fill="' + c + '" opacity="0.92"/>';
      case 'gray-curls':
        var g = '';
        [[34, 30, 8], [43, 26, 8], [52, 25, 8], [61, 27, 8], [68, 33, 7], [31, 38, 6], [70, 40, 6]].forEach(function (p) {
          g += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="' + p[2] + '" fill="' + f.hairColor + '"/>';
        });
        return g;
      case 'bob':
        return '<path d="M27 52 Q25 24 50 23 Q75 24 73 52 Q72 40 66 36 L34 36 Q28 40 27 52 Z" fill="' + c + '"/>' +
          '<path d="M34 36 L66 36 L66 40 Q50 37 34 40 Z" fill="' + d + '" opacity="0.5"/>';
      case 'ponytail':
        return '<path d="M27 48 Q25 23 50 23 Q75 23 73 48 Q70 34 50 32 Q36 32 27 48 Z" fill="' + c + '"/>' +
          '<path d="M38 27 Q50 30 64 27" stroke="' + shade(c, 0.25) + '" stroke-width="1.4" fill="none"/>';
      case 'swoop':
        return '<path d="M27 50 Q23 22 50 20 Q78 20 74 44 Q72 34 66 32 Q52 44 30 44 Q28 46 27 50 Z" fill="' + c + '"/>' +
          '<path d="M40 26 Q56 22 68 30" stroke="' + shade(c, 0.3) + '" stroke-width="2" fill="none" stroke-linecap="round"/>';
      case 'bald':
        return '<path d="M27 56 Q25 44 29 38 L31 54 Z M73 56 Q75 44 71 38 L69 54 Z" fill="' + c + '"/>' +
          '<path d="M40 30 Q50 26 58 29" stroke="#fff" stroke-width="2.4" opacity="0.35" fill="none" stroke-linecap="round"/>';
      default: return '';
    }
  }

  function eyes(f) {
    var ink = '#2a1d17', s = '';
    if (f.eyes === 'happy') {
      s = '<path d="M36 52 Q40 47 44 52" stroke="' + ink + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>' +
        '<path d="M56 52 Q60 47 64 52" stroke="' + ink + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>';
    } else if (f.eyes === 'sharp') {
      s = '<ellipse cx="40" cy="51" rx="3.4" ry="2.6" fill="' + ink + '"/><ellipse cx="60" cy="51" rx="3.4" ry="2.6" fill="' + ink + '"/>' +
        '<circle cx="41" cy="50.2" r="0.9" fill="#fff"/><circle cx="61" cy="50.2" r="0.9" fill="#fff"/>';
    } else {
      s = '<circle cx="40" cy="51" r="3.4" fill="' + ink + '"/><circle cx="60" cy="51" r="3.4" fill="' + ink + '"/>' +
        '<circle cx="41.2" cy="49.8" r="1.1" fill="#fff"/><circle cx="61.2" cy="49.8" r="1.1" fill="#fff"/>';
    }
    var bw = has(f, 'brows') ? 2.8 : 1.8, bc = has(f, 'brows') ? f.hairColor === '#cfcac3' ? '#8f8a84' : f.hairColor : shade(f.hairColor, -0.1);
    var tilt = f.eyes === 'sharp' ? ['M34 44 L46 46', 'M54 46 L66 44'] : ['M35 45 Q40 42.5 45 45', 'M55 45 Q60 42.5 65 45'];
    s += '<path d="' + tilt[0] + '" stroke="' + bc + '" stroke-width="' + bw + '" fill="none" stroke-linecap="round"/>' +
      '<path d="' + tilt[1] + '" stroke="' + bc + '" stroke-width="' + bw + '" fill="none" stroke-linecap="round"/>';
    return s;
  }
  function mouth(f) {
    var lip = has(f, 'lipstick') ? '#c2185b' : '#8c3b2e';
    switch (f.mouth) {
      case 'grin': return '<path d="M41 62 Q50 72 59 62 Z" fill="#7a2620"/><path d="M42.5 62.5 L57.5 62.5 L56 64.5 L44 64.5 Z" fill="#fff"/>';
      case 'smirk': return '<path d="M42 63 Q51 68 59 61" stroke="' + lip + '" stroke-width="2.6" fill="none" stroke-linecap="round"/>';
      case 'small': return '<path d="M45 63 Q50 66.5 55 63" stroke="' + lip + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>';
      case 'calm': return '<path d="M44 64 Q50 65.5 56 64" stroke="' + lip + '" stroke-width="2.2" fill="none" stroke-linecap="round"/>';
      default: return '<path d="M42 62 Q50 69 58 62" stroke="' + lip + '" stroke-width="2.4" fill="none" stroke-linecap="round"/>';
    }
  }

  function extras(f, front) {
    var s = '';
    if (!front) return s;
    if (has(f, 'blush')) s += '<ellipse cx="34" cy="58" rx="4" ry="2.4" fill="#ff7b8a" opacity="0.35"/><ellipse cx="66" cy="58" rx="4" ry="2.4" fill="#ff7b8a" opacity="0.35"/>';
    if (has(f, 'freckles')) [[35, 57], [38, 59], [33, 60], [65, 57], [62, 59], [67, 60]].forEach(function (p) { s += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="0.9" fill="#b0704a"/>'; });
    if (has(f, 'wrinkles')) s += '<path d="M31 50 l-3 -1 M31 53 l-3 1 M69 50 l3 -1 M69 53 l3 1 M43 39 Q50 37 57 39" stroke="' + shade(f.skin, -0.25) + '" stroke-width="1" fill="none" stroke-linecap="round"/>';
    if (has(f, 'stubble')) s += '<path d="M33 62 Q36 76 50 77 Q64 76 67 62 Q62 70 50 71 Q38 70 33 62 Z" fill="' + f.hairColor + '" opacity="0.22"/>';
    if (has(f, 'beard')) s += '<path d="M31 58 Q33 84 50 86 Q67 84 69 58 Q64 70 50 70 Q36 70 31 58 Z" fill="' + f.hairColor + '"/>' +
      '<path d="M41 61 Q50 57 59 61 Q55 63 50 62 Q45 63 41 61 Z" fill="' + shade(f.hairColor, -0.08) + '"/>';
    if (has(f, 'glasses')) s += '<g stroke="' + f.glasses + '" stroke-width="2" fill="rgba(255,255,255,0.18)"><rect x="32.5" y="45.5" width="15" height="11" rx="3"/><rect x="52.5" y="45.5" width="15" height="11" rx="3"/></g>' +
      '<path d="M47.5 50 L52.5 50" stroke="' + f.glasses + '" stroke-width="2"/>';
    if (has(f, 'round-glasses')) s += '<g stroke="' + f.glasses + '" stroke-width="1.8" fill="rgba(255,255,255,0.15)"><circle cx="40" cy="51" r="6.5"/><circle cx="60" cy="51" r="6.5"/></g>' +
      '<path d="M46.5 50 Q50 48 53.5 50" stroke="' + f.glasses + '" stroke-width="1.8" fill="none"/>';
    if (has(f, 'half-glasses')) s += '<g stroke="' + f.glasses + '" stroke-width="1.8" fill="none"><path d="M33 52 L47 52 Q46 58 40 58 Q34 58 33 52 Z"/><path d="M53 52 L67 52 Q66 58 60 58 Q54 58 53 52 Z"/></g>' +
      '<path d="M47 52 Q50 50.5 53 52" stroke="' + f.glasses + '" stroke-width="1.8" fill="none"/>';
    if (has(f, 'bow')) s += '<path d="M64 26 L74 20 L74 32 Z M64 26 L54 20 L54 32 Z" fill="' + f.bow + '"/><circle cx="64" cy="26" r="2.6" fill="' + shade(f.bow, -0.2) + '"/>';
    if (has(f, 'cap')) s += '<path d="M26 40 Q26 18 50 18 Q74 18 74 40 Q62 33 50 33 Q38 33 26 40 Z" fill="' + f.cap + '"/>' +
      '<path d="M26 40 Q50 31 74 40 L78 42 Q50 34 22 42 Z" fill="' + shade(f.cap, -0.25) + '"/><circle cx="50" cy="19" r="2" fill="' + shade(f.cap, -0.3) + '"/>';
    if (has(f, 'mustache')) s += '<path d="M40 61 Q44 56 50 59 Q56 56 60 61 Q55 60 50 61.5 Q45 60 40 61 Z" fill="' + f.hairColor + '"/>';
    if (has(f, 'chef-hat')) s += '<path d="M30 36 Q22 26 30 18 Q34 8 44 12 Q50 4 57 11 Q67 7 70 17 Q78 25 70 36 Z" fill="#fff"/>' +
      '<rect x="29" y="33" width="42" height="9" rx="2" fill="#f0eee8"/><path d="M42 16 Q44 24 42 32 M58 15 Q56 24 58 32" stroke="#e2ded4" stroke-width="1.4" fill="none"/>';
    if (has(f, 'flat-cap')) s += '<path d="M26 42 Q24 22 50 21 Q74 22 75 38 Q62 32 46 34 Z" fill="' + f.cap + '"/>' +
      '<path d="M46 34 Q64 30 80 40 Q66 43 46 39 Z" fill="' + shade(f.cap, -0.25) + '"/><circle cx="50" cy="22.5" r="1.8" fill="' + shade(f.cap, -0.3) + '"/>';
    if (has(f, 'captain-hat')) s += '<path d="M24 36 Q26 14 50 14 Q74 14 76 36 Z" fill="' + f.cap + '"/>' +
      '<rect x="27" y="32" width="46" height="7" fill="' + f.brim + '"/><path d="M28 39 Q50 48 72 39 L72 41 Q50 51 28 41 Z" fill="' + f.brim + '"/>' +
      '<path d="M50 22 L52 26 L50 30 L48 26 Z M44 26 L56 26" stroke="#e3b341" stroke-width="1.6" fill="#e3b341"/>';
    if (has(f, 'coin-clip')) s += '<circle cx="66" cy="31" r="4.2" fill="' + f.clip + '" stroke="' + shade(f.clip, -0.3) + '" stroke-width="1"/><rect x="64.6" y="29.6" width="2.8" height="2.8" fill="' + shade(f.clip, -0.3) + '"/>';
    if (has(f, 'charm')) s += '<path d="M42 79 Q50 86 58 79" stroke="#c81d25" stroke-width="1.2" fill="none"/>' +
      '<path d="M50 85 L54 89 L50 93 L46 89 Z" fill="#e63946" stroke="#f2c14e" stroke-width="0.9"/><path d="M48.5 93 L48 99 M50 93 L50 100 M51.5 93 L52 99" stroke="#e63946" stroke-width="1.1"/>';
    if (has(f, 'stethoscope')) s += '<path d="M38 79 Q36 92 46 96 M62 79 Q64 92 54 96 Q50 98 46 96" stroke="#2b2f36" stroke-width="2" fill="none" stroke-linecap="round"/>' +
      '<circle cx="50" cy="98" r="3.2" fill="#c9ced6" stroke="#2b2f36" stroke-width="1.2"/>';
    if (has(f, 'headphones')) s += '<path d="M25 52 Q24 18 50 18 Q76 18 75 52" stroke="' + shade(f.band, -0.45) + '" stroke-width="4.5" fill="none" stroke-linecap="round"/>' +
      '<rect x="20" y="46" width="11" height="17" rx="5" fill="' + f.band + '"/><rect x="69" y="46" width="11" height="17" rx="5" fill="' + f.band + '"/>' +
      '<rect x="22.5" y="49" width="4" height="11" rx="2" fill="' + shade(f.band, -0.3) + '"/><rect x="73.5" y="49" width="4" height="11" rx="2" fill="' + shade(f.band, -0.3) + '"/>';
    if (has(f, 'headband')) s += '<path d="M27.5 40 Q50 30 72.5 40 L72 45 Q50 35 28 45 Z" fill="' + f.band + '"/>';
    return s;
  }
  function earrings(f) {
    if (has(f, 'hoops')) return '<circle cx="27" cy="62" r="3.4" stroke="' + f.earring + '" stroke-width="1.6" fill="none"/><circle cx="73" cy="62" r="3.4" stroke="' + f.earring + '" stroke-width="1.6" fill="none"/>';
    if (has(f, 'earrings')) return '<circle cx="27" cy="60" r="2.2" fill="' + f.earring + '"/><circle cx="73" cy="60" r="2.2" fill="' + f.earring + '"/>';
    return '';
  }

  var uid = 0;
  function svg(f, size, label) {
    var id = 'fc' + (++uid), skin = f.skin, sd = shade(skin, -0.12);
    var body = '<path d="M14 104 Q16 80 50 78 Q84 80 86 104 Z" fill="' + f.shirt + '"/>' +
      '<path d="M42 70 L42 80 Q50 85 58 80 L58 70 Z" fill="' + sd + '"/>' +
      (has(f, 'whistle') ? '<path d="M40 79 Q50 92 60 79" stroke="#f4f4f4" stroke-width="1.4" fill="none"/><rect x="47" y="88" width="7" height="4" rx="1.5" fill="#c8ccd2"/>' : '');
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="' + size + '" height="' + size + '" role="img" aria-label="' + (label || 'face') + '">' +
      '<defs><clipPath id="' + id + '"><circle cx="50" cy="50" r="50"/></clipPath></defs>' +
      '<g clip-path="url(#' + id + ')"><rect width="100" height="100" fill="' + f.bg + '"/>' +
      '<circle cx="50" cy="50" r="42" fill="' + shade(f.bg, 0.2) + '" opacity="0.5"/>' +
      hairBack(f) + body +
      '<ellipse cx="28" cy="54" rx="4" ry="5.5" fill="' + sd + '"/><ellipse cx="72" cy="54" rx="4" ry="5.5" fill="' + sd + '"/>' +
      '<ellipse cx="50" cy="51" rx="22" ry="24" fill="' + skin + '"/>' +
      earrings(f) + hairFront(f) + eyes(f) +
      '<path d="M50 54 Q48 59 50.5 60" stroke="' + shade(skin, -0.28) + '" stroke-width="1.6" fill="none" stroke-linecap="round"/>' +
      extras(f, true) + mouth(f) +
      '</g></svg>';
  }

  root.GuandanFaces = { svg: svg };
})(typeof self !== 'undefined' ? self : this);
