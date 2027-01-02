// Canvas rendering: modern clean 2.5D top-down graphics with cached terrain,
// cast shadows, articulated animated characters, beveled blocks, and glowing effects.

const VIS = {
  groundCanvas: null,
  groundW: 0,
  groundH: 0,
  groundT: 0,
  anim: {}, // id -> { lx, ly, walk, moving, recoil, lastCd }
  t: 0,
};

function computeView(canvas, availW, availH) {
  const { COLS, ROWS, LIFT, MAX_HEIGHT } = CFG;
  const T = Math.max(8, Math.floor(Math.min(availW / COLS, availH / (ROWS + LIFT * MAX_HEIGHT))));
  const lift = Math.round(T * LIFT);
  canvas.width = T * COLS;
  canvas.height = T * ROWS + lift * MAX_HEIGHT;
  return { T, lift, ox: 0, oy: lift * MAX_HEIGHT };
}

// Mouse -> tile, taking block tops (lifted) into account
function pickTile(g, view, mx, my) {
  const { T, lift, ox, oy } = view;
  const tx = Math.floor((mx - ox) / T);
  const baseRow = Math.floor((my - oy) / T);
  for (let d = CFG.MAX_HEIGHT; d >= 0; d--) {
    const r = baseRow + d;
    if (!tileAt(g, tx, r)) continue;
    const h = Math.min(heightAt(g, tx, r), CFG.MAX_HEIGHT);
    if (h < d) continue;
    const top = oy + r * T - h * lift;
    if (my >= top && my < top + T) return { x: tx, y: r };
  }
  if (!tileAt(g, tx, baseRow)) return null;
  return { x: tx, y: baseRow };
}

// Deterministic tiny hash for subtle ground variation (grass tufts, pebbles)
function tileHash(x, y, s) {
  let n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// Pre-render the static ground layer onto an offscreen canvas for crisp 60 FPS
function ensureGroundCache(g, view) {
  const { T, ox, oy } = view;
  const { COLS, ROWS } = CFG;
  const W = T * COLS, H = T * ROWS + oy;
  if (VIS.groundCanvas && VIS.groundW === W && VIS.groundH === H && VIS.groundT === T) {
    return VIS.groundCanvas;
  }
  const off = document.createElement('canvas');
  off.width = W;
  off.height = H;
  const c = off.getContext('2d');
  VIS.groundCanvas = off;
  VIS.groundW = W;
  VIS.groundH = H;
  VIS.groundT = T;

  // Top backdrop above map (where tall blocks & cores extend)
  c.fillStyle = '#0e131b';
  c.fillRect(0, 0, W, H);

  // Subtle turf tiles + micro grass/stone texture
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const z = zoneOf(x), px = ox + x * T, py = oy + y * T;
      const alt = (x + y) % 2;
      if (z === -1) {
        c.fillStyle = alt ? '#cbb990' : '#c3b086';
        c.fillRect(px, py, T, T);
        // Subtle sandstone slab joint
        c.strokeStyle = 'rgba(90,72,42,0.12)';
        c.lineWidth = 1;
        c.strokeRect(px + 0.5, py + 0.5, T - 1, T - 1);
        // Occasional tiny pebble
        if (tileHash(x, y, 1) > 0.72) {
          c.fillStyle = 'rgba(110,92,62,0.22)';
          c.beginPath();
          c.arc(px + T * (0.25 + tileHash(x, y, 2) * 0.5), py + T * (0.25 + tileHash(x, y, 3) * 0.5), Math.max(1.2, T * 0.06), 0, Math.PI * 2);
          c.fill();
        }
      } else {
        // Rich stylized meadow grass with gentle team-side hue shift
        if (z === 0) c.fillStyle = alt ? '#4f8f54' : '#4a884f';
        else c.fillStyle = alt ? '#5e8b4c' : '#588447';
        c.fillRect(px, py, T, T);
        c.fillStyle = z === 0 ? 'rgba(56,130,246,0.09)' : 'rgba(239,68,68,0.09)';
        c.fillRect(px, py, T, T);

        // Very subtle grass blades on ~35% of tiles so arena stays clean
        if (tileHash(x, y, 4) > 0.65) {
          const gx = px + T * (0.22 + tileHash(x, y, 5) * 0.56);
          const gy = py + T * (0.3 + tileHash(x, y, 6) * 0.45);
          const gh = Math.max(2, T * 0.14);
          c.strokeStyle = 'rgba(255,255,255,0.11)';
          c.lineWidth = 1.2;
          c.beginPath();
          c.moveTo(gx, gy); c.lineTo(gx - gh * 0.4, gy - gh);
          c.moveTo(gx + 1.5, gy); c.lineTo(gx + 1.5 + gh * 0.35, gy - gh * 0.85);
          c.stroke();
        }
      }
    }
  }

  // Neutral strip styling: soft diagonal lines, stone curb borders, and center emblem
  const nx0 = ox + CFG.NEUTRAL[0] * T;
  const nw = (CFG.NEUTRAL[1] - CFG.NEUTRAL[0] + 1) * T;
  c.save();
  c.beginPath();
  c.rect(nx0, oy, nw, ROWS * T);
  c.clip();
  c.strokeStyle = 'rgba(85,68,38,0.08)';
  c.lineWidth = Math.max(2, T * 0.12);
  for (let i = -ROWS * T; i < nw + ROWS * T; i += Math.max(12, T * 0.7)) {
    c.beginPath(); c.moveTo(nx0 + i, oy); c.lineTo(nx0 + i + ROWS * T, oy + ROWS * T); c.stroke();
  }
  c.restore();

  // Center tactical dividing line + mid-field ring
  const midX = nx0 + nw / 2, midY = oy + (ROWS * T) / 2;
  c.strokeStyle = 'rgba(255,255,255,0.22)';
  c.lineWidth = 2;
  c.setLineDash([T * 0.35, T * 0.25]);
  c.beginPath(); c.moveTo(midX, oy + 4); c.lineTo(midX, oy + ROWS * T - 4); c.stroke();
  c.setLineDash([]);
  c.beginPath(); c.arc(midX, midY, T * 1.6, 0, Math.PI * 2); c.stroke();
  c.fillStyle = 'rgba(255,255,255,0.12)';
  c.beginPath(); c.arc(midX, midY, T * 0.35, 0, Math.PI * 2); c.fill();

  // Curbstone borders between neutral zone and team halves
  c.fillStyle = 'rgba(30,36,46,0.45)';
  c.fillRect(nx0 - 2, oy, 3, ROWS * T);
  c.fillRect(nx0 + nw - 1, oy, 3, ROWS * T);
  c.fillStyle = 'rgba(255,255,255,0.18)';
  c.fillRect(nx0 + 1, oy, 1.5, ROWS * T);
  c.fillRect(nx0 + nw + 2, oy, 1.5, ROWS * T);

  // Spawn pads (sleek tactical rings)
  for (let team = 0; team < 2; team++) {
    for (const s of g.spawns[team]) {
      const cx = ox + (s.x + 0.5) * T, cy = oy + (s.y + 0.5) * T;
      c.fillStyle = 'rgba(15,20,28,0.38)';
      c.beginPath(); c.arc(cx, cy, T * 0.44, 0, Math.PI * 2); c.fill();
      c.strokeStyle = TEAMS[team].color;
      c.lineWidth = Math.max(2, T * 0.08);
      c.beginPath(); c.arc(cx, cy, T * 0.38, 0, Math.PI * 2); c.stroke();
      c.fillStyle = team === 0 ? 'rgba(59,130,246,0.22)' : 'rgba(239,68,68,0.22)';
      c.beginPath(); c.arc(cx, cy, T * 0.3, 0, Math.PI * 2); c.fill();
      c.fillStyle = 'rgba(255,255,255,0.5)';
      c.beginPath(); c.arc(cx, cy, T * 0.08, 0, Math.PI * 2); c.fill();
    }
  }

  // Subtle ambient vignette along top & bottom edges of the arena
  const topGrad = c.createLinearGradient(0, oy, 0, oy + T * 1.4);
  topGrad.addColorStop(0, 'rgba(0,0,0,0.22)');
  topGrad.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = topGrad;
  c.fillRect(ox, oy, W, T * 1.4);

  const botGrad = c.createLinearGradient(0, oy + ROWS * T - T * 1.2, 0, oy + ROWS * T);
  botGrad.addColorStop(0, 'rgba(0,0,0,0)');
  botGrad.addColorStop(1, 'rgba(0,0,0,0.2)');
  c.fillStyle = botGrad;
  c.fillRect(ox, oy + ROWS * T - T * 1.2, W, T * 1.2);

  return off;
}

function updateVisualAnim(g) {
  VIS.t = performance.now() / 1000;
  for (const p of g.players) {
    let a = VIS.anim[p.id];
    if (!a) {
      a = { lx: p.x, ly: p.y, walk: 0, moving: 0, recoil: 0, lastCd: 0 };
      VIS.anim[p.id] = a;
    }
    const dist = Math.hypot(p.x - a.lx, p.y - a.ly);
    if (dist > 0.002 && dist < 2) {
      a.walk += dist * 5.2;
      a.moving = Math.min(1, a.moving + 0.25);
    } else {
      a.moving = Math.max(0, a.moving - 0.18);
    }
    a.lx = p.x;
    a.ly = p.y;
    // Trigger weapon recoil when shootCd jumps up (works on host/solo)
    if (p.shootCd > a.lastCd + 0.05) a.recoil = 1;
    a.lastCd = p.shootCd;
    a.recoil = Math.max(0, a.recoil - 0.14);
  }
}

function render(ctx, g, view, ui) {
  updateVisualAnim(g);
  const { T, lift, ox, oy } = view;
  const { COLS, ROWS } = CFG;
  const local = g.players.find(p => p.id === g.localId);

  // Draw cached terrain
  const ground = ensureGroundCache(g, view);
  ctx.drawImage(ground, 0, 0);

  const showBuild = (g.phase === 'build' || (g.phase === 'battle' && ui.buildMode)) && local && local.alive;

  // Dim the side you can't edit (build phase only)
  if (g.phase === 'build' && local) {
    const ex = local.team === 0 ? CFG.NEUTRAL[1] + 1 : 0;
    const ew = local.team === 0 ? COLS - ex : CFG.NEUTRAL[0];
    ctx.fillStyle = 'rgba(10,14,22,0.26)';
    ctx.fillRect(ox + ex * T, oy, ew * T, ROWS * T);
  }

  // Soft glowing reach ring when building
  if (showBuild && local) {
    const lx = ox + local.x * T, ly = oy + local.y * T;
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.34)';
    ctx.setLineDash([6, 5]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(lx, ly, CFG.REACH * T, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    ctx.fill();
    ctx.restore();
  }

  // Pre-pass: soft directional cast shadows for stacked blocks & cores (top-left light -> bottom-right shadow)
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const t = tileAt(g, x, y);
      if (!t.layers.length) continue;
      const sh = t.layers.length * T * 0.14;
      ctx.fillRect(ox + x * T + sh * 0.7, oy + y * T + sh * 0.55, T, T);
    }
  }
  for (const c of g.cores) {
    const sh = T * 0.35;
    ctx.fillRect(ox + c.x * T + sh, oy + c.y * T + sh * 0.7, c.w * T, c.h * T);
  }

  // Rows back-to-front: floor items, blocks, cores, players (sorted by y inside each row)
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const t = tileAt(g, x, y), px = ox + x * T, py = oy + y * T;
      if (t.floor) drawFloorItem(ctx, px, py, T, lift, t.floor.type, x, y);
      for (let l = 0; l < t.layers.length; l++) {
        const b = t.layers[l];
        drawBlock(ctx, px, py, T, lift, l, b.type, b.hp / BLOCKS[b.type].hp, b, x, y);
      }
    }
    for (const c of g.cores) if (c.y + c.h - 1 === y) drawCore(ctx, c, view);

    const rowPlayers = [];
    for (const p of g.players) {
      if (Math.floor(p.y) !== y || !p.alive) continue;
      if (local && p.id !== local.id && !canSee(g, local, p)) continue;
      rowPlayers.push(p);
    }
    rowPlayers.sort((a, b) => a.y - b.y);
    for (const p of rowPlayers) {
      ctx.save();
      const baseAlpha = inBush(g, p) ? 0.52 : 1;
      // Flash while invincible after respawning
      const invulnAlpha = p.invulnT > 0 ? (Math.floor(VIS.t * 10) % 2 === 0 ? 0.35 : 1) : 1;
      ctx.globalAlpha = baseAlpha * invulnAlpha;
      drawPlayer(ctx, g, p, view, p.id === g.localId);
      ctx.restore();
    }
  }

  // Projectiles: glowing directional energy tracers with ground shadows
  for (const pr of g.projectiles) {
    const sx = ox + pr.x * T, gy = oy + pr.y * T;
    const h = Math.min(heightAt(g, Math.floor(pr.x), Math.floor(pr.y)), CFG.MAX_HEIGHT);
    const py = gy - pr.z * lift;
    const ang = pr.ang != null ? pr.ang : (pr.vx != null ? Math.atan2(pr.vy, pr.vx) : 0);

    // Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(sx, gy - h * lift, T * 0.14, T * 0.06, 0, 0, Math.PI * 2);
    ctx.fill();

    // Tracer bolt
    ctx.save();
    ctx.translate(sx, py);
    ctx.rotate(ang);
    const tc = TEAMS[pr.team].color;
    // Soft outer glow
    ctx.fillStyle = pr.team === 0 ? 'rgba(96,165,250,0.35)' : 'rgba(248,113,113,0.35)';
    ctx.beginPath();
    ctx.ellipse(-T * 0.06, 0, T * 0.34, T * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    // Tail streak
    const grad = ctx.createLinearGradient(-T * 0.42, 0, T * 0.16, 0);
    grad.addColorStop(0, 'rgba(253,224,71,0)');
    grad.addColorStop(0.65, tc);
    grad.addColorStop(1, '#fef08a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(-T * 0.1, 0, T * 0.28, T * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    // Bright white-gold hot core
    ctx.fillStyle = '#fffbeb';
    ctx.beginPath();
    ctx.ellipse(T * 0.04, 0, T * 0.13, T * 0.065, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Mortar bombs: pulsing target reticle + closing impact ring + arcing iron shell
  for (const b of g.bombs) {
    const tx = ox + b.tx * T, ty = oy + b.ty * T;
    const u = Math.min(1, b.t / b.dur);
    const R = (b.r || CFG.MORTAR_RADIUS) * T;

    // Danger area fill & outer dashed boundary
    ctx.fillStyle = `rgba(239,68,68,${0.08 + 0.16 * u})`;
    ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = `rgba(248,113,113,${0.35 + 0.55 * u})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.arc(tx, ty, R, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    // Closing inner impact ring
    ctx.strokeStyle = `rgba(254,202,202,${0.3 + 0.65 * u})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(tx, ty, Math.max(2, R * (1 - u)), 0, Math.PI * 2); ctx.stroke();

    // Bomb shadow + iron shell
    const sx = ox + b.x * T, gy = oy + b.y * T;
    const by = gy - b.z * lift;
    ctx.fillStyle = 'rgba(0,0,0,0.32)';
    ctx.beginPath(); ctx.ellipse(sx, gy, T * (0.14 + 0.1 * u), T * (0.08 + 0.05 * u), 0, 0, Math.PI * 2); ctx.fill();

    const br = T * (0.2 + 0.08 * Math.sin(u * Math.PI));
    const bg = ctx.createRadialGradient(sx - br * 0.3, by - br * 0.3, br * 0.1, sx, by, br);
    bg.addColorStop(0, '#525b68');
    bg.addColorStop(0.65, '#1e242c');
    bg.addColorStop(1, '#0b0e14');
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.arc(sx, by, br, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = TEAMS[b.team].color;
    ctx.lineWidth = 2;
    ctx.stroke();
    // Glowing fuse spark
    ctx.fillStyle = '#fde047';
    ctx.beginPath(); ctx.arc(sx + br * 0.45, by - br * 0.55, br * 0.32, 0, Math.PI * 2); ctx.fill();
  }

  // Visual effects
  for (const e of g.effects) {
    const ex = ox + e.x * T, ey = oy + e.y * T - e.z * lift;
    if (e.kind === 'hit') {
      const a = e.t / 0.15;
      ctx.fillStyle = `rgba(255,248,210,${a})`;
      ctx.beginPath(); ctx.arc(ex, ey, T * (0.34 - a * 0.14), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(251,191,36,${a})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(ex, ey, T * (0.45 - a * 0.25), 0, Math.PI * 2); ctx.stroke();
    } else if (e.kind === 'boom') {
      const a = e.t / 0.45;
      const p = 1 - a;
      const rad = e.r * T * (0.35 + p * 0.72);
      const eg = ctx.createRadialGradient(ex, ey, rad * 0.1, ex, ey, rad);
      eg.addColorStop(0, `rgba(255,251,235,${a * 0.95})`);
      eg.addColorStop(0.45, `rgba(251,146,60,${a * 0.75})`);
      eg.addColorStop(1, `rgba(220,38,38,0)`);
      ctx.fillStyle = eg;
      ctx.beginPath(); ctx.arc(ex, ey, rad, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(254,240,138,${a * 0.9})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(ex, ey, e.r * T * (0.4 + p * 0.65), 0, Math.PI * 2); ctx.stroke();
    } else if (e.kind === 'break') {
      const a = e.t / 0.3;
      const s = (0.3 - e.t) * T * 3.2;
      ctx.save();
      ctx.globalAlpha = a;
      for (const [dx, dy, rot] of [[-1, -0.8, 0.4], [1, -0.9, -0.6], [-0.8, 1, 0.8], [0.9, 0.8, -0.4], [0, -1.1, 0.2]]) {
        ctx.save();
        ctx.translate(ex + dx * s, ey + dy * s);
        ctx.rotate(rot + s * 0.1);
        ctx.fillStyle = e.color;
        ctx.fillRect(-T * 0.1, -T * 0.08, T * 0.2, T * 0.16);
        ctx.strokeStyle = 'rgba(0,0,0,0.4)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(-T * 0.1, -T * 0.08, T * 0.2, T * 0.16);
        ctx.restore();
      }
      ctx.restore();
    } else if (e.kind === 'poof') {
      const a = e.t / 0.4;
      const rad = T * (0.35 + (1 - a) * 0.85);
      ctx.strokeStyle = `rgba(255,255,255,${a * 0.85})`;
      ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(ex, ey - lift, rad, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = `rgba(226,232,240,${a * 0.35})`;
      ctx.beginPath(); ctx.arc(ex, ey - lift, rad * 0.65, 0, Math.PI * 2); ctx.fill();
    } else if (e.kind === 'text') {
      const a = Math.min(1, e.t / 0.45);
      ctx.save();
      ctx.globalAlpha = a;
      ctx.font = `800 ${Math.max(12, Math.floor(T * 0.48))}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      const ty = ey - (0.8 - e.t) * T * 1.6;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0,0,0,0.85)';
      ctx.strokeText(e.text, ex, ty);
      ctx.fillStyle = '#fde047';
      ctx.fillText(e.text, ex, ty);
      ctx.restore();
    }
  }

  // Hover build preview
  if (ui.hover && local && showBuild) drawPreview(ctx, g, view, local, ui);
}

function drawBlock(ctx, px, py, T, lift, level, type, hpFrac = 1, meta = null, gx = 0, gy = 0) {
  const def = BLOCKS[type];
  const hUnits = def.tall ? CFG.MAX_HEIGHT : 1;
  const wallH = hUnits * lift;
  const top = py - (level + hUnits) * lift;

  // Front face (vertical shaded wall)
  const frontGrad = ctx.createLinearGradient(px, top + T, px, top + T + wallH);
  frontGrad.addColorStop(0, def.side);
  frontGrad.addColorStop(1, '#1d222b');
  ctx.fillStyle = frontGrad;
  ctx.fillRect(px, top + T, T, wallH);

  // Subtle ambient occlusion line between stacked layers
  ctx.fillStyle = 'rgba(0,0,0,0.28)';
  ctx.fillRect(px, top + T, T, Math.max(1.5, lift * 0.14));

  // Top face
  const topGrad = ctx.createLinearGradient(px, top, px + T, top + T);
  topGrad.addColorStop(0, def.color);
  topGrad.addColorStop(1, def.side);
  ctx.fillStyle = def.color;
  ctx.fillRect(px, top, T, T);

  if (type === 'wood') {
    // Rich timber planks + wood grain + rivets
    ctx.fillStyle = level === 1 ? '#d49a5d' : '#c48a4e';
    ctx.fillRect(px, top, T, T);
    ctx.fillStyle = '#855527';
    ctx.fillRect(px, top + T, T, lift);
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(px, top + T + lift * 0.6, T, lift * 0.4);

    // Horizontal plank seams on top
    ctx.strokeStyle = 'rgba(72,38,10,0.5)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) {
      const ly = top + (i * T) / 4;
      ctx.beginPath(); ctx.moveTo(px + 1, ly); ctx.lineTo(px + T - 1, ly); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,225,180,0.18)';
      ctx.beginPath(); ctx.moveTo(px + 1, ly + 1); ctx.lineTo(px + T - 1, ly + 1); ctx.stroke();
      ctx.strokeStyle = 'rgba(72,38,10,0.5)';
    }
    // Vertical plank joints on front face
    ctx.beginPath();
    ctx.moveTo(px + T * 0.35, top + T); ctx.lineTo(px + T * 0.35, top + T + lift);
    ctx.moveTo(px + T * 0.72, top + T); ctx.lineTo(px + T * 0.72, top + T + lift);
    ctx.stroke();
    // Tiny corner nails
    ctx.fillStyle = 'rgba(55,30,10,0.6)';
    for (const [nx, ny] of [[0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86]]) {
      ctx.fillRect(px + nx * T - 1, top + ny * T - 1, 2, 2);
    }
  } else if (type === 'stone') {
    // Fortress ashlar stone masonry
    ctx.fillStyle = level === 1 ? '#b2bcc9' : '#9aa5b4';
    ctx.fillRect(px, top, T, T);
    ctx.fillStyle = '#5e6877';
    ctx.fillRect(px, top + T, T, lift);
    ctx.fillStyle = 'rgba(0,0,0,0.2)';
    ctx.fillRect(px, top + T + lift * 0.55, T, lift * 0.45);

    // Chiseled top blocks
    ctx.strokeStyle = 'rgba(40,48,60,0.42)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, top + T * 0.5); ctx.lineTo(px + T, top + T * 0.5);
    ctx.moveTo(px + T * 0.55, top); ctx.lineTo(px + T * 0.55, top + T * 0.5);
    ctx.moveTo(px + T * 0.32, top + T * 0.5); ctx.lineTo(px + T * 0.32, top + T);
    // Brick seam on front face
    ctx.moveTo(px, top + T + lift * 0.5); ctx.lineTo(px + T, top + T + lift * 0.5);
    ctx.moveTo(px + T * 0.5, top + T); ctx.lineTo(px + T * 0.5, top + T + lift * 0.5);
    ctx.stroke();
    // Subtle stone highlight flecks
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fillRect(px + T * 0.08, top + T * 0.08, T * 0.4, T * 0.14);
    ctx.fillRect(px + T * 0.38, top + T * 0.58, T * 0.5, T * 0.14);
  } else if (type === 'turret' || type === 'mortar') {
    // Armored steel base plate
    ctx.fillStyle = type === 'turret' ? '#495464' : '#4a5244';
    ctx.fillRect(px, top, T, T);
    ctx.fillStyle = type === 'turret' ? '#2c3440' : '#2d3329';
    ctx.fillRect(px, top + T, T, wallH);

    // Corner armor bolts
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    for (const [bx, by] of [[0.14, 0.14], [0.86, 0.14], [0.14, 0.86], [0.86, 0.86]]) {
      ctx.beginPath(); ctx.arc(px + bx * T, top + by * T, Math.max(1.2, T * 0.045), 0, Math.PI * 2); ctx.fill();
    }

    const cx = px + T / 2, cy = top + T / 2;
    const tc = meta && meta.team != null ? TEAMS[meta.team].color : '#94a3b8';
    const aim = meta && meta.aim != null ? meta.aim : 0;

    // Turret swivel ring + shadow
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath(); ctx.arc(cx + 1, cy + 2, T * 0.39, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#333b47';
    ctx.beginPath(); ctx.arc(cx, cy, T * 0.36, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(aim);
    if (type === 'turret') {
      // Heavy twin-rail gun barrel
      ctx.fillStyle = '#1e242c';
      ctx.fillRect(T * 0.08, -T * 0.13, T * 0.42, T * 0.26);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(T * 0.1, -T * 0.09, T * 0.38, T * 0.06);
      ctx.fillRect(T * 0.1, T * 0.03, T * 0.38, T * 0.06);
      // Muzzle brake
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(T * 0.45, -T * 0.12, T * 0.09, T * 0.24);
      // Team-colored armored turret housing
      ctx.fillStyle = tc;
      roundRectPath(ctx, -T * 0.26, -T * 0.22, T * 0.44, T * 0.44, T * 0.1);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // Glowing targeting optic
      ctx.fillStyle = '#fef08a';
      ctx.beginPath(); ctx.arc(T * 0.06, 0, T * 0.075, 0, Math.PI * 2); ctx.fill();
    } else {
      // Mortar armored ring + chunky tilted artillery cannon
      ctx.fillStyle = tc;
      ctx.beginPath(); ctx.arc(0, 0, T * 0.27, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.5; ctx.stroke();
      // Wide mortar tube
      const mg = ctx.createLinearGradient(0, -T * 0.2, 0, T * 0.2);
      mg.addColorStop(0, '#5a6354');
      mg.addColorStop(0.5, '#30362d');
      mg.addColorStop(1, '#1a1e18');
      ctx.fillStyle = mg;
      roundRectPath(ctx, -T * 0.14, -T * 0.19, T * 0.54, T * 0.38, T * 0.08);
      ctx.fill();
      ctx.strokeStyle = '#0b0e14'; ctx.lineWidth = 1.5; ctx.stroke();
      // Brass reinforcement band + deep dark bore
      ctx.fillStyle = '#d97706';
      ctx.fillRect(T * 0.12, -T * 0.19, T * 0.07, T * 0.38);
      ctx.fillStyle = '#07090c';
      ctx.beginPath(); ctx.ellipse(T * 0.34, 0, T * 0.09, T * 0.13, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 1.2; ctx.stroke();
    }
    ctx.restore();
  }

  // Crisp 3D top-left sunlit bevel & subtle outer border
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.fillRect(px + 1, top + 1, T - 2, Math.max(1.5, T * 0.07));
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  ctx.fillRect(px + 1, top + 1, Math.max(1.5, T * 0.06), T - 2);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(px + 1, top + T - 2, T - 2, 2);

  // Damage cracks & wear
  if (hpFrac < 1) {
    ctx.fillStyle = `rgba(15,10,10,${(1 - hpFrac) * 0.34})`;
    ctx.fillRect(px, top, T, T + wallH);
    ctx.strokeStyle = 'rgba(15,18,24,0.75)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px + T * 0.2, top + T * 0.16);
    ctx.lineTo(px + T * 0.48, top + T * 0.48);
    ctx.lineTo(px + T * 0.36, top + T * 0.84);
    if (hpFrac < 0.55) {
      ctx.moveTo(px + T * 0.48, top + T * 0.48);
      ctx.lineTo(px + T * 0.84, top + T * 0.38);
      ctx.moveTo(px + T * 0.42, top + T + lift * 0.2);
      ctx.lineTo(px + T * 0.56, top + T + lift * 0.8);
    }
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(10,14,20,0.48)';
  ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, top + 0.5, T - 1, T + wallH - 1);
}

function drawFloorItem(ctx, px, py, T, lift, type, gx = 0, gy = 0) {
  if (type === 'bush') {
    const sway = Math.sin(VIS.t * 2.2 + gx * 0.9 + gy * 1.3) * T * 0.025;
    // Soft ground shadow
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.beginPath();
    ctx.ellipse(px + T * 0.52, py + T * 0.62, T * 0.44, T * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    // Deep shadow leaves
    ctx.fillStyle = '#1f5c2e';
    for (const [dx, dy, r] of [[0.28, 0.46, 0.27], [0.72, 0.46, 0.27], [0.5, 0.65, 0.3], [0.5, 0.34, 0.25]]) {
      ctx.beginPath();
      ctx.arc(px + dx * T + sway, py + dy * T - lift * 0.38, r * T, 0, Math.PI * 2);
      ctx.fill();
    }
    // Mid lush emerald leaves
    ctx.fillStyle = '#2e8540';
    for (const [dx, dy, r] of [[0.3, 0.4, 0.21], [0.7, 0.4, 0.21], [0.5, 0.57, 0.23], [0.48, 0.3, 0.19]]) {
      ctx.beginPath();
      ctx.arc(px + dx * T + sway * 1.3, py + dy * T - lift * 0.45, r * T, 0, Math.PI * 2);
      ctx.fill();
    }
    // Sunlit top leaf highlights
    ctx.fillStyle = '#52b765';
    for (const [dx, dy, r] of [[0.32, 0.34, 0.1], [0.64, 0.35, 0.09], [0.47, 0.49, 0.11]]) {
      ctx.beginPath();
      ctx.arc(px + dx * T + sway * 1.5, py + dy * T - lift * 0.5, r * T, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'spike') {
    // Beveled steel trap plate
    roundRectPath(ctx, px + 2, py + 2, T - 4, T - 4, 4);
    ctx.fillStyle = '#474f5c';
    ctx.fill();
    ctx.strokeStyle = '#1f242c';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    // Subtle crimson hazard trim
    ctx.strokeStyle = 'rgba(239,68,68,0.65)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 4, py + 4, T - 8, T - 8);
    // 3x3 metallic pyramid spikes with highlights
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const cx = px + (i + 0.5) * T / 3;
        const cy = py + (j + 0.5) * T / 3;
        const s = T / 8.5;
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.beginPath(); ctx.arc(cx + 1, cy + 1.5, s * 0.9, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath(); ctx.moveTo(cx, cy - s * 1.45); ctx.lineTo(cx + s, cy + s * 0.8); ctx.lineTo(cx - s, cy + s * 0.8); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#f1f5f9';
        ctx.beginPath(); ctx.moveTo(cx, cy - s * 1.45); ctx.lineTo(cx, cy + s * 0.8); ctx.lineTo(cx - s, cy + s * 0.8); ctx.closePath(); ctx.fill();
      }
    }
  } else if (type === 'mud') {
    // Organic rounded mud bog with wet glossy sheen
    ctx.fillStyle = '#5c3f26';
    roundRectPath(ctx, px + 1, py + 1, T - 2, T - 2, T * 0.24);
    ctx.fill();
    ctx.fillStyle = '#472f1b';
    ctx.beginPath();
    ctx.ellipse(px + T * 0.36, py + T * 0.4, T * 0.26, T * 0.17, 0.2, 0, Math.PI * 2);
    ctx.ellipse(px + T * 0.66, py + T * 0.68, T * 0.24, T * 0.16, -0.3, 0, Math.PI * 2);
    ctx.fill();
    // Glossy water reflection highlights
    ctx.fillStyle = 'rgba(180,145,110,0.38)';
    ctx.beginPath();
    ctx.ellipse(px + T * 0.31, py + T * 0.35, T * 0.11, T * 0.045, 0.2, 0, Math.PI * 2);
    ctx.ellipse(px + T * 0.62, py + T * 0.63, T * 0.09, T * 0.038, -0.3, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCore(ctx, c, view) {
  const { T, lift, ox, oy } = view;
  const px = ox + c.x * T, py = oy + c.y * T, w = c.w * T, h = c.h * T;
  const L = CFG.CORE_LEVELS;
  const top = py - L * lift;
  const pulse = 0.5 + 0.5 * Math.sin(VIS.t * 3.5);
  const tc = TEAMS[c.team].color;
  const lightCol = c.team === 0 ? '#93c5fd' : '#fca5a5';
  const darkCol = c.team === 0 ? '#1e3a8a' : '#7f1d1d';

  // Heavy armored pedestal front face
  const faceGrad = ctx.createLinearGradient(px, top + h, px, top + h + L * lift);
  faceGrad.addColorStop(0, '#333c4a');
  faceGrad.addColorStop(1, '#141922');
  ctx.fillStyle = faceGrad;
  ctx.fillRect(px, top + h, w, L * lift);

  // Team energy vents on front pedestal
  ctx.fillStyle = c.hitT > 0 ? '#fff' : tc;
  ctx.globalAlpha = 0.65 + 0.3 * pulse;
  ctx.fillRect(px + w * 0.16, top + h + L * lift * 0.25, w * 0.22, L * lift * 0.5);
  ctx.fillRect(px + w * 0.62, top + h + L * lift * 0.25, w * 0.22, L * lift * 0.5);
  ctx.globalAlpha = 1;

  // Armored top housing
  ctx.fillStyle = c.hitT > 0 ? '#fff' : '#252d3a';
  ctx.fillRect(px, top, w, h);
  ctx.strokeStyle = tc;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(px + 2, top + 2, w - 4, h - 4);

  // Glowing radial aura around crystal
  const cx = px + w / 2, cy = top + h / 2;
  const aura = ctx.createRadialGradient(cx, cy, w * 0.05, cx, cy, w * 0.48);
  aura.addColorStop(0, c.team === 0 ? `rgba(147,197,253,${0.65 + 0.25 * pulse})` : `rgba(252,165,165,${0.65 + 0.25 * pulse})`);
  aura.addColorStop(0.55, c.team === 0 ? 'rgba(59,130,246,0.35)' : 'rgba(239,68,68,0.35)');
  aura.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = aura;
  ctx.beginPath(); ctx.arc(cx, cy, w * 0.48, 0, Math.PI * 2); ctx.fill();

  // Faceted energy crystal
  const cr = w * (0.31 + 0.02 * pulse);
  ctx.fillStyle = c.hitT > 0 ? '#fff' : tc;
  ctx.beginPath();
  ctx.moveTo(cx, cy - cr); ctx.lineTo(cx + cr * 0.85, cy);
  ctx.lineTo(cx, cy + cr); ctx.lineTo(cx - cr * 0.85, cy);
  ctx.closePath();
  ctx.fill();
  // Crystal shaded & sunlit facets
  ctx.fillStyle = lightCol;
  ctx.beginPath();
  ctx.moveTo(cx, cy - cr); ctx.lineTo(cx, cy); ctx.lineTo(cx - cr * 0.85, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = darkCol;
  ctx.beginPath();
  ctx.moveTo(cx, cy + cr); ctx.lineTo(cx + cr * 0.85, cy); ctx.lineTo(cx, cy);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(cx - cr * 0.16, cy - cr * 0.22, cr * 0.18, 0, Math.PI * 2); ctx.fill();

  // Outer frame
  ctx.strokeStyle = '#0b0f17';
  ctx.lineWidth = 2;
  ctx.strokeRect(px, top, w, h + L * lift);

  // Sleek rounded Core HP bar
  const frac = Math.max(0, c.hp / CFG.CORE_HP);
  const bw = w + 6, bh = 8, bx = px - 3, by = top - 14;
  roundRectPath(ctx, bx, by, bw, bh, 4);
  ctx.fillStyle = 'rgba(10,14,22,0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();
  if (frac > 0) {
    roundRectPath(ctx, bx + 1.5, by + 1.5, (bw - 3) * frac, bh - 3, 2.5);
    ctx.fillStyle = frac > 0.35 ? '#22c55e' : '#ef4444';
    ctx.fill();
  }
  ctx.font = `800 ${Math.max(10, Math.floor(T * 0.42))}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(0,0,0,0.8)';
  ctx.strokeText('CORE', cx, by - 4);
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('CORE', cx, by - 4);
}

// Realistic stylized articulated tactical soldier (top-down 3/4 view)
const SKIN_TONES = ['#f1c29b', '#e2ac82', '#d2956b', '#f3ccb0'];

function drawPlayer(ctx, g, p, view, isLocal) {
  const { T, lift, ox, oy } = view;
  const cx = ox + p.x * T;
  const gy = oy + p.y * T - p.elev * lift; // feet position
  const r = CFG.PLAYER_RADIUS * T;
  const groundElev = footprintMaxHeight(g, p.x, p.y);
  const sy = oy + p.y * T - groundElev * lift;
  const air = Math.max(0, p.elev - groundElev);

  const anim = VIS.anim[p.id] || { walk: 0, moving: 0, recoil: 0 };
  const stride = Math.sin(anim.walk) * anim.moving;
  const bob = Math.abs(Math.sin(anim.walk)) * anim.moving * T * 0.06;

  const isShotgun = p.char === 'shotgun';
  const isSniper = p.char === 'sniper';
  const isGrenade = p.char === 'grenade';
  const bodyH = lift * 1.95; // ~2 blocks tall visually
  const cos = Math.cos(p.aim), sin = Math.sin(p.aim);
  const facingUp = sin < -0.25;
  const hitFlash = p.hitT > 0;

  // Team uniform palette
  const vestMain = hitFlash ? '#ffffff' : (p.team === 0 ? '#2563eb' : '#dc2626');
  const vestLight = hitFlash ? '#ffffff' : (p.team === 0 ? '#60a5fa' : '#f87171');
  const vestDark = hitFlash ? '#e2e8f0' : (p.team === 0 ? '#1e3a8a' : '#7f1d1d');
  const pantsCol = hitFlash ? '#f1f5f9' : '#242b38';
  const bootCol = '#11151d';
  const skinCol = hitFlash ? '#ffffff' : SKIN_TONES[p.id % SKIN_TONES.length];
  const helmetCol = hitFlash ? '#ffffff' : (p.team === 0 ? '#1d4ed8' : '#b91c1c');

  // 1. Grounded contact shadow (shrinks slightly when jumping)
  const shScale = Math.max(0.55, 1 - air * 0.25);
  ctx.fillStyle = `rgba(0,0,0,${0.34 * shScale})`;
  ctx.beginPath();
  ctx.ellipse(cx, sy + r * 0.22, r * 1.1 * shScale, r * 0.56 * shScale, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle glowing player ring at feet for local player
  if (isLocal) {
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(cx, sy + r * 0.18, r * 1.25, r * 0.65, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Helper to draw the weapon + two hands gripping it
  const drawWeaponAndArms = () => {
    const shY = gy - bodyH * 0.64 - bob; // shoulder/chest height
    const rec = anim.recoil * T * 0.14;
    ctx.save();
    ctx.translate(cx, shY);
    ctx.rotate(p.aim);
    ctx.translate(-rec, 0);

    // Back sleeve / arm reaching to grip
    ctx.strokeStyle = vestDark;
    ctx.lineWidth = Math.max(3, r * 0.42);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, r * 0.62);
    ctx.lineTo(r * 0.55, r * 0.18);
    ctx.moveTo(0, -r * 0.62);
    ctx.lineTo(r * 0.9, -r * 0.08);
    ctx.stroke();

    if (isShotgun) {
      // Heavy combat shotgun: wood/polymer stock, thick receiver, pump grip & wide barrel
      ctx.fillStyle = '#5c3a21'; // stock
      roundRectPath(ctx, -r * 0.25, -r * 0.2, r * 0.65, r * 0.4, 2);
      ctx.fill();
      ctx.fillStyle = '#1f2937'; // heavy receiver + twin tube barrel
      ctx.fillRect(r * 0.25, -r * 0.2, r * 1.38, r * 0.4);
      ctx.fillStyle = '#4b5563'; // top rib highlight
      ctx.fillRect(r * 0.3, -r * 0.15, r * 1.28, r * 0.1);
      ctx.fillStyle = '#b45309'; // wooden/amber pump forend
      ctx.fillRect(r * 0.72, -r * 0.22, r * 0.45, r * 0.44);
      ctx.fillStyle = '#090d14'; // wide muzzle
      ctx.fillRect(r * 1.56, -r * 0.22, r * 0.14, r * 0.44);
    } else if (isSniper) {
      // Long sleek sniper rifle with magnified scope & suppressor
      ctx.fillStyle = '#1f2630';
      ctx.fillRect(-r * 0.25, -r * 0.13, r * 0.55, r * 0.26);
      ctx.fillStyle = '#334155';
      ctx.fillRect(r * 0.22, -r * 0.14, r * 0.78, r * 0.28);
      ctx.fillStyle = '#cbd5e1'; // extra-long barrel
      ctx.fillRect(r * 0.98, -r * 0.06, r * 1.25, r * 0.12);
      ctx.fillStyle = '#0f172a'; // suppressor / muzzle
      ctx.fillRect(r * 2.1, -r * 0.09, r * 0.28, r * 0.18);
      ctx.fillStyle = '#0f172a'; // long scope
      ctx.fillRect(r * 0.35, -r * 0.22, r * 0.62, r * 0.14);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(r * 0.92, -r * 0.21, r * 0.07, r * 0.12);
    } else if (isGrenade) {
      // Chunky rotary grenade launcher with olive stock & amber drum
      ctx.fillStyle = '#365314';
      roundRectPath(ctx, -r * 0.22, -r * 0.2, r * 0.6, r * 0.4, 2);
      ctx.fill();
      ctx.fillStyle = '#1f2937'; // drum cylinder
      ctx.beginPath(); ctx.arc(r * 0.56, 0, r * 0.3, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#d97706'; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.fillStyle = '#374151'; // wide short tube
      ctx.fillRect(r * 0.72, -r * 0.22, r * 0.72, r * 0.44);
      ctx.fillStyle = '#090d14'; // wide bore muzzle
      ctx.fillRect(r * 1.36, -r * 0.24, r * 0.14, r * 0.48);
    } else {
      // Sleek tactical assault rifle: stock, receiver, optic scope, slender barrel + muzzle brake
      ctx.fillStyle = '#1f2630';
      ctx.fillRect(-r * 0.2, -r * 0.15, r * 0.55, r * 0.3);
      ctx.fillStyle = '#334155'; // receiver
      ctx.fillRect(r * 0.22, -r * 0.17, r * 0.85, r * 0.34);
      ctx.fillStyle = '#94a3b8'; // barrel + metallic highlight
      ctx.fillRect(r * 1.02, -r * 0.08, r * 0.78, r * 0.16);
      ctx.fillStyle = '#0f172a'; // muzzle brake & rail optic
      ctx.fillRect(r * 1.72, -r * 0.12, r * 0.16, r * 0.24);
      ctx.fillRect(r * 0.42, -r * 0.11, r * 0.35, r * 0.22);
    }

    // Gloved hands on trigger & forend
    ctx.fillStyle = '#111827';
    ctx.beginPath();
    ctx.arc(r * 0.5, r * 0.15, r * 0.2, 0, Math.PI * 2);
    ctx.arc(r * 0.96, -r * 0.05, r * 0.2, 0, Math.PI * 2);
    ctx.fill();

    // Crisp muzzle flash burst on recoil
    if (anim.recoil > 0.65) {
      const mx = isShotgun ? r * 1.85 : r * 2.02;
      ctx.fillStyle = 'rgba(254,240,138,0.9)';
      ctx.beginPath();
      ctx.ellipse(mx, 0, r * (isShotgun ? 0.65 : 0.45), r * (isShotgun ? 0.48 : 0.24), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(mx - r * 0.08, 0, r * 0.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };

  // If aiming upwards, draw weapon behind the head/torso for true 3D depth
  if (facingUp) drawWeaponAndArms();

  // 2. Articulated legs & tactical boots
  const legSwing = stride * r * 0.48;
  const legLift = air > 0.05 ? r * 0.22 : 0;
  const legW = r * 0.42, legH = bodyH * 0.42;
  const hipY = gy - legH - bob * 0.5 - legLift;
  // Left & right legs
  ctx.fillStyle = pantsCol;
  roundRectPath(ctx, cx - r * 0.52, hipY + legSwing * 0.4, legW, legH, 3); ctx.fill();
  roundRectPath(ctx, cx + r * 0.1, hipY - legSwing * 0.4, legW, legH, 3); ctx.fill();
  // Boots
  ctx.fillStyle = bootCol;
  roundRectPath(ctx, cx - r * 0.56, gy - r * 0.34 + legSwing * 0.45 - legLift, legW + 1.5, r * 0.36, 3); ctx.fill();
  roundRectPath(ctx, cx + r * 0.08, gy - r * 0.34 - legSwing * 0.45 - legLift, legW + 1.5, r * 0.36, 3); ctx.fill();

  // 3. Backpack / heavy gear (visible slightly behind torso)
  const torsoTop = gy - bodyH * 0.88 - bob;
  const torsoH = bodyH * 0.52;
  const torsoW = r * (isShotgun ? 1.85 : 1.62);
  ctx.fillStyle = '#1f2937';
  roundRectPath(ctx, cx - torsoW * 0.46 - cos * r * 0.22, torsoTop + torsoH * 0.12, torsoW * 0.92, torsoH * 0.72, 4);
  ctx.fill();

  // 4. Contoured torso + armored tactical vest
  const tg = ctx.createLinearGradient(cx - torsoW / 2, torsoTop, cx + torsoW / 2, torsoTop + torsoH);
  tg.addColorStop(0, vestLight);
  tg.addColorStop(0.45, vestMain);
  tg.addColorStop(1, vestDark);
  ctx.fillStyle = tg;
  roundRectPath(ctx, cx - torsoW / 2, torsoTop, torsoW, torsoH, r * 0.42);
  ctx.fill();
  ctx.strokeStyle = 'rgba(10,14,22,0.85)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Tactical chest rig / armor plate & utility belt
  ctx.fillStyle = 'rgba(15,23,42,0.42)';
  roundRectPath(ctx, cx - torsoW * 0.32, torsoTop + torsoH * 0.16, torsoW * 0.64, torsoH * 0.5, 3);
  ctx.fill();
  ctx.fillStyle = '#111827';
  ctx.fillRect(cx - torsoW * 0.48, torsoTop + torsoH * 0.78, torsoW * 0.96, Math.max(2, torsoH * 0.16));
  ctx.fillStyle = '#94a3b8'; // belt buckle
  ctx.fillRect(cx - r * 0.16, torsoTop + torsoH * 0.78, r * 0.32, Math.max(2, torsoH * 0.16));

  // Shotgunner armored shoulder pauldrons & ammo bandolier
  if (isShotgun) {
    ctx.fillStyle = vestDark;
    ctx.beginPath();
    ctx.arc(cx - torsoW * 0.48, torsoTop + torsoH * 0.28, r * 0.32, 0, Math.PI * 2);
    ctx.arc(cx + torsoW * 0.48, torsoTop + torsoH * 0.28, r * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx - torsoW * 0.3, torsoTop + torsoH * 0.15);
    ctx.lineTo(cx + torsoW * 0.28, torsoTop + torsoH * 0.74);
    ctx.stroke();
  }

  // 5. Realistic Head + Tactical Helmet + Goggles/Eyes
  const headY = torsoTop - r * 0.42;
  const headR = r * 0.76;

  // Neck shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(cx, torsoTop + 1, headR * 0.65, headR * 0.35, 0, 0, Math.PI * 2); ctx.fill();

  // Skin head with subtle spherical lighting
  const hg = ctx.createRadialGradient(cx - headR * 0.3, headY - headR * 0.3, headR * 0.1, cx, headY, headR);
  hg.addColorStop(0, skinCol);
  hg.addColorStop(1, hitFlash ? '#e2e8f0' : '#a87454');
  ctx.fillStyle = hg;
  ctx.beginPath(); ctx.arc(cx, headY, headR, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(15,20,28,0.85)';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Eyes / face direction when not turned straight away
  if (!facingUp) {
    const ex = cx + cos * headR * 0.38;
    const ey = headY + Math.max(-0.1, sin) * headR * 0.28 + headR * 0.1;
    const perpX = -sin * headR * 0.26, perpY = cos * headR * 0.12;
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(ex - perpX, ey - perpY, Math.max(1.2, headR * 0.13), 0, Math.PI * 2);
    ctx.arc(ex + perpX, ey + perpY, Math.max(1.2, headR * 0.13), 0, Math.PI * 2);
    ctx.fill();
  }

  // Tactical helmet dome
  ctx.fillStyle = helmetCol;
  ctx.beginPath();
  ctx.arc(cx, headY - headR * 0.12, headR * 1.04, Math.PI * 0.98, Math.PI * 2.02);
  ctx.quadraticCurveTo(cx, headY + headR * 0.08, cx - headR * 1.04, headY - headR * 0.12);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Helmet specular highlight + goggles/visor band
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.beginPath();
  ctx.ellipse(cx - headR * 0.28, headY - headR * 0.56, headR * 0.34, headR * 0.15, -0.35, 0, Math.PI * 2);
  ctx.fill();

  if (isShotgun) {
    // Ballistic visor crest on shotgunner helmet
    ctx.fillStyle = '#facc15';
    ctx.fillRect(cx - headR * 0.16, headY - headR * 1.06, headR * 0.32, headR * 0.55);
    ctx.fillStyle = '#1e293b';
    roundRectPath(ctx, cx - headR * 0.72 + cos * headR * 0.18, headY - headR * 0.34, headR * 1.44, headR * 0.32, 3);
    ctx.fill();
  } else if (isSniper) {
    // Sniper hood/scope headset band
    ctx.fillStyle = '#0f172a';
    roundRectPath(ctx, cx - headR * 0.68 + cos * headR * 0.2, headY - headR * 0.44, headR * 1.36, headR * 0.24, 3);
    ctx.fill();
    ctx.fillStyle = '#22d3ee';
    ctx.beginPath(); ctx.arc(cx + cos * headR * 0.34, headY - headR * 0.32, headR * 0.18, 0, Math.PI * 2); ctx.fill();
  } else if (isGrenade) {
    // Grenadier amber-striped tactical helmet band
    ctx.fillStyle = '#d97706';
    ctx.fillRect(cx - headR * 0.85, headY - headR * 0.42, headR * 1.7, headR * 0.2);
    ctx.fillStyle = '#1e293b';
    roundRectPath(ctx, cx - headR * 0.6 + cos * headR * 0.18, headY - headR * 0.38, headR * 1.2, headR * 0.24, 3);
    ctx.fill();
  } else {
    // Tactical goggles resting on helmet front
    const gx = cx + cos * headR * 0.22;
    ctx.fillStyle = '#0f172a';
    roundRectPath(ctx, gx - headR * 0.65, headY - headR * 0.42, headR * 1.3, headR * 0.28, 3);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(gx - headR * 0.48, headY - headR * 0.37, headR * 0.38, headR * 0.18);
    ctx.fillRect(gx + headR * 0.1, headY - headR * 0.37, headR * 0.38, headR * 0.18);
  }

  // Draw weapon in front when facing down/sideways
  if (!facingUp) drawWeaponAndArms();

  // 6. Dynamic melee slash arc
  if (p.meleeT > 0) {
    const a = p.meleeT / 0.15;
    ctx.save();
    ctx.strokeStyle = `rgba(255,255,255,${a * 0.92})`;
    ctx.lineWidth = Math.max(4, T * 0.2 * a);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, gy - bodyH * 0.55, CFG.MELEE_RANGE * T * 0.82, p.aim - 0.95, p.aim + 0.95);
    ctx.stroke();
    ctx.strokeStyle = `rgba(250,204,21,${a * 0.6})`;
    ctx.lineWidth = Math.max(2, T * 0.08);
    ctx.beginPath();
    ctx.arc(cx, gy - bodyH * 0.55, CFG.MELEE_RANGE * T * 0.68, p.aim - 0.8, p.aim + 0.8);
    ctx.stroke();
    ctx.restore();
  }

  // Subtle glowing invincibility shield ring
  if (p.invulnT > 0) {
    ctx.strokeStyle = 'rgba(56,189,248,0.85)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(cx, gy - bodyH * 0.45, r * 1.45, bodyH * 0.65, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 7. Sleek rounded HP bar & clean YOU badge
  let labelY = headY - headR - 6;
  if (g.phase === 'battle') {
    const frac = Math.max(0, p.hp / CFG.PLAYER_HP);
    const bw = T * 1.05, bh = 6;
    roundRectPath(ctx, cx - bw / 2, labelY - bh, bw, bh, 3);
    ctx.fillStyle = 'rgba(10,14,22,0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (frac > 0) {
      roundRectPath(ctx, cx - bw / 2 + 1, labelY - bh + 1, (bw - 2) * frac, bh - 2, 2);
      ctx.fillStyle = frac > 0.35 ? '#22c55e' : '#ef4444';
      ctx.fill();
    }
    labelY -= bh + 4;
  }
  if (isLocal) {
    ctx.font = `800 ${Math.max(10, Math.floor(T * 0.38))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.strokeText('YOU', cx, labelY);
    ctx.fillStyle = '#fde047';
    ctx.fillText('YOU', cx, labelY);
  }
}

function drawPreview(ctx, g, view, p, ui) {
  const { T, lift, ox, oy } = view;
  const { x, y } = ui.hover;
  const t = tileAt(g, x, y);
  if (!t) return;
  const def = BLOCKS[p.selected];
  const res = canPlace(g, p, x, y, p.selected);
  const level = def.stack ? t.layers.length : 0;
  const px = ox + x * T, py = oy + y * T;
  const top = def.stack ? py - (level + (def.tall ? CFG.MAX_HEIGHT : 1)) * lift : py;

  ctx.save();
  ctx.globalAlpha = 0.55;
  if (res.ok) {
    if (def.stack) drawBlock(ctx, px, py, T, lift, level, p.selected, 1, { team: p.team, aim: p.team === 0 ? 0 : Math.PI }, x, y);
    else drawFloorItem(ctx, px, py, T, lift, p.selected, x, y);
  }
  ctx.restore();

  roundRectPath(ctx, px + 1, top + 1, T - 2, T - 2, 3);
  ctx.strokeStyle = res.ok ? '#4ade80' : '#f87171';
  ctx.lineWidth = 2;
  ctx.stroke();

  if (!res.ok && res.reason) {
    ctx.font = `700 ${Math.max(11, Math.floor(T * 0.36))}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    const w = ctx.measureText(res.reason).width + 14;
    const h = Math.max(18, T * 0.55);
    roundRectPath(ctx, px + T / 2 - w / 2, top - h - 5, w, h, 5);
    ctx.fillStyle = 'rgba(15,20,28,0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(248,113,113,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#fca5a5';
    ctx.fillText(res.reason, px + T / 2, top - h * 0.32 - 5);
  }
}
