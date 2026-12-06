# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/maningkun805-source/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/maningkun805-source/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for make.fun's [Build the best Rubik's Cube solver, 6 December 2026](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206) bounty.

One program, `main.ts` (Node 22, no dependencies, nothing installed),
solves 10 scrambled 3x3x3 cubes in a single run of about 12 seconds.
Each cube is a 54-letter facelet string (Kociemba order, U,R,F,D,L,B);
the answer is a move string in the half-turn metric, as short as the
search finds.

## How it works

A from-scratch implementation of Kociemba's two-phase algorithm:

- **Phase 1** brings the cube into the subgroup G1 (corners and edges
  oriented, UD-slice edges in the slice), tracked by corner twist,
  edge flip and slice-edge positions, with breadth-first pruning
  tables built at start-up.
- **Phase 2** solves inside G1 with U/D quarter turns and R/L/F/B half
  turns, tracked by corner permutation, U/D edge permutation and
  slice-edge permutation, again with breadth-first pruning tables.
- Both phases use iterative-deepening A* under fixed **node budgets**,
  never the wall clock, so two runs write identical bytes. Phase 1
  enumerates many solutions at each depth and phase 2 is tried on each,
  keeping the shortest total found (a per-cube node cap keeps one hard
  cube from eating the 60 s wall).

## Run

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` and writes `/output/<id>/solution.txt`
(`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the paths for
local runs).

## Practice-set result

Score **661,694 / 1,000,000** on the kit's practice set (house baseline
two-phase 1.0.0 scores 585,405): solutions of 19–21 moves, mean 19.9,
all 10 instances answered.

## License

MIT — see [LICENSE](LICENSE).
