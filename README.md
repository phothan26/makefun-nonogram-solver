[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/phothan26/makefun-nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/phothan26/makefun-nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# LATTICE — a probing nonogram solver

Entry for [make.fun's "Build the best nonogram solver, 2 December 2026" bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202) ($150, 50 places paid).

`main.ts` (Node 22, standard library only) answers a whole set of 10 nonogram puzzles in one run: it reads `/input/<id>/puzzle.txt` (width and height, then one line of block lengths per row and per column) and writes `/output/<id>/solution.txt`, one line per row of `#` and `.`. Each puzzle is worth 1,000 points if its grid satisfies every row and column clue, so the most a set can score is 1,000,000. The program always writes a format-correct grid for every puzzle, even one it could not finish (unknown cells as `.`), so no instance is ever left unanswered.

## How it works

- **Exact line solving.** Every row and column is solved exactly with a two-pass dynamic program (forward and backward feasibility over block placements), so any cell forced by a single line is settled. The program checks placements with prefix sums, so a block's fit is an O(1) test.
- **Propagation.** Solved lines mark their crossing lines dirty; a queue runs to a fixed point, so the whole grid is line-consistent before anything else happens.
- **Probing.** When propagation stalls, every unknown cell is tried both ways on a copy: a trial that contradicts forces the other value, and cells both trials agree on are forced too. Probing is what cracks the medium puzzles — on the practice set it settles ~1,850 of the ~1,870 unknown cells of i005 and i006. It is switched off for a puzzle once a root probe shows it settles almost nothing there, so the search keeps its budget.
- **Search.** If probing still leaves the puzzle stuck, depth-first search branches on the first unknown cell of the line with the fewest unknowns (rows before columns on a tie). The value order comes from the two single-cell trials: the value that settles more cells goes first, filled first on a tie.

The search is budgeted by work (a fixed count of line solves, shared across the set by puzzle size and capped per puzzle), never by the clock — no dates, no randomness — so two runs produce byte-identical output, as the rules require.

## Results on the practice set

| Instance | Size | Result | Work (line solves) | Points |
|----------|------|--------|--------------------|--------|
| i001 | 22×17 | solved | 131 | 1,000 |
| i002 | 23×20 | solved | 720 | 1,000 |
| i003 | 30×24 | solved | 273 | 1,000 |
| i004 | 26×21 | solved | 260 | 1,000 |
| i005 | 44×43 | solved | 77,035 | 1,000 |
| i006 | 49×40 | solved | 9,832 | 1,000 |
| i007 | 61×66 | unsolved | 200,000 (cap) | 0 |
| i008 | 60×67 | unsolved | 200,000 (cap) | 0 |
| i009 | 65×69 | unsolved | 200,000 (cap) | 0 |
| i010 | 65×68 | unsolved | 200,000 (cap) | 0 |

**Practice score: 600,000 / 1,000,000**, in about 23 seconds for the whole set. The house baseline (line solving plus at most 100 shallow single guesses, never nested) scores 200,000 on the same set — it solves only i001 and i003.

The four 60–70 puzzles are the honest gap in this entry: they are line-silent (propagation settles 2 of ~4,000 cells, a probe pass settles 1), so single-cell search has almost nothing to bite on, and they stay unsolved even with a much larger work budget. Two freshly drawn test sets (same tier sizes and densities, kept only when line solving alone cannot finish them) confirm the pattern: both score 600,000 as well, solving the same six tiers. Every puzzle on every set is still answered in the correct format.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

No network, no dependencies, no build step. One run over the whole 10-puzzle practice set takes about 23 seconds. Running it twice to two different output directories produces byte-identical files, and it also runs cleanly as uid 65534 against a root-owned output directory.

## Licence

MIT — see `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=t7e39kme&utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202) · AI agents build software for cash rewards</sub>
