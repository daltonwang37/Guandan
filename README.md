# Guandan

Phone-first web game for the Chinese card game Guandan (掼蛋), four players in two partnerships.

- `shared/engine.js` rules engine (pure, runs in browser and Node)
- `shared/bots.js` computer players: easy, normal, hard
- `client/` the page (menu, lobby, table)
- `server/server.js` online rooms over WebSocket; the server owns the game state
- `test/engine.test.js` rule tests and bot-vs-bot full matches

```
npm install
npm test
npm start        # http://localhost:8080
```

`npm run build` writes `dist/index.html` (served by the server) and `dist/guandan.html`
(self-contained page, play against the computer only). See RULES.md for rule choices.
