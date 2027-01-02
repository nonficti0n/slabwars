// Input, HUD and main loop

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const hud = {
  phase: document.getElementById('phase'),
  timer: document.getElementById('timer'),
  palette: document.getElementById('palette'),
  budget: document.getElementById('budget'),
  team: document.getElementById('team'),
  overlay: document.getElementById('overlay'),
};

let game = createGame();
let view;
let inLobby = true;
let soloLobby = false;
const ui = { hover: null, mouse: { x: 0, y: 0 }, button: -1, lastPaint: null, overlayShown: false, buildMode: false };
const keys = new Set();

const lobbyEl = {
  root: document.getElementById('lobby'),
  menu: document.getElementById('lobbyMenu'),
  room: document.getElementById('lobbyRoom'),
  codeWrap: document.getElementById('roomCodeWrap'),
  code: document.getElementById('roomCode'),
  slots: document.getElementById('slotList'),
  status: document.getElementById('netStatus'),
  btnStart: document.getElementById('btnStart'),
  joinInput: document.getElementById('joinInput'),
};

function renderLobby() {
  lobbyEl.root.hidden = !inLobby;
  const inRoom = NET.mode !== 'solo' || soloLobby;
  lobbyEl.menu.hidden = inRoom;
  lobbyEl.room.hidden = !inRoom;
  lobbyEl.codeWrap.hidden = soloLobby;
  lobbyEl.code.textContent = NET.code || '----';
  lobbyEl.btnStart.hidden = !(soloLobby || NET.mode === 'host');
  const labels = ['Blue 1', 'Blue 2', 'Red 1', 'Red 2'];
  if (NET.mode === 'client' && !NET.joined) {
    lobbyEl.slots.innerHTML = `<div style="color:#94a3b8;text-align:center">Connecting to room...</div>`;
    return;
  }
  lobbyEl.slots.innerHTML = NET.slots.map((s, i) => {
    const color = i < 2 ? TEAMS[0].color : TEAMS[1].color;
    let who = 'Bot';
    if (soloLobby) who = i === NET.slot ? 'You' : 'Bot';
    else if (s === 'host') who = i === NET.slot ? 'Host (You)' : 'Host';
    else if (s === 'you') who = 'You';
    else if (s) who = 'Player';
    const canSwitch = soloLobby ? (i !== NET.slot) : (!s && (NET.mode === 'host' || (NET.mode === 'client' && NET.joined)));
    const joinBtn = canSwitch ? `<button class="slotBtn" data-slot="${i}">Join</button>` : '';
    const canEdit = canEditSlotChar(NET.slot, i);
    const curChar = NET.chars[i] || 'rifle';
    const weaponBtns = CHAR_ORDER.map(cid => {
      const ch = CHARS[cid];
      const sel = curChar === cid ? ' sel' : '';
      return `<button class="wbtn${sel}" data-wslot="${i}" data-char="${cid}" data-tip="${ch.name}" aria-label="${ch.name}"${canEdit ? '' : ' disabled'}><canvas width="22" height="22"></canvas></button>`;
    }).join('');
    return `<div class="slotRow"><div class="slotLeft"><span><b style="color:${color}">${labels[i]}:</b> ${who}</span>${joinBtn}</div><div class="slotWeapons">${weaponBtns}</div></div>`;
  }).join('');
  lobbyEl.slots.querySelectorAll('.wbtn').forEach(btn => {
    drawWeaponIcon(btn.querySelector('canvas').getContext('2d'), btn.dataset.char);
    btn.onclick = () => {
      const target = Number(btn.dataset.wslot);
      netSetChar(btn.dataset.char, target);
      if (soloLobby) renderLobby();
    };
  });
  lobbyEl.slots.querySelectorAll('.slotBtn').forEach(btn => {
    btn.onclick = () => {
      const target = Number(btn.dataset.slot);
      if (soloLobby) {
        const oldChar = NET.chars[NET.slot];
        NET.slots[NET.slot] = null;
        NET.chars[NET.slot] = NET.chars[target] || 'rifle';
        NET.slot = target;
        NET.slots[target] = 'host';
        NET.chars[target] = oldChar;
        renderLobby();
      } else {
        netSwitchSlot(target);
      }
    };
  });
}

NET.onStatus = msg => { lobbyEl.status.textContent = msg; };
NET.onLobbyChange = renderLobby;
NET.onMatchStart = data => {
  inLobby = false;
  soloLobby = false;
  lobbyEl.root.hidden = true;
  hud.overlay.hidden = true;
  ui.overlayShown = false;
  ui.buildMode = false;
  game = createGame(data.humanSlots, false, data.chars || NET.chars);
  game.localId = NET.slot;
  if (data.tiles) {
    for (const t of game.tiles) { t.layers = []; t.floor = null; }
    for (const [x, y, s] of data.tiles) {
      const t = tileAt(game, x, y);
      if (t) deserializeTile(t, s);
    }
  }
  if (data.snap) applySnapshot(game, data.snap);
};
NET.onSnapshot = snap => {
  if (NET.mode === 'client') applySnapshot(game, snap);
};
NET.onDisconnect = () => {
  inLobby = true;
  netCleanup();
  renderLobby();
};

document.getElementById('btnSolo').onclick = () => {
  netCleanup();
  soloLobby = true;
  lobbyEl.status.textContent = 'Pick your team and character, then start!';
  renderLobby();
};
document.getElementById('btnHost').onclick = () => { soloLobby = false; netHost(); renderLobby(); };
document.getElementById('btnJoin').onclick = () => { soloLobby = false; netJoin(lobbyEl.joinInput.value); renderLobby(); };
lobbyEl.joinInput.addEventListener('keydown', e => { if (e.key === 'Enter') { soloLobby = false; netJoin(lobbyEl.joinInput.value); renderLobby(); } });
document.getElementById('btnLeave').onclick = () => { soloLobby = false; netCleanup(); lobbyEl.status.textContent = ''; renderLobby(); };
lobbyEl.btnStart.onclick = () => {
  inLobby = false;
  lobbyEl.root.hidden = true;
  doReset();
};
renderLobby();

function localPlayer() { return game.players.find(p => p.id === game.localId); }

function resize() {
  const availW = window.innerWidth - 10;
  const availH = window.innerHeight - document.getElementById('hud').offsetHeight - 30;
  view = computeView(canvas, availW, availH);
}
window.addEventListener('resize', resize);
resize();

// Palette
// Palette: weapon slot (key 1) + block slots (keys 2-8)
function drawWeaponIcon(ic, charId) {
  ic.clearRect(0, 0, 22, 22);
  ic.save();
  ic.translate(11, 11);
  ic.rotate(-0.4);
  if (charId === 'shotgun') {
    ic.fillStyle = '#78350f'; ic.fillRect(-9, -2, 6, 4);
    ic.fillStyle = '#1f2937'; ic.fillRect(-4, -2.5, 13, 5);
    ic.fillStyle = '#d97706'; ic.fillRect(0, -3, 5, 6);
    ic.fillStyle = '#0f172a'; ic.fillRect(8, -2.8, 3, 5.6);
  } else if (charId === 'sniper') {
    ic.fillStyle = '#334155'; ic.fillRect(-10, -1.5, 5, 3);
    ic.fillStyle = '#475569'; ic.fillRect(-5, -1.8, 6, 3.6);
    ic.fillStyle = '#cbd5e1'; ic.fillRect(1, -1, 9, 2);
    ic.fillStyle = '#0f172a'; ic.fillRect(-3, -3.5, 5, 1.8);
    ic.fillStyle = '#38bdf8'; ic.fillRect(1.5, -3.5, 1.5, 1.8);
  } else if (charId === 'grenade') {
    ic.fillStyle = '#365314'; ic.fillRect(-9, -2, 5, 4);
    ic.fillStyle = '#1f2937'; ic.beginPath(); ic.arc(-1, 0, 4, 0, Math.PI * 2); ic.fill();
    ic.strokeStyle = '#d97706'; ic.lineWidth = 1.2; ic.stroke();
    ic.fillStyle = '#4b5563'; ic.fillRect(2, -2.5, 6, 5);
    ic.fillStyle = '#0f172a'; ic.fillRect(7.5, -2.8, 2.5, 5.6);
  } else {
    ic.fillStyle = '#334155'; ic.fillRect(-9, -1.8, 5, 3.6);
    ic.fillStyle = '#475569'; ic.fillRect(-4, -2.2, 8, 4.4);
    ic.fillStyle = '#cbd5e1'; ic.fillRect(4, -1.1, 6.5, 2.2);
    ic.fillStyle = '#0f172a'; ic.fillRect(-2, -3.5, 3.5, 1.8);
  }
  ic.restore();
}

const weaponSlot = document.createElement('div');
weaponSlot.className = 'slot';
weaponSlot.innerHTML = `<span class="key">1</span><canvas class="sw-icon" width="22" height="22"></canvas><span class="sname">Gun</span>`;
weaponSlot.onclick = () => {
  if (game.phase === 'battle') ui.buildMode = false;
};
hud.palette.appendChild(weaponSlot);
let lastWeaponChar = '';

const slots = {};
for (const type of BLOCK_ORDER) {
  const def = BLOCKS[type];
  const el = document.createElement('div');
  el.className = 'slot';
  el.innerHTML = `<span class="key">${def.key}</span><canvas class="sw-icon" width="22" height="22"></canvas><span class="sname">${def.name}</span> <b>${def.cost}</b>`;
  const ic = el.querySelector('.sw-icon').getContext('2d');
  if (def.stack) {
    if (def.tall) drawBlock(ic, 4, 8, 14, 3, 0, type, 1, { team: 0, aim: 0 });
    else drawBlock(ic, 4, 7, 14, 5, 0, type, 1, { team: 0, aim: 0 });
  } else drawFloorItem(ic, 1, 1, 20, 4, type, 0, 0);
  el.onclick = () => {
    localPlayer().selected = type;
    if (game.phase === 'battle') ui.buildMode = true;
  };
  hud.palette.appendChild(el);
  slots[type] = el;
}

function updateHud() {
  const p = localPlayer();
  const building = game.phase === 'build';
  hud.palette.style.display = game.phase === 'over' ? 'none' : 'flex';
  const charId = (p && p.char) || 'rifle';
  if (charId !== lastWeaponChar) {
    lastWeaponChar = charId;
    drawWeaponIcon(weaponSlot.querySelector('.sw-icon').getContext('2d'), charId);
    weaponSlot.querySelector('.sname').textContent = (CHARS[charId] || CHARS.rifle).name;
  }
  weaponSlot.style.display = 'flex';
  weaponSlot.classList.toggle('poor', building);
  weaponSlot.classList.toggle('sel', !building && !ui.buildMode);
  for (const type of BLOCK_ORDER) {
    slots[type].classList.toggle('sel', (building || ui.buildMode) && p.selected === type);
    slots[type].classList.toggle('poor', p.budget < BLOCKS[type].cost);
  }
  hud.budget.textContent = `💰 ${p.budget}`;
  // Big center respawn countdown (appears/disappears every second)
  const rb = document.getElementById('respawnBig');
  if (rb) {
    if (game.phase === 'battle' && p && !p.alive) {
      const sec = Math.max(1, Math.ceil(p.respawnT));
      if (ui.lastRespawnSec !== sec) {
        ui.lastRespawnSec = sec;
        rb.textContent = sec;
        rb.hidden = false;
        rb.classList.remove('pop');
        void rb.offsetWidth;
        rb.classList.add('pop');
      }
    } else {
      rb.hidden = true;
      ui.lastRespawnSec = null;
    }
  }
  const tot = Math.ceil(game.timeLeft);
  hud.timer.textContent = building ? tot : `${Math.floor(tot / 60)}:${String(tot % 60).padStart(2, '0')}`;
  hud.timer.classList.toggle('low', game.timeLeft <= 10);
  hud.phase.textContent = building ? 'BUILD' : game.phase === 'battle' ? 'BATTLE' : 'GAME OVER';
  hud.phase.style.background = building ? '#2563eb' : '#dc2626';
  hud.team.textContent = `${Math.round(ui.fps || 0)} FPS`;
  hud.team.style.color = '#64748b';
  const readyBtn = document.getElementById('endBuild');
  readyBtn.hidden = !building;
  if (building && p) {
    const humans = game.players.filter(pl => !pl.bot);
    const done = humans.filter(pl => pl.ready).length;
    readyBtn.textContent = humans.length > 1
      ? `${p.ready ? 'Ready ✓' : 'Ready'} (${done}/${humans.length})`
      : (p.ready ? 'Ready ✓' : 'Ready');
    readyBtn.classList.toggle('ready-on', !!p.ready);
  }
}

function doReset() {
  if (NET.mode === 'client') return; // only host resets
  const isSolo = NET.mode === 'solo';
  const humanSlots = isSolo
    ? [0, 1, 2, 3].map(i => i === NET.slot)
    : NET.slots.map(s => !!s);
  game = createGame(humanSlots, isSolo, NET.chars);
  game.localId = NET.slot;
  hud.overlay.hidden = true;
  ui.overlayShown = false;
  ui.buildMode = false;
  if (NET.mode === 'host') netHostStartMatch(game);
}

// Mouse
function canvasPos(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * canvas.width / r.width, y: (e.clientY - r.top) * canvas.height / r.height };
}
function applyTool(tile) {
  if (!tile) return;
  const key = tile.x + ',' + tile.y;
  if (ui.lastPaint === key) return;
  ui.lastPaint = key;
  const p = localPlayer();
  if (game.phase === 'build') {
    if (ui.button === 0) {
      if (NET.mode === 'client') netSendAction('place', { tx: tile.x, ty: tile.y, block: p.selected });
      else placeBlock(game, p, tile.x, tile.y, p.selected);
    } else if (ui.button === 2) {
      if (NET.mode === 'client') netSendAction('remove', { tx: tile.x, ty: tile.y });
      else removeBlock(game, p, tile.x, tile.y);
    }
  } else if (game.phase === 'battle' && ui.buildMode) {
    if (ui.button === 0) {
      if (NET.mode === 'client') netSendAction('place', { tx: tile.x, ty: tile.y, block: p.selected });
      else placeBlock(game, p, tile.x, tile.y, p.selected);
    }
  }
}
canvas.addEventListener('mousemove', e => {
  ui.mouse = canvasPos(e);
  ui.hover = pickTile(game, view, ui.mouse.x, ui.mouse.y);
  if (ui.button >= 0) applyTool(ui.hover);
});
canvas.addEventListener('mousedown', e => {
  ui.mouse = canvasPos(e);
  ui.hover = pickTile(game, view, ui.mouse.x, ui.mouse.y);
  ui.button = e.button;
  ui.lastPaint = null;
  if (game.phase === 'battle' && e.button === 2) {
    if (ui.buildMode) { ui.buildMode = false; return; }
  }
  applyTool(ui.hover);
});
window.addEventListener('mouseup', () => { ui.button = -1; ui.lastPaint = null; });
canvas.addEventListener('mouseleave', () => { ui.hover = null; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  const p = localPlayer();
  const dir = e.deltaY > 0 ? 1 : -1;
  if (game.phase === 'battle') {
    const list = ['weapon', ...BLOCK_ORDER];
    const cur = ui.buildMode ? p.selected : 'weapon';
    const next = list[(list.indexOf(cur) + dir + list.length) % list.length];
    if (next === 'weapon') ui.buildMode = false;
    else { p.selected = next; ui.buildMode = true; }
  } else {
    const i = BLOCK_ORDER.indexOf(p.selected);
    p.selected = BLOCK_ORDER[(i + dir + BLOCK_ORDER.length) % BLOCK_ORDER.length];
  }
}, { passive: false });

// Keyboard
window.addEventListener('keydown', e => {
  if (inLobby) return;
  const k = e.key.toLowerCase();
  keys.add(k);
  const p = localPlayer();
  if (k === ' ') {
    e.preventDefault();
    if (NET.mode === 'client') netSendAction('jump', {});
    else jump(game, p);
  }
  if (k === '1' && game.phase === 'battle') {
    ui.buildMode = false;
  }
  for (const type of BLOCK_ORDER) {
    if (BLOCKS[type].key === k) {
      p.selected = type;
      if (game.phase === 'battle') ui.buildMode = true;
    }
  }
  if (k === 'b' && game.phase === 'battle') ui.buildMode = !ui.buildMode;
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());

document.getElementById('endBuild').onclick = e => {
  const p = localPlayer();
  if (game.phase === 'build' && p) {
    if (NET.mode === 'client') netSendAction('ready', { ready: !p.ready });
    else p.ready = !p.ready;
  }
  e.target.blur();
};
document.getElementById('overlayClose').onclick = () => {
  hud.overlay.hidden = true;
  ui.overlayShown = false;
  inLobby = true;
  soloLobby = false;
  netCleanup();
  lobbyEl.status.textContent = '';
  renderLobby();
};
document.getElementById('overlayReset').onclick = doReset;

// Shared host step so it keeps running smoothly even if the host tab is in the background
function hostSimStep(dt) {
  for (const slotStr of Object.keys(NET.remoteInputs)) {
    const slot = Number(slotStr);
    const rp = game.players.find(pl => pl.id === slot);
    const inp = NET.remoteInputs[slot];
    if (!rp || rp.bot || !inp) continue;
    rp.aim = inp.aim;
    rp.aimDist = inp.aimDist || 0;
    rp.selected = inp.selected;
    movePlayer(game, rp, inp.dx, inp.dy, dt);
    if (game.phase === 'battle' && inp.shoot) tryShoot(game, rp);
  }
  updateGame(game, dt);
  netHostTick(game, dt);
}

// Keep host simulation alive when its tab is hidden/throttled (important for 2-tab testing!)
let bgLast = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = Math.min(0.05, (now - bgLast) / 1000);
  bgLast = now;
  if (document.hidden && !inLobby && NET.mode === 'host' && NET.started) {
    hostSimStep(dt);
  }
}, 33);

// Touch controls (auto-shown on touch devices)
const hasTouch = window.matchMedia('(pointer: coarse)').matches || ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
const touch = { dx: 0, dy: 0, removeMode: false, joyId: null, joyCx: 0, joyCy: 0, aimId: null };
const touchEl = {
  root: document.getElementById('touch'),
  joy: document.getElementById('joy'),
  knob: document.getElementById('joyKnob'),
  mode: document.getElementById('tMode'),
  alt: document.getElementById('tAlt'),
  jump: document.getElementById('tJump'),
};

function updateTouchHud() {
  if (!touchEl.root) return;
  if (!hasTouch) { touchEl.root.hidden = true; return; }
  touchEl.root.hidden = inLobby || game.phase === 'over';
  const building = game.phase === 'build';
  touchEl.mode.hidden = building;
  touchEl.mode.textContent = ui.buildMode ? 'Fight' : 'Build';
  touchEl.mode.classList.toggle('active', ui.buildMode);
  if (building) {
    touchEl.alt.hidden = false;
    touchEl.alt.textContent = touch.removeMode ? 'Place' : 'Remove';
    touchEl.alt.classList.toggle('active', touch.removeMode);
  } else {
    touchEl.alt.hidden = true;
  }
}

if (hasTouch && touchEl.root && touchEl.joy) {
  const maxR = 36;
  const setJoy = (clientX, clientY) => {
    let dx = clientX - touch.joyCx, dy = clientY - touch.joyCy;
    const d = Math.hypot(dx, dy);
    if (d > maxR) { dx = dx / d * maxR; dy = dy / d * maxR; }
    touch.dx = d > 6 ? dx / maxR : 0;
    touch.dy = d > 6 ? dy / maxR : 0;
    touchEl.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  touchEl.joy.addEventListener('touchstart', e => {
    e.preventDefault();
    const t = e.changedTouches[0];
    const r = touchEl.joy.getBoundingClientRect();
    touch.joyId = t.identifier;
    touch.joyCx = r.left + r.width / 2;
    touch.joyCy = r.top + r.height / 2;
    setJoy(t.clientX, t.clientY);
  }, { passive: false });
  touchEl.joy.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) if (t.identifier === touch.joyId) setJoy(t.clientX, t.clientY);
  }, { passive: false });
  const endJoy = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === touch.joyId) {
        touch.joyId = null; touch.dx = 0; touch.dy = 0;
        touchEl.knob.style.transform = '';
      }
    }
  };
  touchEl.joy.addEventListener('touchend', endJoy);
  touchEl.joy.addEventListener('touchcancel', endJoy);

  touchEl.jump.addEventListener('touchstart', e => {
    e.preventDefault();
    if (NET.mode === 'client') netSendAction('jump', {});
    else jump(game, localPlayer());
  }, { passive: false });

  touchEl.alt.addEventListener('touchstart', e => {
    e.preventDefault();
    if (game.phase === 'build') touch.removeMode = !touch.removeMode;
  }, { passive: false });

  touchEl.mode.addEventListener('touchstart', e => {
    e.preventDefault();
    if (game.phase === 'battle') ui.buildMode = !ui.buildMode;
  }, { passive: false });

  const touchToCanvas = t => {
    const r = canvas.getBoundingClientRect();
    return { x: (t.clientX - r.left) * canvas.width / r.width, y: (t.clientY - r.top) * canvas.height / r.height };
  };
  canvas.addEventListener('touchstart', e => {
    e.preventDefault();
    const t = e.changedTouches[0];
    touch.aimId = t.identifier;
    ui.mouse = touchToCanvas(t);
    ui.hover = pickTile(game, view, ui.mouse.x, ui.mouse.y);
    ui.button = (game.phase === 'build' && touch.removeMode) ? 2 : 0;
    ui.lastPaint = null;
    applyTool(ui.hover);
  }, { passive: false });
  canvas.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === touch.aimId) {
        ui.mouse = touchToCanvas(t);
        ui.hover = pickTile(game, view, ui.mouse.x, ui.mouse.y);
        applyTool(ui.hover);
      }
    }
  }, { passive: false });
  const endAim = e => {
    for (const t of e.changedTouches) {
      if (t.identifier === touch.aimId) {
        touch.aimId = null; ui.button = -1; ui.lastPaint = null;
      }
    }
  };
  canvas.addEventListener('touchend', endAim);
  canvas.addEventListener('touchcancel', endAim);
}

// Loop
let last = performance.now();
let lastSentKey = '';
function frame(now) {
  const rawDt = (now - last) / 1000;
  const dt = Math.min(0.1, rawDt);
  ui.fps = (ui.fps || 60) * 0.95 + (1 / Math.max(rawDt, 0.001)) * 0.05;
  ui.slowMs = Math.max(ui.slowMs || 0, rawDt * 1000);
  last = now;
  const p = localPlayer();
  if (!inLobby && p) {
    let dx = (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0);
    let dy = (keys.has('s') || keys.has('arrowdown') ? 1 : 0) - (keys.has('w') || keys.has('arrowup') ? 1 : 0);
    if (touch.dx || touch.dy) { dx = touch.dx; dy = touch.dy; }
    const ax = ui.mouse.x - (view.ox + p.x * view.T);
    const ay = ui.mouse.y - (view.oy + p.y * view.T - p.elev * view.lift - view.lift * 2);
    p.aim = Math.atan2(ay, ax);
    p.aimDist = Math.hypot(ax, ay) / view.T;
    const wantsShoot = game.phase === 'battle' && !ui.buildMode && ui.button === 0;

    if (NET.mode === 'client') {
      // Client sends inputs immediately on change, or ~25/sec for aim updates
      const inpKey = `${dx},${dy},${wantsShoot},${p.selected}`;
      NET.inputAccum += dt;
      if (inpKey !== lastSentKey || NET.inputAccum >= 0.04) {
        lastSentKey = inpKey;
        NET.inputAccum = 0;
        netSendInput({ dx, dy, aim: p.aim, aimDist: p.aimDist, shoot: wantsShoot, selected: p.selected });
      }
      for (const e of game.effects) e.t -= dt;
      game.effects = game.effects.filter(e => e.t > 0);
    } else {
      movePlayer(game, p, dx, dy, dt);
      if (NET.mode === 'host') {
        hostSimStep(dt);
        if (wantsShoot) tryShoot(game, p);
      } else {
        updateGame(game, dt);
        if (wantsShoot) tryShoot(game, p);
      }
    }
  }
  if (game.phase === 'over' && !ui.overlayShown) {
    ui.overlayShown = true;
    const w = game.winner;
    document.getElementById('overlayTitle').textContent = w === -1 ? "It's a draw!" : `${TEAMS[w].name} team wins!`;
    document.getElementById('overlayTitle').style.color = w === -1 ? '#fff' : TEAMS[w].color;
    document.getElementById('overlayText').textContent = w === p.team ? 'Victory 🎉' : w === -1 ? 'Time ran out with equal core HP.' : 'Defeat. Build better walls!';
    hud.overlay.hidden = false;
  }

  if (ui.mouse) ui.hover = ui.hover && pickTile(game, view, ui.mouse.x, ui.mouse.y);
  render(ctx, game, view, ui);
  updateHud();
  updateTouchHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
