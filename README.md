# Guandan

Phone-first web game for the Chinese card game Guandan (掼蛋), four players in two partnerships.

- `shared/engine.js` rules engine (pure, runs in browser and Node)
- `shared/bots.js` computer players, six levels: two follow hand-written rules, four use the trained brain
- `shared/brain.js` + `shared/brain-weights.js` the brain, a small neural network that learned by playing millions of
  hands against itself; how to train it further is in `tools/train/README.md`
- `shared/coach.js` the coach in solo games: what the brain would play in your seat, how your move compares, and why
- `shared/characters.js` the cast of computer characters (name, personality, fixed strength, own table talk);
  `client/faces.js` draws their faces as SVG; `shared/banter.js` table talk
- `client/` the page (menu, lobby, table); `client/audio.js` sound effects and music, synthesised with Web Audio (no audio files)
- `server/room.js` one online room (lobby, seats, game, bots, cover for dropped players); the server owns the game state
- `server/server.js` local Node server for development
- `worker/index.js` + `wrangler.jsonc` production hosting on Cloudflare Workers, one Durable Object per room
- `test/engine.test.js` rule tests and bot-vs-bot full matches
- `client/sw.js`, `client/manifest.webmanifest`, `client/icons/` offline play and home screen install: after one visit
  the phone keeps a copy of the game, so play against the computer works with no internet; online rooms always use the network

```
npm install
npm test
npm start        # http://localhost:8080 (Node)
npm run dev:cf   # http://localhost:8787 (Cloudflare runtime, local)
npm run deploy   # publish to Cloudflare (needs `wrangler login` or CLOUDFLARE_API_TOKEN)
```

## Hosting on Cloudflare

Runs on the Workers Free plan. Each room is a SQLite-backed Durable Object; sockets hibernate and
timers are alarms, so idle rooms use no compute. To deploy from GitHub with no local tools, in the
Cloudflare dashboard choose Workers & Pages, Create, Import a repository, pick this repository,
and keep the defaults (deploy command `npx wrangler deploy`). Every push to `main` then redeploys.

`npm run build` writes `dist/index.html` (served by the server) and `dist/guandan.html`
(self-contained page, play against the computer only). See RULES.md for rule choices.
