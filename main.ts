import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// =============================================================================
// 3x3x3 Rubik's Cube Solver — Middle-G1 Split Two-Phase + 3-Axis/8-Corner Joint Pruning
// Pure TypeScript (Node 22 erasable syntax), zero dependencies, 100% deterministic.
// =============================================================================

const GLOBAL_BUDGET = 450_000_000;
const D19_RESERVE = 2_000_000;
const FS_DEPTH = 10;
const JOINT_CAP = 8;
const SLTW_CAP = 6;
const NUM_FS = 64430;

const FACES = 'URFDLB';
const MOVE_NAMES: readonly string[] = [
  'U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'",
  'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'",
];

const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

interface Cubie {
  cp: Uint8Array;
  co: Uint8Array;
  ep: Uint8Array;
  eo: Uint8Array;
}

interface CubeView {
  ax: number;
  inv: boolean;
  cAx: Cubie;
}

interface CubeTask {
  id: string;
  cube: Cubie;
  views: CubeView[];
  bestLen: number;
  bestMoves: number[];
  doneMask: number;
}

type Vec3 = [number, number, number];
type Mat3 = [Vec3, Vec3, Vec3];

function lexCmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;

const CORNER_FACELET: readonly (readonly [number, number, number])[] = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)],
  [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)],
  [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)],
  [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)],
  [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];

const EDGE_FACELET: readonly (readonly [number, number])[] = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)],
  [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)],
  [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)],
  [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];

const CORNER_COLOR: readonly string[] = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR: readonly string[] = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Basic quarter-turn generators U, R, F, D, L, B
const BASIC: readonly Cubie[] = [
  { cp: Uint8Array.from([UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB]), co: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0]), ep: Uint8Array.from([UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR]), eo: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
  { cp: Uint8Array.from([DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR]), co: Uint8Array.from([2, 0, 0, 1, 1, 0, 0, 2]), ep: Uint8Array.from([FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR]), eo: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
  { cp: Uint8Array.from([UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB]), co: Uint8Array.from([1, 2, 0, 0, 2, 1, 0, 0]), ep: Uint8Array.from([UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR]), eo: Uint8Array.from([0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0]) },
  { cp: Uint8Array.from([URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR]), co: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0]), ep: Uint8Array.from([UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR]), eo: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
  { cp: Uint8Array.from([URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB]), co: Uint8Array.from([0, 1, 2, 0, 0, 2, 1, 0]), ep: Uint8Array.from([UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR]), eo: Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]) },
  { cp: Uint8Array.from([URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL]), co: Uint8Array.from([0, 0, 1, 2, 0, 0, 2, 1]), ep: Uint8Array.from([UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB]), eo: Uint8Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1]) },
];

function idCubie(): Cubie {
  return {
    cp: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7]),
    co: new Uint8Array(8),
    ep: Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]),
    eo: new Uint8Array(12),
  };
}

// Handles both proper rotations and mirror reflections (co >= 3 indicates reflected cubie)
function mulCubie(a: Cubie, b: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8);
  const ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) {
    const f = b.cp[i];
    cp[i] = a.cp[f];
    const oA = a.co[f], oB = b.co[i];
    const a0 = oA % 3, b0 = oB % 3;
    const mA = oA >= 3, mB = oB >= 3;
    let ori = mB ? (b0 - a0 + 3) % 3 : (b0 + a0) % 3;
    if (mA !== mB) ori += 3;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const f = b.ep[i];
    ep[i] = a.ep[f];
    eo[i] = (a.eo[f] + b.eo[i]) & 1;
  }
  return { cp, co, ep, eo };
}

function invCubie(a: Cubie): Cubie {
  const cp = new Uint8Array(8), co = new Uint8Array(8);
  const ep = new Uint8Array(12), eo = new Uint8Array(12);
  for (let i = 0; i < 8; i++) cp[a.cp[i]] = i;
  for (let i = 0; i < 8; i++) {
    const o = a.co[cp[i]];
    co[i] = o >= 3 ? o : (3 - o) % 3;
  }
  for (let i = 0; i < 12; i++) ep[a.ep[i]] = i;
  for (let i = 0; i < 12; i++) eo[i] = a.eo[ep[i]];
  return { cp, co, ep, eo };
}

function cubieEq(a: Cubie, b: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (a.cp[i] !== b.cp[i] || a.co[i] !== b.co[i]) return false;
  for (let i = 0; i < 12; i++) if (a.ep[i] !== b.ep[i] || a.eo[i] !== b.eo[i]) return false;
  return true;
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function parseFacelets(s: string): Cubie {
  const c = idCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const col = s[CORNER_FACELET[i][ori]] + s[CORNER_FACELET[i][(ori + 1) % 3]] + s[CORNER_FACELET[i][(ori + 2) % 3]];
    c.cp[i] = CORNER_COLOR.indexOf(col);
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let idx = EDGE_COLOR.indexOf(a + b), o = 0;
    if (idx < 0) { idx = EDGE_COLOR.indexOf(b + a); o = 1; }
    c.ep[i] = idx;
    c.eo[i] = o;
  }
  return c;
}

// =============================================================================
// Move tables & sparse 4-piece right-multiplication deltas for dfsZ
// =============================================================================

const MOVES: Cubie[] = [];
const INV_MOVE = new Uint8Array(18);
for (let f = 0; f < 6; f++) {
  let c = idCubie();
  for (let p = 0; p < 3; p++) {
    c = mulCubie(c, BASIC[f]);
    MOVES.push(c);
    INV_MOVE[f * 3 + p] = f * 3 + (2 - p);
  }
}

const M_C_SLOTS = new Uint8Array(18 * 4), M_C_SRC = new Uint8Array(18 * 4), M_C_ADD = new Uint8Array(18 * 4);
const M_E_SLOTS = new Uint8Array(18 * 4), M_E_SRC = new Uint8Array(18 * 4), M_E_XOR = new Uint8Array(18 * 4);
for (let m = 0; m < 18; m++) {
  const mv = MOVES[m];
  let ck = 0, ek = 0;
  for (let i = 0; i < 8; i++) {
    if (mv.cp[i] !== i || mv.co[i] !== 0) {
      M_C_SLOTS[m * 4 + ck] = i;
      M_C_SRC[m * 4 + ck] = mv.cp[i];
      M_C_ADD[m * 4 + ck] = mv.co[i];
      ck++;
    }
  }
  for (let i = 0; i < 12; i++) {
    if (mv.ep[i] !== i || mv.eo[i] !== 0) {
      M_E_SLOTS[m * 4 + ek] = i;
      M_E_SRC[m * 4 + ek] = mv.ep[i];
      M_E_XOR[m * 4 + ek] = mv.eo[i];
      ek++;
    }
  }
}

const P2_TO_M18 = Uint8Array.from([0, 1, 2, 9, 10, 11, 4, 13, 7, 16]);
const P2_FACE = Uint8Array.from([0, 0, 0, 3, 3, 3, 1, 4, 2, 5]);
const IS_P1_LAST = Uint8Array.from([0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0, 1]);
const MOVE_FACE = Uint8Array.from([0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5]);

// Branchless next-move lists indexed by (lastFace + 1)
const NEXT_MOVES = new Uint8Array(7 * 18), NEXT_LEN = new Uint8Array(7);
const LAST_MOVES = new Uint8Array(7 * 8), LAST_LEN = new Uint8Array(7);
for (let lf = -1; lf < 6; lf++) {
  const row = lf + 1;
  let nk = 0, lk = 0;
  for (let m = 0; m < 18; m++) {
    const f = MOVE_FACE[m];
    if (f === lf || f === lf - 3) continue;
    NEXT_MOVES[row * 18 + nk++] = m;
    if (IS_P1_LAST[m]) LAST_MOVES[row * 8 + lk++] = m;
  }
  NEXT_LEN[row] = nk;
  LAST_LEN[row] = lk;
}

// =============================================================================
// Full 48-element Oh symmetry group derived from 3D facelet vectors
// =============================================================================

const SYM48: Cubie[] = [];
const SYM_INV = new Uint8Array(48);
const SYM_MULT_C = new Uint8Array(48 * 48);
const SYM_MOVE = new Uint8Array(48 * 18);
const MOVE_AXIS1 = new Uint8Array(18);
const MOVE_AXIS2 = new Uint8Array(18);
let S16_CP!: Uint8Array, S16_CO!: Uint8Array, S16_EP!: Uint8Array, S16_EO!: Uint8Array;
let S32_CP!: Uint8Array, S32_CO!: Uint8Array, S32_EP!: Uint8Array, S32_EO!: Uint8Array;

function initSymmetries(): void {
  const facelet3D = (idx: number): [Vec3, Vec3] => {
    const face = (idx / 9) | 0, k = idx % 9, u = (k % 3) - 1, v = ((k / 3) | 0) - 1;
    switch (face) {
      case 0: return [[0, 1, 0], [u, 1, v]];
      case 1: return [[1, 0, 0], [1, -v, -u]];
      case 2: return [[0, 0, 1], [u, -v, 1]];
      case 3: return [[0, -1, 0], [u, -1, -v]];
      case 4: return [[-1, 0, 0], [-1, -v, u]];
      default: return [[0, 0, -1], [-u, -v, -1]];
    }
  };
  const f3d = Array.from({ length: 54 }, (_, i) => facelet3D(i));
  const f3dMap = new Map(f3d.map((v, i) => [v[0].join(',') + '|' + v[1].join(','), i]));

  const symFromMat = (mat: Mat3): Cubie => {
    const det =
      mat[0][0] * (mat[1][1] * mat[2][2] - mat[1][2] * mat[2][1]) -
      mat[0][1] * (mat[1][0] * mat[2][2] - mat[1][2] * mat[2][0]) +
      mat[0][2] * (mat[1][0] * mat[2][1] - mat[1][1] * mat[2][0]);
    const fFrom = new Int32Array(54);
    for (let to = 0; to < 54; to++) {
      const [n, p] = f3d[to];
      const fn = [
        mat[0][0] * n[0] + mat[1][0] * n[1] + mat[2][0] * n[2],
        mat[0][1] * n[0] + mat[1][1] * n[1] + mat[2][1] * n[2],
        mat[0][2] * n[0] + mat[1][2] * n[1] + mat[2][2] * n[2],
      ];
      const fp = [
        mat[0][0] * p[0] + mat[1][0] * p[1] + mat[2][0] * p[2],
        mat[0][1] * p[0] + mat[1][1] * p[1] + mat[2][1] * p[2],
        mat[0][2] * p[0] + mat[1][2] * p[1] + mat[2][2] * p[2],
      ];
      fFrom[to] = f3dMap.get(fn.join(',') + '|' + fp.join(','))!;
    }
    const cp = new Uint8Array(8), co = new Uint8Array(8);
    const ep = new Uint8Array(12), eo = new Uint8Array(12);
    for (let to = 0; to < 8; to++) {
      const s0 = fFrom[CORNER_FACELET[to][0]];
      for (let c = 0; c < 8; c++) {
        if (CORNER_FACELET[c].includes(s0)) {
          cp[to] = c;
          let u = 0;
          for (let t = 0; t < 3; t++) if (fFrom[CORNER_FACELET[to][t]] === CORNER_FACELET[c][0]) u = t;
          co[to] = det > 0 ? u : u + 3;
          break;
        }
      }
    }
    for (let to = 0; to < 12; to++) {
      const s0 = fFrom[EDGE_FACELET[to][0]];
      for (let e = 0; e < 12; e++) {
        const k = EDGE_FACELET[e].indexOf(s0);
        if (k !== -1) { ep[to] = e; eo[to] = k; break; }
      }
    }
    return { cp, co, ep, eo };
  };

  const matMul = (a: Mat3, b: Mat3): Mat3 => {
    const r: Mat3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i][j] += a[i][k] * b[k][j];
    return r;
  };

  const mU4: Mat3 = [[0, 0, -1], [0, 1, 0], [1, 0, 0]];
  const mF2: Mat3 = [[-1, 0, 0], [0, -1, 0], [0, 0, 1]];
  const mLr: Mat3 = [[-1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const mUrf: Mat3 = [[0, 1, 0], [0, 0, 1], [1, 0, 0]];
  const mats: Mat3[] = [];
  let mu: Mat3 = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let urf = 0; urf < 3; urf++) {
    let mf = mu;
    for (let f2 = 0; f2 < 2; f2++) {
      let m4 = mf;
      for (let u4 = 0; u4 < 4; u4++) {
        let ml = m4;
        for (let lr = 0; lr < 2; lr++) {
          mats.push(ml);
          SYM48.push(symFromMat(ml));
          ml = matMul(ml, mLr);
        }
        m4 = matMul(m4, mU4);
      }
      mf = matMul(mf, mF2);
    }
    mu = matMul(mu, mUrf);
  }

  const mKey = (m: Mat3) => m[0].join(',') + ';' + m[1].join(',') + ';' + m[2].join(',');
  const mToIdx = new Map(mats.map((m, i) => [mKey(m), i]));
  for (let i = 0; i < 48; i++) {
    for (let j = 0; j < 48; j++) {
      const k = mToIdx.get(mKey(matMul(mats[j], mats[i])))!;
      SYM_MULT_C[i * 48 + j] = k;
      if (k === 0) SYM_INV[i] = j;
    }
  }
  for (let s = 0; s < 48; s++) {
    for (let m = 0; m < 18; m++) {
      const conj = mulCubie(mulCubie(SYM48[s], MOVES[m]), SYM48[SYM_INV[s]]);
      for (let m2 = 0; m2 < 18; m2++) if (cubieEq(conj, MOVES[m2])) { SYM_MOVE[s * 18 + m] = m2; break; }
    }
  }
  for (let m = 0; m < 18; m++) {
    MOVE_AXIS1[m] = SYM_MOVE[16 * 18 + m];
    MOVE_AXIS2[m] = SYM_MOVE[32 * 18 + m];
  }
  S16_CP = SYM48[16].cp; S16_CO = SYM48[16].co; S16_EP = SYM48[16].ep; S16_EO = SYM48[16].eo;
  S32_CP = SYM48[32].cp; S32_CO = SYM48[32].co; S32_EP = SYM48[32].ep; S32_EO = SYM48[32].eo;
}

// =============================================================================
// Coordinate encoders & lookup tables
// =============================================================================

const CNK = Array.from({ length: 13 }, () => new Int32Array(13));
for (let n = 0; n <= 12; n++) {
  CNK[n][0] = CNK[n][n] = 1;
  for (let k = 1; k < n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const FACT = Int32Array.from([1, 1, 2, 6, 24, 120, 720, 5040, 40320]);

const MASK12_TO_SLICE = new Uint16Array(4096);
for (let mask = 0; mask < 4096; mask++) {
  let a = 0, x = 0;
  for (let j = 11; j >= 0; j--) if (mask & (1 << j)) { a += CNK[11 - j][x + 1]; x++; }
  if (x === 4) MASK12_TO_SLICE[mask] = a;
}
const BIT_SLOT = Uint16Array.from([1024, 512, 256, 128, 64, 32, 16, 8, 4, 2, 1, 0]);
const TW_LUT = new Uint16Array(24);
{
  const p3 = [729, 243, 81, 27, 9, 3, 1, 0], i3 = [0, 2, 1];
  for (let s = 0; s < 8; s++) for (let c = 0; c < 3; c++) TW_LUT[s * 3 + c] = p3[s] * i3[c];
}

function getTwist(c: Cubie): number { let r = 0; for (let i = 0; i < 7; i++) r = r * 3 + c.co[i]; return r; }
function setTwist(c: Cubie, t: number): void { let s = 0; for (let i = 6; i >= 0; i--) { const v = t % 3; c.co[i] = v; s += v; t = (t / 3) | 0; } c.co[7] = (3 - (s % 3)) % 3; }
function getFlip(c: Cubie): number { let r = 0; for (let i = 0; i < 11; i++) r = (r << 1) | c.eo[i]; return r; }
function setFlip(c: Cubie, fl: number): void { let s = 0; for (let i = 10; i >= 0; i--) { const v = fl & 1; c.eo[i] = v; s ^= v; fl >>= 1; } c.eo[11] = s; }
function getSlice(c: Cubie): number { let a = 0, x = 0; for (let j = 11; j >= 0; j--) if (c.ep[j] >= 8) { a += CNK[11 - j][x + 1]; x++; } return a; }
function setSlice(c: Cubie, idx: number): void { let x = 4, o = 0, sl = 8; for (let j = 0; j < 12; j++) if (idx >= CNK[11 - j][x]) { idx -= CNK[11 - j][x]; c.ep[j] = sl++; x--; } else c.ep[j] = o++; }

const _pool4 = new Uint8Array(4), _pool8 = new Uint8Array(8), _v4 = new Uint8Array(4);
function encodePerm4(p0: number, p1: number, p2: number, p3: number): number {
  let c0 = 0; if (p1 < p0) c0++; if (p2 < p0) c0++; if (p3 < p0) c0++;
  let c1 = 0; if (p2 < p1) c1++; if (p3 < p1) c1++;
  return (c0 * 3 + c1) * 2 + (p3 < p2 ? 1 : 0);
}
function decodePerm4(idx: number, out: Uint8Array): void {
  _pool4[0] = 0; _pool4[1] = 1; _pool4[2] = 2; _pool4[3] = 3;
  let l = 4;
  for (let i = 0; i < 4; i++) {
    const f = FACT[3 - i], q = (idx / f) | 0; idx -= q * f;
    out[i] = _pool4[q]; l--;
    for (let j = q; j < l; j++) _pool4[j] = _pool4[j + 1];
  }
}
function encodePerm8(arr: Uint8Array): number {
  let r = 0;
  for (let i = 0; i < 8; i++) {
    let cnt = 0; const v = arr[i];
    for (let j = i + 1; j < 8; j++) if (arr[j] < v) cnt++;
    r = r * (8 - i) + cnt;
  }
  return r;
}
function decodePerm8(idx: number, out: Uint8Array): void {
  for (let i = 0; i < 8; i++) _pool8[i] = i;
  let l = 8;
  for (let i = 0; i < 8; i++) {
    const f = FACT[7 - i], q = (idx / f) | 0; idx -= q * f;
    out[i] = _pool8[q]; l--;
    for (let j = q; j < l; j++) _pool8[j] = _pool8[j + 1];
  }
}
function getEdge4(ep: Uint8Array, b: number): number {
  let c = 0, x = 0, k = 0;
  for (let j = 0; j < 12; j++) { const e = ep[j]; if (e >= b && e < b + 4) _v4[k++] = e - b; }
  for (let j = 11; j >= 0; j--) { const e = ep[j]; if (e >= b && e < b + 4) { c += CNK[11 - j][x + 1]; x++; } }
  return c * 24 + encodePerm4(_v4[0], _v4[1], _v4[2], _v4[3]);
}
function setEdge4(ep: Uint8Array, idx: number, b: number): void {
  let c = (idx / 24) | 0; decodePerm4(idx - c * 24, _v4);
  let x = 4, k = 0, o = 0;
  for (let j = 0; j < 12; j++) {
    if (c >= CNK[11 - j][x]) { c -= CNK[11 - j][x]; ep[j] = b + _v4[k++]; x--; }
    else { if (o === b) o += 4; ep[j] = o++; }
  }
}
function getUD4in8(ep: Uint8Array, b: number): number {
  let c = 0, x = 0, k = 0;
  for (let j = 0; j < 8; j++) { const e = ep[j]; if (e >= b && e < b + 4) { _v4[k++] = e - b; c += CNK[j][x + 1]; x++; } }
  return c * 24 + encodePerm4(_v4[0], _v4[1], _v4[2], _v4[3]);
}
function setUD4in8(ep: Uint8Array, idx: number, b: number): void {
  let c = (idx / 24) | 0; decodePerm4(idx - c * 24, _v4);
  const ob = b === 0 ? 4 : 0;
  let x = 4, k = 3, o = 3;
  for (let j = 7; j >= 0; j--) {
    if (c >= CNK[j][x]) { c -= CNK[j][x]; ep[j] = b + _v4[k--]; x--; }
    else ep[j] = ob + o--;
  }
  for (let j = 8; j < 12; j++) ep[j] = j;
}

// =============================================================================
// Move & pruning tables (~162 MB total TypedArrays, < 220 MB peak RSS)
// =============================================================================

const COMB12_TO_UD70 = new Int8Array(495).fill(-1);
const U4D4_TO_UDEP = new Uint16Array(40320);

const twistMove = new Uint16Array(2187 * 18);
const flipMove = new Uint16Array(2048 * 18);
const sliceMove = new Uint16Array(495 * 18);
const twistConj = new Uint16Array(2187 * 16);
const flipConj = new Uint16Array(2048 * 16);
const sliceConj = new Uint16Array(495 * 16);
const sliceFlipXor = new Uint16Array(495 * 16);
const twMC = new Uint16Array(18 * 16 * 2187);

const rawToFsSym = new Int32Array(495 * 2048).fill(-1);
const fsClassToRaw = new Int32Array(NUM_FS);
const FS_SLICE = new Uint16Array(NUM_FS);
const fsSelfSym = new Uint16Array(NUM_FS);
const fsMove = new Int32Array(NUM_FS * 18);
const fsTwPrun = new Uint8Array(NUM_FS * 2187); // 140.9 MB exact 0..8, cap 9
const prunFS = new Uint8Array(NUM_FS);
const twToSym16 = new Int32Array(2187).fill(-1);
let prunSlTw!: Uint8Array;

const cpMove = new Uint16Array(40320 * 18);
const cpConj16 = new Uint16Array(40320 * 16);
const edge4Move = new Uint16Array(11880 * 18);
const udepMove2 = new Uint16Array(40320 * 10);
const udepConj16 = new Uint16Array(40320 * 16);
const esliceMove2 = new Uint8Array(24 * 10);
const esliceConj16 = new Uint8Array(24 * 16);
const cpToSym16 = new Int32Array(40320).fill(-1);
const udepToSym16 = new Int32Array(40320).fill(-1);
let prunCpEslice!: Uint8Array;
let prunUdepEslice!: Uint8Array;
let cornerPrun!: Uint8Array; // 6.05 MB exact 0..8, cap 9

function buildFsTwPrun(maxDepth: number): void {
  const cap = maxDepth + 1;
  fsTwPrun.fill(cap);
  fsTwPrun[0] = 0;
  const twBuf = new Uint16Array(2187);
  let act = new Uint8Array(NUM_FS), nxt = new Uint8Array(NUM_FS);
  act[0] = 1;
  for (let d = 0; d < maxDepth; d++) {
    const nd = d + 1;
    nxt.fill(0);
    for (let cls = 0; cls < NUM_FS; cls++) {
      if (act[cls] === 0) continue;
      const base = cls * 2187;
      let cnt = 0;
      for (let tw = 0; tw < 2187; tw++) if (fsTwPrun[base + tw] === d) twBuf[cnt++] = tw;
      if (cnt === 0) continue;
      const fsBase = cls * 18;
      for (let m = 0; m < 18; m++) {
        const step = fsMove[fsBase + m], nCls = step >> 4, sSym = step & 15;
        const nBase = nCls * 2187, msOff = (m * 16 + sSym) * 2187, selfM = fsSelfSym[nCls];
        let any = 0;
        if (selfM === 1) {
          for (let i = 0; i < cnt; i++) {
            const idx = nBase + twMC[msOff + twBuf[i]];
            if (fsTwPrun[idx] === cap) { fsTwPrun[idx] = nd; any = 1; }
          }
        } else {
          for (let i = 0; i < cnt; i++) {
            const nTw = twMC[msOff + twBuf[i]], idx = nBase + nTw;
            if (fsTwPrun[idx] === cap) {
              fsTwPrun[idx] = nd; any = 1;
              for (let ss = 1; ss < 16; ss++) {
                if (selfM & (1 << ss)) {
                  const si = nBase + twistConj[nTw * 16 + ss];
                  if (fsTwPrun[si] === cap) fsTwPrun[si] = nd;
                }
              }
            }
          }
        }
        if (any !== 0) nxt[nCls] = 1;
      }
    }
    const sw = act; act = nxt; nxt = sw;
  }
}

function buildCornerPrun(numCp16: number, cp16Move18: Int32Array, cp16Self: Uint16Array): Uint8Array {
  const cap = 9;
  const prun = new Uint8Array(numCp16 * 2187).fill(cap);
  prun[0] = 0;
  const twBuf = new Uint16Array(2187);
  let act = new Uint8Array(numCp16), nxt = new Uint8Array(numCp16);
  act[0] = 1;
  for (let d = 0; d < 8; d++) {
    const nd = d + 1;
    nxt.fill(0);
    for (let cls = 0; cls < numCp16; cls++) {
      if (act[cls] === 0) continue;
      const base = cls * 2187;
      let cnt = 0;
      for (let tw = 0; tw < 2187; tw++) if (prun[base + tw] === d) twBuf[cnt++] = tw;
      if (cnt === 0) continue;
      const cBase = cls * 18;
      for (let m = 0; m < 18; m++) {
        const step = cp16Move18[cBase + m], nCls = step >> 4, sSym = step & 15;
        const nBase = nCls * 2187, msOff = (m * 16 + sSym) * 2187, selfM = cp16Self[nCls];
        let any = 0;
        if (selfM === 1) {
          for (let i = 0; i < cnt; i++) {
            const idx = nBase + twMC[msOff + twBuf[i]];
            if (prun[idx] === cap) { prun[idx] = nd; any = 1; }
          }
        } else {
          for (let i = 0; i < cnt; i++) {
            const nTw = twMC[msOff + twBuf[i]], idx = nBase + nTw;
            if (prun[idx] === cap) {
              prun[idx] = nd; any = 1;
              for (let ss = 1; ss < 16; ss++) {
                if (selfM & (1 << ss)) {
                  const si = nBase + twistConj[nTw * 16 + ss];
                  if (prun[si] === cap) prun[si] = nd;
                }
              }
            }
          }
        }
        if (any !== 0) nxt[nCls] = 1;
      }
    }
    const sw = act; act = nxt; nxt = sw;
  }
  return prun;
}

function buildP2Table(numCls: number, clsMove: Int32Array, selfSym: Uint16Array): Uint8Array {
  const t = new Uint8Array(numCls * 24).fill(255);
  t[0] = 0;
  let act = new Uint8Array(numCls), nxt = new Uint8Array(numCls);
  act[0] = 1;
  for (let d = 0; d < 20; d++) {
    nxt.fill(0);
    let any = false;
    for (let cls = 0; cls < numCls; cls++) {
      if (act[cls] === 0) continue;
      const base = cls * 24;
      for (let r = 0; r < 24; r++) {
        if (t[base + r] !== d) continue;
        for (let m2 = 0; m2 < 10; m2++) {
          const st = clsMove[cls * 10 + m2], nCls = st >> 4, s = st & 15;
          const nr = esliceConj16[esliceMove2[r * 10 + m2] * 16 + s];
          const idx = nCls * 24 + nr;
          if (t[idx] === 255) {
            t[idx] = d + 1; nxt[nCls] = 1; any = true;
            const sm = selfSym[nCls];
            if (sm !== 1) {
              for (let ss = 1; ss < 16; ss++) {
                if (sm & (1 << ss)) {
                  const si = nCls * 24 + esliceConj16[nr * 16 + ss];
                  if (t[si] === 255) t[si] = d + 1;
                }
              }
            }
          }
        }
      }
    }
    if (!any) break;
    const sw = act; act = nxt; nxt = sw;
  }
  return t;
}

function initAllTables(): void {
  initSymmetries();

  const ep = new Uint8Array(12);
  for (let c12 = 0; c12 < 495; c12++) {
    setEdge4(ep, c12 * 24, 0);
    let ok = true;
    for (let j = 8; j < 12; j++) if (ep[j] < 4) { ok = false; break; }
    if (ok) COMB12_TO_UD70[c12] = (getUD4in8(ep, 0) / 24) | 0;
  }
  const dP = new Uint8Array(4), dSlots = new Uint8Array(4);
  for (let u4 = 0; u4 < 1680; u4++) {
    setUD4in8(ep, u4, 0);
    let dk = 0;
    for (let j = 0; j < 8; j++) if (ep[j] >= 4) dSlots[dk++] = j;
    for (let dp = 0; dp < 24; dp++) {
      decodePerm4(dp, dP);
      for (let i = 0; i < 4; i++) ep[dSlots[i]] = 4 + dP[i];
      U4D4_TO_UDEP[u4 * 24 + dp] = encodePerm8(ep);
    }
  }

  const tmp = idCubie();
  for (let i = 0; i < 2187; i++) {
    setTwist(tmp, i);
    for (let m = 0; m < 18; m++) twistMove[i * 18 + m] = getTwist(mulCubie(tmp, MOVES[m]));
    for (let s = 0; s < 16; s++) twistConj[i * 16 + s] = getTwist(mulCubie(mulCubie(SYM48[s], tmp), SYM48[SYM_INV[s]]));
  }
  for (let i = 0; i < 495; i++) {
    setSlice(tmp, i); setFlip(tmp, 0);
    for (let m = 0; m < 18; m++) sliceMove[i * 18 + m] = getSlice(mulCubie(tmp, MOVES[m]));
    for (let s = 0; s < 16; s++) {
      const c = mulCubie(mulCubie(SYM48[s], tmp), SYM48[SYM_INV[s]]);
      sliceConj[i * 16 + s] = getSlice(c);
      sliceFlipXor[i * 16 + s] = getFlip(c);
    }
  }
  tmp.ep.set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  for (let i = 0; i < 2048; i++) {
    setFlip(tmp, i);
    for (let m = 0; m < 18; m++) flipMove[i * 18 + m] = getFlip(mulCubie(tmp, MOVES[m]));
    for (let s = 0; s < 16; s++) flipConj[i * 16 + s] = getFlip(mulCubie(mulCubie(SYM48[s], tmp), SYM48[SYM_INV[s]]));
  }
  for (let m = 0; m < 18; m++) {
    for (let s = 0; s < 16; s++) {
      const off = (m * 16 + s) * 2187;
      for (let tw = 0; tw < 2187; tw++) twMC[off + tw] = twistConj[twistMove[tw * 18 + m] * 16 + s];
    }
  }

  let numFS = 0;
  for (let sl = 0; sl < 495; sl++) {
    for (let fl = 0; fl < 2048; fl++) {
      const raw = (sl << 11) | fl;
      if (rawToFsSym[raw] !== -1) continue;
      const cls = numFS++;
      fsClassToRaw[cls] = raw;
      FS_SLICE[cls] = sl;
      let sm = 0;
      for (let s = 0; s < 16; s++) {
        const cRaw = (sliceConj[sl * 16 + s] << 11) | (flipConj[fl * 16 + s] ^ sliceFlipXor[sl * 16 + s]);
        if (cRaw === raw) sm |= 1 << s;
        if (rawToFsSym[cRaw] === -1) rawToFsSym[cRaw] = (cls << 4) | SYM_INV[s];
      }
      fsSelfSym[cls] = sm;
    }
  }
  for (let cls = 0; cls < NUM_FS; cls++) {
    const raw = fsClassToRaw[cls], sl = raw >> 11, fl = raw & 2047, b = cls * 18;
    for (let m = 0; m < 18; m++) fsMove[b + m] = rawToFsSym[(sliceMove[sl * 18 + m] << 11) | flipMove[fl * 18 + m]];
  }

  buildFsTwPrun(FS_DEPTH);

  prunFS.fill(255);
  prunFS[0] = 0;
  {
    let q = [0], d = 0;
    while (q.length > 0) {
      const nq: number[] = [];
      d++;
      for (let i = 0; i < q.length; i++) {
        const b = q[i] * 18;
        for (let m = 0; m < 18; m++) {
          const nc = fsMove[b + m] >> 4;
          if (prunFS[nc] === 255) { prunFS[nc] = d; nq.push(nc); }
        }
      }
      q = nq;
    }
  }

  const tw16Rep: number[] = [], tw16Self: number[] = [];
  let numTw16 = 0;
  for (let i = 0; i < 2187; i++) {
    if (twToSym16[i] !== -1) continue;
    const cls = numTw16++;
    tw16Rep.push(i);
    let sm = 0;
    for (let s = 0; s < 16; s++) {
      const c = twistConj[i * 16 + s];
      if (c === i) sm |= 1 << s;
      if (twToSym16[c] === -1) twToSym16[c] = (cls << 4) | SYM_INV[s];
    }
    tw16Self.push(sm);
  }
  const tw16Move = new Int32Array(numTw16 * 18);
  for (let cls = 0; cls < numTw16; cls++) {
    for (let m = 0; m < 18; m++) tw16Move[cls * 18 + m] = twToSym16[twistMove[tw16Rep[cls] * 18 + m]];
  }
  prunSlTw = new Uint8Array(numTw16 * 495).fill(255);
  prunSlTw[0] = 0;
  {
    let act = new Uint8Array(numTw16), nxt = new Uint8Array(numTw16);
    act[0] = 1;
    for (let d = 0; d < 12; d++) {
      nxt.fill(0);
      let any = false;
      for (let cls = 0; cls < numTw16; cls++) {
        if (!act[cls]) continue;
        const b = cls * 495;
        for (let sl = 0; sl < 495; sl++) {
          if (prunSlTw[b + sl] !== d) continue;
          for (let m = 0; m < 18; m++) {
            const st = tw16Move[cls * 18 + m], nc = st >> 4, s = st & 15;
            const ns = sliceConj[sliceMove[sl * 18 + m] * 16 + s], idx = nc * 495 + ns;
            if (prunSlTw[idx] === 255) {
              prunSlTw[idx] = d + 1; nxt[nc] = 1; any = true;
              const sm = tw16Self[nc];
              if (sm !== 1) {
                for (let ss = 1; ss < 16; ss++) {
                  if (sm & (1 << ss)) {
                    const si = nc * 495 + sliceConj[ns * 16 + ss];
                    if (prunSlTw[si] === 255) prunSlTw[si] = d + 1;
                  }
                }
              }
            }
          }
        }
      }
      if (!any) break;
      const sw = act; act = nxt; nxt = sw;
    }
  }

  const arr = new Uint8Array(8), tmp8 = new Uint8Array(8);
  const cpS1 = new Uint16Array(40320), cpS2 = new Uint16Array(40320), cpS8 = new Uint16Array(40320);
  const udS1 = new Uint16Array(40320), udS2 = new Uint16Array(40320), udS8 = new Uint16Array(40320);
  const p2BasicM = [0, 3, 6, 7, 8, 9];
  for (let i = 0; i < 40320; i++) {
    decodePerm8(i, arr);
    for (let f = 0; f < 6; f++) {
      const mcp = BASIC[f].cp;
      for (let k = 0; k < 8; k++) tmp8[k] = arr[mcp[k]];
      cpMove[i * 18 + f * 3] = encodePerm8(tmp8);
    }
    for (let bi = 0; bi < 6; bi++) {
      const m2 = p2BasicM[bi], mep = MOVES[P2_TO_M18[m2]].ep;
      for (let k = 0; k < 8; k++) tmp8[k] = arr[mep[k]];
      udepMove2[i * 10 + m2] = encodePerm8(tmp8);
    }
    const gens: [number, Uint16Array, Uint16Array][] = [[1, cpS1, udS1], [2, cpS2, udS2], [8, cpS8, udS8]];
    for (let gi = 0; gi < 3; gi++) {
      const [s, cd, ud] = gens[gi];
      const sc = SYM48[s].cp, sic = SYM48[SYM_INV[s]].cp;
      for (let k = 0; k < 8; k++) tmp8[k] = sc[arr[sic[k]]];
      cd[i] = encodePerm8(tmp8);
      const se = SYM48[s].ep, sie = SYM48[SYM_INV[s]].ep;
      for (let k = 0; k < 8; k++) tmp8[k] = se[arr[sie[k]]];
      ud[i] = encodePerm8(tmp8);
    }
  }
  for (let i = 0; i < 40320; i++) {
    for (let f = 0; f < 6; f++) {
      const m1 = cpMove[i * 18 + f * 3], m2 = cpMove[m1 * 18 + f * 3];
      cpMove[i * 18 + f * 3 + 1] = m2;
      cpMove[i * 18 + f * 3 + 2] = cpMove[m2 * 18 + f * 3];
    }
    const u1 = udepMove2[i * 10 + 0], u2 = udepMove2[u1 * 10 + 0];
    udepMove2[i * 10 + 1] = u2; udepMove2[i * 10 + 2] = udepMove2[u2 * 10 + 0];
    const d1 = udepMove2[i * 10 + 3], d2 = udepMove2[d1 * 10 + 3];
    udepMove2[i * 10 + 4] = d2; udepMove2[i * 10 + 5] = udepMove2[d2 * 10 + 3];
    for (let f2 = 0; f2 < 2; f2++) {
      let cx = f2 ? cpS8[i] : i, ux = f2 ? udS8[i] : i;
      for (let u4 = 0; u4 < 4; u4++) {
        const s0 = f2 * 8 + u4 * 2;
        cpConj16[i * 16 + s0] = cx; cpConj16[i * 16 + s0 + 1] = cpS1[cx];
        udepConj16[i * 16 + s0] = ux; udepConj16[i * 16 + s0 + 1] = udS1[ux];
        cx = cpS2[cx]; ux = udS2[ux];
      }
    }
  }

  const epArr = new Uint8Array(12), eTmp = new Uint8Array(12);
  for (let i = 0; i < 11880; i++) {
    setEdge4(epArr, i, 8);
    for (let f = 0; f < 6; f++) {
      const mep = BASIC[f].ep;
      for (let k = 0; k < 12; k++) eTmp[k] = epArr[mep[k]];
      edge4Move[i * 18 + f * 3] = getEdge4(eTmp, 8);
    }
  }
  for (let i = 0; i < 11880; i++) {
    for (let f = 0; f < 6; f++) {
      const m1 = edge4Move[i * 18 + f * 3], m2 = edge4Move[m1 * 18 + f * 3];
      edge4Move[i * 18 + f * 3 + 1] = m2;
      edge4Move[i * 18 + f * 3 + 2] = edge4Move[m2 * 18 + f * 3];
    }
  }
  for (let i = 0; i < 24; i++) {
    setEdge4(epArr, i, 8);
    for (let m2 = 0; m2 < 10; m2++) esliceMove2[i * 10 + m2] = edge4Move[i * 18 + P2_TO_M18[m2]];
    for (let s = 0; s < 16; s++) {
      const se = SYM48[s].ep, sie = SYM48[SYM_INV[s]].ep;
      for (let k = 0; k < 12; k++) eTmp[k] = se[epArr[sie[k]]];
      esliceConj16[i * 16 + s] = getEdge4(eTmp, 8);
    }
  }

  const cp16Rep: number[] = [], cp16SelfA: number[] = [];
  const ud16Rep: number[] = [], ud16SelfA: number[] = [];
  let numCp16 = 0, numUd16 = 0;
  for (let i = 0; i < 40320; i++) {
    if (cpToSym16[i] === -1) {
      const cls = numCp16++;
      cp16Rep.push(i);
      let sm = 0;
      for (let s = 0; s < 16; s++) {
        const c = cpConj16[i * 16 + s];
        if (c === i) sm |= 1 << s;
        if (cpToSym16[c] === -1) cpToSym16[c] = (cls << 4) | SYM_INV[s];
      }
      cp16SelfA.push(sm);
    }
    if (udepToSym16[i] === -1) {
      const cls = numUd16++;
      ud16Rep.push(i);
      let sm = 0;
      for (let s = 0; s < 16; s++) {
        const c = udepConj16[i * 16 + s];
        if (c === i) sm |= 1 << s;
        if (udepToSym16[c] === -1) udepToSym16[c] = (cls << 4) | SYM_INV[s];
      }
      ud16SelfA.push(sm);
    }
  }
  const cp16Self = Uint16Array.from(cp16SelfA), ud16Self = Uint16Array.from(ud16SelfA);
  const cp16Move18 = new Int32Array(numCp16 * 18);
  const cp16Move2 = new Int32Array(numCp16 * 10);
  const ud16Move2 = new Int32Array(numUd16 * 10);
  for (let cls = 0; cls < numCp16; cls++) {
    const rep = cp16Rep[cls];
    for (let m = 0; m < 18; m++) cp16Move18[cls * 18 + m] = cpToSym16[cpMove[rep * 18 + m]];
    for (let m2 = 0; m2 < 10; m2++) cp16Move2[cls * 10 + m2] = cpToSym16[cpMove[rep * 18 + P2_TO_M18[m2]]];
  }
  for (let cls = 0; cls < numUd16; cls++) {
    const rep = ud16Rep[cls];
    for (let m2 = 0; m2 < 10; m2++) ud16Move2[cls * 10 + m2] = udepToSym16[udepMove2[rep * 10 + m2]];
  }

  cornerPrun = buildCornerPrun(numCp16, cp16Move18, cp16Self);
  prunCpEslice = buildP2Table(numCp16, cp16Move2, cp16Self);
  prunUdepEslice = buildP2Table(numUd16, ud16Move2, ud16Self);
}

// =============================================================================
// Top-level zero-closure search engine (monomorphic V8 hot paths)
// =============================================================================

const zCp = new Uint8Array(8), zCo = new Uint8Array(8), zEp = new Uint8Array(12), zEo = new Uint8Array(12);
const yCp = new Uint8Array(8), yCo = new Uint8Array(8), yEp = new Uint8Array(12), yEo = new Uint8Array(12);
const bMoves = new Uint8Array(12), p1Moves = new Uint8Array(24), p2Moves = new Uint8Array(32);
const c1Stk = new Int32Array(24), s1Stk = new Uint8Array(24), t1Stk = new Uint16Array(24);
const c2Stk = new Int32Array(24), s2Stk = new Uint8Array(24), t2Stk = new Uint16Array(24);
const cpStk = new Uint16Array(24), twStk = new Uint16Array(24);
const u4Stk = new Uint16Array(24), d4Stk = new Uint16Array(24), e4Stk = new Uint16Array(24);
const oM = new Uint8Array(24 * 18), oCls = new Int32Array(24 * 18), oTw = new Uint16Array(24 * 18);
const oH = new Uint8Array(24 * 18), oSs = new Uint8Array(24 * 18);

let gWork = 0;
let sWork = 0;
let sCap = 0;
let sTask!: CubeTask;
let sTargetD = 22;
let sBestLen = 30;
let sStopAtTarget = false;
let sUseJoint = false;
let sKB = 0, sMinKA = 0, sMaxKA = 0, sKA = 0;
let sAx = 0, sInv = false;
let sValidA1 = -1, sValidA2 = -1, sValidCp = -1, sValidE4 = -1, sValidUD = -1;
let sYInv = false, sYTw0 = 0;

function extractAxisInto(relAxis: number, cStk: Int32Array, sStk: Uint8Array, tStk: Uint16Array): void {
  const sCo = relAxis === 1 ? S16_CO : S32_CO;
  const sEp = relAxis === 1 ? S16_EP : S32_EP;
  const sEo = relAxis === 1 ? S16_EO : S32_EO;
  const siCp = relAxis === 1 ? S32_CP : S16_CP;
  const siCo = relAxis === 1 ? S32_CO : S16_CO;
  const siEp = relAxis === 1 ? S32_EP : S16_EP;
  const siEo = relAxis === 1 ? S32_EO : S16_EO;
  let tw = 0;
  for (let i = 0; i < 7; i++) {
    const j = siCp[i];
    let v = sCo[yCp[j]] + yCo[j] + siCo[i];
    if (v >= 3) v -= 3;
    if (v >= 3) v -= 3;
    tw = tw * 3 + v;
  }
  let mask = 0, fl = 0;
  for (let i = 0; i < 12; i++) {
    const j = siEp[i], ye = yEp[j];
    if (sEp[ye] >= 8) mask |= 1 << i;
    if (i < 11) fl = (fl << 1) | (sEo[ye] ^ yEo[j] ^ siEo[i]);
  }
  const enc = rawToFsSym[(MASK12_TO_SLICE[mask] << 11) | fl];
  const cls = enc >> 4, sym = enc & 15;
  cStk[0] = cls; sStk[0] = sym; tStk[0] = twistConj[tw * 16 + sym];
}

function ensureY(): void {
  if (sYInv) return;
  for (let i = 0; i < 8; i++) {
    const p = zCp[i]; yCp[p] = i;
    const o = zCo[i]; yCo[p] = o === 0 ? 0 : 3 - o;
  }
  for (let i = 0; i < 12; i++) {
    const e = zEp[i]; yEp[e] = i; yEo[e] = zEo[i];
  }
  sYInv = true;
}

function simplifyMoves(seq: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < seq.length; i++) {
    const m = seq[i];
    if (out.length > 0) {
      const prev = out[out.length - 1];
      if (MOVE_FACE[prev] === MOVE_FACE[m]) {
        const p = ((prev % 3) + 1 + (m % 3) + 1) % 4;
        out.pop();
        if (p !== 0) out.push(MOVE_FACE[m] * 3 + (p - 1));
        continue;
      }
    }
    out.push(m);
  }
  return out;
}

function dfsP2(cp: number, udep: number, es: number, rem: number, idx: number, lastFace: number): boolean {
  if (++sWork >= sCap) return false;
  if (rem === 0) return cp === 0 && udep === 0 && es === 0;
  const rem1 = rem - 1, isFirst = idx === 0;
  const cpB = cp * 18, udB = udep * 10, esB = es * 10;
  for (let m2 = 0; m2 < 10; m2++) {
    const face = P2_FACE[m2];
    if (face === lastFace) continue;
    if (!isFirst && face === lastFace - 3) continue;
    const nCp = cpMove[cpB + P2_TO_M18[m2]];
    const nEs = esliceMove2[esB + m2];
    if (rem1 === 0) {
      if (nCp === 0 && nEs === 0 && udepMove2[udB + m2] === 0) {
        p2Moves[idx] = P2_TO_M18[m2];
        return true;
      }
      continue;
    }
    const cpE = cpToSym16[nCp];
    if (prunCpEslice[(cpE >> 4) * 24 + esliceConj16[nEs * 16 + (cpE & 15)]] > rem1) continue;
    const nUd = udepMove2[udB + m2];
    const udE = udepToSym16[nUd];
    if (prunUdepEslice[(udE >> 4) * 24 + esliceConj16[nEs * 16 + (udE & 15)]] > rem1) continue;
    p2Moves[idx] = P2_TO_M18[m2];
    if (dfsP2(nCp, nUd, nEs, rem1, idx + 1, face)) return true;
    if (sWork >= sCap) return false;
  }
  return false;
}

function recordSolution(kA: number, d2: number): void {
  const raw: number[] = [];
  for (let i = 0; i < sKB; i++) raw.push(bMoves[i]);
  for (let i = d2 - 1; i >= 0; i--) raw.push(INV_MOVE[p2Moves[i]]);
  for (let i = kA - 1; i >= 0; i--) raw.push(INV_MOVE[p1Moves[i]]);
  const simp = simplifyMoves(raw);
  if (simp.length >= sBestLen) return;
  const symI = SYM_INV[sAx * 16];
  const mapped: number[] = [];
  if (!sInv) {
    for (let i = 0; i < simp.length; i++) mapped.push(SYM_MOVE[symI * 18 + simp[i]]);
  } else {
    for (let i = simp.length - 1; i >= 0; i--) mapped.push(INV_MOVE[SYM_MOVE[symI * 18 + simp[i]]]);
  }
  sBestLen = mapped.length;
  sTask.bestLen = sBestLen;
  sTask.bestMoves = mapped;
}

function evalP1Leaf(lastP1Face: number): void {
  const lim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
  const maxD2 = lim - sKB - sKA;
  if (maxD2 < 0) return;

  ensureY();
  if (sValidCp < 0) { cpStk[0] = encodePerm8(yCp); twStk[0] = sYTw0; sValidCp = 0; }
  for (let i = sValidCp; i < sKA; i++) {
    const mv = p1Moves[i];
    cpStk[i + 1] = cpMove[cpStk[i] * 18 + mv];
    twStk[i + 1] = twistMove[twStk[i] * 18 + mv];
  }
  sValidCp = sKA;
  const cp = cpStk[sKA];

  if (sValidE4 < 0) { e4Stk[0] = getEdge4(yEp, 8); sValidE4 = 0; }
  for (let i = sValidE4; i < sKA; i++) e4Stk[i + 1] = edge4Move[e4Stk[i] * 18 + p1Moves[i]];
  sValidE4 = sKA;
  const es = e4Stk[sKA];

  const cpE = cpToSym16[cp];
  const hCp = prunCpEslice[(cpE >> 4) * 24 + esliceConj16[es * 16 + (cpE & 15)]];
  if (hCp > maxD2) return;

  if (sValidUD < 0) { u4Stk[0] = getEdge4(yEp, 0); d4Stk[0] = getEdge4(yEp, 4); sValidUD = 0; }
  for (let i = sValidUD; i < sKA; i++) {
    const mv = p1Moves[i];
    u4Stk[i + 1] = edge4Move[u4Stk[i] * 18 + mv];
    d4Stk[i + 1] = edge4Move[d4Stk[i] * 18 + mv];
  }
  sValidUD = sKA;
  const u4R = u4Stk[sKA], d4R = d4Stk[sKA];
  const u4c = (u4R / 24) | 0;
  const u4 = COMB12_TO_UD70[u4c] * 24 + (u4R - u4c * 24);
  const udep = U4D4_TO_UDEP[u4 * 24 + (d4R % 24)];
  const udE = udepToSym16[udep];
  const hUd = prunUdepEslice[(udE >> 4) * 24 + esliceConj16[es * 16 + (udE & 15)]];
  const h2 = hCp > hUd ? hCp : hUd;
  if (h2 > maxD2) return;

  if (cp === 0 && udep === 0 && es === 0) { recordSolution(sKA, 0); return; }
  for (let d2 = h2; d2 <= maxD2 && sWork < sCap; d2++) {
    if (dfsP2(cp, udep, es, d2, 0, lastP1Face)) { recordSolution(sKA, d2); return; }
  }
}

function dfsP1(fsCls: number, fsSym: number, twRep: number, rem: number, depth: number, lastFace: number): void {
  const lim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
  if (sWork >= sCap || sKB + sKA > lim || (sStopAtTarget && sBestLen <= sTargetD)) return;
  const rem1 = rem - 1;
  const fsB = fsCls * 18, syB = fsSym * 18;
  const row = lastFace + 1;

  if (rem1 === 0) {
    const lOff = row * 8, lLen = LAST_LEN[row];
    for (let k = 0; k < lLen; k++) {
      sWork++;
      const m = LAST_MOVES[lOff + k];
      const mc = SYM_MOVE[syB + m];
      const st = fsMove[fsB + mc];
      if ((st >> 4) !== 0) continue;
      if (twMC[(mc * 16 + (st & 15)) * 2187 + twRep] !== 0) continue;
      p1Moves[depth] = m;
      if (sValidA1 > depth) sValidA1 = depth;
      if (sValidA2 > depth) sValidA2 = depth;
      if (sValidCp > depth) sValidCp = depth;
      if (sValidE4 > depth) sValidE4 = depth;
      if (sValidUD > depth) sValidUD = depth;
      evalP1Leaf(MOVE_FACE[m]);
      const newLim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
      if (sWork >= sCap || sKB + sKA > newLim || (sStopAtTarget && sBestLen <= sTargetD)) return;
    }
    return;
  }

  const nextRemTotal = (lim - sKB) - (depth + 1);
  const doJoint = sUseJoint && nextRemTotal <= JOINT_CAP;
  const mOff = row * 18, mLen = NEXT_LEN[row];
  const cBase = depth * 18;
  let cn = 0;
  for (let k = 0; k < mLen; k++) {
    sWork++;
    if (sWork >= sCap) break;
    const m = NEXT_MOVES[mOff + k];
    const mc = SYM_MOVE[syB + m];
    const st = fsMove[fsB + mc];
    const nCls = st >> 4;
    if (rem1 <= 7 && prunFS[nCls] > rem1) continue;
    const ss = st & 15;
    const nTw = twMC[(mc * 16 + ss) * 2187 + twRep];
    let h: number;
    if (rem1 <= FS_DEPTH) {
      if (rem1 <= SLTW_CAP) {
        const twE0 = twToSym16[nTw];
        if (prunSlTw[(twE0 >> 4) * 495 + sliceConj[FS_SLICE[nCls] * 16 + (twE0 & 15)]] > rem1) continue;
      }
      h = fsTwPrun[nCls * 2187 + nTw];
      if (h > rem1) continue;
    } else {
      h = prunFS[nCls];
    }
    oM[cBase + cn] = m; oCls[cBase + cn] = nCls; oTw[cBase + cn] = nTw; oH[cBase + cn] = h; oSs[cBase + cn] = ss;
    cn++;
  }

  for (let ci = 0; ci < cn; ci++) {
    const m = oM[cBase + ci], nCls = oCls[cBase + ci], nTw = oTw[cBase + ci], ss = oSs[cBase + ci];
    p1Moves[depth] = m;
    if (sValidA1 > depth) sValidA1 = depth;
    if (sValidA2 > depth) sValidA2 = depth;
    if (sValidCp > depth) sValidCp = depth;
    if (sValidE4 > depth) sValidE4 = depth;
    if (sValidUD > depth) sValidUD = depth;

    if (doJoint) {
      ensureY();
      if (sValidCp < 0) { cpStk[0] = encodePerm8(yCp); twStk[0] = sYTw0; sValidCp = 0; }
      for (let i = sValidCp; i <= depth; i++) {
        const mv = p1Moves[i];
        cpStk[i + 1] = cpMove[cpStk[i] * 18 + mv];
        twStk[i + 1] = twistMove[twStk[i] * 18 + mv];
      }
      sValidCp = depth + 1;
      const cpE = cpToSym16[cpStk[depth + 1]];
      if (cornerPrun[(cpE >> 4) * 2187 + twistConj[twStk[depth + 1] * 16 + (cpE & 15)]] > nextRemTotal) continue;

      if (sValidA1 < 0) { extractAxisInto(1, c1Stk, s1Stk, t1Stk); sValidA1 = 0; }
      for (let i = sValidA1; i <= depth; i++) {
        const m1 = MOVE_AXIS1[p1Moves[i]], mc1 = SYM_MOVE[s1Stk[i] * 18 + m1], st1 = fsMove[c1Stk[i] * 18 + mc1];
        const nc1 = st1 >> 4, ss1 = st1 & 15;
        c1Stk[i + 1] = nc1; s1Stk[i + 1] = SYM_MULT_C[ss1 * 48 + s1Stk[i]]; t1Stk[i + 1] = twMC[(mc1 * 16 + ss1) * 2187 + t1Stk[i]];
      }
      sValidA1 = depth + 1;
      const c1d = c1Stk[depth + 1], t1d = t1Stk[depth + 1];
      if (nextRemTotal <= 7 && prunFS[c1d] > nextRemTotal) continue;
      if (nextRemTotal <= SLTW_CAP) {
        const twE1 = twToSym16[t1d];
        if (prunSlTw[(twE1 >> 4) * 495 + sliceConj[FS_SLICE[c1d] * 16 + (twE1 & 15)]] > nextRemTotal) continue;
      }
      if (fsTwPrun[c1d * 2187 + t1d] > nextRemTotal) continue;

      if (sValidA2 < 0) { extractAxisInto(2, c2Stk, s2Stk, t2Stk); sValidA2 = 0; }
      for (let i = sValidA2; i <= depth; i++) {
        const m2 = MOVE_AXIS2[p1Moves[i]], mc2 = SYM_MOVE[s2Stk[i] * 18 + m2], st2 = fsMove[c2Stk[i] * 18 + mc2];
        const nc2 = st2 >> 4, ss2 = st2 & 15;
        c2Stk[i + 1] = nc2; s2Stk[i + 1] = SYM_MULT_C[ss2 * 48 + s2Stk[i]]; t2Stk[i + 1] = twMC[(mc2 * 16 + ss2) * 2187 + t2Stk[i]];
      }
      sValidA2 = depth + 1;
      const c2d = c2Stk[depth + 1], t2d = t2Stk[depth + 1];
      if (nextRemTotal <= 7 && prunFS[c2d] > nextRemTotal) continue;
      if (nextRemTotal <= SLTW_CAP) {
        const twE2 = twToSym16[t2d];
        if (prunSlTw[(twE2 >> 4) * 495 + sliceConj[FS_SLICE[c2d] * 16 + (twE2 & 15)]] > nextRemTotal) continue;
      }
      if (fsTwPrun[c2d * 2187 + t2d] > nextRemTotal) continue;
    }

    dfsP1(nCls, SYM_MULT_C[ss * 48 + fsSym], nTw, rem1, depth + 1, MOVE_FACE[m]);

    const newLim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
    if (sWork >= sCap || sKB + sKA > newLim || (sStopAtTarget && sBestLen <= sTargetD)) return;
  }
}

function testZ(): void {
  sWork += 3;
  const lim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
  const hiKA = sMaxKA < lim - sKB ? sMaxKA : lim - sKB;
  if (hiKA < sMinKA) return;

  const sl = MASK12_TO_SLICE[(1 << zEp[8]) | (1 << zEp[9]) | (1 << zEp[10]) | (1 << zEp[11])];
  const fl =
    (-zEo[0] & BIT_SLOT[zEp[0]]) | (-zEo[1] & BIT_SLOT[zEp[1]]) |
    (-zEo[2] & BIT_SLOT[zEp[2]]) | (-zEo[3] & BIT_SLOT[zEp[3]]) |
    (-zEo[4] & BIT_SLOT[zEp[4]]) | (-zEo[5] & BIT_SLOT[zEp[5]]) |
    (-zEo[6] & BIT_SLOT[zEp[6]]) | (-zEo[7] & BIT_SLOT[zEp[7]]) |
    (-zEo[8] & BIT_SLOT[zEp[8]]) | (-zEo[9] & BIT_SLOT[zEp[9]]) |
    (-zEo[10] & BIT_SLOT[zEp[10]]) | (-zEo[11] & BIT_SLOT[zEp[11]]);

  const enc = rawToFsSym[(sl << 11) | fl];
  const fsCls = enc >> 4;
  if (prunFS[fsCls] > hiKA) return;

  const tw =
    TW_LUT[zCp[0] * 3 + zCo[0]] + TW_LUT[zCp[1] * 3 + zCo[1]] +
    TW_LUT[zCp[2] * 3 + zCo[2]] + TW_LUT[zCp[3] * 3 + zCo[3]] +
    TW_LUT[zCp[4] * 3 + zCo[4]] + TW_LUT[zCp[5] * 3 + zCo[5]] +
    TW_LUT[zCp[6] * 3 + zCo[6]] + TW_LUT[zCp[7] * 3 + zCo[7]];

  if (hiKA <= 8) {
    const twE = twToSym16[tw];
    if (prunSlTw[(twE >> 4) * 495 + sliceConj[sl * 16 + (twE & 15)]] > hiKA) return;
  }

  const fsSym = enc & 15;
  const twRep = twistConj[tw * 16 + fsSym];
  const h1 = fsTwPrun[fsCls * 2187 + twRep];
  if (h1 > hiKA) return;

  sYInv = false;
  sYTw0 = tw;
  sValidA1 = -1; sValidA2 = -1; sValidCp = -1; sValidE4 = -1; sValidUD = -1;
  const lo = h1 > sMinKA ? h1 : sMinKA;
  for (let kA = lo; kA <= hiKA && sWork < sCap; kA++) {
    const curLim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
    if (sKB + kA > curLim || (sStopAtTarget && sBestLen <= sTargetD)) break;
    sKA = kA;
    if (kA === 0) {
      if (fsCls === 0 && twRep === 0) evalP1Leaf(-1);
    } else {
      dfsP1(fsCls, fsSym, twRep, kA, 0, -1);
    }
  }
}

function dfsZ(remB: number, depthB: number, lastFace: number): void {
  const lim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
  if (sWork >= sCap || sKB + sMinKA > lim || (sStopAtTarget && sBestLen <= sTargetD)) return;
  if (remB === 0) { testZ(); return; }
  const rem1 = remB - 1, isLast = rem1 === 0;
  const zRow = lastFace + 1;
  const zArr = isLast ? LAST_MOVES : NEXT_MOVES;
  const zOff = isLast ? zRow * 8 : zRow * 18;
  const zLen = isLast ? LAST_LEN[zRow] : NEXT_LEN[zRow];

  for (let zk = 0; zk < zLen; zk++) {
    const b = zArr[zOff + zk];
    const face = MOVE_FACE[b];
    sWork++;

    const off = b * 4;
    const cs0 = M_C_SLOTS[off], cs1 = M_C_SLOTS[off + 1], cs2 = M_C_SLOTS[off + 2], cs3 = M_C_SLOTS[off + 3];
    const ocp0 = zCp[cs0], ocp1 = zCp[cs1], ocp2 = zCp[cs2], ocp3 = zCp[cs3];
    const oco0 = zCo[cs0], oco1 = zCo[cs1], oco2 = zCo[cs2], oco3 = zCo[cs3];
    const sc0 = M_C_SRC[off], sc1 = M_C_SRC[off + 1], sc2 = M_C_SRC[off + 2], sc3 = M_C_SRC[off + 3];
    const ncp0 = zCp[sc0], ncp1 = zCp[sc1], ncp2 = zCp[sc2], ncp3 = zCp[sc3];
    let nco0 = zCo[sc0] + M_C_ADD[off]; if (nco0 >= 3) nco0 -= 3;
    let nco1 = zCo[sc1] + M_C_ADD[off + 1]; if (nco1 >= 3) nco1 -= 3;
    let nco2 = zCo[sc2] + M_C_ADD[off + 2]; if (nco2 >= 3) nco2 -= 3;
    let nco3 = zCo[sc3] + M_C_ADD[off + 3]; if (nco3 >= 3) nco3 -= 3;
    zCp[cs0] = ncp0; zCp[cs1] = ncp1; zCp[cs2] = ncp2; zCp[cs3] = ncp3;
    zCo[cs0] = nco0; zCo[cs1] = nco1; zCo[cs2] = nco2; zCo[cs3] = nco3;

    const es0 = M_E_SLOTS[off], es1 = M_E_SLOTS[off + 1], es2 = M_E_SLOTS[off + 2], es3 = M_E_SLOTS[off + 3];
    const oep0 = zEp[es0], oep1 = zEp[es1], oep2 = zEp[es2], oep3 = zEp[es3];
    const oeo0 = zEo[es0], oeo1 = zEo[es1], oeo2 = zEo[es2], oeo3 = zEo[es3];
    const se0 = M_E_SRC[off], se1 = M_E_SRC[off + 1], se2 = M_E_SRC[off + 2], se3 = M_E_SRC[off + 3];
    const nep0 = zEp[se0], nep1 = zEp[se1], nep2 = zEp[se2], nep3 = zEp[se3];
    const neo0 = zEo[se0] ^ M_E_XOR[off], neo1 = zEo[se1] ^ M_E_XOR[off + 1];
    const neo2 = zEo[se2] ^ M_E_XOR[off + 2], neo3 = zEo[se3] ^ M_E_XOR[off + 3];
    zEp[es0] = nep0; zEp[es1] = nep1; zEp[es2] = nep2; zEp[es3] = nep3;
    zEo[es0] = neo0; zEo[es1] = neo1; zEo[es2] = neo2; zEo[es3] = neo3;

    bMoves[depthB] = b;
    if (isLast) testZ();
    else dfsZ(rem1, depthB + 1, face);

    zCp[cs0] = ocp0; zCp[cs1] = ocp1; zCp[cs2] = ocp2; zCp[cs3] = ocp3;
    zCo[cs0] = oco0; zCo[cs1] = oco1; zCo[cs2] = oco2; zCo[cs3] = oco3;
    zEp[es0] = oep0; zEp[es1] = oep1; zEp[es2] = oep2; zEp[es3] = oep3;
    zEo[es0] = oeo0; zEo[es1] = oeo1; zEo[es2] = oeo2; zEo[es3] = oeo3;

    const newLim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
    if (sWork >= sCap || sKB + sMinKA > newLim || (sStopAtTarget && sBestLen <= sTargetD)) return;
  }
}

function runTier(
  task: CubeTask, targetD: number, kB: number, minKA: number, maxKA: number,
  budget: number, stopAtTarget: boolean, useJoint: boolean, vStart = 0, vEnd = 6
): boolean {
  const lim0 = targetD < task.bestLen - 1 ? targetD : task.bestLen - 1;
  if (kB + minKA > lim0 || budget <= 0) return false;
  sTask = task; sBestLen = task.bestLen; sTargetD = targetD; sStopAtTarget = stopAtTarget; sUseJoint = useJoint;
  sKB = kB; sMinKA = minKA; sMaxKA = maxKA; sWork = 0;
  let completed = true;
  const symEnd = (kB === minKA && kB === maxKA) ? 3 : 6;
  const end = vEnd < symEnd ? vEnd : symEnd;
  const nViews = end - vStart;
  if (nViews <= 0) return true;
  for (let v = vStart; v < end; v++) {
    const curLim = sTargetD < sBestLen - 1 ? sTargetD : sBestLen - 1;
    if (kB + minKA > curLim || (sStopAtTarget && sBestLen <= sTargetD)) break;
    const remBud = budget - sWork;
    if (remBud <= 0) { completed = false; break; }
    const maxV = Math.floor((budget * 1.5) / nViews);
    const fairV = Math.floor(remBud / (end - v));
    const slice = fairV < maxV ? fairV : maxV;
    const vw = task.views[v];
    sAx = vw.ax; sInv = vw.inv;
    zCp.set(vw.cAx.cp); zCo.set(vw.cAx.co); zEp.set(vw.cAx.ep); zEo.set(vw.cAx.eo);
    sCap = sWork + slice;
    dfsZ(kB, 0, -1);
    if (sWork >= sCap) completed = false;
  }
  gWork += sWork;
  return completed;
}

// =============================================================================
// Set-wide deterministic 4-stage budget allocator
// =============================================================================

function solveAll(tasks: CubeTask[], globalBudget: number): void {
  gWork = 0;
  const mainBudget = Math.max(0, globalBudget - D19_RESERVE);
  const remG = (): number => Math.max(0, mainBudget - gWork);

  // Stage 1: Instant valid fallback + unified M <= 12 (k0..k4) sweep across all cubes
  for (const t of tasks) {
    if (t.bestLen === 0) continue;
    runTier(t, 22, 0, 0, 11, 500_000, false, false);
    if (t.bestLen > 14) runTier(t, 18, 3, 3, 9, 2_600_000, false, true);
    if (t.bestLen > 16) runTier(t, 18, 4, 4, 8, 2_500_000, false, true);
    if (t.bestLen > 17) runTier(t, 18, 2, 2, 10, 2_200_000, false, true);
    if (t.bestLen > 17) runTier(t, 18, 1, 1, 11, 2_200_000, false, true);
    if (t.bestLen > 17) runTier(t, 18, 0, 12, 12, 2_500_000, false, true);
  }

  // Stage 2: Rescue all bestLen >= 19 cubes to <= 18 using (5, 5..7) then D18 M = 13 half-waves
  const s2Cap = gWork + Math.floor(remG() * 0.85);
  const remS2 = (): number => Math.max(0, s2Cap - gWork);

  const s2Tiers: readonly [number, number, number, number, number, boolean][] = [
    [15, 5, 5, 7, 4_500_000, true],
    [0, 3, 10, 10, 8_500_000, true],
    [2, 4, 9, 9, 8_500_000, true],
    [4, 1, 12, 12, 8_500_000, true],
    [6, 2, 11, 11, 8_500_000, true],
    [8, 0, 13, 13, 11_500_000, true],
    [10, 5, 8, 8, 10_500_000, true],
  ];
  for (const [baseBit, kB, lo, hi, hwBud, stopAt18] of s2Tiers) {
    if (remS2() < 400_000) break;
    for (let hw = 0; hw < 2; hw++) {
      if (remS2() < 400_000) break;
      const bit = baseBit + hw;
      const cand = tasks.filter(t => t.bestLen >= 19).sort((a, b) => b.bestLen - a.bestLen || lexCmp(a.id, b.id));
      if (cand.length === 0) break;
      for (const t of cand) {
        if (t.bestLen <= 18 || remS2() < 400_000) continue;
        const before = t.bestLen;
        const d = runTier(t, 18, kB, lo, hi, Math.min(hwBud, remS2()), stopAt18, true, hw * 3, hw * 3 + 3);
        if (d && (!stopAt18 || t.bestLen === before)) t.doneMask |= 1 << bit;
      }
    }
  }

  // Stage 3: Upgrade bestLen >= 18 cubes to <= 17 via D17 M = 13 half-waves (skip proven-empty D18 splits)
  const has19 = tasks.some(t => t.bestLen >= 19);
  const s3Reserve = has19 ? Math.floor(remG() * 0.60) : 0;
  const s3Cap = mainBudget - s3Reserve;
  const remS3 = (): number => Math.max(0, s3Cap - gWork);

  const d17Tiers: readonly [number, number, number, number, number][] = [
    [17, 1, 13, 13, 10_000_000],
    [0, 3, 10, 10, 7_000_000],
    [2, 4, 9, 9, 7_000_000],
    [6, 2, 11, 11, 7_000_000],
    [4, 1, 12, 12, 7_500_000],
    [15, 5, 5, 7, 4_200_000],
    [10, 5, 8, 8, 9_000_000],
    [8, 0, 13, 13, 11_000_000],
  ];
  for (const [baseBit, kB, lo, hi, hwBud] of d17Tiers) {
    if (remS3() < 400_000) break;
    for (let hw = 0; hw < 2; hw++) {
      if (remS3() < 400_000) break;
      const bit = baseBit + hw;
      const cand = tasks
        .filter(t => t.bestLen >= 18 && (t.doneMask & (1 << bit)) === 0)
        .sort((a, b) => b.bestLen - a.bestLen || lexCmp(a.id, b.id));
      if (cand.length === 0) continue;
      for (const t of cand) {
        if (t.bestLen <= 17 || remS3() < 400_000) continue;
        const d = runTier(t, 17, kB, lo, hi, Math.min(hwBud, remS3()), true, true, hw * 3, hw * 3 + 3);
        if (d) t.doneMask |= 1 << bit;
      }
    }
  }

  // Stage 4a: Deep M = 14 rescue on any cubes still >= 19 (all 6 views per tier, worst bestLen first)
  const still19 = tasks.filter(t => t.bestLen >= 19).sort((a, b) => b.bestLen - a.bestLen || lexCmp(a.id, b.id));
  if (still19.length > 0 && remG() > 400_000) {
    const m14: readonly [number, number, number][] = [
      [1, 13, 20_000_000],
      [5, 9, 22_000_000],
      [3, 11, 20_000_000],
      [4, 10, 20_000_000],
      [2, 12, 20_000_000],
    ];
    for (let ti = 0; ti < m14.length; ti++) {
      const [kB, kA, bud] = m14[ti];
      if (remG() < 400_000) break;
      const tiersLeft = m14.length - ti;
      const share = Math.floor(remG() / tiersLeft);
      const tierBud = Math.min(bud, share);
      for (const t of still19) {
        if (t.bestLen <= 18 || remG() < 400_000) continue;
        runTier(t, 18, kB, kA, kA, Math.min(tierBud, remG()), true, true);
      }
    }
  }

  // Stage 4b: Spend leftover budget finishing D17 tiers on == 18 cubes, then D16 polish on == 17 cubes
  if (remG() > 400_000) {
    for (const [baseBit, kB, lo, hi, hwBud] of d17Tiers) {
      if (remG() < 400_000) break;
      for (let hw = 0; hw < 2; hw++) {
        if (remG() < 400_000) break;
        const bit = baseBit + hw;
        const cand = tasks.filter(t => t.bestLen >= 18 && (t.doneMask & (1 << bit)) === 0);
        for (const t of cand) {
          if (t.bestLen <= 17 || remG() < 400_000) continue;
          const d = runTier(t, 17, kB, lo, hi, Math.min(hwBud, remG()), true, true, hw * 3, hw * 3 + 3);
          if (d) t.doneMask |= 1 << bit;
        }
      }
    }
  }
  if (remG() > 400_000) {
    const d16Polish: readonly [number, number, number, number][] = [
      [2, 2, 10, 2_000_000],
      [1, 1, 11, 2_000_000],
      [0, 12, 12, 2_500_000],
      [3, 10, 10, 12_000_000],
      [4, 9, 9, 12_000_000],
    ];
    for (const [kB, lo, hi, bud] of d16Polish) {
      if (remG() < 400_000) break;
      const cand = tasks.filter(t => t.bestLen === 17);
      if (cand.length === 0) break;
      for (const t of cand) {
        if (t.bestLen <= 16 || remG() < 400_000) continue;
        runTier(t, 16, kB, lo, hi, Math.min(bud, remG()), true, true);
      }
    }
  }

  // Stage 4c: Guaranteed D19 rescue from reserved budget so no cube stays >= 20
  for (const t of tasks) {
    if (t.bestLen < 20) continue;
    if (t.bestLen >= 20) runTier(t, 19, 3, 3, 9, 800_000, true, true);
    if (t.bestLen >= 20) runTier(t, 19, 4, 4, 8, 800_000, true, true);
    if (t.bestLen >= 20) runTier(t, 19, 2, 2, 10, 800_000, true, true);
    if (t.bestLen >= 20) runTier(t, 19, 1, 1, 11, 800_000, true, true);
  }
}

// =============================================================================
// Entrypoint
// =============================================================================

function main(): void {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

  initAllTables();

  const ids = readdirSync(inputDir, { withFileTypes: true })
    .filter(e => e.isDirectory())
    .map(e => e.name)
    .sort(lexCmp);

  const tasks: CubeTask[] = ids.map(id => {
    const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
    const cube = parseFacelets(facelets);
    const invC = invCubie(cube);
    const views: CubeView[] = [];
    for (const inv of [false, true]) {
      const base = inv ? invC : cube;
      for (let ax = 0; ax < 3; ax++) {
        const s = ax * 16;
        views.push({
          ax,
          inv,
          cAx: s === 0 ? base : mulCubie(mulCubie(SYM48[s], base), SYM48[SYM_INV[s]]),
        });
      }
    }
    return { id, cube, views, bestLen: isSolved(cube) ? 0 : 30, bestMoves: [], doneMask: 0 };
  });

  solveAll(tasks, GLOBAL_BUDGET);

  for (const t of tasks) {
    // Safety fallback if any adversarial cube exceeded fallback budget
    if (t.bestLen === 30) {
      runTier(t, 26, 0, 0, 12, 3_000_000, false, false);
    }
    const sol = t.bestMoves.map(m => MOVE_NAMES[m]).join(' ');
    const outInstDir = join(outputDir, t.id);
    mkdirSync(outInstDir, { recursive: true, mode: 0o755 });
    writeFileSync(join(outInstDir, 'solution.txt'), sol + '\n', { encoding: 'utf8', mode: 0o644 });
  }
}

main();
