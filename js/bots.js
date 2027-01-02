// Simple bots: build a defensive arc at start, then fight using grid pathfinding

function botBuild(g, p) {
  const core = g.cores[p.team];
  const cx = core.x + 1, cy = core.y + 1;      // core center
  const dir = p.team === 0 ? 1 : -1;           // towards the middle
  const midX = Math.floor(cx);
  const midY = Math.floor(cy);

  if (p.slot === 0) {
    // Slot 0: fortified stone/wood inner wall (no starting turrets/mortars)
    for (let y = 0; y < CFG.ROWS; y++) {
      for (let x = 0; x < CFG.COLS; x++) {
        if (zoneOf(x) !== p.team) continue;
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (Math.abs(d - 4.2) <= 0.55 && (x + 0.5 - cx) * dir > -0.5) {
          const isGap = (Math.abs(y - midY + 0.5) < 1.2);
          if (isGap) {
            placeBlock(g, p, x, y, 'spike', true);
            continue;
          }
          if (placeBlock(g, p, x, y, p.budget >= 3 ? 'stone' : 'wood', true)) {
            // Make roughly half of the arc 2-high so you can't shoot straight through
            if ((x + y) % 2 === 0) placeBlock(g, p, x, y, p.budget >= 3 ? 'stone' : 'wood', true);
          }
        }
      }
    }
  } else {
    // Slot 1: outer defense, mud moat, spikes, and bushes
    // 1. Mud slowdown strips in front of the inner wall
    const mudX1 = midX + dir * 7, mudX2 = midX + dir * 8;
    for (let y = Math.max(1, midY - 7); y <= Math.min(CFG.ROWS - 2, midY + 6); y++) {
      placeBlock(g, p, mudX1, y, 'mud', true);
      if (y % 2 === 0) placeBlock(g, p, mudX2, y, 'mud', true);
    }

    // 2. Outer wall segments (cover near the neutral strip)
    const wallX = p.team === 0 ? CFG.NEUTRAL[0] - 3 : CFG.NEUTRAL[1] + 2;
    for (let y = 2; y < CFG.ROWS - 2; y++) {
      if (y % 5 === 0 || y % 5 === 1) {
        placeBlock(g, p, wallX, y, 'wood', true);
        if (y % 5 === 0) placeBlock(g, p, wallX, y, 'stone', true);
      } else if (y % 5 === 3) {
        placeBlock(g, p, wallX, y, 'spike', true);
      }
    }

    // 3. Bushes near the neutral strip for ambush/cover
    const bushX = p.team === 0 ? CFG.NEUTRAL[0] - 1 : CFG.NEUTRAL[1] + 1;
    for (let y = 1; y < CFG.ROWS - 1; y++) {
      if (y % 3 !== 0) placeBlock(g, p, bushX, y, 'bush', true);
    }
  }

  // Spend a bit of leftover budget on random spikes/mud/wood near the front
  for (let i = 0; i < 40 && p.budget >= 2; i++) {
    const x = p.team === 0
      ? CFG.NEUTRAL[0] - 1 - Math.floor(Math.random() * 5)
      : CFG.NEUTRAL[1] + 1 + Math.floor(Math.random() * 5);
    const y = Math.floor(Math.random() * CFG.ROWS);
    const roll = Math.random();
    const type = roll < 0.35 ? 'bush' : roll < 0.65 ? 'spike' : roll < 0.85 ? 'mud' : 'wood';
    placeBlock(g, p, x, y, type, true);
  }
}

// --- tiny binary heap for Dijkstra ---
function heapPush(h, item) {
  h.push(item);
  let i = h.length - 1;
  while (i > 0) {
    const pi = (i - 1) >> 1;
    if (h[pi][0] <= h[i][0]) break;
    [h[pi], h[i]] = [h[i], h[pi]]; i = pi;
  }
}
function heapPop(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last;
    let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < h.length && h[l][0] < h[m][0]) m = l;
      if (r < h.length && h[r][0] < h[m][0]) m = r;
      if (m === i) break;
      [h[m], h[i]] = [h[i], h[m]]; i = m;
    }
  }
  return top;
}

const DIRS4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Path over tiles. Stepping up 1 level is fine (jump); higher walls cost extra (must be broken).
function findPath(g, p, isGoal) {
  const { COLS, ROWS } = CFG, N = COLS * ROWS;
  const sx = Math.floor(p.x), sy = Math.floor(p.y), s = sy * COLS + sx;
  const dist = new Float64Array(N).fill(Infinity);
  const prev = new Int32Array(N).fill(-1);
  dist[s] = 0;
  const heap = [[0, s]];
  while (heap.length) {
    const [d, i] = heapPop(heap);
    if (d > dist[i]) continue;
    const x = i % COLS, y = (i / COLS) | 0;
    if (isGoal(x, y)) {
      const path = [];
      for (let c = i; c !== s; c = prev[c]) path.push({ x: c % COLS, y: (c / COLS) | 0 });
      return path.reverse();
    }
    const fromH = tileAt(g, x, y).layers.length;
    for (const [dx, dy] of DIRS4) {
      const nx = x + dx, ny = y + dy, t = tileAt(g, nx, ny);
      if (!t || t.core >= 0) continue;
      const h = t.layers.length;
      let c = 1;
      if (h > fromH + 1) c += 6 * (h - fromH - 1);
      else if (h > fromH) c += 0.3;
      if (t.floor && t.floor.type === 'spike' && t.floor.team !== p.team) c += 4;
      if (t.floor && t.floor.type === 'mud') c += 1.5;
      const j = ny * COLS + nx, nd = d + c;
      if (nd < dist[j]) { dist[j] = nd; prev[j] = i; heapPush(heap, [nd, j]); }
    }
  }
  return null;
}

function findNearestEnemyTurret(g, p, maxDist) {
  let best = null, bd = maxDist;
  for (let y = 0; y < CFG.ROWS; y++) {
    for (let x = 0; x < CFG.COLS; x++) {
      const t = tileAt(g, x, y);
      for (let l = 0; l < t.layers.length; l++) {
        const b = t.layers[l];
        if ((b.type !== 'turret' && b.type !== 'mortar') || b.team === p.team) continue;
        const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
        if (d < bd) { bd = d; best = { x: x + 0.5, y: y + 0.5, tx: x, ty: y, dist: d }; }
      }
    }
  }
  return best;
}

function countTeamStructures(g, team, type) {
  let n = 0;
  for (let y = 0; y < CFG.ROWS; y++) {
    for (let x = 0; x < CFG.COLS; x++) {
      const t = tileAt(g, x, y);
      for (const b of t.layers) if (b.team === team && b.type === type) n++;
    }
  }
  return n;
}

// Smart mid-battle building: cover when low HP, turrets/mortars when rich, traps near core
function botTryBuild(g, p, dt, activeTarget) {
  const ai = p.ai;
  ai.buildCd = Math.max(0, (ai.buildCd || 0) - dt);
  if (g.phase !== 'battle' || !p.alive || p.budget < 1 || ai.buildCd > 0) return;

  const bx = Math.floor(p.x), by = Math.floor(p.y);
  const myCore = g.cores[p.team];
  const mcx = myCore.x + 1, mcy = myCore.y + 1;
  const distMyCore = Math.hypot(p.x - mcx, p.y - mcy);
  const inOwnHalf = zoneOf(bx) === p.team;

  // 1. Emergency cover: low HP while an enemy player is visible -> wall between bot and enemy
  if (activeTarget && p.hp < 65 && p.budget >= 1) {
    const ang = Math.atan2(activeTarget.y - p.y, activeTarget.x - p.x);
    for (const dist of [1.1, 1.8]) {
      const tx = Math.floor(p.x + Math.cos(ang) * dist);
      const ty = Math.floor(p.y + Math.sin(ang) * dist);
      const type = p.budget >= 6 ? 'stone' : 'wood';
      if (placeBlock(g, p, tx, ty, type)) {
        ai.buildCd = 2.0;
        return;
      }
    }
  }

  // 2. Place a Mortar behind cover when rich and on own side
  if (inOwnHalf && distMyCore >= 3 && distMyCore <= 10 && p.budget >= 48) {
    if (countTeamStructures(g, p.team, 'mortar') < 2) {
      const dir = p.team === 0 ? -1 : 1;
      for (const [ox, oy] of [[dir, 0], [dir, 1], [dir, -1], [0, 1], [0, -1]]) {
        if (placeBlock(g, p, bx + ox, by + oy, 'mortar')) {
          ai.buildCd = 5.0;
          return;
        }
      }
    }
  }

  // 3. Place a Turret on a clear tile (or atop a 1-high block) when rich
  if (p.budget >= 28 && countTeamStructures(g, p.team, 'turret') < 3) {
    const dir = p.team === 0 ? 1 : -1;
    const offsets = [[dir, 0], [0, -1], [0, 1], [dir, -1], [dir, 1]];
    for (const [ox, oy] of offsets) {
      const tx = bx + ox, ty = by + oy;
      if (tx === bx && ty === by) continue;
      if (placeBlock(g, p, tx, ty, 'turret')) {
        ai.buildCd = 4.0;
        return;
      }
    }
  }

  // 4. Tactical trap (Mud / Spike) near own core when an enemy approaches
  if (activeTarget && distMyCore <= 9 && p.budget >= 4) {
    const ang = Math.atan2(activeTarget.y - p.y, activeTarget.x - p.x);
    const tx = Math.floor(p.x + Math.cos(ang) * 1.4);
    const ty = Math.floor(p.y + Math.sin(ang) * 1.4);
    const trap = Math.random() < 0.5 ? 'mud' : 'spike';
    if (placeBlock(g, p, tx, ty, trap)) {
      ai.buildCd = 2.5;
      return;
    }
  }

  ai.buildCd = 1.2;
}

function botUpdate(g, p, dt) {
  const ai = p.ai;
  if (!p.alive) { ai.path = null; ai.target = null; ai.turret = null; return; }
  ai.think = (ai.think || 0) - dt;
  ai.repath = (ai.repath || 0) - dt;

  if (ai.think <= 0) {
    ai.think = 0.25;
    let best = null, bd = CFG.BOT_VIEW;
    for (const q of g.players) {
      if (q.team === p.team || q.invulnT > 0 || !canSee(g, p, q)) continue;
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < bd) { bd = d; best = q; }
    }
    ai.target = best ? best.id : null;
    ai.turret = findNearestEnemyTurret(g, p, CFG.TURRET_RANGE);
  }
  const target = ai.target != null ? g.players.find(q => q.id === ai.target) : null;
  if (target && (!target.alive || target.invulnT > 0 || !canSee(g, p, target))) {
    ai.target = null;
    ai.repath = 0; // immediately retarget core/turret instead of waiting near spawn
  }
  const activeTarget = ai.target != null ? g.players.find(q => q.id === ai.target) : null;
  const turret = ai.turret;
  // verify turret still exists
  const turretValid = turret && tileAt(g, turret.tx, turret.ty).layers.some(b => (b.type === 'turret' || b.type === 'mortar') && b.team !== p.team);
  const ec = g.cores[1 - p.team], ecx = ec.x + 1, ecy = ec.y + 1;
  const dCore = Math.hypot(p.x - ecx, p.y - ecy);
  const coreRange = Math.min(7, (CHARS[p.char] || CHARS.rifle).range - 1);

  let aim = null, action = null, goal = null;
  if (dCore <= coreRange) {
    // Already in range of the enemy core: focus the core (only switch to a vulnerable player right next to us)
    if (activeTarget && Math.hypot(activeTarget.x - p.x, activeTarget.y - p.y) <= 4.5) {
      aim = { x: activeTarget.x, y: activeTarget.y, spread: 0.12 };
      action = 'shoot';
    } else {
      aim = { x: ecx, y: ecy, spread: 0.05 };
      action = 'shoot';
    }
  } else if (activeTarget) {
    const d = Math.hypot(activeTarget.x - p.x, activeTarget.y - p.y);
    aim = { x: activeTarget.x, y: activeTarget.y, spread: 0.12 };
    action = d <= CFG.BOT_VIEW ? 'shoot' : null;
    if (d > 3.5) goal = { mode: 'player:' + activeTarget.id, x: Math.floor(activeTarget.x), y: Math.floor(activeTarget.y) };
  } else if (turretValid) {
    const d = Math.hypot(turret.x - p.x, turret.y - p.y);
    aim = { x: turret.x, y: turret.y, spread: 0.04 };
    action = 'shoot';
    if (d > 4) goal = { mode: 'turret:' + turret.tx + ',' + turret.ty, x: turret.tx, y: turret.ty };
  } else {
    goal = { mode: 'core' };
  }

  let mx = 0, my = 0;
  if (goal) {
    if (ai.repath <= 0 || !ai.path || ai.goalMode !== goal.mode) {
      ai.repath = 0.5;
      ai.goalMode = goal.mode;
      ai.path = findPath(g, p, goal.mode === 'core'
        ? (x, y) => Math.hypot(x + 0.5 - ecx, y + 0.5 - ecy) <= coreRange
        : (x, y) => x === goal.x && y === goal.y);
    }
    while (ai.path && ai.path.length && Math.floor(p.x) === ai.path[0].x && Math.floor(p.y) === ai.path[0].y) ai.path.shift();
    const wp = ai.path && ai.path[0];
    if (wp) {
      const wx = wp.x + 0.5, wy = wp.y + 0.5;
      mx = wx - p.x; my = wy - p.y;
      const wh = heightAt(g, wp.x, wp.y);
      if (wh > p.elev + 1.01) {
        // wall too high to jump: stop and shoot it (unless busy fighting)
        mx = my = 0;
        if (!action) { aim = { x: wx, y: wy, spread: 0 }; action = 'shoot'; }
      } else if (wh > p.elev + 0.01 && Math.hypot(mx, my) < 1.05) {
        jump(g, p);
      }
      if (!aim) aim = { x: wx, y: wy, spread: 0 };
    } else if (goal.mode === 'core' && !action) {
      // Safety net: if path to core is empty/unreachable near the core, shoot the core anyway
      aim = { x: ecx, y: ecy, spread: 0.05 };
      action = 'shoot';
    }
  }

  // Final safety net: never sit idle near the core without shooting
  if (!action && dCore <= coreRange + 0.8) {
    aim = { x: ecx, y: ecy, spread: 0.05 };
    action = 'shoot';
  }

  // stuck detection: jump and shoot whatever is in front
  const moved = Math.hypot(p.x - (ai.lx ?? p.x), p.y - (ai.ly ?? p.y));
  ai.lx = p.x; ai.ly = p.y;
  if ((mx || my) && moved < 0.01) ai.stuck = (ai.stuck || 0) + dt; else ai.stuck = 0;
  if (ai.stuck > 0.6) { jump(g, p); ai.repath = 0; if (!action) action = 'shoot'; ai.stuck = 0; }

  if (aim) {
    p.aim = Math.atan2(aim.y - p.y, aim.x - p.x) + (Math.random() - 0.5) * aim.spread;
    // Set aimDist so grenade launcher bots lob bombs directly onto the target instead of overshooting
    p.aimDist = Math.hypot(aim.x - p.x, aim.y - p.y);
  }
  // Strafe side-to-side while shooting so bots aren't stationary easy targets
  if (action === 'shoot' && aim && !mx && !my) {
    ai.strafeT = (ai.strafeT || 0) - dt;
    if (ai.strafeT <= 0 || !ai.strafeDir) {
      ai.strafeDir = Math.random() < 0.5 ? -1 : 1;
      ai.strafeT = 0.8 + Math.random() * 1.0;
    }
    const baseAng = Math.atan2(aim.y - p.y, aim.x - p.x);
    const sx = -Math.sin(baseAng) * ai.strafeDir;
    const sy = Math.cos(baseAng) * ai.strafeDir;
    mx = sx;
    my = sy;
    // Flip direction if blocked on that side
    const nextX = p.x + sx * 0.6, nextY = p.y + sy * 0.6;
    if (footprintMaxHeight(g, nextX, nextY) > p.elev + 0.01) {
      ai.strafeDir = -ai.strafeDir;
      mx = -sx;
      my = -sy;
    }
  }
  botTryBuild(g, p, dt, activeTarget);
  movePlayer(g, p, mx, my, dt);
  if (action === 'shoot') tryShoot(g, p);
}
