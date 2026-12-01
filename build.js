// Builds dist/guandan.html (a self-contained page fragment for publishing) and
// dist/index.html (the same page wrapped as a full document, served by server/server.js).
const fs = require('fs'), path = require('path');
const r = (p) => fs.readFileSync(path.join(__dirname, p), 'utf8');
let page = r('client/page.html');
const put = (tag, body) => { page = page.split('/*' + tag + '*/').join(body.replace(/<\/script/g, '<\\/script')); };
put('STYLE', r('client/style.css')); put('ENGINE', r('shared/engine.js')); put('BOTS', r('shared/bots.js')); put('BANTER', r('shared/banter.js')); put('AUDIO', r('client/audio.js')); put('APP', r('client/app.js'));
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.writeFileSync(path.join(__dirname, 'dist/guandan.html'), page);
fs.writeFileSync(path.join(__dirname, 'dist/index.html'),
  '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">\n<meta name="theme-color" content="#082a20">\n<style>html{padding:env(safe-area-inset-top,0) 0 env(safe-area-inset-bottom,0);box-sizing:border-box}body{margin:0}[hidden]{display:none!important}</style>\n</head><body>\n' + page + '\n</body></html>\n');
console.log('built dist/guandan.html and dist/index.html');
