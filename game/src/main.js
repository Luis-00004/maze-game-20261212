// Neon Circuit — a polarity-routing maze game on a glowing PCB.
// You are a pulse of current. Flip polarity to pass cyan/magenta diode
// gates, collect three capacitor charge cells to power the exit core,
// and route yourself out before the clock embarrasses you.
// Maze generation lives in maze.js, loaded before this file as a classic
// script (so the game also runs straight from file://, no server needed).
// Its top-level names — generateMaze, pathBetween, buildAdjacency, key,
// edgeKey — are therefore already in scope here.

const W = 1280;
const H = 720;
const BOARD = { x: 34, y: 92, w: 862, h: 594 };
const SIDE = { x: 922, y: 92, w: 324, h: 594 };

const COL = {
  bg: '#050e1c',
  panel: '#0a1a2e',
  panelEdge: '#1d4568',
  ink: '#eaf6ff',
  muted: '#8fb3c7',
  faint: '#5d7f96',
  cyan: '#22e6ff',
  magenta: '#ff3fd4',
  gold: '#ffc94d',
  green: '#53ff9a',
  orange: '#ff8a3d',
  red: '#ff5470',
};

const params = new URLSearchParams(location.search);
const shotMode = params.get('shot'); // start | play | win | null
const startSeed = Number(params.get('seed')) || 7;
const startLevel = Math.max(1, Number(params.get('level')) || 1);

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

const state = {
  screen: 'title', // title | playing | paused | win
  seed: startSeed,
  level: startLevel,
  maze: null,
  polarity: 'cyan',
  chargesGot: 0,
  collected: new Set(),
  explored: new Set(),
  seen: new Set(),
  traversed: new Set(),
  elapsed: 0,
  moves: 0,
  flips: 0,
  penalties: 0,
  message: '',
  messageUntil: 0,
  flash: 0,
  invuln: 0,
  muted: false,
  winStats: null,
  player: null,
  sparks: [],
  effects: [],
  trail: [],
  lastJunction: null,
  buttons: [],
  gateFlash: null,
};
window.__neon = state;

// ---------------------------------------------------------------- audio
let audioCtx = null;
function ensureAudio() {
  if (!audioCtx) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    } catch {
      audioCtx = null;
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
}
function beep(freq, dur = 0.08, type = 'sine', gain = 0.05, slideTo = null, delay = 0) {
  if (state.muted || !audioCtx) return;
  const t0 = audioCtx.currentTime + delay;
  const osc = audioCtx.createOscillator();
  const g = audioCtx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(audioCtx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}
const sfx = {
  move: () => beep(520 + Math.random() * 60, 0.045, 'triangle', 0.018),
  flip: () => beep(state.polarity === 'cyan' ? 340 : 880, 0.14, 'sawtooth', 0.035, state.polarity === 'cyan' ? 980 : 300),
  denied: () => beep(150, 0.16, 'square', 0.04, 110),
  pickup: () => { beep(880, 0.1, 'sine', 0.06); beep(1318, 0.16, 'sine', 0.06, null, 0.08); },
  unlock: () => [660, 880, 1108, 1479].forEach((f, i) => beep(f, 0.14, 'triangle', 0.06, null, i * 0.07)),
  zap: () => beep(1200, 0.25, 'sawtooth', 0.07, 90),
  win: () => [523, 659, 784, 1046, 1318].forEach((f, i) => beep(f, 0.22, 'triangle', 0.07, null, i * 0.11)),
};

// ---------------------------------------------------------------- setup
function geometry() {
  const m = state.maze;
  const cell = Math.min((BOARD.w - 24) / m.cols, (BOARD.h - 24) / m.rows);
  const ox = BOARD.x + (BOARD.w - cell * m.cols) / 2;
  const oy = BOARD.y + (BOARD.h - cell * m.rows) / 2;
  return { cell, ox, oy };
}
const center = (x, y) => {
  const g = geometry();
  return { px: g.ox + (x + 0.5) * g.cell, py: g.oy + (y + 0.5) * g.cell, cell: g.cell };
};

function reveal(cx, cy) {
  const m = state.maze;
  state.explored.add(key(cx, cy));
  for (let y = 0; y < m.rows; y++) {
    for (let x = 0; x < m.cols; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= 2.25) state.seen.add(key(x, y));
    }
  }
}

function setupLevel(seed, level) {
  state.seed = seed;
  state.level = level;
  state.maze = generateMaze(seed, level);
  state.adj = buildAdjacency(state.maze);
  state.gateByEdge = new Map(state.maze.gates.map((g) => [edgeKey(g.ax, g.ay, g.bx, g.by), g]));
  state.polarity = 'cyan';
  state.chargesGot = 0;
  state.collected = new Set();
  state.explored = new Set();
  state.seen = new Set();
  state.traversed = new Set();
  state.elapsed = 0;
  state.moves = 0;
  state.flips = 0;
  state.penalties = 0;
  state.flash = 0;
  state.invuln = 0;
  state.effects = [];
  state.trail = [];
  state.winStats = null;
  const s = state.maze.start;
  state.player = { cx: s.x, cy: s.y, fx: s.x, fy: s.y, tx: s.x, ty: s.y, t: 1, moving: false, face: [1, 0] };
  state.lastJunction = { ...s };
  state.sparks = state.maze.sparks.map((sp) => ({
    route: sp.route,
    speed: sp.speed,
    dist: sp.phase * Math.max(1, sp.route.length - 1),
    dir: 1,
    x: sp.route[0].x,
    y: sp.route[0].y,
  }));
  reveal(s.x, s.y);
  say(`Level ${level}: collect 3 charge cells, then reach the exit core.`);
}

function say(msg, seconds = 4) {
  state.message = msg;
  state.messageUntil = performance.now() / 1000 + seconds;
}

function score() {
  const m = state.maze;
  const raw =
    600 * state.level +
    state.chargesGot * 300 +
    (state.screen === 'win' ? 800 + Math.max(0, Math.round((m.parTime - state.elapsed) * 12)) : 0) -
    Math.floor(state.elapsed) * 4 -
    state.moves * 2 -
    state.flips * 8 -
    state.penalties * 60;
  return Math.max(0, raw);
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(1).padStart(4, '0')}`;
}

// ---------------------------------------------------------------- actions
function flipPolarity() {
  if (state.screen !== 'playing') return;
  state.polarity = state.polarity === 'cyan' ? 'magenta' : 'cyan';
  state.flips++;
  const c = center(state.player.cx, state.player.cy);
  state.effects.push({ type: 'ring', px: c.px, py: c.py, t: 0, color: COL[state.polarity] });
  sfx.flip();
  say(`Polarity: ${state.polarity.toUpperCase()} — ${state.polarity} gates are open.`, 2.2);
}

function tryMove(dx, dy) {
  if (state.screen !== 'playing' || state.player.moving) return;
  const p = state.player;
  const nx = p.cx + dx;
  const ny = p.cy + dy;
  const neighbours = state.adj.get(key(p.cx, p.cy)) || [];
  if (!neighbours.some((n) => n.x === nx && n.y === ny)) return; // wall: silent
  const gate = state.gateByEdge.get(edgeKey(p.cx, p.cy, nx, ny));
  if (gate && gate.polarity !== state.polarity) {
    state.gateFlash = { gate, until: performance.now() / 1000 + 0.7 };
    say(`Blocked: ${gate.polarity.toUpperCase()} gate. Press SPACE to flip polarity.`, 3);
    sfx.denied();
    return;
  }
  p.face = [dx, dy];
  p.fx = p.cx;
  p.fy = p.cy;
  p.tx = nx;
  p.ty = ny;
  p.t = 0;
  p.moving = true;
  sfx.move();
}

function arrive() {
  const p = state.player;
  state.traversed.add(edgeKey(p.fx, p.fy, p.tx, p.ty));
  p.cx = p.tx;
  p.cy = p.ty;
  p.moving = false;
  state.moves++;
  reveal(p.cx, p.cy);
  if ((state.adj.get(key(p.cx, p.cy)) || []).length >= 3) state.lastJunction = { x: p.cx, y: p.cy };

  const m = state.maze;
  m.charges.forEach((c, i) => {
    if (c.x === p.cx && c.y === p.cy && !state.collected.has(i)) {
      state.collected.add(i);
      state.chargesGot++;
      const cc = center(c.x, c.y);
      state.effects.push({ type: 'ring', px: cc.px, py: cc.py, t: 0, color: COL.gold });
      if (state.chargesGot >= 3) {
        say('Exit core POWERED — route yourself to the green core!', 5);
        sfx.unlock();
      } else {
        say(`Charge cell ${state.chargesGot}/3 collected. ${3 - state.chargesGot} to go.`, 3.5);
        sfx.pickup();
      }
    }
  });

  if (p.cx === m.exit.x && p.cy === m.exit.y) {
    if (state.chargesGot >= 3) winLevel();
    else say(`Core locked: needs ${3 - state.chargesGot} more charge cell${3 - state.chargesGot === 1 ? '' : 's'}.`, 4);
  }
}

function winLevel() {
  state.screen = 'win';
  const m = state.maze;
  const ratio = state.elapsed / m.parTime;
  const stars = ratio <= 0.85 ? 3 : ratio <= 1.3 ? 2 : 1;
  state.winStats = {
    time: state.elapsed,
    par: m.parTime,
    moves: state.moves,
    flips: state.flips,
    penalties: state.penalties,
    stars,
    score: 0,
  };
  state.winStats.score = score();
  say(`Circuit complete in ${fmtTime(state.elapsed)} — next board is bigger.`, 9999);
  const c = center(m.exit.x, m.exit.y);
  for (let i = 0; i < 3; i++) state.effects.push({ type: 'ring', px: c.px, py: c.py, t: -i * 0.18, color: COL.green });
  sfx.win();
}

function startRun() {
  ensureAudio();
  setupLevel(state.seed, state.level);
  state.screen = 'playing';
}
function nextLevel() {
  ensureAudio();
  setupLevel(state.seed, state.level + 1);
  state.screen = 'playing';
}
function togglePause() {
  if (state.screen === 'playing') state.screen = 'paused';
  else if (state.screen === 'paused') state.screen = 'playing';
}

// ---------------------------------------------------------------- update
const held = new Set();
function update(dt) {
  const now = performance.now() / 1000;
  state.effects = state.effects.filter((e) => (e.t += dt) < 0.65);
  if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 1.8);
  if (shotMode) return; // screenshot states are frozen and deterministic
  if (state.screen !== 'playing') return;

  state.elapsed += dt;
  if (state.invuln > 0) state.invuln -= dt;

  const p = state.player;
  if (p.moving) {
    p.t += dt / 0.135;
    const c = center(p.fx + (p.tx - p.fx) * Math.min(1, p.t), p.fy + (p.ty - p.fy) * Math.min(1, p.t));
    state.trail.push({ px: c.px, py: c.py, t: now });
    if (p.t >= 1) arrive();
  } else if (held.size) {
    const [dx, dy] = [...held].pop();
    tryMove(dx, dy);
  }
  state.trail = state.trail.filter((t) => now - t.t < 0.35);

  // Sparks patrol their route, ping-ponging between junctions.
  for (const sp of state.sparks) {
    const maxD = sp.route.length - 1;
    sp.dist += sp.dir * sp.speed * dt;
    if (sp.dist >= maxD) { sp.dist = maxD; sp.dir = -1; }
    if (sp.dist <= 0) { sp.dist = 0; sp.dir = 1; }
    const i = Math.min(Math.floor(sp.dist), maxD - 1);
    const f = sp.dist - i;
    const a = sp.route[i];
    const b = sp.route[i + 1] || a;
    sp.x = a.x + (b.x - a.x) * f;
    sp.y = a.y + (b.y - a.y) * f;
    const px = p.moving ? p.fx + (p.tx - p.fx) * Math.min(1, p.t) : p.cx;
    const py = p.moving ? p.fy + (p.ty - p.fy) * Math.min(1, p.t) : p.cy;
    if (state.invuln <= 0 && Math.hypot(sp.x - px, sp.y - py) < 0.45) {
      state.elapsed += 5;
      state.penalties++;
      state.flash = 0.85;
      state.invuln = 1.6;
      p.cx = state.lastJunction.x;
      p.cy = state.lastJunction.y;
      p.moving = false;
      reveal(p.cx, p.cy);
      say('SHORT CIRCUIT! +5s — bounced back to the last junction.', 4);
      sfx.zap();
    }
  }
}

// ---------------------------------------------------------------- drawing
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, size, color = COL.ink, align = 'left', weight = 600, font = 'system-ui, sans-serif') {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}
const mono = 'ui-monospace, Menlo, Consolas, monospace';

function drawBackground(now) {
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, '#071426');
  grad.addColorStop(0.55, COL.bg);
  grad.addColorStop(1, '#0a1026');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  // PCB dot grid + vias
  ctx.fillStyle = 'rgba(70,130,175,0.16)';
  for (let x = 18; x < W; x += 30) {
    for (let y = 14; y < H; y += 30) {
      ctx.beginPath();
      ctx.arc(x, y, 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.strokeStyle = 'rgba(34,230,255,0.05)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) {
    const y = 40 + i * 104;
    ctx.beginPath();
    ctx.moveTo(-20, y);
    ctx.lineTo(300 + i * 90, y);
    ctx.lineTo(380 + i * 90, y + 60);
    ctx.lineTo(W + 20, y + 60);
    ctx.stroke();
  }
  void now;
}

function drawHeader() {
  // Logo mark: a glowing circuit node with two traces.
  ctx.save();
  ctx.shadowColor = COL.cyan;
  ctx.shadowBlur = 14;
  ctx.strokeStyle = COL.cyan;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(38, 40);
  ctx.lineTo(66, 40);
  ctx.lineTo(80, 26);
  ctx.moveTo(66, 40);
  ctx.lineTo(80, 54);
  ctx.stroke();
  ctx.fillStyle = COL.magenta;
  ctx.shadowColor = COL.magenta;
  ctx.beginPath();
  ctx.arc(88, 26, 5, 0, Math.PI * 2);
  ctx.arc(88, 54, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.shadowColor = COL.cyan;
  ctx.beginPath();
  ctx.arc(38, 40, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  text('NEON', 108, 40, 34, COL.cyan, 'left', 800);
  const neonW = ctx.measureText('NEON ').width;
  text('CIRCUIT', 108 + neonW, 40, 34, COL.magenta, 'left', 800);
  text('route the pulse · flip polarity · power the core', 110, 66, 13.5, COL.muted, 'left', 500);
  text(`LEVEL ${state.level}`, 1246, 30, 20, COL.ink, 'right', 800, mono);
  text(`seed ${state.seed}   ·   sound ${state.muted ? 'OFF' : 'ON'} [M]`, 1246, 56, 13, COL.muted, 'right', 500, mono);
}

function drawBoard(now) {
  const m = state.maze;
  const { cell } = geometry();
  rr(BOARD.x, BOARD.y, BOARD.w, BOARD.h, 16);
  ctx.fillStyle = 'rgba(8,22,40,0.92)';
  ctx.fill();
  ctx.strokeStyle = COL.panelEdge;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.save();
  rr(BOARD.x, BOARD.y, BOARD.w, BOARD.h, 16);
  ctx.clip();

  // Traces (corridors). Explored = blazing, seen = lit, unseen = faint copper.
  ctx.lineCap = 'round';
  const passes = [
    { w: cell * 0.52, style: () => '#0e2c47' },
    {
      w: cell * 0.4,
      style: (st) => (st === 2 ? '#0d5a76' : st === 1 ? '#12405f' : '#0c2740'),
    },
  ];
  const edgeState = (ax, ay, bx, by) => {
    if (state.traversed.has(edgeKey(ax, ay, bx, by))) return 2;
    if (state.explored.has(key(ax, ay)) && state.explored.has(key(bx, by))) return 2;
    if (state.seen.has(key(ax, ay)) || state.seen.has(key(bx, by))) return 1;
    return 0;
  };
  for (const pass of passes) {
    ctx.lineWidth = pass.w;
    for (const [ax, ay, bx, by] of m.passages) {
      const a = center(ax, ay);
      const b = center(bx, by);
      ctx.strokeStyle = pass.style(edgeState(ax, ay, bx, by));
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.stroke();
    }
  }
  // Neon core line on lit traces.
  for (const [ax, ay, bx, by] of m.passages) {
    const st = edgeState(ax, ay, bx, by);
    if (st === 0) continue;
    const a = center(ax, ay);
    const b = center(bx, by);
    ctx.save();
    if (st === 2) {
      ctx.shadowColor = COL.cyan;
      ctx.shadowBlur = 9;
    }
    ctx.strokeStyle = st === 2 ? 'rgba(120,240,255,0.95)' : 'rgba(60,150,190,0.55)';
    ctx.lineWidth = st === 2 ? 3.2 : 2;
    ctx.beginPath();
    ctx.moveTo(a.px, a.py);
    ctx.lineTo(b.px, b.py);
    ctx.stroke();
    ctx.restore();
  }
  // Via pads at every junction cell.
  for (let y = 0; y < m.rows; y++) {
    for (let x = 0; x < m.cols; x++) {
      const c = center(x, y);
      const lit = state.explored.has(key(x, y));
      ctx.fillStyle = lit ? '#bffbff' : state.seen.has(key(x, y)) ? '#2c6b8c' : '#173d5c';
      ctx.beginPath();
      ctx.arc(c.px, c.py, lit ? 3.4 : 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawGates(now);
  drawCharges(now);
  drawExit(now);
  drawStart();
  drawSparks(now);
  drawPlayer(now);

  // Effects (flip / pickup / win rings)
  for (const e of state.effects) {
    if (e.t < 0) continue;
    const f = e.t / 0.65;
    ctx.save();
    ctx.globalAlpha = 1 - f;
    ctx.strokeStyle = e.color;
    ctx.lineWidth = 3;
    ctx.shadowColor = e.color;
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.arc(e.px, e.py, 8 + f * cell * 0.85, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  if (state.flash > 0) {
    ctx.fillStyle = `rgba(255,60,90,${state.flash * 0.28})`;
    rr(BOARD.x, BOARD.y, BOARD.w, BOARD.h, 16);
    ctx.fill();
  }
}

function drawGates(now) {
  const { cell } = geometry();
  for (const g of state.maze.gates) {
    const a = center(g.ax, g.ay);
    const b = center(g.bx, g.by);
    const mx = (a.px + b.px) / 2;
    const my = (a.py + b.py) / 2;
    const horizontal = g.ay === g.by;
    const open = g.polarity === state.polarity;
    const flashing = state.gateFlash && state.gateFlash.gate === g && now < state.gateFlash.until;
    const color = COL[g.polarity];
    ctx.save();
    ctx.translate(mx, my);
    if (!horizontal) ctx.rotate(Math.PI / 2);
    const half = cell * 0.27;
    ctx.shadowColor = color;
    ctx.shadowBlur = open || flashing ? 16 : 6;
    ctx.globalAlpha = open ? 1 : 0.92;
    // Diode: triangle pointing along the trace + barrier bar.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-half * 0.75, -half);
    ctx.lineTo(-half * 0.75, half);
    ctx.lineTo(half * 0.55, 0);
    ctx.closePath();
    if (open) ctx.strokeStyle = color;
    if (open) {
      ctx.lineWidth = 2.6;
      ctx.stroke();
    } else ctx.fill();
    ctx.fillRect(half * 0.62, -half, 4, half * 2);
    // Posts anchoring the gate to the corridor walls.
    ctx.fillRect(-2, -half - 5, 4, 6);
    ctx.fillRect(-2, half - 1, 4, 6);
    if (!open) {
      // Blocked: a bright slash so the state reads at a glance.
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-half * 0.8, half * 0.8);
      ctx.lineTo(half * 0.8, -half * 0.8);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function boltPath(cx, cy, s) {
  ctx.beginPath();
  ctx.moveTo(cx + s * 0.18, cy - s);
  ctx.lineTo(cx - s * 0.55, cy + s * 0.18);
  ctx.lineTo(cx - s * 0.05, cy + s * 0.18);
  ctx.lineTo(cx - s * 0.18, cy + s);
  ctx.lineTo(cx + s * 0.55, cy - s * 0.18);
  ctx.lineTo(cx + s * 0.05, cy - s * 0.18);
  ctx.closePath();
}

function drawCharges(now) {
  const { cell } = geometry();
  state.maze.charges.forEach((c, i) => {
    if (state.collected.has(i)) return;
    const p = center(c.x, c.y);
    const seen = state.seen.has(key(c.x, c.y));
    const pulse = 1 + Math.sin(now * 4 + i * 2.1) * 0.08;
    ctx.save();
    ctx.globalAlpha = seen ? 1 : 0.4;
    ctx.shadowColor = COL.gold;
    ctx.shadowBlur = seen ? 18 : 6;
    ctx.strokeStyle = COL.gold;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(p.px, p.py, cell * 0.3 * pulse, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,201,77,0.16)';
    ctx.fill();
    ctx.fillStyle = COL.gold;
    boltPath(p.px, p.py, cell * 0.2 * pulse);
    ctx.fill();
    ctx.restore();
  });
}

function drawExit(now) {
  const m = state.maze;
  const p = center(m.exit.x, m.exit.y);
  const { cell } = geometry();
  const powered = state.chargesGot >= 3;
  const color = powered ? COL.green : '#7d93a8';
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = powered ? 22 : 7;
  for (let i = 0; i < 3; i++) {
    const phase = (now * 0.9 + i / 3) % 1;
    ctx.globalAlpha = powered ? 0.75 * (1 - phase) : 0.25;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(p.px, p.py, cell * (0.2 + phase * 0.34), 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = powered ? COL.green : '#41586c';
  ctx.beginPath();
  ctx.arc(p.px, p.py, cell * 0.21, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#04101f';
  boltPath(p.px, p.py, cell * 0.13);
  ctx.fill();
  ctx.restore();
  const labelX = Math.min(p.px, BOARD.x + BOARD.w - 48);
  text(powered ? 'CORE OPEN' : 'EXIT CORE', labelX, p.py + cell * 0.44, 11, powered ? COL.green : COL.muted, 'center', 800, mono);
  if (!powered) {
    // Padlock shackle over the dim core.
    ctx.save();
    ctx.strokeStyle = '#c8d9e6';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(p.px, p.py - cell * 0.3, cell * 0.11, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = '#c8d9e6';
    rr(p.px - cell * 0.13, p.py - cell * 0.3, cell * 0.26, cell * 0.2, 3);
    ctx.fill();
    ctx.restore();
  }
}

function drawStart() {
  const s = state.maze.start;
  const p = center(s.x, s.y);
  const { cell } = geometry();
  ctx.save();
  ctx.strokeStyle = 'rgba(234,246,255,0.75)';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.arc(p.px, p.py, cell * 0.34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  text('IN', p.px, Math.min(p.py + cell * 0.46, BOARD.y + BOARD.h - 11), 11, COL.muted, 'center', 800, mono);
}

function drawSparks(now) {
  const { cell } = geometry();
  for (const sp of state.sparks) {
    const p = center(sp.x, sp.y);
    ctx.save();
    ctx.translate(p.px, p.py);
    ctx.rotate(now * 5);
    ctx.shadowColor = COL.orange;
    ctx.shadowBlur = 18;
    ctx.fillStyle = COL.orange;
    ctx.beginPath();
    const spikes = 8;
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? cell * 0.3 : cell * 0.13;
      const a = (i / (spikes * 2)) * Math.PI * 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#fff3d6';
    ctx.beginPath();
    ctx.arc(0, 0, cell * 0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawPlayer(now) {
  const p = state.player;
  const { cell } = geometry();
  const gx = p.moving ? p.fx + (p.tx - p.fx) * Math.min(1, p.t) : p.cx;
  const gy = p.moving ? p.fy + (p.ty - p.fy) * Math.min(1, p.t) : p.cy;
  const pos = center(gx, gy);
  const color = COL[state.polarity];
  const blink = state.invuln > 0 && Math.floor(now * 10) % 2 === 0;
  // Trail
  for (const t of state.trail) {
    const age = now - t.t;
    ctx.save();
    ctx.globalAlpha = Math.max(0, 0.4 - age);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(t.px, t.py, cell * 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.save();
  ctx.globalAlpha = blink ? 0.35 : 1;
  ctx.shadowColor = color;
  ctx.shadowBlur = 24;
  const grad = ctx.createRadialGradient(pos.px - 4, pos.py - 5, 2, pos.px, pos.py, cell * 0.32);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.45, color);
  grad.addColorStop(1, state.polarity === 'cyan' ? '#0a6d8c' : '#8c0a6d');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(pos.px, pos.py, cell * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Polarity sign on the orb: + for cyan, − for magenta.
  ctx.strokeStyle = '#04101f';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(pos.px - cell * 0.11, pos.py);
  ctx.lineTo(pos.px + cell * 0.11, pos.py);
  if (state.polarity === 'cyan') {
    ctx.moveTo(pos.px, pos.py - cell * 0.11);
    ctx.lineTo(pos.px, pos.py + cell * 0.11);
  }
  ctx.stroke();
  ctx.restore();
}

function button(x, y, w, h, label, action, accent = COL.cyan, size = 14) {
  rr(x, y, w, h, 9);
  ctx.fillStyle = 'rgba(13,36,60,0.95)';
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  text(label, x + w / 2, y + h / 2 + 1, size, COL.ink, 'center', 750);
  state.buttons.push({ x, y, w, h, action });
}

function drawSidebar(now) {
  const m = state.maze;
  rr(SIDE.x, SIDE.y, SIDE.w, SIDE.h, 16);
  ctx.fillStyle = 'rgba(8,22,40,0.92)';
  ctx.fill();
  ctx.strokeStyle = COL.panelEdge;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const x = SIDE.x + 18;
  const w = SIDE.w - 36;
  let y = SIDE.y + 16;

  // Charge cells
  text('CHARGE CELLS', x, y + 8, 12.5, COL.muted, 'left', 800, mono);
  text(`${state.chargesGot} / 3`, x + w, y + 8, 15, COL.gold, 'right', 800, mono);
  y += 26;
  for (let i = 0; i < 3; i++) {
    const cx = x + 26 + i * 58;
    const got = i < state.chargesGot;
    ctx.save();
    ctx.shadowColor = COL.gold;
    ctx.shadowBlur = got ? 14 : 0;
    ctx.strokeStyle = got ? COL.gold : '#3c5a73';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, y + 17, 17, 0, Math.PI * 2);
    ctx.stroke();
    if (got) {
      ctx.fillStyle = 'rgba(255,201,77,0.2)';
      ctx.fill();
      ctx.fillStyle = COL.gold;
      boltPath(cx, y + 17, 10);
      ctx.fill();
    } else {
      ctx.fillStyle = '#3c5a73';
      boltPath(cx, y + 17, 10);
      ctx.fill();
    }
    ctx.restore();
  }
  text(state.chargesGot >= 3 ? 'core powered!' : 'power the exit core', x + w, y + 17, 13, state.chargesGot >= 3 ? COL.green : COL.muted, 'right', 600);
  y += 48;

  // Polarity
  text('POLARITY', x, y + 8, 12.5, COL.muted, 'left', 800, mono);
  text('[SPACE] flip', x + w, y + 8, 12, COL.faint, 'right', 600, mono);
  y += 24;
  const polColor = COL[state.polarity];
  rr(x, y, w, 40, 10);
  ctx.save();
  ctx.shadowColor = polColor;
  ctx.shadowBlur = 12;
  ctx.fillStyle = state.polarity === 'cyan' ? 'rgba(10,80,105,0.85)' : 'rgba(105,10,85,0.85)';
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = polColor;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.save();
  ctx.shadowColor = polColor;
  ctx.shadowBlur = 14;
  ctx.fillStyle = polColor;
  ctx.beginPath();
  ctx.arc(x + 28, y + 20, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  text(state.polarity === 'cyan' ? '+  CYAN' : '−  MAGENTA', x + 50, y + 21, 19, '#ffffff', 'left', 800, mono);
  text('gates: OPEN', x + w - 12, y + 21, 12.5, COL.ink, 'right', 700, mono);
  y += 50;

  // Timer + stats
  text('TIME', x, y + 8, 12.5, COL.muted, 'left', 800, mono);
  text(`par ${fmtTime(m.parTime)}`, x + w, y + 8, 12.5, COL.faint, 'right', 600, mono);
  y += 22;
  const overPar = state.elapsed > m.parTime;
  text(fmtTime(state.elapsed), x, y + 17, 34, overPar ? COL.orange : COL.ink, 'left', 800, mono);
  text(`score ${score()}`, x + w, y + 17, 16, COL.cyan, 'right', 800, mono);
  y += 44;
  const stats = [
    ['MOVES', state.moves],
    ['FLIPS', state.flips],
    ['ZAPS', state.penalties],
  ];
  stats.forEach(([label, val], i) => {
    const sx = x + i * (w / 3);
    text(label, sx, y + 7, 11, COL.faint, 'left', 800, mono);
    text(String(val), sx, y + 26, 19, COL.ink, 'left', 800, mono);
  });
  y += 46;

  // Minimap (fills in as you explore)
  text('CIRCUIT MAP', x, y + 8, 12.5, COL.muted, 'left', 800, mono);
  const exploredPct = Math.round((state.explored.size / (m.cols * m.rows)) * 100);
  text(`${exploredPct}% lit`, x + w, y + 8, 12.5, COL.faint, 'right', 600, mono);
  y += 20;
  const mapH = 86;
  rr(x, y, w, mapH, 10);
  ctx.fillStyle = '#061626';
  ctx.fill();
  ctx.strokeStyle = '#1d4568';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // Non-uniform fit so the map fills its box (boards are wider than tall).
  const mcx = (w - 20) / m.cols;
  const mcy = (mapH - 16) / m.rows;
  const mox = x + 10;
  const moy = y + 8;
  for (const [ax, ay, bx, by] of m.passages) {
    const lit = state.explored.has(key(ax, ay)) || state.explored.has(key(bx, by));
    const seen = state.seen.has(key(ax, ay)) || state.seen.has(key(bx, by));
    ctx.strokeStyle = lit ? 'rgba(34,230,255,0.9)' : seen ? 'rgba(60,130,170,0.5)' : 'rgba(35,70,100,0.35)';
    ctx.lineWidth = lit ? 2.4 : 1.6;
    ctx.beginPath();
    ctx.moveTo(mox + (ax + 0.5) * mcx, moy + (ay + 0.5) * mcy);
    ctx.lineTo(mox + (bx + 0.5) * mcx, moy + (by + 0.5) * mcy);
    ctx.stroke();
  }
  m.charges.forEach((c, i) => {
    if (state.collected.has(i) || !state.seen.has(key(c.x, c.y))) return;
    ctx.fillStyle = COL.gold;
    ctx.beginPath();
    ctx.arc(mox + (c.x + 0.5) * mcx, moy + (c.y + 0.5) * mcy, 3.4, 0, Math.PI * 2);
    ctx.fill();
  });
  if (state.seen.has(key(m.exit.x, m.exit.y)) || state.chargesGot >= 3) {
    ctx.fillStyle = state.chargesGot >= 3 ? COL.green : '#9db8cc';
    ctx.beginPath();
    ctx.arc(mox + (m.exit.x + 0.5) * mcx, moy + (m.exit.y + 0.5) * mcy, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.save();
  ctx.shadowColor = polColor;
  ctx.shadowBlur = 8;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(mox + (state.player.cx + 0.5) * mcx, moy + (state.player.cy + 0.5) * mcy, 3.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  y += mapH + 12;

  // Message
  rr(x, y, w, 42, 9);
  ctx.fillStyle = 'rgba(13,36,60,0.8)';
  ctx.fill();
  ctx.strokeStyle = '#244d70';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  const msg = now < state.messageUntil || shotMode ? state.message : 'WASD / arrows to route · SPACE flips polarity';
  wrapText(msg, x + 12, y + 21, w - 24, 13.5, COL.ink);
  y += 50;

  // Buttons + d-pad + controls
  const bw = (w - 16) / 3;
  button(x, y, bw, 38, 'FLIP ␣', () => flipPolarity(), polColor, 13.5);
  button(x + bw + 8, y, bw, 38, state.screen === 'paused' ? 'RESUME' : 'PAUSE', () => togglePause(), COL.cyan, 13.5);
  button(x + (bw + 8) * 2, y, bw, 38, 'RESTART', () => startRun(), COL.magenta, 13.5);
  y += 50;
  text('WASD / ←↑↓→  move', x, y + 10, 13, COL.muted, 'left', 600, mono);
  text('SPACE  flip polarity', x, y + 31, 13, COL.muted, 'left', 600, mono);
  text('P pause · R restart · M mute', x, y + 52, 13, COL.muted, 'left', 600, mono);
  // D-pad (mouse / touch)
  const d = 25;
  const dx0 = x + w - d * 3 - 4;
  const dy0 = y - 2;
  const pad = [
    [1, 0, '▲', 0, -1],
    [0, 1, '◀', -1, 0],
    [1, 1, '●', 0, 0],
    [2, 1, '▶', 1, 0],
    [1, 2, '▼', 0, 1],
  ];
  for (const [gx, gy, label, mx, my] of pad) {
    if (label === '●') button(dx0 + gx * d, dy0 + gy * d, d - 3, d - 3, '⇄', () => flipPolarity(), polColor, 14);
    else button(dx0 + gx * d, dy0 + gy * d, d - 3, d - 3, label, () => tryMove(mx, my), '#2c6b8c', 12);
  }
}

function wrapText(str, x, cy, maxW, size, color) {
  ctx.font = `600 ${size}px system-ui, sans-serif`;
  const words = str.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const trial = line ? `${line} ${word}` : word;
    if (ctx.measureText(trial).width > maxW && line) {
      lines.push(line);
      line = word;
    } else line = trial;
  }
  if (line) lines.push(line);
  lines.slice(0, 2).forEach((l, i) => {
    text(l, x, cy + (i - (Math.min(lines.length, 2) - 1) / 2) * (size + 3), size, color, 'left', 600);
  });
}

function legendRow(x, y, drawIcon, label) {
  drawIcon(x + 14, y);
  text(label, x + 40, y + 1, 15.5, COL.ink, 'left', 550);
}

function drawTitle(now) {
  ctx.fillStyle = 'rgba(3,10,20,0.52)';
  ctx.fillRect(0, 0, W, H);
  const px = 120;
  const py = 138;
  const pw = 660;
  const ph = 452;
  rr(px, py, pw, ph, 20);
  const grad = ctx.createLinearGradient(px, py, px + pw, py + ph);
  grad.addColorStop(0, 'rgba(10,30,54,0.97)');
  grad.addColorStop(1, 'rgba(16,12,44,0.97)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = COL.cyan;
  ctx.lineWidth = 1.8;
  ctx.stroke();

  text('NEON', px + 44, py + 62, 58, COL.cyan, 'left', 850);
  const nw = ctx.measureText('NEON ').width;
  text('CIRCUIT', px + 44 + nw, py + 62, 58, COL.magenta, 'left', 850);
  text('You are a pulse of current on a live circuit board.', px + 46, py + 104, 17.5, COL.ink, 'left', 600);
  text('Route the copper traces, flip polarity to slip the diode gates,', px + 46, py + 128, 15.5, COL.muted, 'left', 500);
  text('grab 3 charge cells to power the exit core — then get out fast.', px + 46, py + 150, 15.5, COL.muted, 'left', 500);

  let y = py + 192;
  legendRow(px + 46, y, (cx, cy) => {
    ctx.save();
    ctx.shadowColor = COL.cyan;
    ctx.shadowBlur = 10;
    ctx.fillStyle = COL.cyan;
    ctx.beginPath();
    ctx.moveTo(cx - 9, cy - 11);
    ctx.lineTo(cx - 9, cy + 11);
    ctx.lineTo(cx + 6, cy);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx + 8, cy - 11, 4, 22);
    ctx.restore();
  }, 'Cyan / magenta gates only pass a matching polarity — SPACE flips you.');
  y += 40;
  legendRow(px + 46, y, (cx, cy) => {
    ctx.save();
    ctx.shadowColor = COL.gold;
    ctx.shadowBlur = 12;
    ctx.strokeStyle = COL.gold;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, cy, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = COL.gold;
    boltPath(cx, cy, 8);
    ctx.fill();
    ctx.restore();
  }, 'Three golden charge cells hide in dead ends. The core stays locked without them.');
  y += 40;
  legendRow(px + 46, y, (cx, cy) => {
    ctx.save();
    ctx.shadowColor = COL.orange;
    ctx.shadowBlur = 12;
    ctx.fillStyle = COL.orange;
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const r = i % 2 === 0 ? 13 : 6;
      const a = (i / 16) * Math.PI * 2 + now;
      const vx = cx + Math.cos(a) * r;
      const vy = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }, 'Short-circuit sparks patrol later boards: a zap costs +5s and your position.');
  y += 52;
  text('WASD / arrows move · SPACE flip · P pause · R restart · click neighbour', px + 46, y, 12.5, COL.muted, 'left', 600, mono);
  button(px + 46, py + ph - 76, 240, 52, '▶  START RUN', () => startRun(), COL.green, 19);
  text(`level ${state.level} · seed ${state.seed} · par ${fmtTime(state.maze.parTime)}`, px + 306, py + ph - 49, 14, COL.faint, 'left', 600, mono);
}

function drawWin() {
  ctx.fillStyle = 'rgba(3,14,12,0.5)';
  ctx.fillRect(0, 0, W, H);
  const s = state.winStats;
  const px = 300;
  const py = 150;
  const pw = 600;
  const ph = 420;
  rr(px, py, pw, ph, 20);
  const grad = ctx.createLinearGradient(px, py, px + pw, py + ph);
  grad.addColorStop(0, 'rgba(8,38,34,0.97)');
  grad.addColorStop(1, 'rgba(10,26,54,0.97)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = COL.green;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  text('CIRCUIT COMPLETE', px + pw / 2, py + 56, 40, COL.green, 'center', 850);
  text(`level ${state.level} routed · core discharged cleanly`, px + pw / 2, py + 92, 15, COL.muted, 'center', 550);
  // Stars
  for (let i = 0; i < 3; i++) {
    const cx = px + pw / 2 + (i - 1) * 64;
    const cy = py + 140;
    ctx.save();
    ctx.shadowColor = COL.gold;
    ctx.shadowBlur = i < s.stars ? 18 : 0;
    ctx.fillStyle = i < s.stars ? COL.gold : '#2c4a63';
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const r = k % 2 === 0 ? 24 : 10;
      const a = -Math.PI / 2 + (k / 10) * Math.PI * 2;
      const vx = cx + Math.cos(a) * r;
      const vy = cy + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  const rows = [
    ['TIME', `${fmtTime(s.time)}  (par ${fmtTime(s.par)})`],
    ['MOVES', String(s.moves)],
    ['POLARITY FLIPS', String(s.flips)],
    ['SHORT CIRCUITS', String(s.penalties)],
    ['SCORE', String(s.score)],
  ];
  rows.forEach(([label, val], i) => {
    const ry = py + 196 + i * 34;
    text(label, px + 90, ry, 14, COL.muted, 'left', 800, mono);
    text(val, px + pw - 90, ry, 19, i === rows.length - 1 ? COL.cyan : COL.ink, 'right', 800, mono);
  });
  button(px + 60, py + ph - 72, 240, 50, `NEXT LEVEL ${state.level + 1} ▶`, () => nextLevel(), COL.green, 17);
  button(px + pw - 300, py + ph - 72, 240, 50, 'REPLAY LEVEL (R)', () => startRun(), COL.cyan, 16);
}

function drawPause() {
  ctx.fillStyle = 'rgba(3,10,20,0.55)';
  ctx.fillRect(0, 0, W, H);
  const px = 440;
  const py = 260;
  rr(px, py, 400, 200, 18);
  ctx.fillStyle = 'rgba(10,30,54,0.97)';
  ctx.fill();
  ctx.strokeStyle = COL.cyan;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  text('PAUSED', px + 200, py + 56, 36, COL.ink, 'center', 850);
  text('the current holds its breath…', px + 200, py + 92, 14.5, COL.muted, 'center', 550);
  button(px + 90, py + 122, 220, 48, 'RESUME (P)', () => togglePause(), COL.green, 17);
}

function render(nowMs) {
  const now = nowMs / 1000;
  state.buttons = [];
  drawBackground(now);
  drawHeader();
  drawBoard(now);
  drawSidebar(now);
  if (state.screen === 'title') drawTitle(now);
  else if (state.screen === 'win') drawWin();
  else if (state.screen === 'paused') drawPause();
}

// ---------------------------------------------------------------- input
const KEYMAP = {
  ArrowUp: [0, -1], KeyW: [0, -1],
  ArrowDown: [0, 1], KeyS: [0, 1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
};
window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
  ensureAudio();
  if (KEYMAP[e.code]) {
    held.add(KEYMAP[e.code]);
    tryMove(...KEYMAP[e.code]);
  } else if (e.code === 'Space') flipPolarity();
  else if (e.code === 'KeyP' || e.code === 'Escape') togglePause();
  else if (e.code === 'KeyR') startRun();
  else if (e.code === 'KeyM') state.muted = !state.muted;
  else if (e.code === 'Enter') {
    if (state.screen === 'title') startRun();
    else if (state.screen === 'win') nextLevel();
  }
});
window.addEventListener('keyup', (e) => {
  if (KEYMAP[e.code]) held.delete(KEYMAP[e.code]);
});
canvas.addEventListener('pointerdown', (e) => {
  ensureAudio();
  const rect = canvas.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * W;
  const y = ((e.clientY - rect.top) / rect.height) * H;
  for (let i = state.buttons.length - 1; i >= 0; i--) {
    const b = state.buttons[i];
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) {
      b.action();
      return;
    }
  }
  if (state.screen !== 'playing') return;
  const { cell, ox, oy } = geometry();
  const cx = Math.floor((x - ox) / cell);
  const cy = Math.floor((y - oy) / cell);
  const dx = cx - state.player.cx;
  const dy = cy - state.player.cy;
  if (Math.abs(dx) + Math.abs(dy) === 1) tryMove(dx, dy);
});

// ---------------------------------------------------------------- shot states
function applyShot() {
  const m = state.maze;
  const solution = pathBetween(m, m.start.x, m.start.y, m.exit.x, m.exit.y) || [];
  if (shotMode === 'start') {
    state.screen = 'title';
    // Light a tempting stretch of trace behind the title panel.
    solution.slice(0, Math.ceil(solution.length * 0.6)).forEach((c, i, arr) => {
      reveal(c.x, c.y);
      if (i > 0) state.traversed.add(edgeKey(arr[i - 1].x, arr[i - 1].y, c.x, c.y));
    });
    m.charges.forEach((c) => state.seen.add(key(c.x, c.y)));
    state.seen.add(key(m.exit.x, m.exit.y));
    state.elapsed = 0;
  } else if (shotMode === 'play') {
    state.screen = 'playing';
    const upto = Math.max(2, Math.floor(solution.length * 0.58));
    solution.slice(0, upto + 1).forEach((c, i, arr) => {
      reveal(c.x, c.y);
      if (i > 0) state.traversed.add(edgeKey(arr[i - 1].x, arr[i - 1].y, c.x, c.y));
    });
    const here = solution[upto];
    state.player.cx = here.x;
    state.player.cy = here.y;
    state.player.fx = here.x;
    state.player.fy = here.y;
    state.player.tx = here.x;
    state.player.ty = here.y;
    state.polarity = 'magenta';
    state.collected = new Set([0, 1]);
    state.chargesGot = 2;
    m.charges.forEach((c) => state.seen.add(key(c.x, c.y)));
    state.seen.add(key(m.exit.x, m.exit.y));
    state.elapsed = 42.7;
    state.moves = upto + 9;
    state.flips = 6;
    say('Magenta polarity — magenta gates open. One charge cell left!', 9999);
  } else if (shotMode === 'win') {
    state.screen = 'playing';
    solution.forEach((c, i, arr) => {
      reveal(c.x, c.y);
      if (i > 0) state.traversed.add(edgeKey(arr[i - 1].x, arr[i - 1].y, c.x, c.y));
    });
    m.charges.forEach((c, i) => {
      reveal(c.x, c.y);
      state.collected.add(i);
    });
    state.chargesGot = 3;
    state.player.cx = m.exit.x;
    state.player.cy = m.exit.y;
    state.polarity = 'cyan';
    state.elapsed = Math.round(m.parTime * 0.82 * 10) / 10;
    state.moves = m.solutionLength + 21;
    state.flips = 9;
    winLevel();
  }
}

// ---------------------------------------------------------------- boot
setupLevel(startSeed, startLevel);
state.screen = 'title';
if (shotMode) applyShot();

let last = performance.now();
function frame(nowMs) {
  const dt = Math.min(0.05, (nowMs - last) / 1000);
  last = nowMs;
  update(dt);
  render(nowMs);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
