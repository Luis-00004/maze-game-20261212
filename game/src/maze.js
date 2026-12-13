// Neon Circuit — pure maze generation. No DOM, importable from Node for tests.
// A maze is a grid of cells joined by passages (copper traces). Some passages
// carry a polarity gate: only a pulse whose polarity matches may cross.
// Flipping polarity is free, so a maze that is connected ignoring gates is
// always completable — generation guarantees that connectivity and the
// exported verifier proves it.

function hashSeed(seed, level) {
  let h = (seed >>> 0) ^ Math.imul(level >>> 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function mulberry32(state) {
  let a = state >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const key = (x, y) => `${x},${y}`;
const edgeKey = (ax, ay, bx, by) =>
  ax < bx || (ax === bx && ay < by) ? `${ax},${ay}|${bx},${by}` : `${bx},${by}|${ax},${ay}`;

// Fisher–Yates with the seeded RNG. (Never sort(() => rng() - 0.5): the
// result depends on the engine's sort internals, so the same seed would
// build different mazes in Node and in Chrome.)
function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function buildAdjacency(maze) {
  const adj = new Map();
  const add = (x, y, nx, ny) => {
    const k = key(x, y);
    if (!adj.has(k)) adj.set(k, []);
    adj.get(k).push({ x: nx, y: ny });
  };
  for (const [ax, ay, bx, by] of maze.passages) {
    add(ax, ay, bx, by);
    add(bx, by, ax, ay);
  }
  return adj;
}

// Breadth-first distances + parents from a start cell, ignoring gates.
function bfs(maze, sx, sy) {
  const adj = buildAdjacency(maze);
  const dist = new Map([[key(sx, sy), 0]]);
  const parent = new Map();
  const queue = [{ x: sx, y: sy }];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const d = dist.get(key(cur.x, cur.y));
    for (const nb of adj.get(key(cur.x, cur.y)) || []) {
      const nk = key(nb.x, nb.y);
      if (!dist.has(nk)) {
        dist.set(nk, d + 1);
        parent.set(nk, cur);
        queue.push(nb);
      }
    }
  }
  return { dist, parent };
}

function pathBetween(maze, sx, sy, tx, ty) {
  const { dist, parent } = bfs(maze, sx, sy);
  if (!dist.has(key(tx, ty))) return null;
  const path = [{ x: tx, y: ty }];
  let cur = { x: tx, y: ty };
  while (!(cur.x === sx && cur.y === sy)) {
    cur = parent.get(key(cur.x, cur.y));
    path.push({ x: cur.x, y: cur.y });
  }
  return path.reverse();
}

function levelSize(level) {
  const step = Math.min(Math.max(level - 1, 0), 5);
  return { cols: 13 + step * 2, rows: 9 + step };
}

function generateMaze(seed = 7, level = 1) {
  const rng = mulberry32(hashSeed(seed, level));
  const { cols, rows } = levelSize(level);
  const start = { x: 0, y: rows - 1 };
  const exit = { x: cols - 1, y: 0 };

  // --- Recursive backtracker: a perfect maze (spanning tree) ---
  const visited = new Set([key(start.x, start.y)]);
  const passageSet = new Set();
  const passages = [];
  const carve = (ax, ay, bx, by) => {
    const ek = edgeKey(ax, ay, bx, by);
    if (!passageSet.has(ek)) {
      passageSet.add(ek);
      passages.push(ax < bx || (ax === bx && ay < by) ? [ax, ay, bx, by] : [bx, by, ax, ay]);
    }
  };
  const stack = [{ ...start }];
  while (stack.length) {
    const cur = stack[stack.length - 1];
    const options = [];
    for (const [dx, dy] of DIRS) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !visited.has(key(nx, ny))) {
        options.push({ x: nx, y: ny });
      }
    }
    if (!options.length) {
      stack.pop();
      continue;
    }
    shuffle(options, rng);
    const next = options[0];
    carve(cur.x, cur.y, next.x, next.y);
    visited.add(key(next.x, next.y));
    stack.push(next);
  }

  // --- Braid: knock out a few extra walls to create loops / shortcuts ---
  const loopTarget = Math.round(cols * rows * 0.055);
  let loops = 0;
  for (let tries = 0; tries < cols * rows * 4 && loops < loopTarget; tries++) {
    const x = Math.floor(rng() * cols);
    const y = Math.floor(rng() * rows);
    const [dx, dy] = DIRS[Math.floor(rng() * DIRS.length)];
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    if (passageSet.has(edgeKey(x, y, nx, ny))) continue;
    carve(x, y, nx, ny);
    loops++;
  }

  const maze = { seed, level, cols, rows, start, exit, passages, gates: [], charges: [], sparks: [] };
  const adj = buildAdjacency(maze);
  const degree = (x, y) => (adj.get(key(x, y)) || []).length;
  const { dist } = bfs(maze, start.x, start.y);

  // --- Charge cells: three capacitor cells in far-flung dead ends ---
  const deadEnds = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if ((x === start.x && y === start.y) || (x === exit.x && y === exit.y)) continue;
      if (degree(x, y) === 1) deadEnds.push({ x, y, d: dist.get(key(x, y)) || 0 });
    }
  }
  deadEnds.sort((a, b) => b.d - a.d);
  const charges = [];
  for (const cand of deadEnds) {
    if (charges.length >= 3) break;
    // Keep the three cells spread across the board, not clustered.
    if (charges.some((c) => Math.abs(c.x - cand.x) + Math.abs(c.y - cand.y) < Math.max(4, cols / 3))) continue;
    charges.push({ x: cand.x, y: cand.y });
  }
  // Fallback (tiny/odd mazes): farthest reachable cells of any degree.
  if (charges.length < 3) {
    const all = [...dist.entries()]
      .map(([k, d]) => {
        const [x, y] = k.split(',').map(Number);
        return { x, y, d };
      })
      .filter((c) => !(c.x === start.x && c.y === start.y) && !(c.x === exit.x && c.y === exit.y))
      .sort((a, b) => b.d - a.d);
    for (const cand of all) {
      if (charges.length >= 3) break;
      if (!charges.some((c) => c.x === cand.x && c.y === cand.y)) charges.push({ x: cand.x, y: cand.y });
    }
  }
  maze.charges = charges;

  // --- Polarity gates ---
  // Signature mechanic: gates sit ON the solution route with alternating
  // polarity, so a clean run must plan its flips; extra gates guard the
  // charge-cell detours. Because flipping is always available, no gate can
  // make the maze unsolvable.
  const solution = pathBetween(maze, start.x, start.y, exit.x, exit.y) || [];
  const gateEdges = new Map(); // edgeKey -> polarity
  const gateCount = Math.min(6 + level * 2, 16);
  let polarity = rng() < 0.5 ? 'cyan' : 'magenta';
  const flip = (p) => (p === 'cyan' ? 'magenta' : 'cyan');

  // On-route gates, spaced along the solution, alternating polarity.
  const onRoute = Math.max(3, Math.round(gateCount * 0.6));
  for (let i = 0; i < onRoute && solution.length > 4; i++) {
    const idx = Math.floor(((i + 1) / (onRoute + 1)) * (solution.length - 1));
    const a = solution[idx];
    const b = solution[idx + 1];
    if (!a || !b) continue;
    const ek = edgeKey(a.x, a.y, b.x, b.y);
    if (gateEdges.has(ek)) continue;
    gateEdges.set(ek, polarity);
    polarity = flip(polarity);
  }
  // Off-route gates near charge cells + random corridors.
  const guardCandidates = [];
  for (const c of charges) {
    for (const nb of adj.get(key(c.x, c.y)) || []) guardCandidates.push([c.x, c.y, nb.x, nb.y]);
  }
  const shuffled = shuffle([...passages], rng);
  for (const cand of [...guardCandidates, ...shuffled]) {
    if (gateEdges.size >= gateCount) break;
    const ek = edgeKey(cand[0], cand[1], cand[2], cand[3]);
    if (gateEdges.has(ek)) continue;
    // Never gate the very first step out of the start pad.
    if ((cand[0] === start.x && cand[1] === start.y) || (cand[2] === start.x && cand[3] === start.y)) continue;
    gateEdges.set(ek, rng() < 0.5 ? 'cyan' : 'magenta');
  }
  maze.gates = [...gateEdges.entries()].map(([ek, pol]) => {
    const [a, b] = ek.split('|').map((s) => s.split(',').map(Number));
    return { ax: a[0], ay: a[1], bx: b[0], by: b[1], polarity: pol };
  });

  // --- Short-circuit sparks: patrols between two junctions (level 2+) ---
  const sparkCount = level < 2 ? 0 : Math.min(1 + Math.floor((level - 2) / 1), 4);
  const junctions = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (degree(x, y) >= 3 && (dist.get(key(x, y)) || 0) > 6) junctions.push({ x, y });
    }
  }
  shuffle(junctions, rng);
  for (let i = 0; i < sparkCount && junctions.length >= 2; i++) {
    const a = junctions[i * 2 % junctions.length];
    // Partner junction a short patrol away (4–9 steps), so the spark sweeps
    // a readable stretch of corridor instead of wandering the whole board.
    let partner = null;
    for (const cand of junctions) {
      if (cand === a) continue;
      const p = pathBetween(maze, a.x, a.y, cand.x, cand.y);
      if (p && p.length >= 5 && p.length <= 10) {
        partner = cand;
        break;
      }
    }
    if (!partner) continue;
    const route = pathBetween(maze, a.x, a.y, partner.x, partner.y);
    maze.sparks.push({
      route,
      speed: 0.55 + level * 0.06 + rng() * 0.15, // cells per second
      phase: rng(),
    });
  }

  // Par time: solution length + charge detours, at a brisk routing pace.
  let detour = 0;
  for (const c of charges) detour += (dist.get(key(c.x, c.y)) || 0) * 0.18;
  maze.solutionLength = Math.max(0, solution.length - 1);
  maze.parTime = Math.round(18 + maze.solutionLength * 0.75 + detour);
  return maze;
}

// Independent verification used by tests (and safe to call in-game).
function verifyMaze(maze) {
  const { dist } = bfs(maze, maze.start.x, maze.start.y);
  const exitReachable = dist.has(key(maze.exit.x, maze.exit.y));
  const chargesReachable = maze.charges.every((c) => dist.has(key(c.x, c.y)));
  const passageKeys = new Set(maze.passages.map(([ax, ay, bx, by]) => edgeKey(ax, ay, bx, by)));
  const gatesOnCorridors = maze.gates.every((g) => passageKeys.has(edgeKey(g.ax, g.ay, g.bx, g.by)));
  const allCellsReachable = dist.size === maze.cols * maze.rows;
  return {
    exitReachable,
    chargesReachable,
    gatesOnCorridors,
    allCellsReachable,
    chargeCount: maze.charges.length,
    gateCount: maze.gates.length,
    ok: exitReachable && chargesReachable && gatesOnCorridors && allCellsReachable && maze.charges.length === 3,
  };
}

// Classic-script friendly exports: browser globals above, CommonJS in Node
// (so the solvability test can require this exact file), no build step.
const NeonMaze = { hashSeed, mulberry32, key, edgeKey, buildAdjacency, bfs, pathBetween, levelSize, generateMaze, verifyMaze };
if (typeof module !== 'undefined' && module.exports) module.exports = NeonMaze;
if (typeof window !== 'undefined') window.NeonMaze = NeonMaze;
