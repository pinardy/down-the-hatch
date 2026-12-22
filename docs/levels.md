# Adding levels

A level is an ASCII grid plus a list of hatches:

```ts
{
  id: "wrong-feathers",
  name: "Wrong feathers",
  rows: [".brr",      // . floor   # hay bale
         "#..."],     // r y t b p  a red, gold, teal, blue or plum chicken
  hatches: [
    { color: "red", x: 0, y: 0, cap: 2 },
    { color: "blue", x: 3, y: 1, cap: 1 },
  ],
  par: 2,
}
```

The `id` is what a player's saved progress is filed under. Give every level its own, and never change it once the level has shipped; the `name` can change freely.

More grid squares:

| Square | Meaning |
|---|---|
| `k` | the key |
| `~` | a cracked board: it holds while a hatch is on it, and is a hole for good once the hatch slides off |
| `w` | a white chicken, which drops down any hatch and takes up room in it |
| `R Y T B P W` | the same chickens, still in their eggs |
| `1 2 3 4 5` | a puddle of red, gold, teal, blue or plum paint: a hatch that slides onto it takes that colour from then on (the chickens it drops on that same step are judged by its old colour) |
| `o` | a pressure plate: while any hatch stands on one, the gates are open |
| `=` | a gate square: a hatch can only slide into it while the gates are open, and one already inside may stay when they shut |
| `< > ^ v` | a one-way square: a hatch can only slide onto it moving the way the arrow points; leaving is free |
| `_` | slippery floor: a hatch on it keeps sliding the same way until something stops it or it's off the slippery floor (all one move) |
| `@` | a crate: a hatch shoves it one square on, onto plain empty floor; a crate behind a crate won't budge |
| `*` | a turntable: a hatch that slides onto it turns a quarter, clockwise, about that square, if there's bare floor to swing into (not one-square, railed or chained hatches) |
| `( )` | the two ends of a burrow (one per board): a one-square hatch that goes in one end comes out of the other, if that end is clear |
| `%` | a lever: a move that slides onto it flips every door on the board |
| `m` | mud: a hatch that slides onto it is stuck until another hatch has moved |
| `:` | a narrow bridge: only hatches of one or two squares can slide onto it |
| `f` | the fox (one per board): right after the first square of each new move it walks one square towards the nearest chicken it can reach; hatches, hay, crates, fences and shut doors are in its way; if it reaches a chicken the level is lost |
| `+` `-` | a door that starts shut, or open: a shut door can't be entered, but a hatch already in the doorway may stay |
| `&` | a magnet (it is a hay bale too): right after the first square of each new move, every other hatch in its row or column slides one square towards it, if it can |
| `/` | a blade: a two-square hatch, alone and with room for at least two, that slides onto it is cut into two one-square hatches that share its room |
| `!` | a bomb: a hatch that slides onto it sets it off, which clears the hay bales on the four squares beside it for good |

A hatch can also take:

| Field | Meaning |
|---|---|
| `w`, `h` | a rectangle that size (default 1 by 1) |
| `shape: ["x.", "xx"]` | any shape, drawn with `x` for covered squares (this one is an L) |
| `axis: "h"` or `"v"` | on a rail: slides sideways only, or up and down only (rectangles only) |
| `ice: 3` | frozen until 3 chickens have dropped |
| `locked: true` | padlocked until a hatch slides over the key |
| `link: "a"` | chained to the other hatch with the same tag: the two slide together, or not at all, until one shuts |
| `mirror: "m"` | mirrored with the other hatch with the same tag: when one slides, the other slides the opposite way, or neither does (a hatch can't be chained and mirrored) |
| `uses: 2` | tired: it can be picked up for 2 moves; going on with it is the same move |
| `next: { color: "blue", cap: 2 }` | layered: a blue hatch with room for 2 underneath. When the top one fills it lifts off instead of leaving, and the one underneath is left where it stood. Chickens dropped on that same step are judged by the colour on top; a blade doesn't cut a hatch that slides onto it with its top still on |

Some pieces are listed next to `rows`, by where they start:

| Field | Meaning |
|---|---|
| `skittish: [[2, 0], [4, 3]]` | skittish chickens: when a hatch stops right beside one, it hops one square the way that hatch was going, if there's room |
| `order: [[4, 1], [0, 0]]` | the pecking order: the chicken at 4,1 is number 1, the one at 0,0 number 2; none can be taken before a lower number |
| `under: [[0, 0, "r"]]` | a red chicken under the one at 0,0: a hatch takes the top one, and the one underneath waits for a hatch to slide onto the square again |
| `fences: [[2, 1, "right"], [0, 3, "down"]]` | a fence on the right or bottom edge of a square: nothing crosses it |
| `curious: [[1, 2]]` | curious chickens: when a hatch right in front of one slides away, it follows one square |
| `fickle: [[3, 0, "b"]]` | a changeable chicken: it swaps between the colour in `rows` and this one right after the first square of each new move |
| `belts: [[0, 4, "right"]]` | a belt under a square: right after the first square of each new move, it carries the chicken standing on it one square that way, if that square is free |
| `asleep: [[2, 3]]` | a sleeping chicken: it can't be taken until a hatch stops right beside it; it wakes then, and can be taken from the next move on |

Levels live in chapters in `src/game/levels.ts`; add a level to a chapter's list, or add a chapter to `BOOK`.

The chickens must exactly fill the hatches: no colour may have more chickens than its hatches have room for (a layered hatch counts once for each of its two colours), and white chickens make up the difference. With paint on the board a hatch can change colour, so then only the totals have to agree. Gates need a plate, and a plate needs a gate. `npm test` fails if a level cannot be solved or its `par` is not the true minimum, so you can write a level by hand, guess the par, and let the test tell you the real number.

Once the par is right, run `npm run solutions`. It stores every level's best solution in `src/game/solutions.ts`, which the game uses for the first hint and for "Watch the best solution" without searching (phones short of memory search less, and can give up on the biggest boards). `npm test` fails until the stored solutions match the levels.

## Generating levels

`npm run levels` grows levels automatically (the growing itself lives in `src/game/generate.ts`, which the game's endless mode uses too): it builds random boards, then makes small changes (move a chicken, reshape a hatch, add a bale), keeping each change if the solver says the level is still winnable and needs at least as many moves. It prints the best as entries to paste into `levels.ts`.

`npm run levels -- shapes 42 120` searches the `shapes` tier with seed 42 for 120 seconds. A fourth number stops each board at that par instead of the tier's own target, which is how to grow gentler levels: `npm run levels -- ice 42 120 7`.

| Tiers | What they grow |
|---|---|
| `tiny`, `small`, `medium`, `large` | plain boards of growing size |
| `shapes`, `ice`, `lock`, `eggs`, `crack`, `wild`, `link` | boards that must use one of the later pieces |
| `crack-ice`, `wild-eggs`, `link-lock`, `link-shapes` | two pieces at once: a later piece paired with an earlier one |
| `mix` | bends, ice, padlocks and eggs together |
| `xl`, `shapes-hard`, `ice-hard`, `lock-hard`, `mix-hard` | the same on bigger boards, climbed for much longer towards a par in the high twenties |
| `medley` | cracked boards, white chickens and a chain together, hard |
| `paint`, `gate`, `arrow` | boards that must use paint, a gate and plate, or one-way squares |
| `workshop` | paint, gates and one-way squares on one big board, hard |
| `gate-link`, `arrow-crack`, `paint-eggs` | a newer piece with an older one (gates and a chain, arrows and cracked boards, paint and eggs), hard |
| `frost-gate`, `locks-paint` | frozen and bent hatches with gates; padlocks with paint and eggs; expert |
| `slick`, `crate`, `turn`, `burrow`, `skittish` | slippery floor, crates, turntables, a burrow, skittish chickens: one tier for each |
| `mud`, `bridge`, `fox`, `belt`, `curious`, `fickle` | mud, narrow bridges, a fox, conveyor belts, curious chickens, changeable chickens: one tier for each (curate each by the replay test below) |
| `mirror`, `lever`, `tired`, `order`, `fence`, `stack` | mirrored hatches, levers and doors, tired hatches, the pecking order, fences, stacked chickens: one tier for each |
| `slick-crack`, `crate-lock`, `turn-hard`, `burrow-paint`, `skittish-slick` | one of those with an older piece, hard |
| `funhouse` | all five of them on one board; boards where every piece matters are rare and short |
| `asleep`, `magnet`, `blade`, `bomb` | sleeping chickens, magnets, blades, bombs: one tier for each (curate each by the replay test below) |
| `layer` | layered hatches: one or two hatches with another colour underneath (curate by swapping the two layers, as below) |
| `fox-mud`, `belt-fence`, `mirror-lever`, `order-stack`, `bridge-curious`, `fickle-mud` | two of the newer pieces together, hard: keep a board only if both pieces pass the test below |

The search doesn't check that a piece matters. Before keeping a board, take the piece away and solve it again: if the par doesn't drop and the board can still be cleared, the piece is only decoration. Two exceptions: eggs never change the par (the solver sees inside them; they hide colours only from the player), and taking a padlock away can make a board harder to search rather than shorter, so an inconclusive answer there proves nothing either way.

Skittish chickens rarely change the par: herding a chicken into a corner and catching it all happens in one move. For them, solve the board with calm chickens and replay that solution with skittish ones. If it no longer clears the board, the chickens matter. The same replay test suits mirrors and the pecking order. For levers, also check the board can't be cleared at the same par with every door fixed as it starts; for stacked chickens, look for a stack of two colours, so two different hatches must call there.

Tired hatches rarely matter as grown: the best solution seldom picks a hatch up more often than its limit. Tighten instead: count how often the best solution of a board picks up each hatch, set one hatch's `uses` to one fewer, and solve again. If the board is still winnable but its par went up, the limit matters.

A layered hatch can't be taken away, so test it by swapping its two layers (top colour and room for the ones underneath) and solving again: if the board clears in the same par either way round, the order of the layers decides nothing, and the board is only a hatch with two colours.

Boards with slippery floor, crates, turntables, a burrow, skittish chickens, mirrors, levers, tired hatches, the pecking order, fences, stacked chickens, mud, bridges, a fox, belts, curious or changeable chickens, or layered hatches are searched by the game's own rules (`solveByRules` in `src/game/solver.ts`) rather than the faster search the other pieces use, so the solver can never disagree with the game about them.

The hard tiers take about two minutes a board, so give them several minutes.

### Par is not difficulty

A long level is not always a hard one. Many boards the search finds need twenty moves and cannot go wrong: every position can still be won, so they are a chore, not a puzzle. So each board is also scored for **traps**: the search plays it carelessly half way, many times over, and reports how often that leaves a position that can no longer be won. Output is sorted by par and traps together, and the hard tiers spend extra time changing a finished board to set more traps without letting its par drop.

Prefer boards with traps, and play what the search finds before keeping it.

## The daily coop

The daily coop draws one board a day from `src/game/daily-pool.ts`. Nothing is fetched, so it works offline. Pool boards are written like levels but need no `id` or `name`.

The week has a shape: the pool is sorted by par and cut into seven bands, Monday's the easiest and Sunday's the hardest. Each weekday works through its own band, one board a week, then starts it again. With 184 boards that is 26 or 27 weeks before a weekday repeats.

To add boards, run a mid-difficulty tier (`medium`, `large`, `shapes`, `ice`, `lock`, `mix`, `eggs`, `crack`, `wild` or `link`) and paste the best at the end of the pool. Boards with the newer pieces are welcome, but those are searched by the slower solver and the daily coop has no stored solution, so keep to boards it solves in a couple of seconds or hints will be slow. Adding boards moves the bands, so which board falls on which day changes from then on, today's included. `npm test` solves every pool board and checks its par.

## Chapters

Each chapter in `BOOK` has a `difficulty` (`Easy`, `Medium`, `Hard` or `Expert`), shown as a tag beside its name on the level list. Chapters are folded on that list, so the tag and the tally are what a player sees first.
