// Canvas rendering: top-down with a small "lift" per block level for a pseudo-3D look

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

function render(ctx, g, view, ui) {
  const { T, lift, ox, oy } = view;
  const { COLS, ROWS } = CFG;
  const local = g.players.find(p => p.id === g.localId);
  ctx.fillStyle = '#1b1f27';
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

  // Ground
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const z = zoneOf(x), px = ox + x * T, py = oy + y * T;
      const alt = (x + y) % 2;
      if (z === -1) ctx.fillStyle = alt ? '#d6c48c' : '#cfbc84';
      else ctx.fillStyle = alt ? '#6aa84f' : '#64a049';
      ctx.fillRect(px, py, T, T);
      if (z !== -1) { ctx.fillStyle = TEAMS[z].tint; ctx.fillRect(px, py, T, T); }
      const t = tileAt(g, x, y);
      if (t.reserved) {
        ctx.strokeStyle = TEAMS[z].color; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(px + T / 2, py + T / 2, T * 0.35, 0, Math.PI * 2); ctx.stroke();
      }
    }
  }
  // No-build strip hatching + borders
  ctx.save();
  const nx0 = ox + CFG.NEUTRAL[0] * T, nw = (CFG.NEUTRAL[1] - CFG.NEUTRAL[0] + 1) * T;
  ctx.beginPath(); ctx.rect(nx0, oy, nw, ROWS * T); ctx.clip();
  ctx.strokeStyle = 'rgba(0,0,0,0.08)'; ctx.lineWidth = 3;
  for (let i = -ROWS * T; i < nw + ROWS * T; i += 14) {
    ctx.beginPath(); ctx.moveTo(nx0 + i, oy); ctx.lineTo(nx0 + i + ROWS * T, oy + ROWS * T); ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(nx0 - 1, oy, 2, ROWS * T);
  ctx.fillRect(nx0 + nw - 1, oy, 2, ROWS * T);

  const showBuild = (g.phase === 'build' || (g.phase === 'battle' && ui.buildMode)) && local && local.alive;
  // Dim the side you can't edit (build phase only)
  if (g.phase === 'build' && local) {
    const ex = local.team === 0 ? CFG.NEUTRAL[1] + 1 : 0;
    const ew = local.team === 0 ? COLS - ex : CFG.NEUTRAL[0];
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(ox + ex * T, oy, ew * T, ROWS * T);
  }

  // Reach circle
  if (showBuild && local) {
    ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(ox + local.x * T, oy + local.y * T, CFG.REACH * T, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Rows back-to-front: floor items, blocks, cores, players
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const t = tileAt(g, x, y), px = ox + x * T, py = oy + y * T;
      if (t.floor) drawFloorItem(ctx, px, py, T, lift, t.floor.type);
      for (let l = 0; l < t.layers.length; l++) {
        const b = t.layers[l];
        drawBlock(ctx, px, py, T, lift, l, b.type, b.hp / BLOCKS[b.type].hp, b);
      }
    }
    for (const c of g.cores) if (c.y + c.h - 1 === y) drawCore(ctx, c, view);
    for (const p of g.players) {
      if (Math.floor(p.y) !== y || !p.alive) continue;
      if (local && p.id !== local.id && !canSee(g, local, p)) continue;
      ctx.globalAlpha = inBush(g, p) ? 0.55 : 1;
      drawPlayer(ctx, g, p, view, p.id === g.localId);
      ctx.globalAlpha = 1;
    }
  }

  // Projectiles (with ground shadow) and effects
  for (const pr of g.projectiles) {
    const sx = ox + pr.x * T, gy = oy + pr.y * T;
    const h = Math.min(heightAt(g, Math.floor(pr.x), Math.floor(pr.y)), CFG.MAX_HEIGHT);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    ctx.beginPath(); ctx.ellipse(sx, gy - h * lift, T * 0.12, T * 0.07, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fde047'; ctx.strokeStyle = TEAMS[pr.team].color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx, gy - pr.z * lift, T * 0.14, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  // Mortar bombs (warning ring + ground shadow + arcing bomb)
  for (const b of g.bombs) {
    const tx = ox + b.tx * T, ty = oy + b.ty * T;
    const u = Math.min(1, b.t / b.dur);
    ctx.strokeStyle = `rgba(239,68,68,${0.25 + 0.55 * u})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath(); ctx.arc(tx, ty, CFG.MORTAR_RADIUS * T, 0, Math.PI * 2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = `rgba(239,68,68,${0.08 + 0.14 * u})`;
    ctx.fill();
    const sx = ox + b.x * T, gy = oy + b.y * T;
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(sx, gy, T * 0.18, T * 0.1, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1f242c'; ctx.strokeStyle = TEAMS[b.team].color; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(sx, gy - b.z * lift, T * 0.22, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }
  for (const e of g.effects) {
    const ex = ox + e.x * T, ey = oy + e.y * T - e.z * lift;
    if (e.kind === 'hit') {
      ctx.fillStyle = `rgba(255,240,180,${e.t / 0.15})`;
      ctx.beginPath(); ctx.arc(ex, ey, T * (0.4 - e.t), 0, Math.PI * 2); ctx.fill();
    } else if (e.kind === 'boom') {
      const a = e.t / 0.45;
      const rad = e.r * T * (1.05 - a * 0.65);
      ctx.fillStyle = `rgba(251,146,60,${a * 0.65})`;
      ctx.beginPath(); ctx.arc(ex, ey, rad, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(254,240,138,${a})`; ctx.lineWidth = 3;
      ctx.stroke();
    } else if (e.kind === 'break') {
      ctx.fillStyle = e.color; ctx.globalAlpha = e.t / 0.3;
      const s = (0.3 - e.t) * T * 3;
      for (const [dx, dy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) ctx.fillRect(ex + dx * s - T * 0.1, ey + dy * s - T * 0.1, T * 0.2, T * 0.2);
      ctx.globalAlpha = 1;
    } else if (e.kind === 'poof') {
      ctx.strokeStyle = `rgba(255,255,255,${e.t / 0.4})`; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(ex, ey - lift, T * (1 - e.t * 1.5), 0, Math.PI * 2); ctx.stroke();
    } else if (e.kind === 'text') {
      const a = Math.min(1, e.t / 0.5);
      ctx.globalAlpha = a;
      ctx.font = `bold ${Math.max(12, Math.floor(T * 0.45))}px system-ui`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#000';
      ctx.fillText(e.text, ex + 1, ey - (0.8 - e.t) * T * 1.5 + 1);
      ctx.fillStyle = '#facc15';
      ctx.fillText(e.text, ex, ey - (0.8 - e.t) * T * 1.5);
      ctx.globalAlpha = 1;
    }
  }

  // Hover preview
  if (ui.hover && local && showBuild) drawPreview(ctx, g, view, local, ui);
}

function drawBlock(ctx, px, py, T, lift, level, type, hpFrac = 1, meta = null) {
  const def = BLOCKS[type];
  const top = py - (level + 1) * lift;
  ctx.fillStyle = def.side;
  ctx.fillRect(px, top + T, T, lift);
  ctx.fillStyle = def.color;
  ctx.fillRect(px, top, T, T);
  if (type === 'wood') {
    ctx.strokeStyle = 'rgba(80,45,15,0.45)'; ctx.lineWidth = 1;
    for (let i = 1; i < 4; i++) { ctx.beginPath(); ctx.moveTo(px, top + i * T / 4); ctx.lineTo(px + T, top + i * T / 4); ctx.stroke(); }
  } else if (type === 'stone') {
    ctx.fillStyle = 'rgba(0,0,0,0.15)';
    ctx.fillRect(px + T * 0.15, top + T * 0.2, T * 0.25, T * 0.2);
    ctx.fillRect(px + T * 0.55, top + T * 0.55, T * 0.3, T * 0.22);
  } else if (type === 'turret' || type === 'mortar') {
    const cx = px + T / 2, cy = top + T / 2;
    const tc = meta && meta.team != null ? TEAMS[meta.team].color : '#9ca3af';
    const aim = meta && meta.aim != null ? meta.aim : 0;
    ctx.fillStyle = 'rgba(0,0,0,0.28)';
    ctx.beginPath(); ctx.arc(cx, cy, T * 0.38, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = tc;
    ctx.beginPath(); ctx.arc(cx, cy, T * 0.26, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#111'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(aim);
    if (type === 'turret') {
      ctx.fillStyle = '#d1d5db';
      ctx.fillRect(0, -T * 0.08, T * 0.46, T * 0.16);
      ctx.strokeStyle = '#111'; ctx.strokeRect(0, -T * 0.08, T * 0.46, T * 0.16);
    } else {
      // mortar: chunky wide tube with dark muzzle opening
      ctx.fillStyle = '#272b24';
      ctx.fillRect(-T * 0.06, -T * 0.18, T * 0.42, T * 0.36);
      ctx.strokeStyle = '#111'; ctx.strokeRect(-T * 0.06, -T * 0.18, T * 0.42, T * 0.36);
      ctx.fillStyle = '#09090b';
      ctx.beginPath(); ctx.arc(T * 0.28, 0, T * 0.11, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  if (level === 1 && type !== 'turret' && type !== 'mortar') { ctx.fillStyle = 'rgba(255,255,255,0.18)'; ctx.fillRect(px, top, T, T); }
  if (hpFrac < 1) {
    ctx.fillStyle = `rgba(0,0,0,${(1 - hpFrac) * 0.45})`; ctx.fillRect(px, top, T, T + lift);
    ctx.strokeStyle = 'rgba(0,0,0,0.6)'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(px + T * 0.2, top + T * 0.15); ctx.lineTo(px + T * 0.5, top + T * 0.5);
    ctx.lineTo(px + T * 0.4, top + T * 0.85);
    if (hpFrac < 0.5) { ctx.moveTo(px + T * 0.5, top + T * 0.5); ctx.lineTo(px + T * 0.85, top + T * 0.4); }
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 1;
  ctx.strokeRect(px + 0.5, top + 0.5, T - 1, T + lift - 1);
}

function drawFloorItem(ctx, px, py, T, lift, type) {
  if (type === 'bush') {
    ctx.fillStyle = '#2b6e33';
    for (const [dx, dy, r] of [[0.3, 0.4, 0.28], [0.7, 0.4, 0.28], [0.5, 0.65, 0.3]]) {
      ctx.beginPath(); ctx.arc(px + dx * T, py + dy * T - lift * 0.5, r * T, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#3f9e4a';
    for (const [dx, dy, r] of [[0.32, 0.35, 0.18], [0.68, 0.35, 0.18], [0.5, 0.58, 0.2]]) {
      ctx.beginPath(); ctx.arc(px + dx * T, py + dy * T - lift * 0.5, r * T, 0, Math.PI * 2); ctx.fill();
    }
  } else if (type === 'spike') {
    ctx.fillStyle = '#6b7078'; ctx.fillRect(px + 2, py + 2, T - 4, T - 4);
    ctx.fillStyle = '#d9dde3';
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      const cx = px + (i + 0.5) * T / 3, cy = py + (j + 0.5) * T / 3, s = T / 8;
      ctx.beginPath(); ctx.moveTo(cx, cy - s * 1.5); ctx.lineTo(cx + s, cy + s); ctx.lineTo(cx - s, cy + s); ctx.fill();
    }
    ctx.strokeStyle = '#c94a4a'; ctx.lineWidth = 2; ctx.strokeRect(px + 2, py + 2, T - 4, T - 4);
  } else if (type === 'mud') {
    ctx.fillStyle = '#5c3f26';
    ctx.fillRect(px + 1, py + 1, T - 2, T - 2);
    ctx.fillStyle = '#3f2a18';
    ctx.beginPath(); ctx.ellipse(px + T * 0.34, py + T * 0.38, T * 0.22, T * 0.14, 0.2, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(px + T * 0.68, py + T * 0.68, T * 0.2, T * 0.13, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(140,105,70,0.45)';
    ctx.beginPath(); ctx.ellipse(px + T * 0.32, py + T * 0.34, T * 0.08, T * 0.04, 0.2, 0, Math.PI * 2); ctx.fill();
  }
}

function drawCore(ctx, c, view) {
  const { T, lift, ox, oy } = view;
  const px = ox + c.x * T, py = oy + c.y * T, w = c.w * T, h = c.h * T;
  const L = CFG.CORE_LEVELS;
  const top = py - L * lift;
  ctx.fillStyle = '#222';
  ctx.fillRect(px, top + h, w, L * lift);
  ctx.fillStyle = c.hitT > 0 ? '#fff' : TEAMS[c.team].color;
  ctx.fillRect(px, top, w, h);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(px + w / 2, top + h * 0.15); ctx.lineTo(px + w * 0.85, top + h / 2);
  ctx.lineTo(px + w / 2, top + h * 0.85); ctx.lineTo(px + w * 0.15, top + h / 2); ctx.fill();
  ctx.strokeStyle = '#000'; ctx.lineWidth = 2; ctx.strokeRect(px, top, w, h + L * lift);
  const frac = c.hp / CFG.CORE_HP;
  ctx.fillStyle = '#000'; ctx.fillRect(px - 2, top - 12, w + 4, 8);
  ctx.fillStyle = frac > 0.3 ? '#4ade80' : '#f87171'; ctx.fillRect(px, top - 10, w * frac, 4);
  ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.floor(T * 0.45)}px system-ui`; ctx.textAlign = 'center';
  ctx.fillText('CORE', px + w / 2, top - 16);
}

function drawPlayer(ctx, g, p, view, isLocal) {
  const { T, lift, ox, oy } = view;
  const cx = ox + p.x * T, gy = oy + p.y * T - p.elev * lift; // feet position
  const r = CFG.PLAYER_RADIUS * T;
  const sy = oy + p.y * T - footprintMaxHeight(g, p.x, p.y) * lift; // shadow on surface below
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.beginPath(); ctx.ellipse(cx, sy + r * 0.3, r, r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
  // body (~2 blocks tall visually)
  const bodyH = lift * 2;
  ctx.fillStyle = p.hitT > 0 ? '#fff' : TEAMS[p.team].color;
  ctx.fillRect(cx - r * 0.75, gy - bodyH, r * 1.5, bodyH);
  ctx.beginPath(); ctx.arc(cx, gy - bodyH, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = isLocal ? '#fff' : '#000'; ctx.lineWidth = 2; ctx.stroke();
  // aim indicator (shotgun has a wider dark barrel)
  if (p.char === 'shotgun') {
    ctx.strokeStyle = '#1f2937'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(cx, gy - bodyH);
    ctx.lineTo(cx + Math.cos(p.aim) * r * 1.4, gy - bodyH + Math.sin(p.aim) * r * 1.4); ctx.stroke();
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(cx, gy - bodyH);
    ctx.lineTo(cx + Math.cos(p.aim) * r * 1.45, gy - bodyH + Math.sin(p.aim) * r * 1.45); ctx.stroke();
  } else {
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(cx, gy - bodyH);
    ctx.lineTo(cx + Math.cos(p.aim) * r * 1.5, gy - bodyH + Math.sin(p.aim) * r * 1.5); ctx.stroke();
  }
  if (p.meleeT > 0) {
    ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(cx, gy - bodyH * 0.5, CFG.MELEE_RANGE * T * 0.8, p.aim - 0.9, p.aim + 0.9); ctx.stroke();
  }
  let labelY = gy - bodyH - r - 4;
  if (g.phase === 'battle') {
    const frac = p.hp / CFG.PLAYER_HP, bw = T * 0.9;
    ctx.fillStyle = '#000'; ctx.fillRect(cx - bw / 2 - 1, labelY - 5, bw + 2, 6);
    ctx.fillStyle = frac > 0.35 ? '#4ade80' : '#f87171'; ctx.fillRect(cx - bw / 2, labelY - 4, bw * frac, 4);
    labelY -= 8;
  }
  if (isLocal) {
    ctx.fillStyle = '#fff'; ctx.font = `bold ${Math.floor(T * 0.4)}px system-ui`; ctx.textAlign = 'center';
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
  const top = def.stack ? py - (level + 1) * lift : py;
  ctx.globalAlpha = 0.5;
  if (res.ok) {
    if (def.stack) drawBlock(ctx, px, py, T, lift, level, p.selected, 1, { team: p.team, aim: p.team === 0 ? 0 : Math.PI });
    else drawFloorItem(ctx, px, py, T, lift, p.selected);
  }
  ctx.globalAlpha = 1;
  ctx.strokeStyle = res.ok ? '#4ade80' : '#f87171'; ctx.lineWidth = 2;
  ctx.strokeRect(px + 1, top + 1, T - 2, T - 2);
  if (!res.ok && res.reason) {
    ctx.font = `bold ${Math.max(11, Math.floor(T * 0.38))}px system-ui`; ctx.textAlign = 'center';
    const w = ctx.measureText(res.reason).width + 10;
    ctx.fillStyle = 'rgba(0,0,0,0.7)'; ctx.fillRect(px + T / 2 - w / 2, top - T * 0.6 - 4, w, T * 0.55);
    ctx.fillStyle = '#fca5a5'; ctx.fillText(res.reason, px + T / 2, top - T * 0.2 - 4);
  }
}
