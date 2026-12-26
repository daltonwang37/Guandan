// Builds dist/guandan.html (a self-contained page fragment for publishing) and
// dist/index.html (the same page wrapped as a full document, served by server/server.js).
const fs = require('fs'), path = require('path');
const r = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
let page = r('client/page.html');
const put = (tag, body) => { page = page.split('/*' + tag + '*/').join(body.replace(/<\/script/g, '<\\/script')); };
put('STYLE', r('client/style.css')); put('ENGINE', r('shared/engine.js')); put('BRAIN', r('shared/brain-weights.js') + r('shared/brain.js')); put('BOTS', r('shared/bots.js')); put('COACH', r('shared/coach.js')); put('CHARACTERS', r('shared/characters.js')); put('FACES', r('client/faces.js')); put('BANTER', r('shared/banter.js')); put('CHAT', r('shared/chat.js')); put('AUDIO', r('client/audio.js')); put('APP', r('client/app.js'));
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/guandan.html'), page);
// The full page can be installed to the home screen and keeps working offline (client/sw.js).
const install = '<link rel="manifest" href="manifest.webmanifest">\n<link rel="apple-touch-icon" href="icons/apple-touch-icon.png">\n' +
  '<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Guandan">\n<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">\n';
const register = '<script>if (\'serviceWorker\' in navigator && location.protocol.indexOf(\'http\') === 0) addEventListener(\'load\', function () { navigator.serviceWorker.register(\'sw.js\').catch(function () {}); });</script>\n';
const index = '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">\n<meta name="theme-color" content="#082a20">\n' + install +
  '<style>html{padding:env(safe-area-inset-top,0) 0 env(safe-area-inset-bottom,0);box-sizing:border-box}body{margin:0}[hidden]{display:none!important}</style>\n</head><body>\n' + page + '\n' + register + '</body></html>\n';
fs.writeFileSync(path.join(__dirname, 'dist/index.html'), index);
// A new build changes the service worker's version, so phones pick up the new page and drop the old copy.
const version = require('crypto').createHash('sha256').update(index).digest('hex').slice(0, 12);
fs.writeFileSync(path.join(__dirname, 'dist/sw.js'), r('client/sw.js').replace('/*VERSION*/', version));
fs.copyFileSync(path.join(__dirname, 'client/manifest.webmanifest'), path.join(__dirname, 'dist/manifest.webmanifest'));
fs.mkdirSync(path.join(__dirname, 'dist/icons'), { recursive: true });
fs.readdirSync(path.join(__dirname, 'client/icons')).forEach((f) => fs.copyFileSync(path.join(__dirname, 'client/icons', f), path.join(__dirname, 'dist/icons', f)));
console.log('built dist/guandan.html, dist/index.html, dist/sw.js (' + version + '), manifest and icons');
