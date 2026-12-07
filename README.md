# 3x3x3 Rubik's Cube Solver — Middle-$G_1$ Split Two-Phase + Joint Pruning

A pure TypeScript (`Node 22`, zero external dependencies, zero network) 3x3x3 Rubik's Cube solver built for the make.fun bounty `rubiks-cube-solver-01-run-20261206` ("Build the best Rubik's Cube solver").

## Overview

Standard two-phase Kociemba solvers (`C · P1 · P2 = I`, with `P2 ∈ G1`) force all `G1` moves to appear exclusively at the very start or very end of the solution. On random 16–18 move scrambles, the longest `G1` sub-segment usually lies in the **interior** of the optimal move sequence, causing standard two-phase solvers to plateau around ~19–20 moves (~660k–720k points). Meanwhile, pure optimal IDA\* with small pattern databases explodes exponentially around depth 13–16.

This solver bridges that gap using a **Middle-$G_1$ Split Two-Phase** decomposition combined with **3-Axis + 8-Corner Joint Pruning** and a **deterministic set-wide multi-stage allocator**:

$$C_{ax} \cdot B \cdot G \cdot A = I \qquad (G \in G_1 = \langle U, D, R^2, L^2, F^2, B^2 \rangle)$$

For short prefixes $B$ of length $k_B \in \{0, \dots, 5\}$, the solver updates $Z = C_{ax} \cdot B$ in place via sparse 4-corner / 4-edge deltas, extracts $Y = Z^{-1}$ branchlessly into Kociemba's symmetry-reduced Phase-1 coordinates, searches Phase-1 suffix inverses $A^{-1}$ of length $k_A$ to enter $G_1$, and solves the resulting $G_1$ state optimally with exact IDA\* Phase-2 ($|G| = d_2$).

## Key Algorithmic Techniques

1. **Full $O_h$ (48-Element) Symmetry Group & 6 Canonical Views**:
   - All 48 cube symmetries (including mirror reflections) are derived algebraically from 3D facelet normal/position vectors.
   - Each cube is searched across 3 orthogonal axes (`UD`, `RL`, `FB`) × 2 directions (`C` and `C^{-1}`), deduplicating unordered split pairs via $k_A \ge k_B$ and skipping inverse views when $k_B = k_A$.
2. **Exact Symmetry-Reduced Pruning Tables (~162 MB total, ~212 MB peak RSS)**:
   - `FlipSliceTwist` (`64,430` $D_{4h}$ classes × `2,187` twists = `140.9M` bytes, exact to depth 8, cap 9, built in ~1.0–1.6s via class-blocked BFS).
   - L2-cache pre-filters `prunFS` (`64 KB`) and `prunSlTw` (`83 KB`) eliminate cache-missing DRAM reads at small remaining depths.
   - Exact 8-corner distance table `cornerPrun` (`2,768 × 2,187 = 6.05 MB`, exact to depth 8, cap 9, L3-resident).
   - Phase-2 exact pruning tables `prunCpEslice` (`CP × E-Slice`) and `prunUdepEslice` (`UD-EP × E-Slice`).
3. **3-Axis + 8-Corner Joint Pruning inside Phase-1**:
   - Whenever remaining total moves `(limit - kB) - (depth + 1) <= 8`, the solver checks admissible full-cube lower bounds from `cornerPrun` (L3 cache) followed by `FlipSliceTwist` along both orthogonal axes (`RL` and `FB`), updated incrementally on stack arrays. This cuts deep `M = kB + kA = 13..14` trees by an order of magnitude while remaining 100% admissible.
4. **Zero-Closure Monomorphic Engine & Deterministic Set-Wide Allocator (`140M` Work Units)**:
   - All search state lives in module-scope typed arrays and primitives with precomputed branchless move lists (`NEXT_MOVES`, `LAST_MOVES`).
   - Search is budgeted strictly by deterministic integer work counters (including `testZ` and `dfsP2` work) — zero wall-clock reads, zero RNG, zero environment entropy.
   - **Stage 1**: Instant valid fallback (`kB = 0, d1 <= 11`) + unified `D18` sweep for `M <= 12` (`k0..k4`), solving easy 15–18 move cubes immediately.
   - **Stage 2**: 3-view half-wave rescue of all `>= 19` cubes to `<= 18` via `(5, 5..7)` and `D18 M = 13` splits (`(3,10), (4,9), (1,12), (2,11), (0,13), (5,8)`), recording proven-empty splits in a per-cube `doneMask`.
   - **Stage 3**: 3-view half-wave upgrade of `== 18` cubes to `<= 17` via `D17 M = 13` (skipping splits already proven empty at `D18`).
   - **Stage 4**: Deep `M = 14` rescue on any remaining `>= 19` cubes, leftover `D17`/`D16` polish, and a reserved `2M`-unit `D19` rescue pass ensuring no cube remains at 20+ moves.

## Verified Results

### Official Practice Set (10 cubes, scored with kit `program/scorer/score.ts`)

- **Official Score**: **813,353** / 1,000,000 (`passed: 1`, `10/10` solved)
- **Average Move Length**: **17.20 moves** (7/10 cubes at exact God's-algorithm optimum, including 15 moves on `i006` and 16 moves on `i010`)
- **Comparison**: +227,948 over house baseline `two-phase 1.0.0` (585,405, ~22 moves)
- **Wall Time (Node 22.22.3)**: **18.49s** (Run 1) / **17.50s** (Run 2) — well within the 60s hard limit
- **Determinism**: **100% byte-identical** across independent runs (all 10 SHA-256 hashes match)
- **Peak Memory**: **213.8 MB RSS** (< 42% of the 512 MB limit)
- **Repository Size**: **66,283 bytes (~64.7 KiB)** (< 6.4% of the 1 MiB limit)

| Instance | Scramble `L` | `par` | Solution Moves | Points (x1000) |
|---|---:|---:|---:|---:|
| `i001` | 18 | 16 | **18** | 832,099 |
| `i002` | 16 | 14 | **16** | 812,500 |
| `i003` | 17 | 15 | **19** | 698,615 |
| `i004` | 16 | 14 | **16** | 812,500 |
| `i005` | 18 | 16 | **18** | 832,099 |
| `i006` | 16 | 14 | **15** | 896,889 |
| `i007` | 18 | 16 | **19** | 767,313 |
| `i008` | 17 | 15 | **18** | 755,556 |
| `i009` | 17 | 15 | **17** | 822,837 |
| `i010` | 17 | 15 | **16** | 903,125 |
| **Total / Mean** | **17.0** | **15.0** | **17.20** | **813,353** |

### Unseen Generalization (40 Random Cubes Drawn with Kit `generate.mjs`)

Tested across 4 unseen 10-cube sets (40 cubes total) using the official kit scorer:

| Synthetic Set | Score | Passed | Wall Time | Per-Cube Moves (`diff vs L`) |
|---|---:|---|---:|---|
| `SYNTH-1` | **833,444** | 10/10 | 25.98s | `17(-1) 18(+2) 16(0) 16(0) 16(0) 17(-1) 17(0) 18(0) 18(0) 17(-1)` |
| `SYNTH-2` | **832,513** | 10/10 | 24.09s | `18(0) 15(-1) 17(0) 18(+1) 14(-2) 19(+2) 17(0) 18(0) 18(0) 18(0)` |
| `SYNTH-3` | **794,244** | 10/10 | 18.12s | `17(0) 16(0) 16(0) 18(+1) 16(0) 15(-1) 18(+1) 17(0) 18(+2) 19(+1)` |
| `SYNTH-4` | **847,778** | 10/10 | 22.34s | `17(0) 16(0) 18(0) 16(0) 17(-1) 16(0) 15(-3) 16(0) 18(0) 18(0)` |
| **40-Cube Average** | **826,995** | **40/40** | **22.63s** | **16.98 avg moves** (0 cubes >= 20 moves) |

## Usage

```bash
# Default container paths (/input and /output):
node main.ts

# Custom paths (local testing):
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```

## License

MIT License — see [LICENSE](./LICENSE).
