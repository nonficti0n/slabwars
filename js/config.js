// Tunable game settings
const CFG = {
  COLS: 40,
  ROWS: 24,
  NEUTRAL: [18, 21],   // inclusive column range of the no-build strip
  BUILD_TIME: 180,     // seconds
  BUDGET: 180,         // block points per player
  MAX_HEIGHT: 2,       // max stacked blocks
  REACH: 5,            // tiles, how far a player can build from themselves
  PLAYER_SPEED: 5,     // tiles per second
  PLAYER_RADIUS: 0.35, // tiles
  CORE_HP: 1000,
  LIFT: 0.6,           // visual height of one block level (fraction of a tile)
  GRAVITY: 30,         // levels per second^2
  JUMP_VEL: 8.7,       // levels per second -> peak ~1.25 levels
  CORE_LEVELS: 3,      // core is taller than any wall (can't be climbed)
  BATTLE_TIME: 360,    // seconds; on timeout the team with more core HP wins
  PLAYER_HP: 100,
  RESPAWN: 7,          // seconds
  INVINCIBLE_TIME: 2,  // seconds of invincibility after respawning
  SHOT_HEIGHT: 1.2,    // shots start above a 1-high block so shooting from behind cover clears it
  SHOT_SPREAD: 0.09,   // vertical dispersion: random slope in +-this (levels per tile); distant shots may hit 1-high cover
  SHOT_MAX_Z: 1.9,     // shots from the ground never rise above this: 2-high walls always block
  SHOT_SPEED: 14,      // tiles per second
  SHOT_RANGE: 20,      // tiles (roughly half the map width)
  SHOT_DMG: 20,
  SHOT_CD: 0.35,       // seconds
  MELEE_RANGE: 1.3,    // tiles
  MELEE_DMG: 35,
  MELEE_BLOCK_DMG: 40,
  MELEE_CD: 0.5,
  SPIKE_DPS: 25,       // damage per second to enemies standing on your spikes
  MUD_SLOW: 0.45,      // movement speed multiplier on mud
  TURRET_RANGE: 12,    // tiles
  TURRET_CD: 0.65,     // seconds between turret shots
  MORTAR_RANGE: 15,    // tiles
  MORTAR_CD: 2.2,      // seconds between mortar bombs
  MORTAR_DMG: 40,      // peak AoE damage at explosion center
  MORTAR_RADIUS: 2.0,  // tiles AoE radius
  MORTAR_FLIGHT: 1.1,  // seconds bomb takes to land
  MORTAR_ARC: 4.5,     // peak bomb height in block levels
  KILL_REWARD: 10,     // money gained for killing an enemy player
  BLOCK_REWARD_MULT: 0.25, // fraction of enemy block cost gained on destroy (rounded)
  BUSH_REVEAL_DIST: 2, // enemies closer than this can see you in a bush
  BOT_CD_MULT: 1.6,    // bots fire slower than humans
  BOT_VIEW: 7,         // tiles
};

// Limited block set. "stack" blocks have height and can be stacked up to MAX_HEIGHT.
const BLOCKS = {
  wood:   { name: 'Wood',   key: '2', cost: 1,  hp: 40,  stack: true,  color: '#b9844a', side: '#7a5226' },
  stone:  { name: 'Stone',  key: '3', cost: 3,  hp: 120, stack: true,  color: '#a3a9b1', side: '#5f646b' },
  bush:   { name: 'Bush',   key: '4', cost: 1,  hp: 20,  stack: false, color: '#3f9e4a', side: '#2b6e33' },
  spike:  { name: 'Spike',  key: '5', cost: 2,  hp: 30,  stack: false, color: '#9aa0a8', side: '#c94a4a' },
  mud:    { name: 'Mud',    key: '6', cost: 2,  hp: 30,  stack: false, color: '#6b4c30', side: '#4a331e' },
  turret: { name: 'Turret', key: '7', cost: 24, hp: 100, stack: true,  noStackOn: true, color: '#586270', side: '#383f4a' },
  mortar: { name: 'Mortar', key: '8', cost: 40, hp: 120, stack: true,  noStackOn: true, color: '#4d5248', side: '#2f332c' },
};
const BLOCK_ORDER = ['wood', 'stone', 'bush', 'spike', 'mud', 'turret', 'mortar'];

const TEAMS = [
  { name: 'Blue', color: '#3b82f6', tint: 'rgba(59,130,246,0.13)' },
  { name: 'Red',  color: '#ef4444', tint: 'rgba(239,68,68,0.13)' },
];

const CHARS = {
  rifle: {
    name: 'Rifle',
    desc: 'Fast, accurate single shot',
    dmg: 20, cd: 0.35, pellets: 1, spreadAng: 0, range: 20, speed: 14,
  },
  shotgun: {
    name: 'Shotgun',
    desc: '6-pellet spread, strong up close',
    dmg: 11, cd: 0.85, pellets: 6, spreadAng: 0.22, range: 9, speed: 13,
  },
  sniper: {
    name: 'Sniper',
    desc: 'Long range, high damage, slow fire',
    dmg: 55, cd: 1.4, pellets: 1, spreadAng: 0, range: 32, speed: 26,
  },
  grenade: {
    name: 'Launcher',
    desc: 'Lobs AoE grenades over walls',
    dmg: 38, cd: 1.25, pellets: 1, spreadAng: 0, range: 14, speed: 12,
    launcher: true, radius: 1.7, flight: 0.75, arc: 2.8,
  },
};
const CHAR_ORDER = ['rifle', 'shotgun', 'sniper', 'grenade'];
