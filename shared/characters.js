/*
 * The computer players: a cast of characters, each with a name, a face, a personality
 * and a fixed strength. Pure data and small helpers, so the same code runs in the page
 * (solo games) and in the room server (online games).
 *
 * Strength: `power` runs from 0 (weakest) to 1 (strongest). It is spread over the skill
 * levels in GuandanBots.SKILLS (weakest first). A character that sits between two levels
 * plays most moves at the upper one and some at the lower one, so every character plays
 * at a different strength even when there are fewer levels than characters, and new
 * levels added to the bots are picked up without changes here.
 *
 * Faces are drawn by client/faces.js from the `face` description.
 * Table talk: `lines` adds the character's own lines for each moment in shared/banter.js,
 * and `chat` makes them talk more (above 1) or less (below 1) than average.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./bots'));
  else root.GuandanCharacters = factory(root.GuandanBots);
})(typeof self !== 'undefined' ? self : this, function (B) {
  'use strict';

  var CAST = [
    {
      id: 'penny', name: 'Penny', power: 0, title: 'Just learning',
      bio: 'Cheerful, chatty, and still not sure what beats what.', chat: 1.3,
      face: { bg: '#f7b6c8', skin: '#f6d2b8', hair: 'pigtails', hairColor: '#8a5a32', eyes: 'round', mouth: 'grin', extra: ['freckles', 'bow'], shirt: '#ff7aa2', bow: '#e8416f' },
      lines: {
        hello: ['Hi everyone! Is a pair two of the same? 😊', 'I\'ve watched a video about this, so…'],
        bombMine: ['Wait, is this a bomb? It IS! 🎉', 'Oops! Sorry! …not sorry! 💣'],
        bombedMe: ['Eek! 😱', 'That\'s allowed?!'],
        beatOpp: ['Did I do it right? I did it right!', 'Yay, mine! 😄'],
        forcedPass: ['Um… pass?', 'I have nothing! Is that normal?'],
        partnerGood: ['Ooh, how did you do that, {partner}?', 'Go {partner}, go! 📣'],
        lowCards: ['I only have a few left! Is that good?'],
        outFirst: ['I WON?! Mom, I won! 🥇'],
        lastPlace: ['I\'m learning! Learning is winning. 🌱', 'That was fun anyway!'],
        payTribute: ['Do I really have to give my best card? 🥺'],
        gameWon: ['Best day ever! 🏆'],
        gameLost: ['GG! Can we play again? Please?']
      }
    },
    {
      id: 'marco', name: 'Marco', power: 1 / 7, title: 'All bombs, no plan',
      bio: 'Loud and proud. Bombs early, bombs often, regrets later.', chat: 1.4,
      face: { bg: '#ffb26b', skin: '#d9a27a', hair: 'spiky', hairColor: '#2b1d16', eyes: 'round', mouth: 'grin', extra: ['stubble'], shirt: '#2f6fd6', cap: '#d93d3d' },
      lines: {
        hello: ['Marco\'s here. Hide your jokers. 😎', 'Who\'s ready to lose? Not me!'],
        bombMine: ['MARCO BOMB! 💥💥', 'Why save it? Boom!', 'I\'ve got more where that came from!'],
        bombedMe: ['Hey, bombing is MY thing!', 'Whoa! Okay, respect.'],
        beatOpp: ['Too slow, {opp}!', 'Marco takes it!', 'Easy money.'],
        forcedPass: ['I\'m letting you have that one, {opp}.', 'Pass. Marco is warming up.'],
        partnerGood: ['That\'s what I\'m talking about, {partner}!'],
        lowCards: ['Marco\'s coming home! 🏁'],
        outFirst: ['Marco is the champion! Say it with me!'],
        oppOutFirst: ['{opp} got lucky. Marco would never.'],
        lastPlace: ['I used all my bombs too early… again.', 'The cards were bad. Marco was great.'],
        gameWon: ['Marco! Marco! Marco! 🏆'],
        gameLost: ['Rematch. Right now. Marco demands it!']
      }
    },
    {
      id: 'mei', name: 'Auntie Mei', power: 2 / 7, title: 'Mahjong night regular',
      bio: 'Brings snacks, remembers birthdays, forgets which cards are out.', chat: 1,
      face: { bg: '#7fd3c4', skin: '#f2cfae', hair: 'bun', hairColor: '#1d1a1a', eyes: 'happy', mouth: 'smile', extra: ['earrings', 'blush'], shirt: '#c0397b', earring: '#f4f1e8' },
      lines: {
        hello: ['Did everyone eat? Okay, let\'s play. 🥟', 'Play nice, children. Or don\'t. 😉'],
        bombMine: ['Auntie still has some tricks! 💣', 'Sorry dear, this is how we play at home.'],
        bombedMe: ['Aiya! Is that how you treat your auntie?', 'So rude! …very good play though.'],
        beatOpp: ['Mine, dear. Thank you.', 'Eat your vegetables, {opp}. You need them.'],
        forcedPass: ['Pass. Auntie is thinking about dinner.', 'Too strong for me, sweetie.'],
        partnerGood: ['Good job, {partner}! So clever. 🥰', '{partner}, you make me proud.'],
        lowCards: ['Almost done! Then we eat. 🍜'],
        outFirst: ['Auntie wins! Dumplings on me! 🥟'],
        lastPlace: ['Aiya, I was busy talking.', 'Last again. Next time I bring better snacks.'],
        payTribute: ['Here, take it. You look hungry.'],
        getTribute: ['Thank you, dear. So polite!'],
        gameWon: ['Everyone come over for soup! 🏆'],
        gameLost: ['Good game, kids. Same time next week?']
      }
    },
    {
      id: 'dev', name: 'Dev', power: 3 / 7, title: 'Studies the odds',
      bio: 'Reads strategy guides for fun. Very polite, a bit too careful.', chat: 0.8,
      face: { bg: '#8fb8ff', skin: '#a8714d', hair: 'short', hairColor: '#1b1410', eyes: 'round', mouth: 'small', extra: ['glasses'], shirt: '#4a4f6b', glasses: '#222' },
      lines: {
        hello: ['Hello! I made flashcards for this. 📚', 'Statistically, someone here will win.'],
        bombMine: ['Bomb. I did the math on that one. 🧮', 'The numbers said now.'],
        bombedMe: ['Huh. I gave that a 12% chance.', 'Noted. Adjusting my model. 📈'],
        beatOpp: ['As predicted.', 'That was the optimal play, {opp}.'],
        forcedPass: ['Pass. Saving resources.', 'Passing is also a strategy.'],
        partnerGood: ['Textbook play, {partner}. 👍'],
        lowCards: ['Few cards left. The odds look good.'],
        outFirst: ['Out first. The plan worked! 🧠'],
        oppOutFirst: ['Well played, {opp}. Writing that down.'],
        lastPlace: ['Hmm. I need to read chapter 4 again.'],
        gameWon: ['A win. I\'ll update my spreadsheet. 🏆'],
        gameLost: ['Good game. I learned a lot.']
      }
    },
    {
      id: 'rosa', name: 'Rosa', power: 4 / 7, title: 'Park bench shark',
      bio: 'Plays in the park every afternoon. Quick hands, quicker comebacks.', chat: 1.1,
      face: { bg: '#c39bf0', skin: '#c98e66', hair: 'curly', hairColor: '#3a1f17', eyes: 'sharp', mouth: 'smirk', extra: ['hoops', 'lipstick'], shirt: '#1f9e89', earring: '#f2c14e' },
      lines: {
        hello: ['Let\'s keep it quick. I have a game at four.', 'Fresh faces! Lovely. 😏'],
        bombMine: ['Surprise, {opp}. 💣', 'You walked right into that.'],
        bombedMe: ['Cute. Very cute.', 'Okay {opp}, now it\'s personal.'],
        beatOpp: ['Thank you, next. 💅', 'Try harder, {opp}.', 'Mine.'],
        forcedPass: ['I\'ll let you have that one.', 'Pass. Enjoy it.'],
        partnerGood: ['Now you\'re playing, {partner}!'],
        lowCards: ['Watch closely. 😏'],
        outFirst: ['Out first. Like every afternoon. 💅'],
        oppOutFirst: ['Not bad, {opp}. Not bad at all.'],
        lastPlace: ['That never happened. You didn\'t see it.'],
        gameWon: ['Same time tomorrow? Bring more friends. 🏆'],
        gameLost: ['Fine. You\'re good. Don\'t let it go to your head.']
      }
    },
    {
      id: 'kai', name: 'Coach Kai', power: 5 / 7, title: 'Never stops coaching',
      bio: 'Treats every hand like a championship. Loves teamwork.', chat: 1,
      face: { bg: '#8fdc8f', skin: '#6e4630', hair: 'buzz', hairColor: '#120c09', eyes: 'round', mouth: 'grin', extra: ['headband', 'whistle'], shirt: '#ffb400', band: '#e23b3b' },
      lines: {
        hello: ['Huddle up, team! Let\'s play smart. 📣', 'Stretch those fingers. Big game today.'],
        bombMine: ['That\'s how we close a play! 💥', 'Full power! 💪'],
        bombedMe: ['Good hustle, {opp}. I\'ll be back.', 'Shake it off, shake it off.'],
        beatOpp: ['Defense wins games!', 'Nice try, {opp}. Keep your head up.'],
        forcedPass: ['Pass. Patience is a skill.', 'Hold the line.'],
        partnerGood: ['Great teamwork, {partner}! 🙌', 'That\'s the play I drew up, {partner}!'],
        lowCards: ['Final stretch! Push! 🏃'],
        outFirst: ['First across the line! 🥇'],
        handWon: ['Team effort! Everybody up a level! 📈'],
        lastPlace: ['We learn more from losses. Next drill!'],
        gameWon: ['Champions! Water break, everyone. 🏆'],
        gameLost: ['Heads up, team. Good game, good game.']
      }
    },
    {
      id: 'grandma', name: 'Grandma Li', power: 6 / 7, title: 'Neighborhood legend',
      bio: 'Sweet as a mooncake. Has not lost a game since 1987.', chat: 0.9,
      face: { bg: '#ffd56b', skin: '#f3d3b9', hair: 'gray-curls', hairColor: '#d9d6d0', eyes: 'happy', mouth: 'smile', extra: ['round-glasses', 'wrinkles', 'blush'], shirt: '#8a3b8f', glasses: '#9b6a2f' },
      lines: {
        hello: ['Oh, how nice. Young people! 👵', 'I\'ll go easy on you. Maybe.'],
        bombMine: ['Oh dear, was that a bomb? 😇', 'Grandma found something in her purse.'],
        bombedMe: ['My, my. How bold.', 'Oh! Very good, sweetheart.'],
        beatOpp: ['Sorry, sweetheart. 😇', 'Mine, dear. Have a cookie. 🍪'],
        forcedPass: ['Go ahead, dear.', 'Pass. Grandma is patient.'],
        partnerGood: ['Lovely, {partner}! Just like I taught you.'],
        lowCards: ['Oh look, I\'m nearly finished. 😇'],
        outFirst: ['First again? How funny. 👵'],
        oppOutFirst: ['Well done, {opp}! I let you have that one.'],
        lastPlace: ['Oh, I must have dozed off.'],
        gameWon: ['That was fun, dears. Same time next week? 🏆'],
        gameLost: ['Well! You\'ve been practicing. Good for you.']
      }
    },
    {
      id: 'zhang', name: 'Prof. Zhang', power: 1, title: 'Grandmaster',
      bio: 'Remembers every card. Says very little. Rarely loses.', chat: 0.6,
      face: { bg: '#5a6b8c', skin: '#e9c9a8', hair: 'bald', hairColor: '#cfcac3', eyes: 'sharp', mouth: 'calm', extra: ['beard', 'half-glasses', 'brows'], shirt: '#2a2f3a', glasses: '#c9a24a' },
      lines: {
        hello: ['Good evening. Let us begin.', 'Shall we?'],
        bombMine: ['As expected.', 'You left me no choice, {opp}.'],
        bombedMe: ['Interesting.', 'Hm. Well timed, {opp}.'],
        beatOpp: ['Mine.', 'Patience, {opp}.', 'I have seen this before.'],
        forcedPass: ['Pass.', 'Not yet.'],
        partnerGood: ['Well played, {partner}.'],
        lowCards: ['It is almost over.'],
        outFirst: ['First. As planned.'],
        oppOutFirst: ['Well played, {opp}. Truly.'],
        lastPlace: ['A lesson. For me, this time.'],
        gameWon: ['A good game. Thank you all. 🏆'],
        gameLost: ['Excellent. You have earned it.']
      }
    }
  ];

  var BY_ID = {};
  CAST.forEach(function (c, i) { c.rank = i; BY_ID[c.id] = c; });

  function get(id) { return BY_ID[id] || null; }
  // The strength a character plays at, as 1 to 10, for display.
  function strength(c) { return Math.round(1 + c.power * 9); }

  // The skill level to use for one move. `random` is optional (tests pass a fixed one).
  function skillFor(id, fallback, random) {
    var c = get(id), skills = B.SKILLS;
    if (!c) return fallback || 'normal';
    var x = c.power * (skills.length - 1), hi = Math.ceil(x), lo = Math.floor(x);
    if (hi !== lo && (random || Math.random)() < hi - x) return skills[lo];
    return skills[hi];
  }
  // The level a character mostly plays at, kept on the seat for code that only knows levels.
  function mainSkill(id) { var c = get(id); return c ? B.SKILLS[Math.ceil(c.power * (B.SKILLS.length - 1))] : 'normal'; }

  // A seat for a computer character, in the shape the engine and room expect.
  function seat(id) { var c = get(id); return { type: 'bot', char: c.id, name: c.name, skill: mainSkill(c.id) }; }

  // Pick `n` different characters, avoiding ids in `taken`.
  function pick(n, taken, random) {
    random = random || Math.random;
    var pool = CAST.filter(function (c) { return !taken || taken.indexOf(c.id) < 0; }).map(function (c) { return c.id; }), out = [];
    while (out.length < n && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    return out;
  }

  return { CAST: CAST, get: get, strength: strength, skillFor: skillFor, mainSkill: mainSkill, seat: seat, pick: pick };
});
