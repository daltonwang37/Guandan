# Rules this build plays

The engine follows the project's "Guandan rules spec" (Jiangsu/Anhui competition form).
Switches live in `DEFAULT_RULES` in `shared/engine.js`.

## Implemented
- Two 54-card decks, 27 cards each, fixed partners across the table.
- Level card ranks above A and below the jokers. The heart level card is wild (any card except a joker).
- Single, pair, triple, full house (the pair may be two matching jokers), straight of exactly five
  (A high or low, no wrap), three consecutive pairs, two consecutive triples.
- Bombs: 4 of a kind < 5 of a kind < straight flush < 6 < 7 < 8 < 9 < 10 of a kind < four jokers.
- A player who goes out and wins the trick hands the lead to their partner.
- Hand ends when both players of one team are out. Winners go up 3 (1st+2nd), 2 (1st+3rd) or 1 (1st+4th), capped at A.
- Tribute, double tribute, anti-tribute with both big jokers, return tribute.
- Passing A: win a hand as declarers at A with the partner 2nd or 3rd. Three failed tries at A drop the team to 2.

## Rule guesses to confirm with your players
1. Finishing 1st and 2nd is worth 3 levels (some tables play 4). `doubleWinLevels`
2. The returned tribute card must be 10 or lower; with no such card, any card. `returnTributeMaxRank`
3. Three failed tries at A (not necessarily in a row) drop the team to 2. `aMaxFailures`
4. Winning at A needs the partner 2nd or 3rd (some tables require 1st and 2nd).
5. In a double tribute with equal cards, the loser sitting after first place pays first place, and that payer leads.
6. The first hand's leader is picked at random.
7. With a wild card, a same-suit run can be played as a plain straight or as a straight flush; the player picks.
8. Tribute cards are picked automatically (highest card, never the wild); the payer does not choose the suit.
9. Card counts are shown only at 10 or fewer.
10. Online turn timer is 30 seconds: pass when following, lowest card when leading. `turnTimerSec`

## Not built yet
- Hosting for the online server (it runs locally with `npm start`).
- Played-cards history view, sound, animations.
- The "all aces finishing play demotes the A team" variant.
