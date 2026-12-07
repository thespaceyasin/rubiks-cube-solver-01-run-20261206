[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/thespaceyasin/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/thespaceyasin/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube Solver

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261206`
bounty. One program (`main.ts`, Node 22, no dependencies) solves 10 scrambled
3x3x3 cubes in a single run.

## How it works

Kociemba's two-phase algorithm, implemented from scratch:

- **Cube model:** cubie representation (8 corners + 12 edges, permutation and
  orientation), the 18 half-turn-metric moves.
- **Phase 1:** bring the cube into subgroup G1 (all corners and edges oriented,
  middle edges in the middle layer) using coordinates twist (2187), flip
  (2048) and slice (495), with BFS pruning tables generated at startup.
  The phase-1 lower bound is the max of three pairwise exact tables
  (twist+flip, flip+slice, twist+slice), which is strictly stronger than
  the max of the separate tables.
- **Phase 2:** solve from G1 using only U, D, R2, L2, F2, B2, with coordinates
  corner permutation (40320), edge permutation (40320) and slice permutation
  (24), with combined BFS pruning tables (corner+slice, edge+slice)
  generated at startup.
- **Search:** one integrated depth-first search with iterative deepening on
  total length. While outside G1 it tries all 18 moves with the phase-1
  heuristic; on reaching G1 it tries phase 2 with the remaining length.
  It first finds a solution of at most 22 moves, then shortens it step by
  step while a fixed node budget remains. The budget is a node count, never
  the wall clock, so two runs produce byte-identical output.

## Practice result

Scored with the kit's own scorer on the practice set: **663,744** (mean
19.8 moves per cube; per-cube 20, 20, 20, 21, 19, 20, 21, 18, 19, 20),
10/10 answered, about 12 seconds for the set. Above the house baseline
(two-phase 1.0.0, 585,405).

## Running

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`).

## License

MIT. See LICENSE.
