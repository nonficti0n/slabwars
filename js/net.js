// Peer-to-peer 2v2 multiplayer using PeerJS (host-authoritative)

const NET = {
  mode: 'solo',          // 'solo' | 'host' | 'client'
  peer: null,
  bc: null,              // BroadcastChannel for instant same-browser multi-tab testing
  bcMode: false,
  code: '',
  joined: false,         // client: true after host sends 'joined'
  conns: {},             // host: peerId -> { conn, slot }
  hostConn: null,        // client: DataConnection to host
  slot: 0,               // local player id (0..3)
  slots: ['host', null, null, null], // host lobby: 'host' | peerId | null (bot)
  chars: ['rifle', 'rifle', 'rifle', 'rifle'], // character per slot
  myChar: 'rifle',
  remoteInputs: {},      // host: slot -> { dx, dy, aim, shoot, selected }
  started: false,
  sendAccum: 0,
  inputAccum: 0,
  onLobbyChange: null,
  onMatchStart: null,
  onSnapshot: null,
  onStatus: null,
  onDisconnect: null,
};

const PEER_OPTS = {
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      {
        urls: [
          'turn:openrelay.metered.ca:80',
          'turn:openrelay.metered.ca:443',
          'turn:openrelay.metered.ca:443?transport=tcp',
        ],
        username: 'openrelayproject',
        credential: 'openrelayproject',
      },
    ],
  },
};

function genRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function peerIdFor(code) {
  return 'buildfight-p2p-' + code.toUpperCase();
}

function netStatus(msg) {
  if (NET.onStatus) NET.onStatus(msg);
}

function netCleanup() {
  if (NET.peer) {
    try { NET.peer.destroy(); } catch {}
    NET.peer = null;
  }
  if (NET.bcMode && NET.hostConn) {
    try { NET.hostConn.close(); } catch {}
  }
  if (NET.bc) {
    try { NET.bc.close(); } catch {}
    NET.bc = null;
  }
  NET.bcMode = false;
  NET.conns = {};
  NET.hostConn = null;
  NET.remoteInputs = {};
  NET.mode = 'solo';
  NET.code = '';
  NET.joined = false;
  NET.slot = 0;
  NET.slots = ['host', null, null, null];
  NET.chars = ['rifle', 'rifle', 'rifle', 'rifle'];
  NET.myChar = 'rifle';
  NET.started = false;
}

function sendStartTo(sendFn, g, humanSlots) {
  sendFn({ type: 'start', humanSlots, chars: NET.chars.slice() });
  const tiles = serializeAllTiles(g);
  const CHUNK = 20;
  for (let i = 0; i < tiles.length; i += CHUNK) {
    sendFn({ type: 'tiles', clear: i === 0, chunk: tiles.slice(i, i + CHUNK) });
  }
  if (tiles.length === 0) sendFn({ type: 'tiles', clear: true, chunk: [] });
  sendFn(serializeSnapshot(g, []));
}

function attachHostConn(peerId, conn) {
  const freeSlot = NET.slots.findIndex(s => s === null);
  if (freeSlot === -1) {
    conn.send({ type: 'full' });
    setTimeout(() => conn.close(), 200);
    return;
  }
  NET.slots[freeSlot] = peerId;
  NET.conns[peerId] = { conn, slot: freeSlot };
  NET.remoteInputs[freeSlot] = { dx: 0, dy: 0, aim: 0, shoot: false, selected: 'wood' };
  netStatus(`Room ${NET.code} (${NET.slots.filter(Boolean).length}/4 players)`);
  conn.send({ type: 'joined', slot: freeSlot, code: NET.code, slots: NET.slots.map(s => !!s) });
  broadcastLobby();
  if (NET.started && NET.onMatchStart) {
    sendStartTo(msg => { if (conn.open) conn.send(msg); }, game, NET.slots.map(s => !!s));
  }
}

function detachHostConn(peerId) {
  const info = NET.conns[peerId];
  if (!info) return;
  NET.slots[info.slot] = null;
  delete NET.remoteInputs[info.slot];
  if (typeof game !== 'undefined') {
    const dp = game.players.find(pl => pl.id === info.slot);
    if (dp) dp.bot = true;
  }
  delete NET.conns[peerId];
  broadcastLobby();
}

function netHost() {
  if (typeof Peer === 'undefined') {
    netStatus('PeerJS failed to load. Check your internet connection.');
    return;
  }
  netCleanup();
  NET.mode = 'host';
  NET.slot = 0;
  NET.slots = ['host', null, null, null];
  const code = genRoomCode();
  NET.code = code;
  netStatus('Creating room...');

  // Local BroadcastChannel listener (lets two tabs on the same PC connect instantaneously)
  if (typeof BroadcastChannel !== 'undefined') {
    const bc = new BroadcastChannel('buildfight-' + code);
    NET.bc = bc;
    bc.onmessage = ev => {
      const m = ev.data;
      if (!m || m.to !== 'host') return;
      if (m.kind === 'hello') {
        const fakeConn = {
          peer: m.from,
          open: true,
          send: payload => bc.postMessage({ to: m.from, from: 'host', kind: 'data', payload }),
          close: () => { fakeConn.open = false; detachHostConn(m.from); },
        };
        attachHostConn(m.from, fakeConn);
      } else if (m.kind === 'data') {
        const info = NET.conns[m.from];
        if (info) handleHostData(info.conn, m.payload);
      } else if (m.kind === 'bye') {
        detachHostConn(m.from);
      }
    };
  }

  // Also open PeerJS with STUN + free Open Relay TURN servers for PC-to-phone / cross-NAT play
  const peer = new Peer(peerIdFor(code), PEER_OPTS);
  NET.peer = peer;

  peer.on('open', () => {
    netStatus(`Room ready: ${code}`);
    if (NET.onLobbyChange) NET.onLobbyChange();
  });

  peer.on('connection', conn => {
    netStatus('Player connecting...');
    conn.on('error', err => netStatus('Host conn error: ' + err.message + ' (type: ' + err.type + ')'));
    conn.on('iceStateChanged', state => {
      if (state === 'failed' || state === 'disconnected' || state === 'closed') netStatus('ICE ' + state + ' (host)');
    });
    conn.on('open', () => attachHostConn(conn.peer, conn));
    conn.on('data', data => handleHostData(conn, data));
    conn.on('close', () => detachHostConn(conn.peer));
  });

  peer.on('error', err => {
    if (err.type === 'unavailable-id') {
      NET.peer = null;
      netHost();
      return;
    }
    netStatus('Network error: ' + err.message);
  });
}

function netJoinPeerJS(code) {
  if (typeof Peer === 'undefined') {
    netStatus('PeerJS failed to load. Check your internet connection.');
    return;
  }
  const peer = new Peer(undefined, PEER_OPTS);
  NET.peer = peer;

  peer.on('open', () => {
    netStatus(`Finding room ${code}...`);
    const conn = peer.connect(peerIdFor(code), { serialization: 'json' });
    NET.hostConn = conn;
    conn.on('iceStateChanged', state => {
      if (!NET.joined) netStatus(`Connecting (${state})...`);
    });
    conn.on('open', () => netStatus('Connected! Waiting for host...'));
    conn.on('data', data => handleClientData(data));
    conn.on('close', () => {
      netStatus('Disconnected from host.');
      if (NET.onDisconnect) NET.onDisconnect();
    });
    conn.on('error', err => netStatus('Connection error: ' + err.message));
  });

  peer.on('error', err => {
    netStatus('Could not join room: ' + (err.type === 'peer-unavailable' ? 'room not found.' : err.message));
  });
}

function netJoin(rawCode) {
  const code = (rawCode || '').trim().toUpperCase();
  if (code.length !== 4) {
    netStatus('Enter the 4-character room code.');
    return;
  }
  netCleanup();
  NET.mode = 'client';
  NET.code = code;
  NET.joined = false;
  NET.slots = [null, null, null, null];
  netStatus(`Connecting to ${code}...`);

  // Try instant same-browser BroadcastChannel first; fall back to PeerJS after 300ms
  if (typeof BroadcastChannel !== 'undefined') {
    const myId = 'local-' + Math.random().toString(36).slice(2, 8);
    const bc = new BroadcastChannel('buildfight-' + code);
    NET.bc = bc;
    let answered = false;
    const timer = setTimeout(() => {
      if (!answered && NET.mode === 'client' && NET.bc === bc) {
        try { bc.close(); } catch {}
        NET.bc = null;
        netJoinPeerJS(code);
      }
    }, 300);
    bc.onmessage = ev => {
      const m = ev.data;
      if (!m || m.to !== myId) return;
      if (!answered) {
        answered = true;
        clearTimeout(timer);
        NET.bcMode = true;
        NET.hostConn = {
          open: true,
          send: payload => bc.postMessage({ to: 'host', from: myId, kind: 'data', payload }),
          close: () => { bc.postMessage({ to: 'host', from: myId, kind: 'bye' }); },
        };
        netStatus('Connected locally! Waiting for host...');
      }
      if (m.kind === 'data') handleClientData(m.payload);
    };
    bc.postMessage({ to: 'host', from: myId, kind: 'hello' });
    return;
  }

  netJoinPeerJS(code);
}

function broadcast(msg) {
  for (const pid of Object.keys(NET.conns)) {
    const c = NET.conns[pid].conn;
    if (c.open) c.send(msg);
  }
}

function broadcastLobby() {
  broadcast({ type: 'lobby', slots: NET.slots.map(s => !!s), chars: NET.chars.slice() });
  if (NET.onLobbyChange) NET.onLobbyChange();
}

function netHostStartMatch(g) {
  NET.started = true;
  const humanSlots = NET.slots.map(s => !!s);
  sendStartTo(broadcast, g, humanSlots);
}

function handleHostData(conn, data) {
  const info = NET.conns[conn.peer];
  if (!info || !data) return;
  const slot = info.slot;
  if (data.type === 'in') {
    NET.remoteInputs[slot] = {
      dx: Number(data.dx) || 0,
      dy: Number(data.dy) || 0,
      aim: Number(data.aim) || 0,
      aimDist: Number(data.aimDist) || 0,
      shoot: !!data.shoot,
      selected: BLOCKS[data.selected] ? data.selected : 'wood',
    };
  } else if (data.type === 'switch') {
    const target = Number(data.slot);
    if (Number.isInteger(target) && target >= 0 && target < 4 && NET.slots[target] === null && target !== slot) {
      NET.slots[slot] = null;
      NET.slots[target] = conn.peer;
      NET.chars[target] = NET.chars[slot] || 'rifle';
      NET.chars[slot] = 'rifle';
      NET.remoteInputs[target] = NET.remoteInputs[slot] || { dx: 0, dy: 0, aim: 0, shoot: false, selected: 'wood' };
      delete NET.remoteInputs[slot];
      info.slot = target;
      if (conn.open) conn.send({ type: 'joined', slot: target, code: NET.code, slots: NET.slots.map(s => !!s), chars: NET.chars.slice() });
      broadcastLobby();
    }
  } else if (data.type === 'char') {
    const target = Number.isInteger(Number(data.slot)) ? Number(data.slot) : slot;
    if (target >= 0 && target < 4 && CHARS[data.char] && canEditSlotChar(slot, target)) {
      NET.chars[target] = data.char;
      broadcastLobby();
    }
  } else if (data.type === 'act' && typeof game !== 'undefined') {
    const p = game.players.find(pl => pl.id === slot);
    if (!p || p.bot) return;
    if (data.act === 'jump') jump(game, p);
    else if (data.act === 'place') { if (placeBlock(game, p, data.tx, data.ty, data.block)) netHostFlush(game); }
    else if (data.act === 'remove') { if (removeBlock(game, p, data.tx, data.ty)) netHostFlush(game); }
    else if (data.act === 'ready' && game.phase === 'build') { p.ready = !!data.ready; netHostFlush(game); }
  }
}

function handleClientData(data) {
  if (!data) return;
  if (data.type === 'full') {
    netStatus('Room is full (4/4).');
  } else if (data.type === 'joined') {
    NET.joined = true;
    NET.slot = data.slot;
    NET.slots = data.slots.map((used, i) => (i === data.slot ? 'you' : (used ? 'peer' : null)));
    if (data.chars) NET.chars = data.chars.slice();
    netStatus(`Joined as ${['Blue 1', 'Blue 2', 'Red 1', 'Red 2'][data.slot]} — waiting for host to start...`);
    if (NET.onLobbyChange) NET.onLobbyChange();
  } else if (data.type === 'lobby') {
    NET.slots = data.slots.map((used, i) => (i === NET.slot ? 'you' : (used ? 'peer' : null)));
    if (data.chars) NET.chars = data.chars.slice();
    if (NET.onLobbyChange) NET.onLobbyChange();
  } else if (data.type === 'start') {
    NET.started = true;
    try {
      if (NET.onMatchStart) NET.onMatchStart(data);
    } catch (err) {
      netStatus('Start error: ' + err.message);
    }
  } else if (data.type === 'tiles') {
    if (typeof game !== 'undefined') {
      if (data.clear) for (const t of game.tiles) { t.layers = []; t.floor = null; }
      for (const [x, y, s] of data.chunk) {
        const t = tileAt(game, x, y);
        if (t) deserializeTile(t, s);
      }
    }
  } else if (data.type === 'snap') {
    // Safety net: if a snapshot arrives before 'start' (or 'start' was dropped), enter the match anyway
    if (!NET.started) {
      NET.started = true;
      try {
        if (NET.onMatchStart) NET.onMatchStart({ humanSlots: NET.slots.map(s => !!s) });
      } catch (err) {
        netStatus('Snap start error: ' + err.message);
      }
    }
    if (NET.onSnapshot) NET.onSnapshot(data);
  }
}

function netSendInput(input) {
  if (NET.mode === 'client' && NET.hostConn && NET.hostConn.open) {
    NET.hostConn.send({ type: 'in', ...input });
  }
}

function netSendAction(act, extra) {
  if (NET.mode === 'client' && NET.hostConn && NET.hostConn.open) {
    NET.hostConn.send({ type: 'act', act, ...extra });
  }
}

function netSwitchSlot(target) {
  if (!Number.isInteger(target) || target < 0 || target >= 4) return;
  if (NET.mode === 'host') {
    if (NET.slots[target] !== null || target === NET.slot) return;
    NET.slots[NET.slot] = null;
    NET.slots[target] = 'host';
    NET.chars[target] = NET.myChar;
    NET.chars[NET.slot] = 'rifle';
    NET.slot = target;
    broadcastLobby();
  } else if (NET.mode === 'client' && NET.joined && NET.hostConn && NET.hostConn.open) {
    if (NET.slots[target] !== null || target === NET.slot) return;
    NET.hostConn.send({ type: 'switch', slot: target });
  }
}

function canEditSlotChar(actorSlot, targetSlot) {
  if (NET.mode === 'solo') return true;
  if (targetSlot === actorSlot) return true;
  if (NET.slots[targetSlot]) return false;
  const actorTeam = actorSlot < 2 ? 0 : 1;
  const targetTeam = targetSlot < 2 ? 0 : 1;
  if (actorTeam === targetTeam) return true;
  const enemyStart = targetTeam * 2;
  return !NET.slots[enemyStart] && !NET.slots[enemyStart + 1];
}

function netSetChar(charId, targetSlot) {
  if (!CHARS[charId]) return;
  const target = targetSlot != null ? targetSlot : NET.slot;
  if (!canEditSlotChar(NET.slot, target)) return;
  if (target === NET.slot) NET.myChar = charId;
  NET.chars[target] = charId;
  if (NET.mode === 'host') {
    broadcastLobby();
  } else if (NET.mode === 'client' && NET.joined && NET.hostConn && NET.hostConn.open) {
    NET.hostConn.send({ type: 'char', slot: target, char: charId });
  }
}

function serializeTile(t) {
  return {
    l: t.layers.map(b => [b.type, b.hp, b.owner, b.team, b.aim || 0]),
    f: t.floor ? [t.floor.type, t.floor.hp, t.floor.owner, t.floor.team] : null,
  };
}

function deserializeTile(dst, s) {
  dst.layers = s.l.map(([type, hp, owner, team, aim]) => ({ type, hp, owner, team, aim }));
  dst.floor = s.f ? { type: s.f[0], hp: s.f[1], owner: s.f[2], team: s.f[3] } : null;
}

function serializeAllTiles(g) {
  const out = [];
  for (let y = 0; y < CFG.ROWS; y++) {
    for (let x = 0; x < CFG.COLS; x++) {
      const t = tileAt(g, x, y);
      if (t && (t.layers.length || t.floor)) out.push([x, y, serializeTile(t)]);
    }
  }
  return out;
}

function serializeSnapshot(g, dirtyCoords) {
  const dirty = [];
  for (const key of dirtyCoords) {
    const [x, y] = key.split(',').map(Number);
    const t = tileAt(g, x, y);
    if (t) dirty.push([x, y, serializeTile(t)]);
  }
  const fx = g.netEffects ? g.netEffects.splice(0, g.netEffects.length) : [];
  return {
    type: 'snap',
    phase: g.phase,
    timeLeft: g.timeLeft,
    winner: g.winner,
    cores: g.cores.map(c => [c.hp, c.hitT || 0]),
    players: g.players.map(p => [
      p.id, p.team, p.slot, p.bot ? 1 : 0,
      +p.x.toFixed(2), +p.y.toFixed(2), +p.elev.toFixed(2), +p.vz.toFixed(2),
      +p.hp.toFixed(1), p.alive ? 1 : 0, +p.respawnT.toFixed(2),
      +p.aim.toFixed(2), p.budget, p.selected,
      +p.meleeT.toFixed(2), +p.hitT.toFixed(2), +p.revealT.toFixed(2), p.ready ? 1 : 0, p.char || 'rifle', +(p.invulnT || 0).toFixed(2),
    ]),
    projectiles: g.projectiles.map(pr => [+pr.x.toFixed(2), +pr.y.toFixed(2), +pr.z.toFixed(2), pr.team, +Math.atan2(pr.vy, pr.vx).toFixed(2)]),
    bombs: g.bombs.map(b => [
      +b.x0.toFixed(2), +b.y0.toFixed(2), +b.tx.toFixed(2), +b.ty.toFixed(2),
      +b.x.toFixed(2), +b.y.toFixed(2), +b.z.toFixed(2), +b.t.toFixed(2), b.dur, b.team,
    ]),
    dirty,
    fx,
  };
}

function applySnapshot(g, snap) {
  g.phase = snap.phase;
  g.timeLeft = snap.timeLeft;
  g.winner = snap.winner;
  snap.cores.forEach((c, i) => {
    g.cores[i].hp = c[0];
    g.cores[i].hitT = c[1];
  });
  for (const row of snap.players) {
    const p = g.players.find(pl => pl.id === row[0]);
    if (!p) continue;
    p.team = row[1]; p.slot = row[2]; p.bot = !!row[3];
    p.x = row[4]; p.y = row[5]; p.elev = row[6]; p.vz = row[7];
    p.hp = row[8]; p.alive = !!row[9]; p.respawnT = row[10];
    p.aim = row[11]; p.budget = row[12];
    if (p.id !== g.localId) p.selected = row[13];
    p.meleeT = row[14]; p.hitT = row[15]; p.revealT = row[16];
    p.ready = !!row[17];
    p.char = row[18] || 'rifle';
    p.invulnT = row[19] || 0;
  }
  g.projectiles = snap.projectiles.map(([x, y, z, team, ang]) => ({ x, y, z, team, ang: ang || 0 }));
  g.bombs = snap.bombs.map(([x0, y0, tx, ty, x, y, z, t, dur, team]) => ({ x0, y0, tx, ty, x, y, z, t, dur, team }));
  if (snap.dirty) {
    for (const [x, y, s] of snap.dirty) {
      const t = tileAt(g, x, y);
      if (t) deserializeTile(t, s);
    }
  }
  if (snap.fx) {
    for (const e of snap.fx) {
      if (e.forId == null || e.forId === g.localId) g.effects.push(e);
    }
  }
}

function netHostFlush(g) {
  if (NET.mode !== 'host' || !NET.started) return;
  const dirty = g.dirtyTiles ? Array.from(g.dirtyTiles) : [];
  if (g.dirtyTiles) g.dirtyTiles.clear();
  broadcast(serializeSnapshot(g, dirty));
}

function netHostTick(g, dt) {
  if (NET.mode !== 'host' || !NET.started) return;
  NET.sendAccum += dt;
  if (NET.sendAccum < 0.05) return; // ~20 snapshots/sec
  NET.sendAccum = 0;
  netHostFlush(g);
}
