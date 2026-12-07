// Rubik's Cube solver: Kociemba two-phase, original implementation.
// Reads /input/<id>/cube.txt (54-letter Kociemba facelet string), writes
// /output/<id>/solution.txt. Deterministic: the search is bounded by a fixed
// node count, never by the wall clock. No network, no environment reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge slots: UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// The six face turns (subject definition): cp, co, ep, eo.
const BCP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BCO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BEP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BEO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
// Facelet indices (Kociemba order U,R,F,D,L,B; f(face,n)=9*face+n-1).
const FF = (face, n) => 9 * face + n - 1;
const CFACELET = [
  [FF(0, 9), FF(1, 1), FF(2, 3)], [FF(0, 7), FF(2, 1), FF(4, 3)],
  [FF(0, 1), FF(4, 1), FF(5, 3)], [FF(0, 3), FF(5, 1), FF(1, 3)],
  [FF(3, 3), FF(2, 9), FF(1, 7)], [FF(3, 1), FF(4, 9), FF(2, 7)],
  [FF(3, 7), FF(5, 9), FF(4, 7)], [FF(3, 9), FF(1, 9), FF(5, 7)],
];
const EFACELET = [
  [FF(0, 6), FF(1, 2)], [FF(0, 8), FF(2, 2)], [FF(0, 4), FF(4, 2)], [FF(0, 2), FF(5, 2)],
  [FF(3, 6), FF(1, 8)], [FF(3, 2), FF(2, 8)], [FF(3, 4), FF(4, 8)], [FF(3, 8), FF(5, 8)],
  [FF(2, 6), FF(1, 4)], [FF(2, 4), FF(4, 6)], [FF(5, 6), FF(4, 4)], [FF(5, 4), FF(1, 6)],
];
const CCOLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const ECOLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Factorials and binomials.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 4; k++) {
    if (k === 0) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

// A cubie state: cp[8], co[8], ep[12], eo[12]. Identity when fresh.
function identity() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
// this = this * m (apply m after this), in place. m is {cp,co,ep,eo}.
function mulInPlace(c, m) {
  const ncp = new Array(8);
  const nco = new Array(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + m.co[to]) % 3;
  }
  const nep = new Array(12);
  const neo = new Array(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}
// The 18 moves as cubie states. Move m: face m/3, power m%3 (0 quarter, 1 half, 2 counter).
const MOVES = [];
for (let f = 0; f < 6; f++) {
  const basic = { cp: BCP[f].slice(), co: BCO[f].slice(), ep: BEP[f].slice(), eo: BEO[f].slice() };
  for (let p = 0; p < 3; p++) {
    const c = identity();
    for (let k = 0; k <= p; k++) mulInPlace(c, basic);
    MOVES.push(c);
  }
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Parse a 54-letter facelet string into a cubie state (or null).
function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identity();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CFACELET[i][ori]] !== 'U' && s[CFACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CFACELET[i][(ori + 1) % 3]];
    const col2 = s[CFACELET[i][(ori + 2) % 3]];
    const j = CCOLOR.findIndex((cc) => cc[0] === s[CFACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EFACELET[i][0]];
    const b = s[EFACELET[i][1]];
    let j = ECOLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = ECOLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---- Coordinates (all get/set pairs are inverses) ----
// twist: corner orientation, sum co[0..6]*3^(6-i), 0..2186.
function getTwist(c) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
}
function setTwist(t) {
  const c = identity();
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = t % 3;
    s += c.co[i];
    t = (t / 3) | 0;
  }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
// flip: edge orientation, sum eo[0..10]*2^(10-i), 0..2047.
function getFlip(c) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + c.eo[i];
  return f;
}
function setFlip(f) {
  const c = identity();
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = f % 2;
    s += c.eo[i];
    f = (f / 2) | 0;
  }
  c.eo[11] = (2 - (s % 2)) % 2;
  return c;
}
// slice: which 4 of the 12 edge slots hold the middle edges (FR FL BL BR = 8..11).
// Colex rank, inverted so 0 = solved (edges in their home slots 8,9,10,11), 0..494.
function getSlice(c) {
  const slots = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) slots.push(i);
  let s = 0;
  for (let j = 0; j < 4; j++) s += CNK[slots[j]][j + 1];
  return 494 - s;
}
function setSlice(s) {
  const c = identity();
  const slots = [];
  let rem = 494 - s;
  for (let j = 3; j >= 0; j--) {
    let v = j;
    while (CNK[v + 1][j + 1] <= rem) v++;
    slots[j] = v;
    rem -= CNK[v][j + 1];
  }
  slots.sort((a, b) => a - b);
  const rest = [];
  for (let i = 0; i < 12; i++) if (!slots.includes(i)) rest.push(i);
  for (let j = 0; j < 4; j++) c.ep[slots[j]] = 8 + j;
  for (let j = 0; j < 8; j++) c.ep[rest[j]] = j;
  return c;
}
// Permutation index (Lehmer / factorial number system) of an array of 0..n-1.
function permIndex(p) {
  const n = p.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    idx -= d * f;
    p[i] = avail[d];
    avail.splice(d, 1);
  }
  return p;
}
function getCornPerm(c) { return permIndex(c.cp); }
function setCornPerm(p) {
  const c = identity();
  c.cp = permFromIndex(p, 8);
  return c;
}
// Phase-2 edge perm: the 8 non-slice edges (0..7) over slots 0..7, 0..40319.
function getEdgePerm(c) { return permIndex(c.ep.slice(0, 8)); }
function setEdgePerm(p) {
  const c = identity();
  const perm = permFromIndex(p, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = perm[i];
  return c;
}
// Phase-2 slice perm: the 4 middle edges over slots 8..11, 0..23.
function getSlicePerm(c) { return permIndex(c.ep.slice(8).map((e) => e - 8)); }
function setSlicePerm(p) {
  const c = identity();
  const perm = permFromIndex(p, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + perm[i];
  return c;
}

// ---- Move tables (built at startup by applying each move to a representative cubie) ----
// Phase-1: twist 2187, flip 2048, slice 495 over all 18 moves.
const twistMove = new Int32Array(2187 * 18);
const flipMove = new Int32Array(2048 * 18);
const sliceMove = new Int32Array(495 * 18);
for (let t = 0; t < 2187; t++) {
  for (let m = 0; m < 18; m++) {
    const c = setTwist(t);
    mulInPlace(c, MOVES[m]);
    twistMove[t * 18 + m] = getTwist(c);
  }
}
for (let f = 0; f < 2048; f++) {
  for (let m = 0; m < 18; m++) {
    const c = setFlip(f);
    mulInPlace(c, MOVES[m]);
    flipMove[f * 18 + m] = getFlip(c);
  }
}
for (let s = 0; s < 495; s++) {
  for (let m = 0; m < 18; m++) {
    const c = setSlice(s);
    mulInPlace(c, MOVES[m]);
    sliceMove[s * 18 + m] = getSlice(c);
  }
}
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (move numbers).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];
// Phase-2: cornPerm 40320, edgePerm 40320, slicePerm 24 over the 10 moves.
const cornMove = new Int32Array(40320 * 10);
const edgeMove = new Int32Array(40320 * 10);
const slicePermMove = new Int32Array(24 * 10);
for (let p = 0; p < 40320; p++) {
  for (let k = 0; k < 10; k++) {
    const c = setCornPerm(p);
    mulInPlace(c, MOVES[P2[k]]);
    cornMove[p * 10 + k] = getCornPerm(c);
  }
}
for (let p = 0; p < 40320; p++) {
  for (let k = 0; k < 10; k++) {
    const c = setEdgePerm(p);
    mulInPlace(c, MOVES[P2[k]]);
    edgeMove[p * 10 + k] = getEdgePerm(c);
  }
}
for (let p = 0; p < 24; p++) {
  for (let k = 0; k < 10; k++) {
    const c = setSlicePerm(p);
    mulInPlace(c, MOVES[P2[k]]);
    slicePermMove[p * 10 + k] = getSlicePerm(c);
  }
}

// ---- Pruning tables (BFS distance to 0) ----
function bfsPrune(size, nMoves, moveTable, indexStride) {
  const dist = new Int8Array(size);
  dist.fill(-1);
  dist[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = dist[cur];
    for (let m = 0; m < nMoves; m++) {
      const nxt = moveTable[cur * indexStride + m];
      if (dist[nxt] < 0) {
        dist[nxt] = d + 1;
        queue.push(nxt);
      }
    }
  }
  return dist;
}
const twistPrun = bfsPrune(2187, 18, twistMove, 18);
const flipPrun = bfsPrune(2048, 18, flipMove, 18);
const slicePrun = bfsPrune(495, 18, sliceMove, 18);
const cornPrun = bfsPrune(40320, 10, cornMove, 10);
const edgePrun = bfsPrune(40320, 10, edgeMove, 10);
const slicePermPrun = bfsPrune(24, 10, slicePermMove, 10);
// Combined phase-2 pruning tables (corn+slicePerm and edge+slicePerm, 40320*24
// each): the exact distance to fix both at once, much stronger than the max of
// the separate tables.
function bfsPrune2(sizeA, sizeB, moveA, moveB) {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total);
  dist.fill(-1);
  dist[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = dist[cur];
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    for (let k = 0; k < 10; k++) {
      const nxt = moveA[a * 10 + k] * sizeB + moveB[b * 10 + k];
      if (dist[nxt] < 0) {
        dist[nxt] = d + 1;
        queue.push(nxt);
      }
    }
  }
  return dist;
}
const cornSlicePrun = bfsPrune2(40320, 24, cornMove, slicePermMove);
const edgeSlicePrun = bfsPrune2(40320, 24, edgeMove, slicePermMove);
// Combined twist+flip pruning table (2187*2048): the exact distance to fix both
// orientations at once. Much stronger than max(twist, flip) alone, and the main
// reason phase 1 can be searched efficiently.
const TWFL = 2187 * 2048;
const twistFlipPrun = new Int8Array(TWFL);
twistFlipPrun.fill(-1);
twistFlipPrun[0] = 0;
{
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = twistFlipPrun[cur];
    const tw = (cur / 2048) | 0;
    const fl = cur % 2048;
    for (let m = 0; m < 18; m++) {
      const nxt = twistMove[tw * 18 + m] * 2048 + flipMove[fl * 18 + m];
      if (twistFlipPrun[nxt] < 0) {
        twistFlipPrun[nxt] = d + 1;
        queue.push(nxt);
      }
    }
  }
}

// Combined phase-1 pairwise tables (flip+slice and twist+slice): the exact
// distance to fix each pair at once. max(twistFlip, flipSlice, twistSlice) is
// a strictly stronger phase-1 lower bound than max(twistFlip, slice).
function bfsPrune2_18(sizeA, sizeB, moveA, moveB) {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total);
  dist.fill(-1);
  dist[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d = dist[cur];
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    for (let m = 0; m < 18; m++) {
      const nxt = moveA[a * 18 + m] * sizeB + moveB[b * 18 + m];
      if (dist[nxt] < 0) {
        dist[nxt] = d + 1;
        queue.push(nxt);
      }
    }
  }
  return dist;
}
const flipSlicePrun = bfsPrune2_18(2048, 495, flipMove, sliceMove);
const twistSlicePrun = bfsPrune2_18(2187, 495, twistMove, sliceMove);
// Phase-1 lower bound: max of the three pairwise exact distances.
function h1(tw, fl, sl) {
  let h = twistFlipPrun[tw * 2048 + fl];
  const a = flipSlicePrun[fl * 495 + sl];
  if (a > h) h = a;
  const b = twistSlicePrun[tw * 495 + sl];
  if (b > h) h = b;
  return h;
}

// ---- Search ----
// Fixed node budget per cube (deterministic; no clock reads).
const NODE_BUDGET = 25000000;
let nodes = 0;
let budgetHit = false;
// Opposite-face table: U<->D, R<->L, F<->B.
const OPP = [3, 4, 5, 0, 1, 2];
// Phase-1 DFS state.
let p2Path = [];
let solvedPath = null;
// The original cube (for reconstructing the G1 state) and the max total length.
let origCube = null;
let path = [];

// Phase-2 IDA*: from (corn, edge, slice) find a solution of length <= maxD.
// Moves are tried best-first by the resulting combined heuristic.
// Returns true and fills p2Path on success.
const cand2M = new Int32Array(13 * 10);
const cand2H = new Int32Array(13 * 10);
function dfsP2(corn, edge, sl, depth, maxD, lastFace) {
  nodes++;
  if (nodes > NODE_BUDGET) { budgetHit = true; return false; }
  if (corn === 0 && edge === 0 && sl === 0) { p2Path.length = depth; return true; }
  if (depth === maxD) return false;
  let h = cornSlicePrun[corn * 24 + sl];
  const he = edgeSlicePrun[edge * 24 + sl];
  if (he > h) h = he;
  if (depth + h > maxD) return false;
  const base = depth * 10;
  let nc = 0;
  for (let k = 0; k < 10; k++) {
    const face = P2FACE[k];
    if (face === lastFace) continue;
    if (OPP[face] === lastFace && lastFace > face) continue;
    const ncorn = cornMove[corn * 10 + k];
    const nedge = edgeMove[edge * 10 + k];
    const nsl = slicePermMove[sl * 10 + k];
    let nh = cornSlicePrun[ncorn * 24 + nsl];
    const nhe = edgeSlicePrun[nedge * 24 + nsl];
    if (nhe > nh) nh = nhe;
    cand2M[base + nc] = k;
    cand2H[base + nc] = nh;
    nc++;
  }
  for (let i = 1; i < nc; i++) {
    const m = cand2M[base + i], hh = cand2H[base + i];
    let j = i - 1;
    while (j >= 0 && cand2H[base + j] > hh) { cand2M[base + j + 1] = cand2M[base + j]; cand2H[base + j + 1] = cand2H[base + j]; j--; }
    cand2M[base + j + 1] = m; cand2H[base + j + 1] = hh;
  }
  for (let i = 0; i < nc; i++) {
    const k = cand2M[base + i];
    p2Path[depth] = P2[k];
    if (dfsP2(cornMove[corn * 10 + k], edgeMove[edge * 10 + k], slicePermMove[sl * 10 + k], depth + 1, maxD, P2FACE[k])) return true;
    if (budgetHit) return false;
  }
  return false;
}
function solveP2(corn, edge, sl, maxD) {
  let h = cornSlicePrun[corn * 24 + sl];
  const he = edgeSlicePrun[edge * 24 + sl];
  if (he > h) h = he;
  p2Path = new Array(maxD);
  for (let d = h; d <= maxD; d++) {
    if (dfsP2(corn, edge, sl, 0, d, -1)) {
      p2Path.length = d;
      return true;
    }
    if (budgetHit) return false;
  }
  return false;
}

// Integrated two-phase DFS (v2b): explores phase-1 moves; whenever it reaches
// G1 it tries phase 2 (replaying the path for the phase-2 coordinates).
// No fixed phase-1 depth. Uses the strong h1() heuristic. Top-down shortening.
const candM = new Int32Array(23 * 18);
const candH = new Int32Array(23 * 18);
function replayCoords(depth) {
  const c = identity();
  c.cp = origCube.cp.slice(); c.co = origCube.co.slice();
  c.ep = origCube.ep.slice(); c.eo = origCube.eo.slice();
  for (let i = 0; i < depth; i++) mulInPlace(c, MOVES[path[i]]);
  return { corn: getCornPerm(c), edge: getEdgePerm(c), slP: getSlicePerm(c) };
}
function dfs(tw, fl, sl, depth, maxD, lastFace) {
  nodes++;
  if (nodes > NODE_BUDGET) { budgetHit = true; return false; }
  if (tw === 0 && fl === 0 && sl === 0) {
    const { corn, edge, slP } = replayCoords(depth);
    if (corn === 0 && edge === 0 && slP === 0) {
      solvedPath = path.slice(0, depth);
      return true;
    }
    if (depth === maxD) return false;
    if (solveP2(corn, edge, slP, maxD - depth)) {
      solvedPath = path.slice(0, depth).concat(p2Path);
      return true;
    }
    return false;
  }
  if (depth === maxD) return false;
  const h = h1(tw, fl, sl);
  if (depth + h > maxD) return false;
  if (depth + h > 12) return false;
  const base = depth * 18;
  let nc = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (OPP[face] === lastFace && lastFace > face) continue;
    const ntw = twistMove[tw * 18 + m];
    const nfl = flipMove[fl * 18 + m];
    const nsl = sliceMove[sl * 18 + m];
    candM[base + nc] = m;
    candH[base + nc] = h1(ntw, nfl, nsl);
    nc++;
  }
  for (let i = 1; i < nc; i++) {
    const m = candM[base + i], hh = candH[base + i];
    let j = i - 1;
    while (j >= 0 && candH[base + j] > hh) { candM[base + j + 1] = candM[base + j]; candH[base + j + 1] = candH[base + j]; j--; }
    candM[base + j + 1] = m; candH[base + j + 1] = hh;
  }
  for (let i = 0; i < nc; i++) {
    const m = candM[base + i];
    path[depth] = m;
    if (dfs(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], depth + 1, maxD, (m / 3) | 0)) return true;
    if (budgetHit) return false;
  }
  return false;
}
// Solve one cube: find a solution <= 22, then shorten top-down. Single shared
// node budget per cube. Deterministic.
function solveCube(cube) {
  origCube = cube;
  const tw = getTwist(cube);
  const fl = getFlip(cube);
  const sl = getSlice(cube);
  nodes = 0; budgetHit = false; solvedPath = null;
  path = new Array(22);
  let best = null;
  if (dfs(tw, fl, sl, 0, 22, -1)) best = solvedPath;
  if (!best) return [];
  let bestLen = best.length;
  for (let t = bestLen - 1; t >= 12; t--) {
    if (budgetHit) break;
    solvedPath = null;
    path = new Array(t);
    if (dfs(tw, fl, sl, 0, t, -1)) {
      best = solvedPath;
      bestLen = t;
    } else {
      break;
    }
  }
  return best;
}

// ---- Main ----
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
