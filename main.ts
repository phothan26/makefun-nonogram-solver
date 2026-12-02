// LATTICE — a probing nonogram solver.
//
// Entry for make.fun competition nonogram-solver-01-run-20261202
// ("Build the best nonogram solver, 2 December 2026", $150 prize).
//
// How it works, in brief:
//   1. Exact line solving. Every row and column is solved exactly with a
//      two-pass dynamic program (forward and backward feasibility over
//      block placements), so any cell forced by a single line is settled.
//   2. Propagation. Solved lines mark their crossing lines dirty; the
//      queue runs to a fixed point, so the whole grid is line-consistent.
//   3. Probing. When propagation stalls, every unknown cell is tried both
//      ways on a copy: a trial that contradicts forces the other value,
//      and cells both trials agree on are forced too.
//   4. Search. If probing still leaves the puzzle stuck, depth-first
//      search branches on the first unknown cell of the line with the
//      fewest unknowns, trying first the value whose trial settles more.
//
// Everything is deterministic: the search is budgeted by a fixed count of
// line solves, never by the wall clock, and no randomness is used
// anywhere. The program always writes a format-correct solution.txt for
// every puzzle, even one it could not finish (unknown cells as '.').
//
// Usage: node main.ts, with MAKEFUN_INPUT_DIR (default /input) holding
// one directory per instance (i001..i010) with a puzzle.txt each, and
// MAKEFUN_OUTPUT_DIR (default /output) receiving <id>/solution.txt.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Exact line solver
//
// For one line of length n and its clue (block lengths), work out which
// cells are forced. A placement lays the blocks onto the line so that each
// block sits on cells that are not known-empty, blocks are separated by at
// least one empty cell, and every already-filled cell is covered by some
// block. Two dynamic programs walk the line from the left (pref) and from
// the right (suff); a cell is forced filled when no feasible placement
// leaves it empty, and forced empty when no feasible placement covers it.
//
// pref[i][j]: the first j blocks can be placed inside cells [0, i), with
//   cell i-1 not covered by a block, and every filled cell in [0, i)
//   covered. suff[i][j]: blocks j..k-1 can be placed inside cells [i, n),
//   with cell i not covered by a block, and every filled cell in [i, n)
//   covered. Both tables live in flat scratch arrays reused across calls.
// ---------------------------------------------------------------------------

const MAXN = 70; // longest side of any puzzle in this competition
const STRIDE = 71; // (max blocks + 1); a block count never exceeds the length
const pref = new Uint8Array((MAXN + 1) * STRIDE);
const suff = new Uint8Array((MAXN + 1) * STRIDE);
const emptyPref = new Int32Array(MAXN + 1);
const fillDiff = new Int32Array(MAXN + 1);
const fillable = new Uint8Array(MAXN);
const emptyable = new Uint8Array(MAXN);
const outBuf = new Int8Array(MAXN);

// Solve one line. cells: array-like of UNKNOWN/FILLED/EMPTY, length n.
// clue: array of block lengths (empty array means the line must be empty).
// out: Int8Array(n) — 0 for no new information, FILLED/EMPTY to force an
// unknown cell. Returns false when no placement fits the clue at all.
function solveLine(cells, n, clue, out) {
  const k = clue.length;
  const S = STRIDE;
  // Prefix sums of known-empty cells, so a block's fit is an O(1) check.
  emptyPref[0] = 0;
  for (let i = 0; i < n; i++) emptyPref[i + 1] = emptyPref[i] + (cells[i] === EMPTY ? 1 : 0);
  for (let j = 0; j <= k; j++) pref[j] = 0;
  pref[0] = 1;
  for (let i = 1; i <= n; i++) {
    pref[i * S] = cells[i - 1] !== FILLED && pref[(i - 1) * S] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (cells[i - 1] !== FILLED && pref[(i - 1) * S + j]) {
        v = 1; // cell i-1 stays empty, blocks 0..j-1 already placed
      } else {
        const len = clue[j - 1];
        if (i >= len && emptyPref[i] - emptyPref[i - len] === 0) {
          if (i - len === 0) {
            v = j - 1 === 0 ? 1 : 0; // first block starts at the very left
          } else if (cells[i - len - 1] !== FILLED && pref[(i - len - 1) * S + (j - 1)]) {
            v = 1; // block j-1 ends at i-1, separator cell i-len-1 is empty
          }
        }
      }
      pref[i * S + j] = v;
    }
  }
  if (!pref[n * S + k]) return false;

  for (let j = 0; j <= k; j++) suff[n * S + j] = 0;
  suff[n * S + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    suff[i * S + k] = cells[i] !== FILLED && suff[(i + 1) * S + k] ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      let v = 0;
      if (cells[i] !== FILLED && suff[(i + 1) * S + j]) {
        v = 1; // cell i stays empty, blocks j.. placed further right
      } else {
        const len = clue[j];
        if (i + len <= n && emptyPref[i + len] - emptyPref[i] === 0) {
          if (i + len === n) {
            v = j + 1 === k ? 1 : 0; // last block ends at the very right
          } else if (cells[i + len] !== FILLED && suff[(i + len + 1) * S + (j + 1)]) {
            v = 1; // block j starts at i, separator cell i+len is empty
          }
        }
      }
      suff[i * S + j] = v;
    }
  }

  // A cell can be filled when some block can cover it in a feasible
  // placement. Mark covered ranges with a difference array. For block j
  // starting at s, the first j blocks must fit in [0, s) leaving cell
  // s-1 empty (the separator): that is pref[s-1][j] with cells[s-1]
  // not filled — pref[s][j] alone is not enough, because the j-th block
  // itself could end at s-1 and cover the separator.
  for (let i = 0; i <= n; i++) fillDiff[i] = 0;
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= n; s++) {
      if (s === 0) {
        if (j !== 0) continue;
      } else if (cells[s - 1] === FILLED || !pref[(s - 1) * S + j]) {
        continue;
      }
      if (emptyPref[s + len] - emptyPref[s] !== 0) continue; // block hits a known-empty cell
      const e = s + len;
      if (e === n) {
        if (j + 1 !== k) continue;
      } else if (cells[e] === FILLED || !suff[(e + 1) * S + (j + 1)]) {
        continue; // separator after the block is filled, or the rest fails
      }
      fillDiff[s]++;
      fillDiff[e]--;
    }
  }
  let run = 0;
  for (let p = 0; p < n; p++) {
    run += fillDiff[p];
    fillable[p] = run > 0 ? 1 : 0;
  }

  // A cell can be empty when some split of the blocks leaves it uncovered.
  for (let p = 0; p < n; p++) {
    let e = 0;
    if (cells[p] !== FILLED) {
      for (let j = 0; j <= k; j++) {
        if (pref[p * S + j] && suff[(p + 1) * S + j]) { e = 1; break; }
      }
    }
    emptyable[p] = e;
  }

  for (let p = 0; p < n; p++) {
    if (cells[p] === UNKNOWN) {
      if (!emptyable[p]) out[p] = FILLED;
      else if (!fillable[p]) out[p] = EMPTY;
      else out[p] = 0;
    } else {
      out[p] = 0;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Propagation
//
// A queue of dirty lines (rows 0..h-1, columns h..h+w-1). Solving a line
// that settles cells marks the crossing lines dirty. The queue always
// drains empty before propagate() returns, so callers can seed it and
// trust the grid is at a fixed point afterwards. Work is counted in line
// solves against work.limit; hitting the limit sets work.exhausted and
// stops the search cleanly and deterministically.
// ---------------------------------------------------------------------------

const Q = new Int32Array(1024);
const inQ = new Uint8Array(1024);
let qh = 0;
let qt = 0;
const colBuf = new Uint8Array(MAXN);
let propUnknowns = 0; // unknown cells left in the grid propagate() just ran

function qpush(id) {
  if (!inQ[id]) {
    inQ[id] = 1;
    Q[qt++] = id;
  }
}

function qclear() {
  qh = 0;
  qt = 0;
  inQ.fill(0);
}

function seedAll(pz) {
  qclear();
  for (let y = 0; y < pz.h; y++) qpush(y);
  for (let x = 0; x < pz.w; x++) qpush(pz.h + x);
}

function seedCell(pz, r, c) {
  qclear();
  qpush(r);
  qpush(pz.h + c);
}

// Solve dirty lines until the queue is empty. unknownBefore is the
// grid's unknown-cell count on entry; it is updated as cells are set, so
// no rescan is needed. Returns 'solved' when no unknown cell is left,
// 'stuck' when the grid is consistent but unfinished, 'contradiction'
// when some line has no feasible placement, and 'budget' when the work
// limit ran out. propUnknowns holds the unknown count afterwards, but
// only when the status is 'solved' or 'stuck'.
function propagate(grid, pz, work, unknownBefore) {
  const { w, h } = pz;
  let u = unknownBefore;
  while (qh < qt) {
    const id = Q[qh++];
    inQ[id] = 0;
    if (work.count >= work.limit) {
      work.exhausted = true;
      qclear();
      return 'budget';
    }
    if (id < h) {
      const y = id;
      if (!solveLine(grid.subarray(y * w, y * w + w), w, pz.rowClues[y], outBuf)) {
        qclear();
        return 'contradiction';
      }
      work.count++;
      for (let x = 0; x < w; x++) {
        const v = outBuf[x];
        if (v !== 0) {
          grid[y * w + x] = v;
          u--;
          qpush(h + x);
        }
      }
    } else {
      const x = id - h;
      for (let y = 0; y < h; y++) colBuf[y] = grid[y * w + x];
      if (!solveLine(colBuf, h, pz.colClues[x], outBuf)) {
        qclear();
        return 'contradiction';
      }
      work.count++;
      for (let y = 0; y < h; y++) {
        const v = outBuf[y];
        if (v !== 0) {
          grid[y * w + x] = v;
          u--;
          qpush(y);
        }
      }
    }
  }
  propUnknowns = u;
  return u === 0 ? 'solved' : 'stuck';
}

// ---------------------------------------------------------------------------
// One-cell trial
//
// Set one unknown cell to a value on a copy of the grid and propagate.
// Only the cell's row and column need seeding: the base grid is already at
// a fixed point. Returns { status, grid, settled }: settled counts the
// cells the trial settled beyond the guessed cell itself.
// ---------------------------------------------------------------------------

function trial(grid, pz, work, idx, value, unknownBefore) {
  const t = grid.slice();
  t[idx] = value;
  const r = (idx / pz.w) | 0;
  const c = idx % pz.w;
  seedCell(pz, r, c);
  const st = propagate(t, pz, work, unknownBefore - 1);
  let settled = 0;
  let unknowns = -1;
  if (st === 'solved') {
    settled = unknownBefore - 1;
    unknowns = 0;
  } else if (st === 'stuck') {
    settled = unknownBefore - 1 - propUnknowns;
    unknowns = propUnknowns;
  }
  return { status: st, grid: t, settled, unknowns };
}

// ---------------------------------------------------------------------------
// Probing
//
// The grid is at a fixed point. Sweep the unknown cells in row-major
// order; for each, try it filled and empty on copies. A trial that
// contradicts forces the other value in the real grid; cells both trials
// agree on are forced too; a trial that solves outright ends the puzzle.
// Repeat whole passes until a pass moves nothing. Bounded by probeLimit,
// an absolute work count, so probing can never eat the search budget.
// ---------------------------------------------------------------------------

function probe(grid, pz, work, probeLimit) {
  const { w, h } = pz;
  const n = w * h;
  let unknowns = propUnknowns;
  for (let pass = 0; pass < 40; pass++) {
    let moved = false;
    for (let idx = 0; idx < n; idx++) {
      if (grid[idx] !== UNKNOWN) continue;
      if (work.count >= probeLimit) {
        propUnknowns = unknowns;
        return 'budget';
      }
      const r = (idx / w) | 0;
      const c = idx % w;
      const before = unknowns;
      const tF = trial(grid, pz, work, idx, FILLED, before);
      if (tF.status === 'budget') return 'budget';
      if (tF.status === 'solved') {
        grid.set(tF.grid);
        propUnknowns = 0;
        return 'solved';
      }
      const tE = trial(grid, pz, work, idx, EMPTY, before);
      if (tE.status === 'budget') return 'budget';
      if (tE.status === 'solved') {
        grid.set(tE.grid);
        propUnknowns = 0;
        return 'solved';
      }
      if (tF.status === 'contradiction' && tE.status === 'contradiction') return 'contradiction';
      if (tF.status === 'contradiction' || tE.status === 'contradiction') {
        grid[idx] = tF.status === 'contradiction' ? EMPTY : FILLED;
        unknowns--;
        moved = true;
        seedCell(pz, r, c);
        const st = propagate(grid, pz, work, unknowns);
        if (st === 'solved') return 'solved';
        if (st !== 'stuck') return st;
        unknowns = propUnknowns;
        continue;
      }
      // Both trials agree on some other cells: force them all.
      let setCount = 0;
      for (let i = 0; i < n; i++) {
        if (grid[i] === UNKNOWN && tF.grid[i] !== UNKNOWN && tF.grid[i] === tE.grid[i]) {
          grid[i] = tF.grid[i];
          setCount++;
        }
      }
      if (setCount > 0) {
        unknowns -= setCount;
        moved = true;
        seedAll(pz);
        const st = propagate(grid, pz, work, unknowns);
        if (st === 'solved') return 'solved';
        if (st !== 'stuck') return st;
        unknowns = propUnknowns;
      }
    }
    if (!moved) break;
    if (unknowns === 0) {
      propUnknowns = 0;
      return 'solved';
    }
  }
  propUnknowns = unknowns;
  return 'stuck';
}

// ---------------------------------------------------------------------------
// Search
//
// Depth-first search over single-cell guesses. The branch cell is the
// first unknown cell of the line (row before column on a tie) with the
// fewest unknowns — a fixed, deterministic rule. The value order comes
// from the two single-cell trials: the value that settles more cells
// goes first, filled first on a tie. Probing runs only at depth 0 and 1.
// Returns the solved grid, or null when the subtree is exhausted, the
// puzzle contradicts, or the work budget ran out (work.exhausted).
// ---------------------------------------------------------------------------

function pickBranch(grid, pz) {
  const { w, h } = pz;
  let bestCount = Infinity;
  let bestIsRow = true;
  let bestLine = -1;
  for (let y = 0; y < h; y++) {
    let u = 0;
    for (let x = 0; x < w; x++) if (grid[y * w + x] === UNKNOWN) u++;
    if (u > 0 && u < bestCount) {
      bestCount = u;
      bestIsRow = true;
      bestLine = y;
    }
  }
  for (let x = 0; x < w; x++) {
    let u = 0;
    for (let y = 0; y < h; y++) if (grid[y * w + x] === UNKNOWN) u++;
    if (u > 0 && u < bestCount) {
      bestCount = u;
      bestIsRow = false;
      bestLine = x;
    }
  }
  if (bestLine < 0) return -1;
  if (bestIsRow) {
    for (let x = 0; x < w; x++) {
      if (grid[bestLine * w + x] === UNKNOWN) return bestLine * w + x;
    }
  } else {
    for (let y = 0; y < h; y++) {
      if (grid[y * w + bestLine] === UNKNOWN) return y * w + bestLine;
    }
  }
  return -1;
}

function search(grid, pz, work, depth, unknownBefore) {
  // The queue was seeded by the caller before this call.
  let st = propagate(grid, pz, work, unknownBefore);
  if (st === 'solved') return grid;
  if (st !== 'stuck') return null;
  let unknowns = propUnknowns;
  let probed = false;
  for (;;) {
    if (depth <= 1 && !probed && !pz.probeDead) {
      probed = true;
      const remaining = work.limit - work.count;
      const probeLimit = work.count + ((remaining * (depth === 0 ? 2 : 1)) / 5 | 0);
      const beforeProbe = unknowns;
      const ps = probe(grid, pz, work, probeLimit);
      if (ps === 'solved') return grid;
      // A probe that hits its soft work cap ('budget' without the global
      // limit being exhausted) only ends probing; the search below still
      // runs. Only a contradiction or the exhausted global budget ends
      // this node.
      if (ps === 'contradiction' || work.exhausted) return null;
      unknowns = propUnknowns;
      // Probing either cracks a puzzle wide open (hundreds of cells) or
      // settles almost nothing. Once a root probe shows it is the
      // latter, probing is switched off for this puzzle so the search
      // keeps its budget instead of burning it on useless probe passes.
      if (depth === 0 && beforeProbe - unknowns < 10) pz.probeDead = true;
    }
    const cell = pickBranch(grid, pz);
    if (cell < 0) return grid;
    const r = (cell / pz.w) | 0;
    const c = cell % pz.w;
    const tF = trial(grid, pz, work, cell, FILLED, unknowns);
    if (tF.status === 'budget') return null;
    if (tF.status === 'solved') return tF.grid;
    const tE = trial(grid, pz, work, cell, EMPTY, unknowns);
    if (tE.status === 'budget') return null;
    if (tE.status === 'solved') return tE.grid;
    if (tF.status === 'contradiction' && tE.status === 'contradiction') return null;
    if (tF.status === 'contradiction' || tE.status === 'contradiction') {
      // One value is impossible: force the other and keep going here.
      grid[cell] = tF.status === 'contradiction' ? EMPTY : FILLED;
      unknowns--;
      seedCell(pz, r, c);
      st = propagate(grid, pz, work, unknowns);
      if (st === 'solved') return grid;
      if (st !== 'stuck') return null;
      unknowns = propUnknowns;
      continue;
    }
    const first = tF.settled >= tE.settled ? tF : tE;
    const second = first === tF ? tE : tF;
    const res = search(first.grid, pz, work, depth + 1, first.unknowns);
    if (res) return res;
    if (work.exhausted) return null;
    const res2 = search(second.grid, pz, work, depth + 1, second.unknowns);
    if (res2) return res2;
    if (work.exhausted) return null;
    return null;
  }
}

// ---------------------------------------------------------------------------
// One puzzle, end to end
// ---------------------------------------------------------------------------

function solvePuzzle(pz, budget) {
  const work = { count: 0, limit: budget, exhausted: false };
  const grid = new Uint8Array(pz.w * pz.h);
  pz.probeDead = false;
  seedAll(pz);
  const solved = search(grid, pz, work, 0, pz.w * pz.h);
  return { grid: solved || grid, solved: !!solved, work: work.count, exhausted: work.exhausted };
}

// ---------------------------------------------------------------------------
// Input / output
// ---------------------------------------------------------------------------

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { w: width, h: height, rowClues: rows, colClues: cols };
}

function gridText(grid, w, h) {
  const out = [];
  for (let y = 0; y < h; y++) {
    let line = '';
    for (let x = 0; x < w; x++) line += grid[y * w + x] === FILLED ? '#' : '.';
    out.push(line);
  }
  return out.join('\n') + '\n';
}

// Work budget, counted in line solves and shared across the set by puzzle
// size: bigger puzzles get a bigger share, capped so no single puzzle can
// eat the wall. The total is a plain count in the code, calibrated offline
// on the practice set and on freshly drawn test sets so the whole set
// finishes well inside the 60-second wall.
const TOTAL_WORK = 3000000;
const MAX_PER_PUZZLE = 200000;

function main() {
  const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(inputDir).sort();
  const puzzles = [];
  let totalCells = 0;
  for (const id of ids) {
    const pz = parsePuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
    puzzles.push({ id, pz });
    totalCells += pz.w * pz.h;
  }
  let totalWork = 0;
  let solvedCount = 0;
  for (const { id, pz } of puzzles) {
    const share = (TOTAL_WORK * pz.w * pz.h) / totalCells;
    const budget = Math.min(MAX_PER_PUZZLE, Math.max(50000, Math.floor(share)));
    const res = solvePuzzle(pz, budget);
    totalWork += res.work;
    if (res.solved) solvedCount++;
    const left = res.solved ? 0 : (() => {
      let u = 0;
      for (let i = 0; i < res.grid.length; i++) if (res.grid[i] === UNKNOWN) u++;
      return u;
    })();
    process.stderr.write(
      `LATTICE ${id} ${pz.w}x${pz.h} ${res.solved ? 'solved' : 'UNSOLVED'} ` +
      `work=${res.work} unknown_left=${left}${res.exhausted ? ' budget_exhausted' : ''}\n`,
    );
    mkdirSync(join(outputDir, id), { recursive: true });
    writeFileSync(join(outputDir, id, 'solution.txt'), gridText(res.grid, pz.w, pz.h));
  }
  process.stderr.write(`LATTICE total solved=${solvedCount}/${puzzles.length} work=${totalWork}\n`);
}

main();
