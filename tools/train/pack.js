// node tools/train/pack.js net.bin  -> writes shared/brain-weights.js (weights as signed bytes, one scale per row)
const fs = require('fs'), path = require('path');
const raw = fs.readFileSync(process.argv[2]), f = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const sizes = [1190, 256, 128, 64, 6], parts = [];
let at = 0;
for (let l = 0; l + 1 < sizes.length; l++) {
  const n = sizes[l], m = sizes[l + 1], w = f.subarray(at, at += n * m), b = f.subarray(at, at += m);
  const buf = Buffer.alloc(m * 4 + n * (4 + m)); let p = 0;
  for (let i = 0; i < m; i++, p += 4) buf.writeFloatLE(b[i], p);
  for (let i = 0; i < n; i++) {
    const row = w.subarray(i * m, i * m + m), sc = Math.max(1e-9, ...row.map(Math.abs)) / 127;
    buf.writeFloatLE(sc, p); p += 4;
    for (let j = 0; j < m; j++, p++) buf.writeInt8(Math.round(row[j] / sc), p);
  }
  parts.push(buf);
}
if (at !== f.length) throw new Error('unexpected net size');
const data = Buffer.concat(parts).toString('base64');
fs.writeFileSync(path.join(__dirname, '../../shared/brain-weights.js'),
`// Made by tools/train/pack.js from a net trained with tools/train/brain.cpp. Do not edit by hand.
(function (root, w) { if (typeof module === 'object' && module.exports) module.exports = w; else root.GuandanBrainWeights = w; })(typeof self !== 'undefined' ? self : this,
{ sizes: ${JSON.stringify(sizes)}, data: '${data}' });
`);
console.log('packed', data.length, 'bytes');
