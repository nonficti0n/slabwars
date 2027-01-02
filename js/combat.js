// Battle rules: shooting, melee, damage, spikes, bushes, respawn

function enemyOf(a, b) { return a.team !== b.team; }

function awardMoney(g, attackerId, amount, x, y, z) {
  if (attackerId == null || amount <= 0) return;
  const a = g.players.find(pl => pl.id === attackerId);
  if (!a) return;
  a.budget += amount;
  if (a.id === g.localId) {
    g.effects.push({ kind: 'text', text: '+' + amount, x, y, z, t: 0.8 });
  } else if (g.netEffects) {
    g.netEffects.push({ kind: 'text', text: '+' + amount, x, y, z, t: 0.8, forId: a.id });
  }
}

function damagePlayer(g, target, dmg, attackerId) {
  if (!target.alive || g.phase !== 'battle' || target.invulnT > 0) return;
  target.hp -= dmg;
  target.hitT = 0.15;
  target.revealT = 1;
  if (target.hp <= 0) {
    target.hp = 0;
    target.alive = false;
    target.respawnT = CFG.RESPAWN;
    addEffect(g, { kind: 'poof', x: target.x, y: target.y, z: target.elev, t: 0.4 });
    const a = attackerId != null ? g.players.find(pl => pl.id === attackerId) : null;
    if (a && a.team !== target.team) awardMoney(g, attackerId, CFG.KILL_REWARD, target.x, target.y, target.elev + 2);
  }
}

function damageCore(g, team, dmg) {
  const c = g.cores[team];
  c.hp = Math.max(0, c.hp - dmg);
  c.hitT = 0.12;
  if (c.hp === 0 && g.phase === 'battle') endGame(g, 1 - team);
}

// Damage the block layer at index idx (layers above drop down when it breaks)
function damageLayer(g, x, y, idx, dmg, attackerId) {
  const t = tileAt(g, x, y);
  const b = t.layers[idx];
  b.hp -= dmg;
  if (b.hp <= 0) {
    t.layers.splice(idx, 1);
    addEffect(g, { kind: 'break', x: x + 0.5, y: y + 0.5, z: idx, t: 0.3, color: BLOCKS[b.type].color });
    const a = attackerId != null ? g.players.find(pl => pl.id === attackerId) : null;
    if (a && a.team !== b.team) {
      const reward = Math.round(BLOCKS[b.type].cost * CFG.BLOCK_REWARD_MULT);
      awardMoney(g, attackerId, reward, x + 0.5, y + 0.5, idx + 1);
    }
  }
  markTile(g, x, y);
}

function damageFloor(g, x, y, dmg, attackerId) {
  const t = tileAt(g, x, y);
  const b = t.floor;
  b.hp -= dmg;
  if (b.hp <= 0) {
    addEffect(g, { kind: 'break', x: x + 0.5, y: y + 0.5, z: 0, t: 0.3, color: BLOCKS[b.type].color });
    t.floor = null;
    const a = attackerId != null ? g.players.find(pl => pl.id === attackerId) : null;
    if (a && a.team !== b.team) {
      const reward = Math.round(BLOCKS[b.type].cost * CFG.BLOCK_REWARD_MULT);
      awardMoney(g, attackerId, reward, x + 0.5, y + 0.5, 0.5);
    }
  }
  markTile(g, x, y);
}

function tryShoot(g, p) {
  if (!p.alive || p.shootCd > 0 || g.phase !== 'battle') return;
  if (!isGrounded(g, p)) return; // no shooting mid-jump (keeps 2-high walls meaningful)
  const ch = CHARS[p.char] || CHARS.rifle;
  p.shootCd = ch.cd * (p.bot ? CFG.BOT_CD_MULT : 1);
  p.revealT = 1;
  if (ch.launcher) {
    // Lob an arcing AoE grenade toward aim point (clamped to launcher range)
    const dist = Math.min(ch.range, Math.max(2, p.aimDist || ch.range * 0.7));
    const tx = Math.max(0.5, Math.min(CFG.COLS - 0.5, p.x + Math.cos(p.aim) * dist));
    const ty = Math.max(0.5, Math.min(CFG.ROWS - 0.5, p.y + Math.sin(p.aim) * dist));
    g.bombs.push({
      x0: p.x, y0: p.y, z0: p.elev + 1,
      tx, ty, x: p.x, y: p.y, z: p.elev + 1,
      t: 0, dur: ch.flight, arc: ch.arc, r: ch.radius, dmg: ch.dmg,
      team: p.team, owner: p.id,
    });
    return;
  }
  const n = ch.pellets;
  for (let i = 0; i < n; i++) {
    const off = n > 1 ? ((i / (n - 1)) - 0.5) * 2 * ch.spreadAng : 0;
    const ang = p.aim + off;
    const cx = Math.cos(ang), cy = Math.sin(ang);
    g.projectiles.push({
      x: p.x + cx * 0.3, y: p.y + cy * 0.3, vx: cx * ch.speed, vy: cy * ch.speed,
      z: p.elev + CFG.SHOT_HEIGHT, zMax: p.elev + CFG.SHOT_MAX_Z,
      slope: (Math.random() * 2 - 1) * CFG.SHOT_SPREAD, // vertical dispersion (levels per tile)
      dmg: ch.dmg, maxDist: ch.range, speed: ch.speed,
      team: p.team, owner: p.id, dist: 0,
    });
  }
}

function tryMelee(g, p) {
  if (!p.alive || p.meleeCd > 0 || g.phase !== 'battle') return;
  p.meleeCd = CFG.MELEE_CD;
  p.meleeT = 0.15;
  p.revealT = 1;
  // players in a cone in front
  for (const q of g.players) {
    if (!q.alive || !enemyOf(p, q)) continue;
    const dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy);
    if (d > CFG.MELEE_RANGE + CFG.PLAYER_RADIUS) continue;
    let da = Math.abs(Math.atan2(dy, dx) - p.aim);
    if (da > Math.PI) da = 2 * Math.PI - da;
    if (da > 0.9 || Math.abs(q.elev - p.elev) > 1.5) continue;
    damagePlayer(g, q, CFG.MELEE_DMG, p.id);
  }
  // the tile in front: core, block wall, or floor item
  const tx = Math.floor(p.x + Math.cos(p.aim) * 0.9), ty = Math.floor(p.y + Math.sin(p.aim) * 0.9);
  const t = tileAt(g, tx, ty);
  if (!t) return;
  if (t.core >= 0) { if (t.core !== p.team) damageCore(g, t.core, CFG.MELEE_BLOCK_DMG); return; }
  if (t.layers.length > p.elev + 0.01) damageLayer(g, tx, ty, t.layers.length - 1, CFG.MELEE_BLOCK_DMG, p.id);
  else if (t.floor && t.layers.length === 0 && p.elev < 0.5) damageFloor(g, tx, ty, CFG.MELEE_BLOCK_DMG, p.id);
}

function updateProjectiles(g, dt) {
  const keep = [];
  outer: for (const pr of g.projectiles) {
    const spd = pr.speed || CFG.SHOT_SPEED;
    const dmg = pr.dmg || CFG.SHOT_DMG;
    const maxDist = pr.maxDist || CFG.SHOT_RANGE;
    const total = spd * dt, steps = Math.ceil(total / 0.1);
    for (let s = 0; s < steps; s++) {
      pr.x += pr.vx * dt / steps; pr.y += pr.vy * dt / steps; pr.dist += total / steps;
      pr.z = Math.min(pr.zMax, pr.z + pr.slope * (total / steps));
      const tx = Math.floor(pr.x), ty = Math.floor(pr.y), t = tileAt(g, tx, ty);
      if (!t || pr.z < 0 || pr.dist > maxDist) continue outer; // left the map, hit ground, or out of range
      if (t.core >= 0) {
        if (t.core !== pr.team) damageCore(g, t.core, dmg);
        addEffect(g, { kind: 'hit', x: pr.x, y: pr.y, z: pr.z, t: 0.15 });
        continue outer;
      }
      const idx = Math.floor(pr.z);
      const isTall = t.layers.length && BLOCKS[t.layers[0].type].tall;
      const bh = isTall ? CFG.MAX_HEIGHT : t.layers.length;
      if (idx < bh && !(tx === pr.srcX && ty === pr.srcY)) {
        // your own team's blocks stop shots but are not damaged
        const hitIdx = isTall ? 0 : idx;
        if (t.layers[hitIdx].team !== pr.team) damageLayer(g, tx, ty, hitIdx, dmg, pr.owner);
        addEffect(g, { kind: 'hit', x: pr.x, y: pr.y, z: pr.z, t: 0.15 });
        continue outer;
      }
      for (const q of g.players) {
        if (!q.alive || q.team === pr.team) continue;
        if (Math.hypot(q.x - pr.x, q.y - pr.y) > CFG.PLAYER_RADIUS + 0.1) continue;
        if (pr.z < q.elev - 0.5 || pr.z > q.elev + 2) continue; // player is ~2 levels tall
        damagePlayer(g, q, dmg, pr.owner);
        addEffect(g, { kind: 'hit', x: pr.x, y: pr.y, z: pr.z, t: 0.15 });
        continue outer;
      }
    }
    keep.push(pr);
  }
  g.projectiles = keep;
}

function updatePlayers(g, dt) {
  for (const p of g.players) {
    p.shootCd = Math.max(0, p.shootCd - dt);
    p.meleeCd = Math.max(0, p.meleeCd - dt);
    p.meleeT = Math.max(0, p.meleeT - dt);
    p.hitT = Math.max(0, p.hitT - dt);
    p.revealT = Math.max(0, p.revealT - dt);
    p.invulnT = Math.max(0, (p.invulnT || 0) - dt);
    if (!p.alive) {
      p.respawnT -= dt;
      if (p.respawnT <= 0) {
        const sp = g.spawns[p.team][p.slot];
        Object.assign(p, { x: sp.x + 0.5, y: sp.y + 0.5, vz: 0, hp: CFG.PLAYER_HP, alive: true, revealT: 0, invulnT: CFG.INVINCIBLE_TIME });
        p.elev = footprintMaxHeight(g, p.x, p.y);
      }
      continue;
    }
    // enemy spikes hurt when you stand on them
    const t = tileAt(g, Math.floor(p.x), Math.floor(p.y));
    if (t && t.floor && t.floor.type === 'spike' && t.floor.team !== p.team && p.elev < 0.05)
      damagePlayer(g, p, CFG.SPIKE_DPS * dt, t.floor.owner);
  }
}

// In a bush on the ground and not recently attacking/hit
function inBush(g, p) {
  const t = tileAt(g, Math.floor(p.x), Math.floor(p.y));
  return !!(t && t.floor && t.floor.type === 'bush' && p.elev < 0.05);
}

function canSee(g, viewer, target) {
  if (!target.alive) return false;
  if (viewer.team === target.team) return true;
  if (!inBush(g, target) || target.revealT > 0) return true;
  return Math.hypot(viewer.x - target.x, viewer.y - target.y) < CFG.BUSH_REVEAL_DIST;
}

function findTurretTarget(g, b, sx, sy, range) {
  const viewer = { team: b.team, x: sx, y: sy };
  // 1. Closest visible enemy player
  let best = null, bd = range;
  for (const q of g.players) {
    if (q.team === b.team || !canSee(g, viewer, q)) continue;
    const d = Math.hypot(q.x - sx, q.y - sy);
    if (d < bd) { bd = d; best = { x: q.x, y: q.y }; }
  }
  if (best) return best;

  // 2. Closest enemy turret or mortar in range
  let bestTurret = null, btDist = range;
  // 4. Closest other enemy block in range
  let bestBlock = null, bbDist = range;
  const x0 = Math.max(0, Math.floor(sx - range)), x1 = Math.min(CFG.COLS - 1, Math.floor(sx + range));
  const y0 = Math.max(0, Math.floor(sy - range)), y1 = Math.min(CFG.ROWS - 1, Math.floor(sy + range));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - sx, y + 0.5 - sy);
      if (d > range) continue;
      const t = tileAt(g, x, y);
      if (t.layers.length) {
        const top = t.layers[t.layers.length - 1];
        if (top.team !== b.team) {
          if (top.type === 'turret' || top.type === 'mortar') {
            if (d < btDist) { btDist = d; bestTurret = { x: x + 0.5, y: y + 0.5 }; }
          } else if (d < bbDist) {
            bbDist = d; bestBlock = { x: x + 0.5, y: y + 0.5 };
          }
        }
      } else if (t.floor && t.floor.team !== b.team && d < bbDist) {
        bbDist = d; bestBlock = { x: x + 0.5, y: y + 0.5 };
      }
    }
  }
  if (bestTurret) return bestTurret;

  // 3. Enemy core in range
  const ec = g.cores[1 - b.team];
  const ecx = ec.x + ec.w / 2, ecy = ec.y + ec.h / 2;
  if (Math.hypot(ecx - sx, ecy - sy) <= range) return { x: ecx, y: ecy };

  return bestBlock;
}

// Stationary turrets and mortar turrets
function updateTurrets(g, dt) {
  const { COLS, ROWS } = CFG;
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const t = tileAt(g, x, y);
      for (let l = 0; l < t.layers.length; l++) {
        const b = t.layers[l];
        if (b.type !== 'turret' && b.type !== 'mortar') continue;
        b.cd = Math.max(0, (b.cd || 0) - dt);
        const sx = x + 0.5, sy = y + 0.5;
        const range = b.type === 'turret' ? CFG.TURRET_RANGE : CFG.MORTAR_RANGE;
        const best = findTurretTarget(g, b, sx, sy, range);
        if (!best) continue;
        b.aim = Math.atan2(best.y - sy, best.x - sx);
        markTile(g, x, y);
        if (b.cd > 0) continue;
        if (b.type === 'turret') {
          b.cd = CFG.TURRET_CD;
          const cx = Math.cos(b.aim), cy = Math.sin(b.aim);
          g.projectiles.push({
            x: sx + cx * 0.4, y: sy + cy * 0.4,
            vx: cx * CFG.SHOT_SPEED, vy: cy * CFG.SHOT_SPEED,
            z: l + 1 + CFG.SHOT_HEIGHT, zMax: l + 1 + CFG.SHOT_MAX_Z,
            slope: (Math.random() * 2 - 1) * CFG.SHOT_SPREAD,
            team: b.team, owner: b.owner, dist: 0, srcX: x, srcY: y,
          });
        } else {
          b.cd = CFG.MORTAR_CD;
          g.bombs.push({
            x0: sx, y0: sy, z0: l + 2,
            tx: best.x, ty: best.y,
            x: sx, y: sy, z: l + 1,
            t: 0, dur: CFG.MORTAR_FLIGHT,
            team: b.team, owner: b.owner,
          });
        }
      }
    }
  }
}

// Arcing mortar bombs with AoE explosion
function updateBombs(g, dt) {
  const keep = [];
  for (const b of g.bombs) {
    b.t += dt;
    const u = Math.min(1, b.t / b.dur);
    b.x = b.x0 + (b.tx - b.x0) * u;
    b.y = b.y0 + (b.ty - b.y0) * u;
    b.z = b.z0 * (1 - u) + (b.arc || CFG.MORTAR_ARC) * 4 * u * (1 - u);
    if (u < 1) { keep.push(b); continue; }
    explodeBomb(g, b);
  }
  g.bombs = keep;
}

function explodeBomb(g, b) {
  const r = b.r || CFG.MORTAR_RADIUS;
  const baseDmg = b.dmg || CFG.MORTAR_DMG;
  addEffect(g, { kind: 'boom', x: b.tx, y: b.ty, z: 0.15, r, t: 0.45 });
  // Damage enemy players
  for (const q of g.players) {
    if (!q.alive || q.team === b.team) continue;
    const d = Math.hypot(q.x - b.tx, q.y - b.ty);
    if (d <= r + CFG.PLAYER_RADIUS) {
      const dmg = baseDmg * (1 - 0.5 * Math.min(1, d / r));
      damagePlayer(g, q, dmg, b.owner);
    }
  }
  // Damage enemy blocks & core in blast radius
  const x0 = Math.max(0, Math.floor(b.tx - r)), x1 = Math.min(CFG.COLS - 1, Math.floor(b.tx + r));
  const y0 = Math.max(0, Math.floor(b.ty - r)), y1 = Math.min(CFG.ROWS - 1, Math.floor(b.ty + r));
  const coreHit = [false, false];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x + 0.5 - b.tx, y + 0.5 - b.ty);
      if (d > r) continue;
      const t = tileAt(g, x, y);
      const dmg = baseDmg * (1 - 0.4 * d / r);
      if (t.core >= 0 && t.core !== b.team && !coreHit[t.core]) {
        coreHit[t.core] = true;
        damageCore(g, t.core, dmg);
      } else if (t.layers.length && t.layers[t.layers.length - 1].team !== b.team) {
        damageLayer(g, x, y, t.layers.length - 1, dmg, b.owner);
      } else if (t.floor && t.floor.team !== b.team) {
        damageFloor(g, x, y, dmg, b.owner);
      }
    }
  }
}
