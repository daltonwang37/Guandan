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
        answerTaunt: ['Hey! I\'m still learning, be nice! 😅', 'Wait, was that trash talk? Okay… you\'re a meanie! 😛'],
        answerNice: ['Thank you! You\'re nice! 😊'],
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
      id: 'bo', name: 'Chef Bo', power: 1 / 13, title: 'Cooks better than he plays',
      bio: 'Runs the noodle shop downstairs. Every card reminds him of a recipe.', chat: 1.2,
      face: { bg: '#ffd9a0', skin: '#e8b48f', hair: 'short', hairColor: '#3b2a20', eyes: 'happy', mouth: 'grin', extra: ['chef-hat', 'mustache', 'blush'], shirt: '#f4f1ea' },
      lines: {
        answerTaunt: ['Careful, {opp}, or no noodles for you! 🍜', 'Too spicy, {opp}? I\'ll turn up the heat! 🌶️'],
        answerNice: ['Aw, {opp}, extra dumplings for you! 🥟'],
        hello: ['Welcome, welcome! Noodles after the game! 🍜', 'Chef Bo is in the house! 👨‍🍳'],
        bombMine: ['Order up! One spicy bomb! 🌶️', 'Too much chili? Never! 💥'],
        bombedMe: ['Aiya, you burned my soup!', 'Hot hot hot! 🔥'],
        beatOpp: ['Fresh out of the wok, {opp}!', 'Chef\'s special: your trick. 😋'],
        forcedPass: ['Pass. The dough needs to rest.', 'Still simmering… pass.'],
        partnerGood: ['Delicious, {partner}! Five stars! ⭐', 'Chef\'s kiss, {partner}! 😘'],
        lowCards: ['Almost ready to serve! 🍽️'],
        outFirst: ['Dinner is served! I\'m out! 🥇'],
        oppOutFirst: ['Very tasty play, {opp}.'],
        lastPlace: ['I left the cards on the stove too long.', 'Burnt it. Next batch will be better.'],
        payTribute: ['Here, a free sample. 🥟'],
        getTribute: ['Ooh, fresh ingredients! Thank you!'],
        gameWon: ['Free noodles for my team! 🏆🍜'],
        gameLost: ['Good game! Dessert is on me. 🍮']
      }
    },
    {
      id: 'marco', name: 'Marco', power: 2 / 13, title: 'All bombs, no plan',
      bio: 'Loud and proud. Bombs early, bombs often, regrets later.', chat: 1.4,
      face: { bg: '#ffb26b', skin: '#d9a27a', hair: 'spiky', hairColor: '#2b1d16', eyes: 'round', mouth: 'grin', extra: ['stubble'], shirt: '#2f6fd6', cap: '#d93d3d' },
      lines: {
        answerTaunt: ['Ha! Say that after my next bomb, {opp}! 💥', 'Bring it, {opp}! Marco loves a challenge!'],
        answerNice: ['Thanks! Still gonna bomb you though. 😎'],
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
      id: 'lin', name: 'Lucky Lin', power: 3 / 13, title: 'Trusts her lucky socks',
      bio: 'Never plays without her red charm. Wins big, loses big, laughs either way.', chat: 1.2,
      face: { bg: '#ff9b9b', skin: '#f1cba8', hair: 'bob', hairColor: '#24160f', eyes: 'round', mouth: 'smile', extra: ['coin-clip', 'charm', 'blush'], shirt: '#d62f2f', clip: '#f2c14e' },
      lines: {
        answerTaunt: ['My lucky socks heard that, {opp}. 🧦', 'Bad luck to tease me, {opp}! 🍀'],
        answerNice: ['Lucky us, such a nice table! 🍀'],
        hello: ['Lucky socks: on. Lucky charm: on. Let\'s go! 🧧', 'I have a good feeling about this one! 🍀'],
        bombMine: ['My charm told me to! 💥', 'Lucky number bomb! 🍀'],
        bombedMe: ['My charm must be napping. 😴', 'Bad luck! Totally just bad luck.'],
        beatOpp: ['Lucky me! Sorry, {opp}! 🍀', 'Told you the socks work!'],
        forcedPass: ['Pass. Waiting for my lucky card.', 'The charm says wait.'],
        partnerGood: ['You\'re my lucky partner, {partner}! 🍀'],
        lowCards: ['Come on, lucky cards! 🙏'],
        outFirst: ['Lucky, lucky, LUCKY! 🥇🧧'],
        oppOutFirst: ['{opp}, did you borrow my socks?'],
        lastPlace: ['I wore the wrong socks today. 🧦', 'Luck will turn. It always does!'],
        payTribute: ['Take it. Good luck comes back around.'],
        getTribute: ['A gift! Today IS my lucky day! 🧧'],
        gameWon: ['The socks never lie! 🏆🍀'],
        gameLost: ['GG! Time to wash the lucky socks. 🧦']
      }
    },
    {
      id: 'mei', name: 'Auntie Mei', power: 4 / 13, title: 'Mahjong night regular',
      bio: 'Brings snacks, remembers birthdays, forgets which cards are out.', chat: 1,
      face: { bg: '#7fd3c4', skin: '#f2cfae', hair: 'bun', hairColor: '#1d1a1a', eyes: 'happy', mouth: 'smile', extra: ['earrings', 'blush'], shirt: '#c0397b', earring: '#f4f1e8' },
      lines: {
        answerTaunt: ['Aiya, {opp}! Who taught you to talk like that? 😤', 'Watch it, sweetie, Auntie remembers. 😉'],
        answerNice: ['Such a good kid, {opp}! 🥰'],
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
      id: 'wei', name: 'Uncle Wei', power: 5 / 13, title: 'Has a story for every hand',
      bio: 'Drove a taxi for thirty years. Knows every shortcut, on the road and at the table.', chat: 1.1,
      face: { bg: '#9ad0f5', skin: '#e3b58e', hair: 'short', hairColor: '#4a423e', eyes: 'happy', mouth: 'grin', extra: ['flat-cap', 'wrinkles'], shirt: '#6f9a55', cap: '#7a6650' },
      lines: {
        answerTaunt: ['Ha! Reminds me of a cabbie in \'92. He lost too. 🚕', 'Easy, {opp}, I know all the shortcuts.'],
        answerNice: ['Thank you, {opp}! Nice and smooth, like an empty highway. 🚕'],
        hello: ['Did I ever tell you about 1992? Later. Deal! 🚕', 'Buckle up, everyone!'],
        bombMine: ['Shortcut! Beep beep! 💥', 'Uncle knows a faster way. 🚕'],
        bombedMe: ['Traffic jam! Aiya!', 'Whoa, who taught you that, {opp}?'],
        beatOpp: ['Next stop: mine. 🚕', 'Sorry {opp}, wrong lane.'],
        forcedPass: ['Pass. Red light.', 'I\'ll wait at this corner.'],
        partnerGood: ['Smooth driving, {partner}! 👍', 'That reminds me of my best day, {partner}!'],
        lowCards: ['Almost home! Meter\'s running.'],
        outFirst: ['Arrived first! Tip appreciated. 🥇'],
        oppOutFirst: ['Good route, {opp}. Very good route.'],
        lastPlace: ['Took the long way. Happens to everyone.'],
        payTribute: ['Here. Exact change. 🪙'],
        getTribute: ['Thank you! Keep the change. 😄'],
        gameWon: ['End of the line, folks! 🏆'],
        gameLost: ['Good ride, everyone. Same time tomorrow?']
      }
    },
    {
      id: 'dev', name: 'Dev', power: 6 / 13, title: 'Studies the odds',
      bio: 'Reads strategy guides for fun. Very polite, a bit too careful.', chat: 0.8,
      face: { bg: '#8fb8ff', skin: '#a8714d', hair: 'short', hairColor: '#1b1410', eyes: 'round', mouth: 'small', extra: ['glasses'], shirt: '#4a4f6b', glasses: '#222' },
      lines: {
        answerTaunt: ['Bold claim, {opp}. The odds disagree. 🧮', 'Noted, {opp}. Adjusting my model. 📊'],
        answerNice: ['Thanks, {opp}. Statistically, you are very polite. 📚'],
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
      id: 'rosa', name: 'Rosa', power: 7 / 13, title: 'Park bench shark',
      bio: 'Plays in the park every afternoon. Quick hands, quicker comebacks.', chat: 1.1,
      face: { bg: '#c39bf0', skin: '#c98e66', hair: 'curly', hairColor: '#3a1f17', eyes: 'sharp', mouth: 'smirk', extra: ['hoops', 'lipstick'], shirt: '#1f9e89', earring: '#f2c14e' },
      lines: {
        answerTaunt: ['Oh honey, I\'ve beaten tougher on the park bench. 😏', 'Cute, {opp}. Now watch.'],
        answerNice: ['Manners! Your mother raised you right, {opp}.'],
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
      id: 'lou', name: 'Captain Lou', power: 8 / 13, title: 'Old sea dog',
      bio: 'Learned the game on long voyages. Calm in a storm, loud when he wins.', chat: 1,
      face: { bg: '#6fb7d9', skin: '#d79d76', hair: 'short', hairColor: '#ece8e0', eyes: 'sharp', mouth: 'smile', extra: ['captain-hat', 'mustache', 'brows'], shirt: '#1d3557', cap: '#f4f4f4', brim: '#1a1a1a' },
      lines: {
        answerTaunt: ['Belay that talk, {opp}! ⚓', 'Ahoy, big words from a small boat, {opp}!'],
        answerNice: ['Fair winds to you too, {opp}! ⚓'],
        hello: ['All hands on deck! Let\'s play! ⚓', 'Fair winds, everyone.'],
        bombMine: ['Fire the cannons! 💥', 'Broadside! ⚓'],
        bombedMe: ['Blimey! A direct hit!', 'Man overboard! Well aimed, {opp}.'],
        beatOpp: ['Steady as she goes. Mine.', 'You\'re in my waters, {opp}. ⚓'],
        forcedPass: ['Pass. Waiting for the tide.', 'Calm seas. I\'ll wait.'],
        partnerGood: ['Fine sailing, {partner}! ⛵', 'Aye, that\'s my first mate!'],
        lowCards: ['Land ho! 🏝️'],
        outFirst: ['First into port! 🥇⚓'],
        oppOutFirst: ['Good sailing, {opp}. I tip my hat.'],
        lastPlace: ['Ran aground. Happens to the best of us.'],
        payTribute: ['A toll for the harbor. Here.'],
        getTribute: ['Treasure! Thank you kindly. 💰'],
        gameWon: ['Victory at sea! 🏆⚓'],
        gameLost: ['You sailed well. I salute you. 🫡']
      }
    },
    {
      id: 'kai', name: 'Coach Kai', power: 9 / 13, title: 'Never stops coaching',
      bio: 'Treats every hand like a championship. Loves teamwork.', chat: 1,
      face: { bg: '#8fdc8f', skin: '#6e4630', hair: 'buzz', hairColor: '#120c09', eyes: 'round', mouth: 'grin', extra: ['headband', 'whistle'], shirt: '#ffb400', band: '#e23b3b' },
      lines: {
        answerTaunt: ['Love the energy, {opp}! Now back it up! 📣', 'Trash talk is not a strategy, {opp}! Play smart!'],
        answerNice: ['Great sportsmanship, {opp}! 👏'],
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
      id: 'ada', name: 'Dr. Ada', power: 10 / 13, title: 'Steady hands',
      bio: 'A surgeon who plays between shifts. Precise, calm, never wastes a card.', chat: 0.8,
      face: { bg: '#a8e6cf', skin: '#7b4a32', hair: 'ponytail', hairColor: '#1a1210', eyes: 'sharp', mouth: 'small', extra: ['stethoscope', 'earrings'], shirt: '#3fa7a0', earring: '#e8e8e8' },
      lines: {
        answerTaunt: ['Noted, {opp}. Pulse steady. 🩺', 'Calm down, {opp}. Deep breaths.'],
        answerNice: ['Thank you, {opp}. Very kind.'],
        hello: ['Hello, all. Let\'s keep this clean. 🩺', 'I have one hour. Plenty of time.'],
        bombMine: ['Clean incision. 💥', 'That had to come out.'],
        bombedMe: ['Hm. Unexpected complication.', 'Noted, {opp}. Steady hands.'],
        beatOpp: ['Precise. Mine.', 'Sorry, {opp}. Doctor\'s orders.'],
        forcedPass: ['Pass. Stable for now.', 'Observing.'],
        partnerGood: ['Excellent work, {partner}.', 'Textbook, {partner}. 👏'],
        lowCards: ['Closing up now.'],
        outFirst: ['Done. On time, as usual. 🥇'],
        oppOutFirst: ['Very good, {opp}. A clean job.'],
        lastPlace: ['Even doctors have off days.'],
        gameWon: ['A successful operation. 🏆'],
        gameLost: ['Well played. I\'ll review my notes.']
      }
    },
    {
      id: 'grandma', name: 'Grandma Li', power: 11 / 13, title: 'Neighborhood legend',
      bio: 'Sweet as a mooncake. Has not lost a game since 1987.', chat: 0.9,
      face: { bg: '#ffd56b', skin: '#f3d3b9', hair: 'gray-curls', hairColor: '#d9d6d0', eyes: 'happy', mouth: 'smile', extra: ['round-glasses', 'wrinkles', 'blush'], shirt: '#8a3b8f', glasses: '#9b6a2f' },
      lines: {
        answerTaunt: ['Oh my, {opp}! I was winning this game before you were born. 👵', 'Hush now, {opp}, and play your cards.'],
        answerNice: ['What a sweet child, {opp}. 💕'],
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
      id: 'ace', name: 'Ace', power: 12 / 13, title: 'Online champion, age 16',
      bio: 'Top of the online ladder. Headphones on, eyes on every card.', chat: 0.8,
      face: { bg: '#3b3b5c', skin: '#f0c8a0', hair: 'swoop', hairColor: '#5b3fa6', eyes: 'sharp', mouth: 'smirk', extra: ['headphones'], shirt: '#ff5a36', band: '#22d3ee' },
      lines: {
        answerTaunt: ['lol ok {opp} 😂', 'Skill issue, {opp}. 🎮'],
        answerNice: ['ty {opp} ✌️', 'gg wp 🤝'],
        hello: ['gl hf 🎧', 'Ready when you are.'],
        bombMine: ['Calculated. 💥', 'gg go next? jk. 😏'],
        bombedMe: ['Okay, that was clean, {opp}.', 'Nice read.'],
        beatOpp: ['Too slow, {opp}. ⚡', 'Saw that coming.'],
        forcedPass: ['Pass. Not worth it.', 'I\'ll wait.'],
        partnerGood: ['Big play, {partner}! 🔥', 'We\'re cracked, {partner}.'],
        lowCards: ['Almost done. 👀'],
        outFirst: ['First. Easy. 😎'],
        oppOutFirst: ['Respect, {opp}. Clean game.'],
        lastPlace: ['Lag. Definitely lag.'],
        gameWon: ['GG WP! 🏆'],
        gameLost: ['GG. You\'re actually good. Rematch?']
      }
    },
    {
      id: 'zhang', name: 'Prof. Zhang', power: 1, title: 'Grandmaster',
      bio: 'Remembers every card. Says very little. Rarely loses.', chat: 0.6,
      face: { bg: '#5a6b8c', skin: '#e9c9a8', hair: 'bald', hairColor: '#cfcac3', eyes: 'sharp', mouth: 'calm', extra: ['beard', 'half-glasses', 'brows'], shirt: '#2a2f3a', glasses: '#c9a24a' },
      lines: {
        answerTaunt: ['An interesting hypothesis, {opp}. Let us test it.', 'Words are free. Cards are not, {opp}.'],
        answerNice: ['Thank you, {opp}. Courtesy is the first rule of the table.'],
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
  // The strength a character plays at, as 1 to 10 in half steps, for display.
  function strength(c) { return Math.round((1 + c.power * 9) * 2) / 2; }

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
