// Rubik's Cube solver — Kociemba two-phase search, written from scratch.
//
// Approach (my own implementation of the classic two-phase idea):
//   Phase 1: bring the cube into the subgroup G1 (all corners and edges
//   oriented, the four UD-slice edges inside the UD slice) with any of the
//   18 face turns. Tracked by three coordinates — corner twist (3^7),
//   edge flip (2^11) and UD-slice edge positions (C(12,4)) — with
//   breadth-first pruning tables built at start-up.
//   Phase 2: solve inside G1 using only U/D quarter turns and R/L/F/B half
//   turns. Tracked by corner permutation (8!), the permutation of the eight
//   U/D edges (8!) and the permutation of the four slice edges (4!), again
//   with breadth-first pruning tables.
//   Both phases are searched with iterative-deepening A* (IDA*) under fixed
//   node budgets, never the wall clock, so two runs write identical bytes.
//   Phase 1 enumerates several solutions at each depth and phase 2 is tried
//   on each, keeping the shortest total found.
//
// Cube model: the facelet string is Kociemba order (U,R,F,D,L,B), the
// 18 moves are face*3+power as the kit's generator defines them, and the
// face-turn permutations below are that model's (cube.mjs) face turns.
//
// Input:  /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR) — one 54-letter
//         facelet string per instance.
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR) — moves
//         separated by spaces, half-turn metric.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
const FACES = 'URFDLB';
const MOVE_NAMES = [];
for (let f = 0; f < 6; f++) for (const p of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + p);

// Corner/edge slots: URF UFL ULB UBR DFR DLF DBL DRB / UR UF UL UB DR DF DL DB FR FL BL BR.
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
// The six face turns as cubie permutations + orientation deltas (the kit's
// cube model: BASIC in generator/subject/cube.mjs).
const BASIC_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (0-based) of each corner / edge slot, Kociemba order.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// ---------------------------------------------------------------- small maths
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = [];
for (let n = 0; n <= 12; n++) {
  BINOM.push(new Array(13).fill(0));
  for (let k = 0; k <= 12; k++) {
    BINOM[n][k] = k === 0 || k === n ? 1 : k > n ? 0 : BINOM[n - 1][k - 1] + BINOM[n - 1][k];
  }
}
const C = (n, k) => (k < 0 || k > n || n < 0 ? 0 : BINOM[n][k]);

// ---------------------------------------------------------------- cubie helpers
// Apply one quarter turn of face f to the cubie arrays (in place, via temps).
const _tcp = new Array(8), _tco = new Array(8), _tep = new Array(12), _teo = new Array(12);
function turnFace(cp, co, ep, eo, f) {
  const p = BASIC_CP[f], o = BASIC_CO[f], q = BASIC_EP[f], r = BASIC_EO[f];
  for (let i = 0; i < 8; i++) { _tcp[i] = cp[p[i]]; _tco[i] = (co[p[i]] + o[i]) % 3; }
  for (let i = 0; i < 12; i++) { _tep[i] = ep[q[i]]; _teo[i] = (eo[q[i]] + r[i]) % 2; }
  for (let i = 0; i < 8; i++) { cp[i] = _tcp[i]; co[i] = _tco[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = _tep[i]; eo[i] = _teo[i]; }
}
// Apply move m (face*3+power, power+1 quarter turns) to the cubie arrays.
function applyMove(cp, co, ep, eo, m) {
  const f = (m / 3) | 0, n = (m % 3) + 1;
  for (let k = 0; k < n; k++) turnFace(cp, co, ep, eo, f);
}

// Parse a 54-letter facelet string into cubie arrays, or null.
function parseFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const c0 = s[CORNER_FACELET[i][ori]];
    const c1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const c2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === c0 && cc[1] === c1 && cc[2] === c2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------- coordinates
const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let f = 0; for (let i = 10; i >= 0; i--) f = (f << 1) | eo[i]; return f; };
// Slice coordinate: index of the chosen 4 positions of the UD-slice edges,
// flipped so the solved state (slice edges in place) is 0.
function sliceOf(ep) {
  let idx = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += C(i, ++k); }
  return 494 - idx;
}
function permIndex(p, n) {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
const cpIndex = (cp) => permIndex(cp, 8);
function epIndex(ep) { // permutation of the 8 U/D edges over slots 0..7
  const p = new Array(8);
  for (let i = 0; i < 8; i++) p[i] = ep[i];
  return permIndex(p, 8);
}
function slicePermIndex(ep) { // permutation of the 4 slice edges over slots 8..11
  const p = new Array(4);
  for (let i = 0; i < 4; i++) p[i] = ep[8 + i] - 8;
  return permIndex(p, 4);
}
// Inverse of permIndex: write the permutation of 0..n-1 with Lehmer code idx.
function permFromIndex(idx, n, out) {
  const rem = [];
  for (let i = 0; i < n; i++) rem.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (idx / f) | 0;
    out[i] = rem[q];
    rem.splice(q, 1);
    idx -= q * f;
  }
}
// Build a representative cube for a coordinate value (for move tables).
function repCube(kind, v, cp, co, ep, eo) {
  for (let i = 0; i < 8; i++) { cp[i] = i; co[i] = 0; }
  for (let i = 0; i < 12; i++) { ep[i] = i; eo[i] = 0; }
  if (kind === 0) { // twist
    let t = v, s = 0;
    for (let i = 0; i < 7; i++) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
    co[7] = (3 - (s % 3)) % 3;
  } else if (kind === 1) { // flip
    let s = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (v >> i) & 1; s += eo[i]; }
    eo[11] = s % 2;
  } else if (kind === 2) { // slice: positions of the 4 slice edges
    let r = 494 - v; // sliceOf flips the index, so decode the flipped value
    const q = [0, 0, 0, 0];
    for (let k = 4; k >= 1; k--) {
      let n = k - 1;
      while (C(n + 1, k) <= r) n++;
      q[k - 1] = n;
      r -= C(n, k);
    }
    let u = 0;
    for (let i = 0; i < 12; i++) {
      if (q.includes(i)) ep[i] = 8 + q.indexOf(i);
      else ep[i] = u++;
    }
  } else if (kind === 3) { // corner permutation
    permFromIndex(v, 8, cp);
  } else if (kind === 4) { // U/D edge permutation (slice edges stay put)
    permFromIndex(v, 8, ep);
  } else { // slice edge permutation
    const p = new Array(4);
    permFromIndex(v, 4, p);
    for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p[i];
  }
}
// Coordinate of a representative cube after a move, by kind.
function coordAfter(kind, cp, co, ep, eo) {
  if (kind === 0) return twistOf(co);
  if (kind === 1) return flipOf(eo);
  if (kind === 2) return sliceOf(ep);
  if (kind === 3) return cpIndex(cp);
  if (kind === 4) return epIndex(ep);
  return slicePermIndex(ep);
}
// Build a flat move table: table[v*nm+m] = coordinate after move m.
function buildMoveTable(kind, size, moves) {
  const nm = moves.length;
  const table = new Int32Array(size * nm);
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const cp2 = new Array(8), co2 = new Array(8), ep2 = new Array(12), eo2 = new Array(12);
  for (let v = 0; v < size; v++) {
    repCube(kind, v, cp, co, ep, eo);
    for (let mi = 0; mi < nm; mi++) {
      for (let i = 0; i < 8; i++) { cp2[i] = cp[i]; co2[i] = co[i]; }
      for (let i = 0; i < 12; i++) { ep2[i] = ep[i]; eo2[i] = eo[i]; }
      applyMove(cp2, co2, ep2, eo2, moves[mi]);
      table[v * nm + mi] = coordAfter(kind, cp2, co2, ep2, eo2);
    }
  }
  return table;
}

// ---------------------------------------------------------------- pruning tables
// Breadth-first depths from the solved state over a combined coordinate.
// idxOf combines two coordinates into one state number; step maps a state
// and a move number to the next state.
function bfsPrune(size, step, nMoves) {
  const d = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  d[0] = 0;
  q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const s = q[head++];
    const nd = d[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = step(s, m);
      if (d[ns] === 255) { d[ns] = nd; q[tail++] = ns; }
    }
  }
  return d;
}

const MOVES18 = [];
for (let m = 0; m < 18; m++) MOVES18.push(m);
// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2.
const MOVES2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TW, FL, SL;          // phase-1 move tables (18 moves)
let CP2, EP2, SP2;       // phase-2 move tables (10 moves)
let PR_TF, PR_FS;        // phase-1 pruning: twist+flip, flip+slice
let PR_CP, PR_EP;        // phase-2 pruning: cornerPerm+slicePerm, edgePerm+slicePerm

function initTables() {
  TW = buildMoveTable(0, 2187, MOVES18);
  FL = buildMoveTable(1, 2048, MOVES18);
  SL = buildMoveTable(2, 495, MOVES18);
  CP2 = buildMoveTable(3, 40320, MOVES2);
  EP2 = buildMoveTable(4, 40320, MOVES2);
  SP2 = buildMoveTable(5, 24, MOVES2);
  PR_TF = bfsPrune(2187 * 2048, (s, m) => TW[((s / 2048) | 0) * 18 + m] * 2048 + FL[(s % 2048) * 18 + m], 18);
  PR_FS = bfsPrune(2048 * 495, (s, m) => FL[((s / 495) | 0) * 18 + m] * 495 + SL[(s % 495) * 18 + m], 18);
  PR_CP = bfsPrune(40320 * 24, (s, m) => CP2[((s / 24) | 0) * 10 + m] * 24 + SP2[(s % 24) * 10 + m], 10);
  PR_EP = bfsPrune(40320 * 24, (s, m) => EP2[((s / 24) | 0) * 10 + m] * 24 + SP2[(s % 24) * 10 + m], 10);
}

// ---------------------------------------------------------------- search
// Budgets are node counts, never the clock, so runs are deterministic.
// Measured on the practice set: phase-1 enumeration runs ~20M nodes/s and
// a phase-2 test costs ~1-3k nodes, so a few hundred phase-1 solutions per
// depth is affordable; only ~1-3% of them admit a phase-2 short enough for
// a total under 22, which is why the counts below are generous.
// N_CUBE_TOTAL bounds all search work for one cube, so one hard cube can
// never eat the whole 60 s wall and time out the other nine.
const N1_TOTAL = 200000000; // phase-1 nodes per cube, all depths together
const N1_SOLUTIONS = 10000; // phase-1 solutions tried per depth
const N2_PER_CALL = 200000; // phase-2 nodes per phase-1 solution
const N_CUBE_TOTAL = 60000000; // phase-1 + phase-2 nodes per cube, combined
const MAX_D1 = 14;

const OPP = (f) => (f < 3 ? f + 3 : f - 3);

let nodes1 = 0, nodes2 = 0, nodesUsed = 0;
let bestMoves = null, bestTotal = 23;
let abort1 = false;

// Phase-2 IDA*: shortest phase-2 solution (moves) from (cp,ep,sp), or null.
function solvePhase2(cp0, ep0, sp0, maxD2) {
  const h0 = Math.max(PR_CP[cp0 * 24 + sp0], PR_EP[ep0 * 24 + sp0]);
  if (h0 > maxD2) return null;
  const moves = new Array(24);
  let found = null;
  const dfs = (cp, ep, sp, depth, maxDepth, prevFace) => {
    if (found !== null || nodes2 > N2_PER_CALL || nodesUsed > N_CUBE_TOTAL) return;
    nodes2++; nodesUsed++;
    const h = Math.max(PR_CP[cp * 24 + sp], PR_EP[ep * 24 + sp]);
    if (depth + h > maxDepth) return;
    if (cp === 0 && ep === 0 && sp === 0) { found = moves.slice(0, depth); return; }
    if (depth === maxDepth) return;
    for (let mi = 0; mi < 10; mi++) {
      const m = MOVES2[mi];
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && face === OPP(prevFace) && face < prevFace) continue;
      moves[depth] = m;
      dfs(CP2[cp * 10 + mi], EP2[ep * 10 + mi], SP2[sp * 10 + mi], depth + 1, maxDepth, face);
      if (found !== null || nodes2 > N2_PER_CALL || nodesUsed > N_CUBE_TOTAL) return;
    }
  };
  for (let d = h0; d <= maxD2; d++) {
    nodes2 = 0;
    dfs(cp0, ep0, sp0, 0, d, -1);
    if (found !== null) return found;
    if (nodes2 > N2_PER_CALL) return null;
  }
  return null;
}

// Try one phase-1 solution: run phase 2 on it, keep the best total.
function tryPhase1Solution(moves1, start) {
  const d1 = moves1.length;
  const maxD2 = bestTotal - 1 - d1;
  if (maxD2 < 0) return;
  const cp = start.cp.slice(), co = start.co.slice(), ep = start.ep.slice(), eo = start.eo.slice();
  for (const m of moves1) applyMove(cp, co, ep, eo, m);
  const cpI = cpIndex(cp), epI = epIndex(ep), spI = slicePermIndex(ep);
  const h2 = Math.max(PR_CP[cpI * 24 + spI], PR_EP[epI * 24 + spI]);
  if (h2 > maxD2) return;
  const moves2 = solvePhase2(cpI, epI, spI, maxD2);
  if (moves2 !== null && d1 + moves2.length < bestTotal) {
    bestTotal = d1 + moves2.length;
    bestMoves = moves1.concat(moves2);
  }
}

// Phase-1 IDA* enumerating solutions at exactly maxDepth, trying phase 2
// on each (up to N1_SOLUTIONS of them).
function searchPhase1(tw0, fl0, sl0, maxDepth, start) {
  const moves = new Array(24);
  let tried = 0;
  const dfs = (tw, fl, sl, depth, prevFace) => {
    if (abort1 || tried >= N1_SOLUTIONS) return;
    nodes1++; nodesUsed++;
    if (nodes1 > N1_TOTAL || nodesUsed > N_CUBE_TOTAL) { abort1 = true; return; }
    if (tw === 0 && fl === 0 && sl === 0) {
      tried++;
      tryPhase1Solution(moves.slice(0, depth), start);
      return;
    }
    if (depth === maxDepth) return;
    const h = Math.max(PR_TF[tw * 2048 + fl], PR_FS[fl * 495 + sl]);
    if (depth + h > maxDepth) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (face === prevFace) continue;
      if (prevFace >= 0 && face === OPP(prevFace) && face < prevFace) continue;
      moves[depth] = m;
      dfs(TW[tw * 18 + m], FL[fl * 18 + m], SL[sl * 18 + m], depth + 1, face);
      if (abort1 || tried >= N1_SOLUTIONS) return;
    }
  };
  dfs(tw0, fl0, sl0, 0, -1);
  return tried;
}

function solveCube(start) {
  bestMoves = null;
  bestTotal = 23;
  nodes1 = 0;
  nodesUsed = 0;
  abort1 = false;
  const tw0 = twistOf(start.co), fl0 = flipOf(start.eo), sl0 = sliceOf(start.ep);
  const h1 = Math.max(PR_TF[tw0 * 2048 + fl0], PR_FS[fl0 * 495 + sl0]);
  for (let d1 = h1; d1 <= MAX_D1 && !abort1; d1++) {
    if (d1 + 7 >= bestTotal) break; // even a 7-move phase 2 cannot improve
    searchPhase1(tw0, fl0, sl0, d1, start);
  }
  if (bestMoves === null && nodesUsed < N_CUBE_TOTAL) {
    // Emergency fallback: deeper phase 1, larger budget, accept up to 22.
    nodes1 = 0; abort1 = false; bestTotal = 23;
    for (let d1 = h1; d1 <= 15 && !abort1; d1++) {
      if (d1 + 7 >= bestTotal) break;
      searchPhase1(tw0, fl0, sl0, d1, start);
      if (bestMoves !== null) break;
    }
  }
  return bestMoves;
}

// ---------------------------------------------------------------- main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = parseFacelets(text);
  let out = '\n';
  if (cube !== null) {
    const moves = solveCube(cube);
    if (moves !== null) out = moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), out);
}
