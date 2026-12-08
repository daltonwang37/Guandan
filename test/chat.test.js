// Table talk between people: everyone in the room sees it, presets and typed text are cleaned, rate limited.
const assert = require('assert');
const Chat = require('../shared/chat');
const { Room, newRoomData } = require('../server/room');

assert.strictEqual(Chat.clean('  gg   all  '), 'gg all');
assert.strictEqual(Chat.clean('what the fuck'), 'what the #$@&!');
assert.strictEqual(Chat.clean('sh1t'), '#$@&!');
assert.strictEqual(Chat.clean('f u c k'), '#$@&!');
assert.strictEqual(Chat.clean('class pass assassin'), 'class pass assassin');
assert.strictEqual(Chat.clean('line\nbreak'), 'line break');
assert.strictEqual(Array.from(Chat.clean('x'.repeat(200))).length, Chat.MAX_LEN);
assert.strictEqual(Chat.line({ preset: 3 }), Chat.PRESETS[3]);
assert.strictEqual(Chat.line({ preset: 999 }), null);
assert.strictEqual(Chat.line({ preset: 'constructor' }), null);
assert.strictEqual(Chat.line({ emoji: 0 }), Chat.EMOJI[0]);
assert.strictEqual(Chat.line({ text: '   ' }), null);

let clock = 1000;
const realNow = Date.now; Date.now = () => clock;
const sent = {};
const host = { send(t, m) { (sent[t] = sent[t] || []).push(m); }, online() { return true; }, kickOthers() {}, changed() {}, destroy() {}, setWake() {} };
const r = new Room(newRoomData('ABCD'), host);
r.onMessage('aaaaaaaa', { t: 'create', name: 'Ann' });
r.onMessage('bbbbbbbb', { t: 'join', name: 'Bob' });
const says = (t) => (sent[t] || []).filter((m) => m.t === 'say');
// in the lobby: both people see Bob's message, from Bob's seat
r.onMessage('bbbbbbbb', { t: 'chat', preset: 0 });
for (const t of ['aaaaaaaa', 'bbbbbbbb']) assert.deepStrictEqual(says(t).pop(), { t: 'say', seat: 1, text: Chat.PRESETS[0], person: true });
// typed text is cleaned by the server, whatever the page sent
clock += 2000;
r.onMessage('aaaaaaaa', { t: 'chat', text: 'shit‮ happens' });
assert.strictEqual(says('bbbbbbbb').pop().text, '#$@&! happens');
// too fast: refused with a note, nobody else gets it
r.onMessage('bbbbbbbb', { t: 'chat', emoji: 1 });
const before = says('aaaaaaaa').length;
r.onMessage('bbbbbbbb', { t: 'chat', emoji: 2 });
assert.strictEqual(says('aaaaaaaa').length, before);
assert.ok(sent.bbbbbbbb.some((m) => m.t === 'error' && !m.fatal));
// someone who never joined cannot talk
r.onMessage('zzzzzzzz', { t: 'chat', preset: 1 });
assert.strictEqual(says('aaaaaaaa').length, before);
// during the game, too
clock += 5000;
r.onMessage('aaaaaaaa', { t: 'start' });
r.onMessage('aaaaaaaa', { t: 'chat', emoji: 4 });
assert.deepStrictEqual(says('bbbbbbbb').filter((m) => m.person).pop(), { t: 'say', seat: 0, text: Chat.EMOJI[4], person: true });
// computer players answer people (shown after a short delay), never in a person's name
let answers = 0;
for (let i = 0; i < 12; i++) {
  clock += 4000;
  const n = says('bbbbbbbb').length;
  r.onMessage('aaaaaaaa', { t: 'chat', preset: i });
  const extra = says('bbbbbbbb').slice(n).filter((m) => !m.person);
  extra.forEach((m) => { assert.ok(m.delay > 0 && m.text); assert.strictEqual(r.data.seats[m.seat].type, 'bot'); });
  answers += extra.length;
}
assert.ok(answers >= 6, 'computers answer most messages');
Date.now = realNow;
console.log('chat tests passed');
