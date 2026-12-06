// Rubik's Cube solver: Kociemba two-phase search, deepened.
// Phase 1 enumerates move sequences that reach the subgroup G1 = <U,D,R2,F2,L2,B2>
// (corner twist 0, edge flip 0, slice edges in the slice), at increasing exact
// depths; every phase-1 leaf is finished with an optimal phase-2 IDA* search
// pruned by corner/slice and edge/slice tables. The same search runs on six
// views of the cube (three choices of phase-1 axis, each also inverted), all
// sharing one best solution. Work is budgeted in search nodes, never by the
// clock, so two runs write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DEBUG = false;
const NODE_BUDGET_PER_CUBE = 42000000;
const MAX_PHASE1_DEPTH = 13;
// Node slice per (phase-1 depth, view), indexed by depth.
const SLICE = [200000, 200000, 200000, 200000, 200000, 200000, 300000, 400000, 600000, 1000000, 1600000, 2400000, 9000000, 3000000];

const FACES = 'URFDLB';
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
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
// Quarter turns U R F D L B as cubie permutations + orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

function applyMove(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = m.cp[to]; cp[to] = c.cp[f]; co[to] = (c.co[f] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = m.ep[to]; ep[to] = c.ep[f]; eo[to] = (c.eo[f] + m.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
const SOLVED = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// 18 moves: face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVE_CUBIE = [];
for (let face = 0; face < 6; face++) {
  let c = SOLVED;
  for (let power = 0; power < 3; power++) { c = applyMove(c, BASIC[face]); MOVE_CUBIE.push(c); }
}
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
const PHASE2_FACE = PHASE2_MOVES.map((m) => (m / 3) | 0);
const PHASE1_ORDER = [], PHASE1_FACE = [];
for (const face of [0, 3, 1, 4, 2, 5]) for (const power of [0, 1, 2]) { PHASE1_ORDER.push(face * 3 + power); PHASE1_FACE.push(face); }

function cubieFromFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const c = CORNER_FACELET[i].map((k) => s[k]);
    const j = CORNER_COLOR.findIndex((col) => col.split('').sort().join('') === c.slice().sort().join(''));
    cp[i] = j; co[i] = c.indexOf(CORNER_COLOR[j][0]);
  }
  for (let i = 0; i < 12; i++) {
    const c = EDGE_FACELET[i].map((k) => s[k]);
    const j = EDGE_COLOR.findIndex((col) => col.split('').sort().join('') === c.slice().sort().join(''));
    ep[i] = j; eo[i] = c.indexOf(EDGE_COLOR[j][0]);
  }
  return { cp, co, ep, eo };
}
function invertCubie(c) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

// --- coordinates ---
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = Array.from({ length: 13 }, () => new Array(13).fill(0));
for (let n = 0; n <= 12; n++) { BINOM[n][0] = BINOM[n][n] = 1; for (let k = 1; k < n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k]; }

function permRank(p) {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank += smaller * FACT[p.length - 1 - i];
  }
  return rank;
}
function permUnrank(rank, n) {
  const avail = Array.from({ length: n }, (_, i) => i), p = [];
  for (let i = n - 1; i >= 0; i--) { const k = Math.floor(rank / FACT[i]); rank -= k * FACT[i]; p.push(avail.splice(k, 1)[0]); }
  return p;
}
const twistOf = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + eo[i]; return t; };
function sliceOf(ep) {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { rank += BINOM[i][k + 1]; k++; }
  return rank;
}
const SOLVED_SLICE = sliceOf(SOLVED.ep); // 494

// --- move tables ---
function buildMoveTables() {
  const twist = new Int32Array(2187 * 18), flip = new Int32Array(2048 * 18), slice = new Int32Array(495 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = new Array(8).fill(0); let x = t, sum = 0;
    for (let i = 6; i >= 0; i--) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVE_CUBIE[m], nco = new Array(8);
      for (let to = 0; to < 8; to++) nco[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      twist[t * 18 + m] = twistOf(nco);
    }
  }
  for (let t = 0; t < 2048; t++) {
    const eo = new Array(12).fill(0); let x = t, sum = 0;
    for (let i = 10; i >= 0; i--) { eo[i] = x % 2; sum += eo[i]; x = (x / 2) | 0; }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const mv = MOVE_CUBIE[m], neo = new Array(12);
      for (let to = 0; to < 12; to++) neo[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      flip[t * 18 + m] = flipOf(neo);
    }
  }
  for (let t = 0; t < 495; t++) {
    let rank = t; const pos = [];
    for (let k = 4; k >= 1; k--) { let p = k - 1; while (BINOM[p + 1][k] <= rank) p++; pos[k - 1] = p; rank -= BINOM[p][k]; }
    const ep = new Array(12); let s = 8, o = 0;
    for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? s++ : o++;
    for (let m = 0; m < 18; m++) {
      const mv = MOVE_CUBIE[m], nep = new Array(12);
      for (let to = 0; to < 12; to++) nep[to] = ep[mv.ep[to]];
      slice[t * 18 + m] = sliceOf(nep);
    }
  }
  const corner = new Int32Array(40320 * 10), edge = new Int32Array(40320 * 10), slicePerm = new Int32Array(24 * 10);
  const scratch = new Array(8);
  for (let t = 0; t < 40320; t++) {
    const p = permUnrank(t, 8);
    for (let i = 0; i < 10; i++) {
      const mv = MOVE_CUBIE[PHASE2_MOVES[i]];
      for (let to = 0; to < 8; to++) scratch[to] = p[mv.cp[to]];
      corner[t * 10 + i] = permRank(scratch);
      for (let to = 0; to < 8; to++) scratch[to] = mv.ep[to] < 8 ? p[mv.ep[to]] : mv.ep[to];
      edge[t * 10 + i] = permRank(scratch);
    }
  }
  for (let t = 0; t < 24; t++) {
    const p = permUnrank(t, 4), ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(p.map((v) => v + 8));
    for (let i = 0; i < 10; i++) {
      const mv = MOVE_CUBIE[PHASE2_MOVES[i]];
      slicePerm[t * 10 + i] = permRank(Array.from({ length: 4 }, (_, k) => ep[mv.ep[8 + k]] - 8));
    }
  }
  return { twist, flip, slice, corner, edge, slicePerm };
}

// --- pruning tables (BFS distances) ---
function buildPruning(sizeA, sizeB, moveA, moveB, stride, seedA, seedB) {
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const seed = seedA * sizeB + seedB;
  dist[seed] = 0; queue[tail++] = seed;
  while (head < tail) {
    const idx = queue[head++], a = (idx / sizeB) | 0, b = idx - a * sizeB, d = dist[idx] + 1;
    const aBase = a * stride, bBase = b * stride;
    for (let m = 0; m < stride; m++) {
      const nIdx = moveA[aBase + m] * sizeB + moveB[bBase + m];
      if (dist[nIdx] < 0) { dist[nIdx] = d; queue[tail++] = nIdx; }
    }
  }
  return dist;
}

const MT = buildMoveTables();
const PRUNE_TWIST_SLICE = buildPruning(2187, 495, MT.twist, MT.slice, 18, 0, SOLVED_SLICE);
const PRUNE_FLIP_SLICE = buildPruning(2048, 495, MT.flip, MT.slice, 18, 0, SOLVED_SLICE);
const PRUNE_TWIST_FLIP = buildPruning(2187, 2048, MT.twist, MT.flip, 18, 0, 0);
const PRUNE_CORNER_SP = buildPruning(40320, 24, MT.corner, MT.slicePerm, 10, 0, 0);
const PRUNE_EDGE_SP = buildPruning(40320, 24, MT.edge, MT.slicePerm, 10, 0, 0);

// --- axis views: rotate the facelet string so another axis becomes U/D ---
const FACE_DIR = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletGeometry() {
  const pos = [], normal = [];
  for (let face = 0; face < 6; face++) {
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      let p;
      if (face === 0) p = [c - 1, 1, r - 1];        // U, F at bottom
      else if (face === 3) p = [c - 1, -1, 1 - r];  // D, F at top
      else if (face === 2) p = [c - 1, 1 - r, 1];   // F
      else if (face === 5) p = [1 - c, 1 - r, -1];  // B
      else if (face === 1) p = [1, 1 - r, 1 - c];   // R
      else p = [-1, 1 - r, c - 1];                  // L
      pos.push(p); normal.push(FACE_DIR[face]);
    }
  }
  return { pos, normal };
}
const GEO = faceletGeometry();
const SLOT = new Map(GEO.pos.map((p, i) => [p.join(',') + '|' + GEO.normal[i].join(','), i]));
const ROTATIONS = [
  (v) => v,                              // U/D axis
  (v) => [-v[1], v[0], v[2]],            // R -> U
  (v) => [v[0], v[2], -v[1]],            // F -> U
];
function rotateFacelets(s, rot) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const p = rot(GEO.pos[i]), n = rot(GEO.normal[i]);
    const letterDir = rot(FACE_DIR[FACES.indexOf(s[i])]);
    out[SLOT.get(p.join(',') + '|' + n.join(','))] = FACES[FACE_DIR.findIndex((d) => d.join() === letterDir.join())];
  }
  return out.join('');
}
function backFaceMap(rot) {
  const back = new Array(6);
  for (let f = 0; f < 6; f++) {
    const d = rot(FACE_DIR[f]);
    back[FACE_DIR.findIndex((x) => x.join() === d.join())] = f;
  }
  return back;
}

// --- search ---
let best = 99, bestMoves = null, nodes = 0, nodeLimit = 0, abort = false;
let view = null, path1 = new Int8Array(20), path2 = new Int8Array(24), path2Len = 0;

function recordSolution(d1, d2) {
  let moves = Array.from(path1.slice(0, d1)).concat(Array.from(path2.slice(0, d2)));
  if (view.inverted) moves = moves.reverse().map((m) => ((m / 3) | 0) * 3 + (2 - (m % 3)));
  moves = moves.map((m) => view.backFace[(m / 3) | 0] * 3 + (m % 3));
  best = moves.length; bestMoves = moves;
  if (DEBUG) console.error(`  best=${best} nodes=${nodes}`);
}

function dfs2(depth, cp, ep, sp, prevFace, limit) {
  if (++nodes > nodeLimit) { abort = true; return false; }
  const h = Math.max(PRUNE_CORNER_SP[cp * 24 + sp], PRUNE_EDGE_SP[ep * 24 + sp]);
  if (h === 0) { path2Len = depth; return true; }
  if (depth + h > limit) return false;
  for (let i = 0; i < 10; i++) {
    const face = PHASE2_FACE[i];
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
    path2[depth] = PHASE2_MOVES[i];
    if (dfs2(depth + 1, MT.corner[cp * 10 + i], MT.edge[ep * 10 + i], MT.slicePerm[sp * 10 + i], face, limit)) return true;
    if (abort) return false;
  }
  return false;
}

function leaf(d1) {
  // Phase-2 coordinates of the cube after the phase-1 moves.
  let c = view.cubie;
  for (let i = 0; i < d1; i++) c = applyMove(c, MOVE_CUBIE[path1[i]]);
  const cp = permRank(c.cp), ep = permRank(c.ep.slice(0, 8)), sp = permRank(c.ep.slice(8).map((v) => v - 8));
  const lb2 = Math.max(PRUNE_CORNER_SP[cp * 24 + sp], PRUNE_EDGE_SP[ep * 24 + sp]);
  if (d1 + lb2 >= best) return;
  // One DFS at the tight limit best-d1-1: any solution it finds improves best.
  if (dfs2(0, cp, ep, sp, -1, best - d1 - 1)) recordSolution(d1, path2Len);
}

function dfs1(depth, twist, flip, slice, prevFace, target) {
  if (++nodes > nodeLimit) { abort = true; return; }
  if (depth === target) {
    if (twist === 0 && flip === 0 && slice === SOLVED_SLICE) leaf(depth);
    return;
  }
  const h = Math.max(PRUNE_TWIST_SLICE[twist * 495 + slice], PRUNE_FLIP_SLICE[flip * 495 + slice], PRUNE_TWIST_FLIP[twist * 2048 + flip]);
  if (h === 0 || depth + h > target) return;
  for (let k = 0; k < 18; k++) {
    const m = PHASE1_ORDER[k], face = PHASE1_FACE[k];
    if (face === prevFace) continue;
    if (prevFace >= 0 && face % 3 === prevFace % 3 && face < prevFace) continue;
    path1[depth] = m;
    dfs1(depth + 1, MT.twist[twist * 18 + m], MT.flip[flip * 18 + m], MT.slice[slice * 18 + m], face, target);
    if (abort || best <= 14) return;
  }
}

function solveCube(facelets, budget) {
  const views = [];
  for (const rot of ROTATIONS) {
    const cubie = cubieFromFacelets(rotateFacelets(facelets, rot));
    for (const inverted of [false, true]) {
      const c = inverted ? invertCubie(cubie) : cubie;
      const twist = twistOf(c.co), flip = flipOf(c.eo), slice = sliceOf(c.ep);
      const lb1 = Math.max(PRUNE_TWIST_SLICE[twist * 495 + slice], PRUNE_FLIP_SLICE[flip * 495 + slice], PRUNE_TWIST_FLIP[twist * 2048 + flip]);
      views.push({ cubie: c, twist, flip, slice, lb1, inverted, backFace: backFaceMap(rot) });
    }
  }
  best = 22; bestMoves = null; nodes = 0;
  const totalLimit = budget;
  for (let d1 = 0; d1 <= MAX_PHASE1_DEPTH && best > 14 && nodes < totalLimit; d1++) {
    for (const v of views) {
      if (best <= 14 || nodes >= totalLimit) break;
      if (d1 < v.lb1 || d1 >= best) continue;
      view = v; abort = false;
      nodeLimit = Math.min(totalLimit, nodes + SLICE[d1]);
      const before = nodes;
      dfs1(0, v.twist, v.flip, v.slice, -1, d1);
      if (DEBUG) console.error(`d1=${d1} view inv=${v.inverted} nodes+=${nodes - before} best=${best} abort=${abort}`);
    }
  }
  if (bestMoves === null) {
    // No sub-22 solution found within budget: rerun accepting any length so
    // the cube is always answered. (Not expected for 16-18 move scrambles.)
    best = 99; nodes = 0;
    for (let d1 = 0; d1 <= MAX_PHASE1_DEPTH && bestMoves === null; d1++) {
      for (const v of views) {
        if (bestMoves !== null) break;
        if (d1 < v.lb1) continue;
        view = v; abort = false; nodeLimit = nodes + SLICE[d1] * 4;
        dfs1(0, v.twist, v.flip, v.slice, -1, d1);
      }
    }
  }
  return bestMoves;
}

const MOVE_NAME = [];
for (let face = 0; face < 6; face++) for (const suffix of ['', '2', "'"]) MOVE_NAME.push(FACES[face] + suffix);

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(inputDir).sort();
let pool = NODE_BUDGET_PER_CUBE * ids.length;
ids.forEach((id, idx) => {
  const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
  // Unused node budget rolls forward to later cubes; keep a floor for each.
  const reserve = NODE_BUDGET_PER_CUBE / 2 * (ids.length - idx - 1);
  const budget = Math.max(NODE_BUDGET_PER_CUBE / 2, pool - reserve);
  const moves = solveCube(facelets, budget);
  pool -= nodes;
  if (DEBUG) console.error(`${id}: len=${moves?.length} nodes=${nodes} pool=${pool}`);
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), (moves ?? []).map((m) => MOVE_NAME[m]).join(' ') + '\n');
});
