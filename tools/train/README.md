# Training the computer players' brain

The levels from Hard up are played by a small neural network (`shared/brain.js`, weights in
`shared/brain-weights.js`) that learned only by playing against itself.

    g++ -O3 -march=native -ffast-math -pthread -o /tmp/brain tools/train/brain.cpp
    /tmp/brain train /tmp/new.bin 60                  # minutes; add an old net to go on from it
    /tmp/brain match /tmp/new.bin /tmp/old.bin 4000   # is it better? levels per hand
    node tools/train/pack.js /tmp/new.bin             # writes shared/brain-weights.js
    /tmp/brain vectors /tmp/new.bin 1000 | node tools/train/parity.js   # game and trainer agree
    node tools/duel.js expert normal 1000             # against the hand-written players

- `brain.cpp` holds the move rules, the features and the learning. `shared/brain.js` repeats the
  move rules and features for the game, so change both together and run `parity.js`.
- `net.bin` here is the trained net behind the current weights, at full precision. Start from it to
  train further: `/tmp/brain train /tmp/new.bin 60 tools/train/net.bin 0.0003`.
- The brain expects the default house rules (3 levels for finishing 1st and 2nd, and so on).
