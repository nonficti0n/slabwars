// Game state and rules (no rendering / DOM here, so it can be networked later)

function createGame(humanSlots = [true, false, false, false], fillAllBots = false, chars = ['rifle', 'rifle', 'rifle', 'rifle']) {
  const { COLS, ROWS } = CFG;
  const tiles = [];
  for (let i = 0; i < COLS * ROWS; i++) {
    tiles.push({ layers: [], floor: null, core: -1, reserved: false });
  }
  const g = {
    tiles, phase: 'build', timeLeft: CFG.BUILD_TIME, players: [], cores: [], projectiles: [], bombs: [],
    localId: 0, winner: null, effects: [], dirtyTiles: new Set(), netEffects: [],
  };

  const midY = Math.floor(ROWS / 2) - 1;
  g.cores = [
    { team: 0, x: 2, y: midY, w: 2, h: 2, hp: CFG.CORE_HP },
    { team: 1, x: COLS - 4, y: midY, w: 2, h: 2, hp: CFG.CORE_HP },
  ];
  for (const c of g.cores)
    for (let dy = 0; dy < c.h; dy++)
      for (let dx = 0; dx < c.w; dx++) tileAt(g, c.x + dx, c.y + dy).core = c.team;

  g.spawns = [
    [{ x: 6, y: midY - 4 }, { x: 6, y: midY + 5 }],
    [{ x: COLS - 7, y: midY - 4 }, { x: COLS - 7, y: midY + 5 }],
  ];
  for (const team of g.spawns) for (const s of team) tileAt(g, s.x, s.y).reserved = true;

  // In online mode, a team with at least one human starts empty (no bot teammate).
  // In solo mode (fillAllBots = true), all empty slots get bots so you have a teammate!
  const blueHasHuman = !!(humanSlots[0] || humanSlots[1]);
  const redHasHuman = !!(humanSlots[2] || humanSlots[3]);
  for (let id = 0; id < 4; id++) {
    const team = id < 2 ? 0 : 1;
    const slot = id % 2;
    const isHuman = !!humanSlots[id];
    const teamHasHuman = team === 0 ? blueHasHuman : redHasHuman;
    if (isHuman || fillAllBots || !teamHasHuman) {
      g.players.push(makePlayer(g, id, team, slot, !isHuman, chars[id] || 'rifle'));
    }
  }
  // Map starts empty (bots still build smartly during battle)
  return g;
}

function markTile(g, x, y) {
  if (g.dirtyTiles) g.dirtyTiles.add(x + ',' + y);
}

function addEffect(g, fx) {
  g.effects.push(fx);
  if (g.netEffects) g.netEffects.push(fx);
}

function makePlayer(g, id, team, slot, bot, char = 'rifle') {
  const sp = g.spawns[team][slot];
  return {
    id, team, slot, bot, char, x: sp.x + 0.5, y: sp.y + 0.5, elev: 0, vz: 0,
    budget: CFG.BUDGET, selected: 'wood', aim: team === 0 ? 0 : Math.PI,
    hp: CFG.PLAYER_HP, alive: true, respawnT: 0, shootCd: 0, meleeCd: 0,
    meleeT: 0, hitT: 0, revealT: 0, invulnT: 0, ready: false, ai: {},
  };
}

function tileAt(g, x, y) {
  if (x < 0 || y < 0 || x >= CFG.COLS || y >= CFG.ROWS) return null;
  return g.tiles[y * CFG.COLS + x];
}

// Height of a tile in block levels
function heightAt(g, x, y) {
  const t = tileAt(g, x, y);
  if (!t) return 99;
  if (t.core >= 0) return CFG.CORE_LEVELS;
  if (t.layers.length && BLOCKS[t.layers[0].type].tall) return CFG.MAX_HEIGHT;
  return t.layers.length;
}

function zoneOf(x) {
  if (x < CFG.NEUTRAL[0]) return 0;
  if (x > CFG.NEUTRAL[1]) return 1;
  return -1;
}

function footprintMaxHeight(g, x, y) {
  const r = CFG.PLAYER_RADIUS, e = 1e-6;
  let h = 0;
  for (let ty = Math.floor(y - r); ty <= Math.floor(y + r - e); ty++)
    for (let tx = Math.floor(x - r); tx <= Math.floor(x + r - e); tx++)
      h = Math.max(h, heightAt(g, tx, ty));
  return h;
}

function playerOverlapsTile(p, tx, ty) {
  const r = CFG.PLAYER_RADIUS;
  return p.x + r > tx && p.x - r < tx + 1 && p.y + r > ty && p.y - r < ty + 1;
}

// Movement: p.elev is the player's height (in block levels). You can only move onto
// tiles whose top is at or below your current height, so to get onto a block you
// must jump (Space). A jump peaks at ~1.25 levels: 1 block yes, 2 blocks no.
function isGrounded(g, p) {
  return p.vz <= 0 && p.elev <= footprintMaxHeight(g, p.x, p.y) + 1e-3;
}

function jump(g, p) {
  if (p.alive && isGrounded(g, p)) p.vz = CFG.JUMP_VEL;
}

function movePlayer(g, p, dx, dy, dt) {
  if (!p.alive) return;
  const len = Math.hypot(dx, dy);
  if (len) {
    const t = tileAt(g, Math.floor(p.x), Math.floor(p.y));
    const slow = (t && t.floor && t.floor.type === 'mud' && p.elev < 0.05) ? CFG.MUD_SLOW : 1;
    const step = CFG.PLAYER_SPEED * slow * dt / len;
    const nx = p.x + dx * step;
    if (footprintMaxHeight(g, nx, p.y) <= p.elev + 1e-3) p.x = nx;
    const ny = p.y + dy * step;
    if (footprintMaxHeight(g, p.x, ny) <= p.elev + 1e-3) p.y = ny;
  }
  // vertical: gravity, landing, falling off edges
  const ground = footprintMaxHeight(g, p.x, p.y);
  p.vz -= CFG.GRAVITY * dt;
  p.elev += p.vz * dt;
  if (p.elev <= ground) { p.elev = ground; p.vz = 0; }
}

function canPlace(g, p, x, y, type, ignoreReach) {
  const def = BLOCKS[type];
  const t = tileAt(g, x, y);
  if (g.phase !== 'build' && g.phase !== 'battle') return { ok: false, reason: 'Game over' };
  if (!p.alive) return { ok: false, reason: 'Respawning' };
  if (!t) return { ok: false, reason: '' };
  if (g.phase === 'build') {
    const z = zoneOf(x);
    if (z === -1) return { ok: false, reason: 'No-build zone' };
    if (z !== p.team) return { ok: false, reason: 'Enemy side' };
  }
  if (t.core >= 0 || t.reserved) return { ok: false, reason: 'Reserved' };
  if (!ignoreReach && Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) > CFG.REACH) return { ok: false, reason: 'Too far' };
  if (p.budget < def.cost) return { ok: false, reason: 'Not enough budget' };
  if (def.stack) {
    if (t.floor) return { ok: false, reason: 'Tile occupied' };
    if (def.tall && t.layers.length > 0) return { ok: false, reason: 'Needs empty tile' };
    if (t.layers.length >= CFG.MAX_HEIGHT) return { ok: false, reason: 'Max height' };
    if (t.layers.length && BLOCKS[t.layers[t.layers.length - 1].type].noStackOn) return { ok: false, reason: 'Cannot stack here' };
    for (const pl of g.players) if (playerOverlapsTile(pl, x, y)) return { ok: false, reason: 'Player in the way' };
  } else {
    if (t.floor || t.layers.length) return { ok: false, reason: 'Tile occupied' };
  }
  return { ok: true, reason: '' };
}

function placeBlock(g, p, x, y, type, ignoreReach) {
  if (!canPlace(g, p, x, y, type, ignoreReach).ok) return false;
  const def = BLOCKS[type];
  const t = tileAt(g, x, y);
  const block = { type, hp: def.hp, owner: p.id, team: p.team };
  if (type === 'turret' || type === 'mortar') {
    block.cd = 0.4;
    block.aim = p.team === 0 ? 0 : Math.PI;
  }
  if (def.stack) t.layers.push(block); else t.floor = block;
  p.budget -= def.cost;
  markTile(g, x, y);
  return true;
}

function canRemove(g, p, x, y) {
  const t = tileAt(g, x, y);
  if (g.phase !== 'build' || !t || !p.alive) return false;
  if (zoneOf(x) !== p.team) return false;
  if (Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y) > CFG.REACH) return false;
  return !!(t.floor || t.layers.length);
}

// Removes the top block and refunds its owner
function removeBlock(g, p, x, y) {
  if (!canRemove(g, p, x, y)) return false;
  const t = tileAt(g, x, y);
  let block;
  if (t.floor) { block = t.floor; t.floor = null; }
  else block = t.layers.pop();
  const owner = g.players.find(pl => pl.id === block.owner);
  if (owner) owner.budget += BLOCKS[block.type].cost;
  markTile(g, x, y);
  return true;
}

function updateGame(g, dt) {
  if (g.phase === 'build') {
    g.timeLeft -= dt;
    const humans = g.players.filter(p => !p.bot);
    const allReady = humans.length > 0 && humans.every(p => p.ready);
    if (g.timeLeft <= 0 || allReady) { g.phase = 'battle'; g.timeLeft = CFG.BATTLE_TIME; }
    for (const p of g.players) if (p.bot) movePlayer(g, p, 0, 0, dt);
  } else if (g.phase === 'battle') {
    g.timeLeft -= dt;
    for (const p of g.players) if (p.bot) botUpdate(g, p, dt);
    updatePlayers(g, dt);
    updateTurrets(g, dt);
    updateProjectiles(g, dt);
    updateBombs(g, dt);
    if (g.timeLeft <= 0 && g.phase === 'battle') {
      g.timeLeft = 0;
      const [a, b] = g.cores;
      endGame(g, a.hp === b.hp ? -1 : (a.hp > b.hp ? 0 : 1));
    }
  }
  for (const c of g.cores) c.hitT = Math.max(0, (c.hitT || 0) - dt);
  for (const e of g.effects) e.t -= dt;
  g.effects = g.effects.filter(e => e.t > 0);
}

function endGame(g, winner) {
  g.phase = 'over';
  g.winner = winner;
}
