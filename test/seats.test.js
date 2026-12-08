// Lobby seat picking: move to open/computer seats, swap with another person on request.
const assert = require('assert');
const { Room, newRoomData } = require('../server/room');
const sent = {};
const host = { send(t, m) { (sent[t] = sent[t] || []).push(m); }, online() { return true; }, kickOthers() {}, changed() {}, destroy() {} };
const r = new Room(newRoomData('ABCD'), host);
const last = (t) => sent[t].filter((m) => m.t === 'room').pop().room;
r.onMessage('aaaaaaaa', { t: 'create', name: 'Ann' });
r.onMessage('bbbbbbbb', { t: 'join', name: 'Bob' });
r.onMessage('cccccccc', { t: 'join', name: 'Cat' });
assert.deepStrictEqual(last('aaaaaaaa').seats.map((s) => s.name || s.type), ['Ann', 'Bob', 'Cat', 'open']);
// Bob moves to the open seat 4
r.onMessage('bbbbbbbb', { t: 'sit', seat: 3 });
assert.strictEqual(last('bbbbbbbb').you.seat, 3);
assert.strictEqual(r.data.seats[1].type, 'open');
// host puts a computer in seat 2; Cat sits there and the computer moves to Cat's old seat
r.onMessage('aaaaaaaa', { t: 'setSeat', seat: 1, kind: 'bot', char: 'penny' });
const bot = r.data.seats[1];
assert.strictEqual(bot.type, 'bot');
r.onMessage('cccccccc', { t: 'sit', seat: 1 });
assert.strictEqual(r.data.seats[1].name, 'Cat');
assert.strictEqual(r.data.seats[2], bot);
// can't sit on a person
r.onMessage('cccccccc', { t: 'sit', seat: 0 });
assert.strictEqual(r.data.seats[0].name, 'Ann');
// Ann asks Bob to swap; Bob sees it, says no; then yes
r.onMessage('aaaaaaaa', { t: 'swapAsk', seat: 3 });
assert.deepStrictEqual(last('bbbbbbbb').you.ask, { seat: 0, name: 'Ann' });
assert.strictEqual(last('aaaaaaaa').you.asked, 3);
r.onMessage('bbbbbbbb', { t: 'swapReply', yes: false });
assert.strictEqual(last('bbbbbbbb').you.ask, null);
assert.strictEqual(r.data.seats[0].name, 'Ann');
assert.ok(sent.aaaaaaaa.some((m) => m.t === 'note' && /keep their seat/.test(m.msg)));
r.onMessage('aaaaaaaa', { t: 'swapAsk', seat: 3 });
r.onMessage('bbbbbbbb', { t: 'swapReply', yes: true });
assert.strictEqual(r.data.seats[0].name, 'Bob');
assert.strictEqual(r.data.seats[3].name, 'Ann');
assert.strictEqual(r.data.host, 'aaaaaaaa');
// a request lapses when the asker moves away; cancel works
r.onMessage('cccccccc', { t: 'swapAsk', seat: 0 });
r.onMessage('cccccccc', { t: 'swapAsk', seat: 0, cancel: true });
assert.strictEqual(last('bbbbbbbb').you.ask, null);
r.onMessage('cccccccc', { t: 'swapAsk', seat: 0 });
r.onMessage('cccccccc', { t: 'sit', seat: 2 });
assert.strictEqual(last('bbbbbbbb').you.ask, null);
// same-name rejoin still reclaims the moved seat
host.online = (t) => t !== 'aaaaaaaa';
r.onMessage('zzzzzzzz', { t: 'join', name: 'ann' });
assert.strictEqual(r.seatOf('zzzzzzzz'), 3);
assert.strictEqual(r.data.host, 'zzzzzzzz');
host.online = () => true;
// no moving once the game starts
r.onMessage('zzzzzzzz', { t: 'start' });
const before = r.data.seats.map((s) => s.name);
r.onMessage('bbbbbbbb', { t: 'sit', seat: 1 });
r.onMessage('bbbbbbbb', { t: 'swapAsk', seat: 3 });
assert.deepStrictEqual(r.data.seats.map((s) => s.name), before);
assert.ok(!r.data.asks);
console.log('seat tests passed');

// Mid-game: a newcomer joins without a seat and takes over a computer, keeping its cards and level.
{
  const out = {};
  const h2 = { send(t, m) { (out[t] = out[t] || []).push(m); }, online() { return true; }, kickOthers() {}, changed() {}, destroy() {} };
  const r2 = new Room(newRoomData('WXYZ'), h2);
  const room = (t) => out[t].filter((m) => m.t === 'room').pop().room;
  r2.onMessage('hosthost', { t: 'create', name: 'Ann' });
  r2.onMessage('hosthost', { t: 'start' });
  const g = r2.data.game, seat = 2, hand = JSON.stringify(g.hands ? g.hands[seat] : null);
  assert.strictEqual(r2.data.seats[seat].type, 'bot');
  r2.onMessage('newcomer', { t: 'join', name: 'Dee' });
  assert.strictEqual(room('newcomer').you.seat, -1);
  assert.ok(room('newcomer').started && room('newcomer').levels);
  r2.onMessage('newcomer', { t: 'takeOver', seat });
  assert.strictEqual(r2.seatOf('newcomer'), seat);
  assert.strictEqual(r2.data.game.seats[seat].type, 'human');
  assert.strictEqual(r2.data.game.seats[seat].name, 'Dee');
  assert.strictEqual(JSON.stringify(g.hands ? g.hands[seat] : null), hand);
  assert.ok(out.newcomer.some((m) => m.t === 'view' && m.view.seat === seat));
  assert.ok(out.hosthost.some((m) => m.t === 'note' && /Dee joined/.test(m.msg)));
  // can't take a person's seat; a second newcomer can take another computer
  r2.onMessage('third333', { t: 'join', name: 'Eve' });
  r2.onMessage('third333', { t: 'takeOver', seat: 0 });
  assert.strictEqual(r2.seatOf('third333'), -1);
  r2.onMessage('third333', { t: 'takeOver', seat: 1 });
  r2.onMessage('fourth44', { t: 'join', name: 'Fay' });
  r2.onMessage('fourth44', { t: 'takeOver', seat: 3 });
  assert.deepStrictEqual(r2.data.seats.map((s) => s.type), ['human', 'human', 'human', 'human']);
  r2.onMessage('fifth555', { t: 'join', name: 'Gus' });
  assert.ok(out.fifth555.some((m) => m.t === 'error' && m.fatal));
  // same-name rejoin still works mid-game for the newcomer
  h2.online = (t) => t !== 'newcomer';
  r2.onMessage('newphone', { t: 'join', name: 'dee' });
  assert.strictEqual(r2.seatOf('newphone'), seat);
  console.log('mid-game takeover tests passed');
}
