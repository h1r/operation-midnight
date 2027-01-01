// Core Tower Defense + Roguelike Card Drafting Simulation Engine

import {
  LOGICAL_WIDTH,
  LOGICAL_HEIGHT,
  MAX_COZY_HP,
  STARTING_WARMTH,
  MAX_COUCH_SHIELDS,
  BASE_CRIT_MULT,
  BASE_CRIT_CHANCE,
  COMBO_WINDOW_SEC,
  DRAFT_WAVES,
  TWIST_WAVES,
  RUN_STORAGE_KEY,
  META_STORAGE_KEY,
  CHANNEL_MULT,
  MAPS,
  TOWERS,
  ENEMIES,
  TWISTS,
  TWIST_IDS,
  CARDS,
  SQUAD,
  STANCES,
  FEVER_TIERS,
  MUTATORS,
  ACHIEVEMENTS,
  getMapById,
  getWaveDef,
  getWaveHpMultiplier,
  getClockLabel,
  getSquadMember,
  getCardById,
  buildPathLut,
  samplePath,
  dist2D,
} from './config.js';

const DEFAULT_META = () => ({
  version: 1,
  bestWave: 0,
  midnightClears: 0,
  fastestClearSec: null,
  deepestEndlessWave: 0,
  mapsWon: [],
  achievements: [],
  settings: {
    muted: true,
    unlockAll: false,
    reducedMotion: false,
    customPortraits: {},
  },
});

const safeStorage = {
  get(key) {
    try {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, val) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(key, val);
    } catch {
      // Ignore quota / sandbox storage errors
    }
  },
  remove(key) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  },
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function pointToSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq > 0 ? ((px - x1) * dx + (py - y1) * dy) / lenSq : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

export class GameEngine {
  constructor(opts = {}) {
    this.sound = opts.sound || null;
    this.onBanter = opts.onBanter || (() => {});
    this.onBanner = opts.onBanner || (() => {});
    this.onAchievement = opts.onAchievement || (() => {});
    this.onStateChange = opts.onStateChange || (() => {});

    this.meta = this.loadMeta();
    this.reducedMotion = Boolean(this.meta.settings.reducedMotion);

    this.fsm = 'TITLE'; // TITLE | LOADOUT | PLAYING | DRAFT | PAUSED | VICTORY_MIDNIGHT | GAME_OVER
    this.mapDef = MAPS[0];
    this.pathLuts = {};
    this.airLuts = {};

    this.nextUid = 1;
    this.animTime = 0;
    this.shakeTimer = 0;
    this.shakeMag = 0;
    this.fireworkTimer = 0;

    // Transient VFX
    this.beams = [];
    this.projectiles = [];
    this.puddles = [];
    this.rings = [];
    this.particles = [];
    this.floaters = [];
    this.auraLinks = [];

    // Run state defaults
    this.resetRunFields('living_room', 'macro', 0, []);
    this.rebuildLuts();
  }

  // ---- Meta Persistence ----

  loadMeta() {
    const raw = safeStorage.get(META_STORAGE_KEY);
    if (!raw) return DEFAULT_META();
    try {
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_META(),
        ...parsed,
        mapsWon: Array.isArray(parsed.mapsWon) ? parsed.mapsWon : [],
        achievements: Array.isArray(parsed.achievements) ? parsed.achievements : [],
        settings: { ...DEFAULT_META().settings, ...(parsed.settings || {}) },
      };
    } catch {
      return DEFAULT_META();
    }
  }

  saveMeta() {
    safeStorage.set(META_STORAGE_KEY, JSON.stringify(this.meta));
  }

  isMapUnlocked(mapId) {
    if (this.meta.settings.unlockAll) return true;
    const m = getMapById(mapId);
    if (m.unlockRule.type === 'always') return true;
    if (m.unlockRule.type === 'reach_wave') return this.meta.bestWave >= m.unlockRule.value;
    if (m.unlockRule.type === 'midnight_clears') return this.meta.midnightClears >= m.unlockRule.value;
    return false;
  }

  areMutatorsUnlocked() {
    return this.meta.settings.unlockAll || this.meta.bestWave >= 5 || this.meta.midnightClears >= 1;
  }

  unlockAchievement(id) {
    if (this.meta.achievements.includes(id)) return false;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return false;
    this.meta.achievements.push(id);
    this.saveMeta();
    this.onAchievement(def);
    return true;
  }

  // ---- Run Setup & Persistence ----

  resetRunFields(mapId, stanceId, feverTier, mutators) {
    this.mapId = mapId;
    this.mapDef = getMapById(mapId);
    this.stanceId = stanceId || 'macro';
    this.feverTier = clamp(Number(feverTier) || 0, 0, FEVER_TIERS.length - 1);
    this.mutators = Array.isArray(mutators) ? [...new Set(mutators)] : [];

    const fever = FEVER_TIERS[this.feverTier];
    let startWarmth = STARTING_WARMTH + fever.startWarmthDelta;
    let startShields = 0;
    if (this.stanceId === 'macro') startWarmth += 30;
    if (this.stanceId === 'lockdown') startShields += 3;

    this.blockedPadIds = [];
    if (this.mutators.includes('tight_quarters')) {
      const candidates = this.mapDef.pads.map((p) => p.id);
      for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
      }
      this.blockedPadIds = candidates.slice(0, 3);
    }

    this.wave = 1;
    this.wavePhase = 'prep'; // prep | active | clearing
    this.waveElapsed = 0;
    this.spawnQueue = [];
    this.spawnIndex = 0;
    this.clearDelay = 0;
    this.cozyHP = MAX_COZY_HP;
    this.maxCozyHP = MAX_COZY_HP;
    this.couchShields = clamp(startShields, 0, MAX_COUCH_SHIELDS);
    this.warmth = Math.max(85, startWarmth);
    this.gameSpeed = 1;

    this.towers = [];
    this.enemies = [];
    this.cards = [];
    this.draftPending = false;
    this.draftOffer = [];
    this.freeRerollsLeft = 1;
    this.rerollsUsed = 0;

    this.squadCooldowns = { brian: 0, sam: 0, hasan: 0, daneen: 0 };
    this.hasanChaosWindow = 0;
    this.hasanPlayType = null;
    this.buffs = {
      brianZone: null, // { x, y, radius, timer }
      samTimer: 0,
      hasanHypeTimer: 0,
      hasanEnemyHasteTimer: 0,
      daneenTimer: 0,
      deliveryCrate: null, // { x, y, armed }
      impulseStacksNextWave: 0,
      impulseStacksActive: 0,
      wavesSinceExtraPillow: 0,
    };

    // Pre-roll wave twists so they telegraph 1 wave early
    this.waveTwists = {};
    this.ensureTwistsUpTo(16);

    this.stats = {
      runTimeSec: 0,
      kills: 0,
      combosTriggered: 0,
      hasanCasts: 0,
      socialDisrupted: 0,
      maxInterestEarned: 0,
      totalWarmthEarned: this.warmth,
      damageDealt: 0,
      leaksTaken: 0,
      endlessMode: false,
      midnightCleared: false,
    };

    this.beams = [];
    this.projectiles = [];
    this.puddles = [];
    this.rings = [];
    this.particles = [];
    this.floaters = [];
    this.auraLinks = [];
    this.rebuildLuts();
  }

  ensureTwistsUpTo(targetWave) {
    for (let w = 4; w <= targetWave; w++) {
      if (this.waveTwists[w]) continue;
      const shouldTwist =
        TWIST_WAVES.includes(w) ||
        this.mutators.includes('fever_dream') ||
        (w > 15 && w % 2 === 0);
      if (shouldTwist) {
        const pick = TWIST_IDS[Math.floor(Math.random() * TWIST_IDS.length)];
        this.waveTwists[w] = pick;
      }
    }
  }

  rebuildLuts() {
    this.pathLuts = {};
    this.airLuts = {};
    for (const p of this.mapDef.paths) {
      this.pathLuts[p.id] = buildPathLut(p.points);
    }
    for (const ap of this.mapDef.airPaths || []) {
      this.airLuts[ap.id] = buildPathLut(ap.points);
    }
  }

  startNewRun(mapId, stanceId, feverTier, mutators) {
    this.resetRunFields(mapId, stanceId, feverTier, mutators);
    this.fsm = 'PLAYING';
    this.onBanner(`${this.mapDef.name} • 7:00 PM`, 2.0);
    this.saveRun();
    this.onStateChange();
  }

  hasSavedRun() {
    const data = this.readSavedRun();
    return Boolean(data && data.wave >= 1 && data.cozyHP > 0 && data.fsm !== 'GAME_OVER');
  }

  readSavedRun() {
    const raw = safeStorage.get(RUN_STORAGE_KEY);
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      return data && data.version === 1 ? data : null;
    } catch {
      return null;
    }
  }

  saveRun() {
    if (this.fsm === 'TITLE' || this.fsm === 'LOADOUT' || this.fsm === 'GAME_OVER') return;
    const payload = {
      version: 1,
      savedAt: Date.now(),
      fsm: this.fsm === 'PLAYING' ? 'PAUSED' : this.fsm,
      mapId: this.mapId,
      stanceId: this.stanceId,
      feverTier: this.feverTier,
      mutators: this.mutators,
      blockedPadIds: this.blockedPadIds,
      wave: this.wave,
      wavePhase: this.wavePhase,
      waveElapsed: this.waveElapsed,
      spawnQueue: this.spawnQueue,
      spawnIndex: this.spawnIndex,
      cozyHP: this.cozyHP,
      maxCozyHP: this.maxCozyHP,
      couchShields: this.couchShields,
      warmth: Math.round(this.warmth),
      gameSpeed: this.gameSpeed,
      towers: this.towers.map((t) => ({
        uid: t.uid,
        type: t.type,
        padId: t.padId,
        x: t.x,
        y: t.y,
        level: t.level,
        branch: t.branch,
        targetPriority: t.targetPriority,
        totalSpent: t.totalSpent,
        kills: t.kills,
        totalDamage: Math.round(t.totalDamage),
        specialCounter: t.specialCounter || 0,
        overclock: t.overclock || 0,
        barricadeHp: t.barricade ? t.barricade.hp : null,
      })),
      enemies: this.enemies.map((e) => ({ ...e })),
      cards: this.cards,
      draftPending: this.draftPending,
      draftOffer: this.draftOffer,
      freeRerollsLeft: this.freeRerollsLeft,
      rerollsUsed: this.rerollsUsed,
      squadCooldowns: { ...this.squadCooldowns },
      hasanChaosWindow: this.hasanChaosWindow,
      hasanPlayType: this.hasanPlayType,
      buffs: { ...this.buffs },
      waveTwists: this.waveTwists,
      stats: { ...this.stats },
    };
    safeStorage.set(RUN_STORAGE_KEY, JSON.stringify(payload));
  }

  clearSavedRun() {
    safeStorage.remove(RUN_STORAGE_KEY);
  }

  resumeSavedRun() {
    const data = this.readSavedRun();
    if (!data) return false;
    this.mapId = data.mapId || 'living_room';
    this.mapDef = getMapById(this.mapId);
    this.rebuildLuts();
    this.stanceId = data.stanceId || 'macro';
    this.feverTier = clamp(Number(data.feverTier) || 0, 0, FEVER_TIERS.length - 1);
    this.mutators = Array.isArray(data.mutators) ? data.mutators : [];
    this.blockedPadIds = Array.isArray(data.blockedPadIds) ? data.blockedPadIds : [];
    this.wave = Number(data.wave) || 1;
    this.wavePhase = data.wavePhase || 'prep';
    this.waveElapsed = Number(data.waveElapsed) || 0;
    this.spawnQueue = Array.isArray(data.spawnQueue) ? data.spawnQueue : [];
    this.spawnIndex = Number(data.spawnIndex) || 0;
    this.cozyHP = Number(data.cozyHP) || MAX_COZY_HP;
    this.maxCozyHP = Number(data.maxCozyHP) || MAX_COZY_HP;
    this.couchShields = Number(data.couchShields) || 0;
    this.warmth = Number(data.warmth) || STARTING_WARMTH;
    this.gameSpeed = data.gameSpeed === 2 ? 2 : 1;
    this.cards = Array.isArray(data.cards) ? data.cards : [];
    this.draftPending = Boolean(data.draftPending);
    this.draftOffer = Array.isArray(data.draftOffer) ? data.draftOffer : [];
    this.freeRerollsLeft = data.freeRerollsLeft !== undefined ? data.freeRerollsLeft : 1;
    this.rerollsUsed = Number(data.rerollsUsed) || 0;
    this.squadCooldowns = { brian: 0, sam: 0, hasan: 0, daneen: 0, ...(data.squadCooldowns || {}) };
    this.hasanChaosWindow = Number(data.hasanChaosWindow) || 0;
    this.hasanPlayType = data.hasanPlayType || null;
    this.buffs = {
      brianZone: null,
      samTimer: 0,
      hasanHypeTimer: 0,
      hasanEnemyHasteTimer: 0,
      daneenTimer: 0,
      deliveryCrate: null,
      impulseStacksNextWave: 0,
      impulseStacksActive: 0,
      wavesSinceExtraPillow: 0,
      ...(data.buffs || {}),
    };
    this.waveTwists = data.waveTwists || {};
    this.ensureTwistsUpTo(this.wave + 2);
    this.stats = { ...this.stats, ...(data.stats || {}) };

    // Reconstruct towers with proper barricade anchor references
    let maxId = 1;
    this.towers = (data.towers || []).map((st) => {
      if (st.uid >= maxId) maxId = st.uid + 1;
      const pad = this.mapDef.pads.find((p) => p.id === st.padId);
      const tw = {
        uid: st.uid,
        type: st.type,
        padId: st.padId,
        x: pad ? pad.x : st.x,
        y: pad ? pad.y : st.y,
        level: st.level || 1,
        branch: st.branch || null,
        overclock: Number(st.overclock) || 0,
        targetPriority: st.targetPriority || 'first',
        totalSpent: st.totalSpent || TOWERS[st.type].cost,
        kills: st.kills || 0,
        totalDamage: st.totalDamage || 0,
        cooldown: 0,
        angle: -Math.PI * 0.5,
        recoil: 0,
        beamTargetId: null,
        beamRampTime: 0,
        beamTickAccum: 0.15,
        specialCounter: st.specialCounter || 0,
        chillTimer: 0,
        chillFactor: 0,
        barricade: null,
      };
      if (tw.type === 'blanket' && pad && pad.barricadeAnchor) {
        const eff = this.getTowerEffectiveStats(tw);
        tw.barricade = {
          x: pad.barricadeAnchor.x,
          y: pad.barricadeAnchor.y,
          pathId: pad.barricadeAnchor.pathId,
          dist: pad.barricadeAnchor.dist,
          hp: st.barricadeHp !== null && st.barricadeHp !== undefined ? st.barricadeHp : eff.barricadeHP,
          maxHp: eff.barricadeHP,
          heldEnemyIds: [],
          respawnTimer: 0,
        };
      }
      return tw;
    });

    this.enemies = (data.enemies || []).map((e) => {
      if (e.uid >= maxId) maxId = e.uid + 1;
      return { ...e, heldByTowerId: null };
    });
    this.nextUid = maxId;

    this.beams = [];
    this.projectiles = [];
    this.puddles = [];
    this.rings = [];
    this.particles = [];
    this.floaters = [];
    this.auraLinks = [];

    if (this.draftPending && this.draftOffer.length > 0) {
      this.fsm = 'DRAFT';
    } else if (data.fsm === 'VICTORY_MIDNIGHT') {
      this.fsm = 'VICTORY_MIDNIGHT';
    } else {
      this.fsm = 'PLAYING';
    }
    this.onStateChange();
    return true;
  }

  hasCard(cardId) {
    return this.cards.includes(cardId);
  }

  getActiveTwistId(waveNum = this.wave) {
    return this.waveTwists[waveNum] || null;
  }

  getDisplayClock() {
    if (this.wave === 1 && this.wavePhase === 'prep') return '7:00 PM';
    return getClockLabel(this.wave);
  }

  // ---- Economy & Tower Pricing ----

  getTowerBuildCost(type) {
    const def = TOWERS[type];
    let cost = def.cost;
    if (this.stanceId === 'lockdown' && (type === 'blanket' || type === 'nyquil')) {
      cost = Math.round(cost * 0.85);
    }
    return cost;
  }

  getUpgradeCost(tw, branch = null) {
    const def = TOWERS[tw.type];
    let cost = branch ? def.branches[branch].cost : def.l2Cost;
    if (this.hasCard('sams_spreadsheet')) cost *= 0.82;
    if (this.mutators.includes('tight_quarters')) cost *= 0.75;
    if (this.wavePhase === 'active' && this.getActiveTwistId() === 'low_battery') cost *= 1.15;
    return Math.round(cost);
  }

  getOverclockCost(tw) {
    let cost = 200 + (tw.overclock || 0) * 120;
    if (this.hasCard('sams_spreadsheet')) cost *= 0.82;
    if (this.mutators.includes('tight_quarters')) cost *= 0.75;
    if (this.wavePhase === 'active' && this.getActiveTwistId() === 'low_battery') cost *= 1.15;
    return Math.round(cost);
  }

  getSellRefund(tw) {
    const pct = this.hasCard('bulk_ginger_ale') ? 0.9 : 0.75;
    return Math.round(tw.totalSpent * pct);
  }

  buildTower(padId, type) {
    const pad = this.mapDef.pads.find((p) => p.id === padId);
    if (!pad || this.blockedPadIds.includes(padId)) return null;
    if (this.towers.some((t) => t.padId === padId)) return null;
    const def = TOWERS[type];
    if (!def) return null;
    if (def.requiresNearPath && !pad.nearPath) return null;
    const cost = this.getTowerBuildCost(type);
    if (this.warmth < cost) return null;

    this.warmth -= cost;
    const tw = {
      uid: this.nextUid++,
      type,
      padId,
      x: pad.x,
      y: pad.y,
      level: 1,
      branch: null,
      overclock: 0,
      targetPriority: type === 'jammer' ? 'social' : type === 'kettle' ? 'bio' : 'first',
      totalSpent: cost,
      kills: 0,
      totalDamage: 0,
      cooldown: 0,
      angle: -Math.PI * 0.5,
      recoil: 0,
      beamTargetId: null,
      beamRampTime: 0,
      beamTickAccum: 0.15,
      specialCounter: 0,
      chillTimer: 0,
      chillFactor: 0,
      barricade: null,
    };

    if (type === 'blanket' && pad.barricadeAnchor) {
      const eff = this.getTowerEffectiveStats(tw);
      tw.barricade = {
        x: pad.barricadeAnchor.x,
        y: pad.barricadeAnchor.y,
        pathId: pad.barricadeAnchor.pathId,
        dist: pad.barricadeAnchor.dist,
        hp: eff.barricadeHP,
        maxHp: eff.barricadeHP,
        heldEnemyIds: [],
        respawnTimer: 0,
      };
    }

    if (this.hasCard('impulse_buy')) {
      this.buffs.impulseStacksNextWave += 1;
    }

    this.towers.push(tw);
    this.spawnRing(tw.x, tw.y, 26, 'rgba(255,224,130,ALPHA)', null, 0.35, 2);
    this.checkPharmacyMonopoly();
    if (this.sound) this.sound.build();
    this.onStateChange();
    return tw;
  }

  upgradeTower(towerUid, branch = null) {
    if (branch === 'overclock') return this.overclockTower(towerUid);
    const tw = this.towers.find((t) => t.uid === towerUid);
    if (!tw) return false;
    if (tw.level === 1 && !branch) {
      const cost = this.getUpgradeCost(tw);
      if (this.warmth < cost) return false;
      this.warmth -= cost;
      tw.totalSpent += cost;
      tw.level = 2;
    } else if (tw.level === 2 && (branch === 'A' || branch === 'B')) {
      const cost = this.getUpgradeCost(tw, branch);
      if (this.warmth < cost) return false;
      this.warmth -= cost;
      tw.totalSpent += cost;
      tw.level = 3;
      tw.branch = branch;
    } else {
      return false;
    }

    if (tw.type === 'blanket' && tw.barricade) {
      const eff = this.getTowerEffectiveStats(tw);
      const ratio = tw.barricade.maxHp > 0 ? tw.barricade.hp / tw.barricade.maxHp : 1;
      tw.barricade.maxHp = eff.barricadeHP;
      tw.barricade.hp = Math.round(eff.barricadeHP * Math.max(0.6, ratio));
    }

    this.spawnRing(tw.x, tw.y, 34, 'rgba(255,224,130,ALPHA)', 'rgba(244,201,93,0.18)', 0.42, 2.5);
    this.spawnFloater(tw.x, tw.y - 20, tw.level === 3 ? `BRANCH ${tw.branch}!` : 'LVL 2!', '#FFE082', 11);
    this.checkPharmacyMonopoly();
    if (this.sound) this.sound.build();
    this.onStateChange();
    return true;
  }

  overclockTower(towerUid) {
    const tw = this.towers.find((t) => t.uid === towerUid);
    if (!tw || tw.level !== 3) return false;
    const cost = this.getOverclockCost(tw);
    if (this.warmth < cost) return false;
    this.warmth -= cost;
    tw.totalSpent += cost;
    tw.overclock = (tw.overclock || 0) + 1;

    if (tw.type === 'blanket' && tw.barricade) {
      const eff = this.getTowerEffectiveStats(tw);
      const ratio = tw.barricade.maxHp > 0 ? tw.barricade.hp / tw.barricade.maxHp : 1;
      tw.barricade.maxHp = eff.barricadeHP;
      tw.barricade.hp = Math.round(eff.barricadeHP * Math.max(0.65, ratio));
    }

    this.spawnRing(tw.x, tw.y, 38, 'rgba(255,224,130,ALPHA)', 'rgba(244,201,93,0.22)', 0.45, 2.8);
    this.spawnFloater(tw.x, tw.y - 20, `OVERCLOCK +${tw.overclock}!`, '#FFE082', 11);
    if (this.sound) this.sound.build();
    this.onStateChange();
    return true;
  }

  cycleTargetPriority(towerUid) {
    const tw = this.towers.find((t) => t.uid === towerUid);
    if (!tw) return null;
    const order = ['first', 'strong', 'bio', 'social'];
    const idx = order.indexOf(tw.targetPriority);
    tw.targetPriority = order[(idx + 1) % order.length];
    if (this.sound) this.sound.uiTap();
    this.onStateChange();
    return tw.targetPriority;
  }

  sellTower(towerUid) {
    const idx = this.towers.findIndex((t) => t.uid === towerUid);
    if (idx === -1) return 0;
    const tw = this.towers[idx];
    // Release held enemies
    if (tw.barricade) {
      for (const e of this.enemies) {
        if (e.heldByTowerId === tw.uid) e.heldByTowerId = null;
      }
    }
    const refund = this.getSellRefund(tw);
    this.warmth += refund;
    this.spawnFloater(tw.x, tw.y - 10, `+${refund}`, '#FFE082', 12);
    this.towers.splice(idx, 1);
    if (this.sound) this.sound.sell();
    this.onStateChange();
    return refund;
  }

  checkPharmacyMonopoly() {
    const maxedBioOrNyquil = this.towers.filter(
      (t) => t.level === 3 && (t.type === 'kettle' || t.type === 'nyquil')
    ).length;
    if (maxedBioOrNyquil >= 3) {
      this.unlockAchievement('pharmacy_monopoly');
    }
  }

  getTowerEffectiveStats(tw) {
    const def = TOWERS[tw.type];
    let range = def.range;
    let damage = def.damage;
    let fireRate = def.fireRate;
    let splashRadius = def.splashRadius || 0;
    let chainCount = def.chainCount || 0;
    let slowPct = def.slowPct || 0;
    let slowDuration = def.slowDuration || 0;
    let barricadeCap = def.barricadeCap || 0;
    let barricadeHP = def.barricadeHP || 0;

    if (tw.level >= 2) {
      if (tw.type === 'kettle') {
        damage *= 1.6;
        range *= 1.12;
      } else if (tw.type === 'mortar') {
        damage *= 1.55;
        fireRate *= 1.08;
        splashRadius *= 1.15;
      } else if (tw.type === 'nyquil') {
        damage *= 1.45;
        slowPct = 0.42;
        range *= 1.18;
        fireRate = 1 / 1.5;
      } else if (tw.type === 'jammer') {
        chainCount = 4;
        damage *= 1.5;
        range *= 1.15;
      } else if (tw.type === 'blanket') {
        damage *= 1.55;
        barricadeCap = 5;
        barricadeHP = Math.round(barricadeHP * 1.75);
        range *= 1.18;
      }
    }

    if (tw.level === 3 && tw.branch) {
      if (tw.type === 'mortar' && tw.branch === 'A') damage *= 1.1;
      if (tw.type === 'mortar' && tw.branch === 'B') damage *= 1.1;
      if (tw.type === 'kettle' && tw.branch === 'A') damage *= 1.1;
      if (tw.type === 'kettle' && tw.branch === 'B') damage *= 1.1;
      if (tw.type === 'jammer' && tw.branch === 'A') damage *= 1.1;
      if (tw.type === 'jammer' && tw.branch === 'B') damage *= 1.1;
      if (tw.type === 'nyquil' && tw.branch === 'A') {
        slowPct = 0.48;
        damage *= 1.1;
      }
      if (tw.type === 'nyquil' && tw.branch === 'B') damage *= 1.1;
      if (tw.type === 'blanket' && tw.branch === 'A') {
        barricadeHP = Math.round(barricadeHP * 1.25);
        damage *= 1.15;
      }
    }

    const oc = tw.overclock || 0;
    if (oc > 0) {
      damage *= 1 + 0.15 * oc;
      fireRate *= 1 + 0.05 * oc;
      if (tw.type === 'blanket') barricadeHP = Math.round(barricadeHP * (1 + 0.25 * oc));
      if (tw.type === 'nyquil') slowPct = Math.min(0.62, slowPct + 0.02 * oc);
    }

    // House Rules cards
    if (tw.type === 'mortar' && this.hasCard('canada_dry_reserve')) {
      splashRadius *= 1.25;
    }
    if (tw.type === 'nyquil' && this.hasCard('menthol_steam')) {
      slowDuration += 1.2;
      range *= 1.15;
    }
    if (tw.type === 'jammer' && this.hasCard('airplane_forever')) {
      chainCount += 2;
    }
    if (tw.type === 'blanket' && this.hasCard('memory_foam')) {
      barricadeHP = Math.round(barricadeHP * 1.5);
    }

    // Command Nest (+20% range aura)
    for (const other of this.towers) {
      if (other.uid !== tw.uid && other.type === 'blanket' && other.branch === 'B') {
        if (dist2D(other.x, other.y, tw.x, tw.y) <= 105) {
          range *= 1.2;
          break;
        }
      }
    }

    // DayQuil Overclock (+22% attack speed aura)
    for (const other of this.towers) {
      if (other.uid !== tw.uid && other.type === 'nyquil' && other.branch === 'B') {
        const otherRange = TOWERS.nyquil.range * (other.level >= 2 ? 1.18 : 1) * (this.hasCard('menthol_steam') ? 1.15 : 1);
        if (dist2D(other.x, other.y, tw.x, tw.y) <= otherRange) {
          fireRate *= 1.22;
          break;
        }
      }
    }

    // Squad & Impulse fire-rate buffs
    if (this.buffs.samTimer > 0) fireRate *= 1.25;
    if (this.buffs.hasanHypeTimer > 0) fireRate *= 1.65;
    if (this.buffs.impulseStacksActive > 0) fireRate *= 1 + 0.08 * this.buffs.impulseStacksActive;
    if (tw.chillTimer > 0) fireRate *= 1 - tw.chillFactor;

    return { range, damage, fireRate, splashRadius, chainCount, slowPct, slowDuration, barricadeCap, barricadeHP };
  }

  getWaveIntel(waveNum = this.wave) {
    const def = getWaveDef(waveNum);
    const twist = this.getActiveTwistId(waveNum);
    const meltdown = this.mutators.includes('group_chat_meltdown');
    let bio = 0;
    let social = 0;
    let hybrid = 0;
    let air = 0;
    let hasBoss = false;
    let bossName = null;
    let hasShields = false;

    for (const grp of def.groups) {
      const eDef = ENEMIES[grp.enemy];
      if (!eDef) continue;
      let count = grp.count;
      if (meltdown && eDef.channel === 'social') {
        count = Math.max(count + 1, Math.round(count * 1.4));
      }
      if (eDef.channel === 'bio') bio += count;
      else if (eDef.channel === 'social') social += count;
      else hybrid += count;
      if (eDef.airborne) air += count;
      if (eDef.isBoss) {
        hasBoss = true;
        bossName = eDef.name;
      }
      if ((grp.shieldPct && grp.shieldPct > 0) || (meltdown && eDef.channel === 'social') || grp.enemy === 'boss_midnight') {
        hasShields = true;
      }
    }

    if (twist === 'early_fireworks') {
      social += 4;
      air += 4;
    }

    return { wave: waveNum, bio, social, hybrid, air, hasBoss, bossName, hasShields };
  }

  // ---- Wave Control ----

  callNextWave() {
    if (this.fsm !== 'PLAYING') return false;
    if (this.wavePhase === 'active') return false;
    if (this.wavePhase === 'clearing') {
      this.finishWave();
      if (this.fsm !== 'PLAYING') return true;
      return this.startCurrentWave();
    }
    // Prep phase -> start current wave
    return this.startCurrentWave();
  }

  startCurrentWave() {
    const def = getWaveDef(this.wave);
    this.ensureTwistsUpTo(this.wave + 2);
    this.wavePhase = 'active';
    this.waveElapsed = 0;
    this.spawnIndex = 0;

    // Activate impulse buy stacks from previous wave
    this.buffs.impulseStacksActive = this.buffs.impulseStacksNextWave;
    this.buffs.impulseStacksNextWave = 0;

    const twist = this.getActiveTwistId(this.wave);
    const queue = [];
    const meltdown = this.mutators.includes('group_chat_meltdown');

    for (const grp of def.groups) {
      let count = grp.count;
      if (meltdown && ENEMIES[grp.enemy].channel === 'social') {
        count = Math.max(count + 1, Math.round(count * 1.4));
      }
      for (let i = 0; i < count; i++) {
        queue.push({
          enemy: grp.enemy,
          time: grp.delay + i * grp.interval,
          pathIndex: grp.pathIndex !== undefined ? grp.pathIndex : i,
          shieldPct: grp.shieldPct || (meltdown && ENEMIES[grp.enemy].channel === 'social' ? 0.25 : 0),
          secondWind: Boolean(grp.secondWind),
        });
      }
    }

    // Early Fireworks twist spawns bonus airborne Confetti Drones
    if (twist === 'early_fireworks') {
      for (let i = 0; i < 4; i++) {
        queue.push({
          enemy: 'confetti',
          time: 1.5 + i * 1.4,
          pathIndex: i,
          shieldPct: 0,
          secondWind: false,
        });
      }
    }

    queue.sort((a, b) => a.time - b.time);
    this.spawnQueue = queue;

    if (def.isBossWave) {
      this.onBanner(`${def.clockLabel} • ${def.title}`, 2.4);
    } else if (def.isSetPiece) {
      this.onBanner('11:55 PM SECOND WIND!', 2.3);
    } else if (twist) {
      this.onBanner(`TWIST: ${TWISTS[twist].name}`, 2.0);
    }

    this.saveRun();
    this.onStateChange();
    return true;
  }

  finishWave() {
    if (this.wavePhase === 'prep') return;
    const def = getWaveDef(this.wave);
    const twist = this.getActiveTwistId(this.wave);

    let clearGain = def.clearBonus || 25;
    if (twist === 'early_fireworks') clearGain += 40;

    // Command Nest bonus Warmth
    const nests = this.towers.filter((t) => t.type === 'blanket' && t.branch === 'B').length;
    if (nests > 0) clearGain += nests * 40;

    // Early Bedtime Dividend 10% interest (max +60)
    if (this.hasCard('early_bedtime_div')) {
      const interest = Math.min(60, Math.floor(this.warmth * 0.1));
      clearGain += interest;
      if (interest > this.stats.maxInterestEarned) this.stats.maxInterestEarned = interest;
      if (interest >= 60) this.unlockAchievement('compound_interest');
    }

    this.warmth += clearGain;
    this.stats.totalWarmthEarned += clearGain;
    this.spawnFloater(180, 120, `WAVE CLEAR +${clearGain}☕`, '#FFE082', 13);

    // Extra Throw Pillows (+1 shield every 2 waves)
    if (this.hasCard('extra_throw_pillows')) {
      this.buffs.wavesSinceExtraPillow += 1;
      if (this.buffs.wavesSinceExtraPillow >= 2) {
        this.buffs.wavesSinceExtraPillow = 0;
        this.couchShields = Math.min(MAX_COUCH_SHIELDS, this.couchShields + 1);
      }
    }

    // Regenerate Blanket Fortress barricades
    for (const tw of this.towers) {
      if (tw.type === 'blanket' && tw.barricade) {
        if (this.hasCard('memory_foam')) {
          tw.barricade.hp = tw.barricade.maxHp;
        } else {
          tw.barricade.hp = Math.min(tw.barricade.maxHp, tw.barricade.hp + Math.round(tw.barricade.maxHp * 0.5));
        }
        tw.barricade.heldEnemyIds = [];
      }
    }

    // Meta stats
    if (this.wave > this.meta.bestWave) this.meta.bestWave = this.wave;
    if (this.wave === 5) this.unlockAchievement('first_sip');
    if (this.wave >= 21) {
      this.unlockAchievement('afterparty_1230');
    }
    if (this.wave > 15 && this.wave > this.meta.deepestEndlessWave) {
      this.meta.deepestEndlessWave = this.wave;
    }

    // Wave 15 Midnight Victory check
    if (this.wave === 15 && !this.stats.midnightCleared) {
      this.stats.midnightCleared = true;
      this.meta.midnightClears += 1;
      if (!this.meta.mapsWon.includes(this.mapId)) {
        this.meta.mapsWon.push(this.mapId);
      }
      if (this.meta.fastestClearSec === null || this.stats.runTimeSec < this.meta.fastestClearSec) {
        this.meta.fastestClearSec = Math.round(this.stats.runTimeSec);
      }
      this.unlockAchievement('midnight_survivor');
      if (this.cozyHP >= MAX_COZY_HP) this.unlockAchievement('do_not_disturb');
      if (this.meta.mapsWon.length >= MAPS.length) this.unlockAchievement('chief_couch');
      if (this.feverTier >= 2) this.unlockAchievement('fever_breaker');
      if (this.mutators.length > 0) this.unlockAchievement('zero_hard_pants');
      this.saveMeta();

      this.fsm = 'VICTORY_MIDNIGHT';
      this.fireworkTimer = 0.2;
      if (this.sound) this.sound.comboFanfare();
      this.saveRun();
      this.onStateChange();
      return;
    }

    this.saveMeta();

    const clearedWave = this.wave;
    this.wave += 1;
    this.wavePhase = 'prep';
    this.waveElapsed = 0;
    this.spawnQueue = [];
    this.spawnIndex = 0;
    this.ensureTwistsUpTo(this.wave + 2);

    // Draft check: Waves 2,4,6,8,10,12 and every 3 waves in Endless (18, 21, ...)
    const isDraftWave = DRAFT_WAVES.includes(clearedWave) || (clearedWave > 15 && clearedWave % 3 === 0);
    if (isDraftWave) {
      this.openDraft();
    } else {
      this.saveRun();
      this.onStateChange();
    }
  }

  enterEndlessAfterparty() {
    this.stats.endlessMode = true;
    this.wave = 16;
    this.wavePhase = 'prep';
    this.waveElapsed = 0;
    this.spawnQueue = [];
    this.spawnIndex = 0;
    this.ensureTwistsUpTo(22);
    this.fsm = 'PLAYING';
    this.onBanner('12:01 AM: Endless Afterparty!', 2.6);
    this.saveRun();
    this.onStateChange();
  }

  // ---- House Rules Draft with Bad-Luck Protection ----

  dealDraftOffer(excludeIds = []) {
    const owned = new Set([...this.cards, ...excludeIds]);
    let pool = CARDS.filter((c) => !owned.has(c.id));
    if (pool.length < 3) pool = CARDS.filter((c) => !this.cards.includes(c.id));
    if (pool.length < 3) pool = [...CARDS];

    const pick = [];
    const needsSustain = this.cozyHP <= 10;

    if (needsSustain) {
      const sustainPool = pool.filter((c) => c.isSustainOrControl);
      if (sustainPool.length > 0) {
        pick.push(sustainPool[Math.floor(Math.random() * sustainPool.length)]);
      }
    }

    let attempts = 0;
    while (pick.length < 3 && attempts < 200) {
      attempts++;
      const avail = pool.filter((c) => !pick.some((p) => p.id === c.id));
      if (avail.length === 0) break;
      const cand = avail[Math.floor(Math.random() * avail.length)];
      // Bad-luck protection: never offer 3 cards of the same archetype
      if (pick.length === 2 && pick[0].archetype === pick[1].archetype && cand.archetype === pick[0].archetype) {
        continue;
      }
      pick.push(cand);
    }

    // Fallback fill if pool constrained
    if (pick.length < 3) {
      for (const c of pool) {
        if (pick.length >= 3) break;
        if (!pick.some((p) => p.id === c.id)) pick.push(c);
      }
    }
    return pick.map((c) => c.id);
  }

  openDraft() {
    this.draftOffer = this.dealDraftOffer();
    this.draftPending = true;
    this.fsm = 'DRAFT';
    this.saveRun();
    this.onStateChange();
  }

  getRerollCost() {
    return this.freeRerollsLeft > 0 ? 0 : 25;
  }

  rerollDraft() {
    if (this.fsm !== 'DRAFT') return false;
    const cost = this.getRerollCost();
    if (this.warmth < cost) return false;
    if (cost === 0) {
      this.freeRerollsLeft -= 1;
    } else {
      this.warmth -= cost;
    }
    this.rerollsUsed += 1;
    this.draftOffer = this.dealDraftOffer(this.draftOffer);
    if (this.sound) this.sound.uiTap();
    this.saveRun();
    this.onStateChange();
    return true;
  }

  pickDraftCard(cardId) {
    if (this.fsm !== 'DRAFT' || !this.draftOffer.includes(cardId)) return false;
    if (!this.cards.includes(cardId)) {
      this.cards.push(cardId);
    }
    // Immediate one-shot card effects
    if (cardId === 'bulk_ginger_ale') {
      this.warmth += 55;
      this.stats.totalWarmthEarned += 55;
    } else if (cardId === 'extra_throw_pillows') {
      this.cozyHP = Math.min(this.maxCozyHP, this.cozyHP + 4);
      this.couchShields = Math.min(MAX_COUCH_SHIELDS, this.couchShields + 1);
    } else if (cardId === 'memory_foam') {
      for (const tw of this.towers) {
        if (tw.type === 'blanket' && tw.barricade) {
          const eff = this.getTowerEffectiveStats(tw);
          tw.barricade.maxHp = eff.barricadeHP;
          tw.barricade.hp = eff.barricadeHP;
        }
      }
    }

    this.draftOffer = [];
    this.draftPending = false;
    this.fsm = 'PLAYING';
    if (this.sound) this.sound.build();
    this.saveRun();
    this.onStateChange();
    return true;
  }

  // ---- Squad Abilities & Signature Combo ----

  getSquadBaseCooldown(id) {
    const member = getSquadMember(id);
    let cd = member.cooldown;
    if (this.stanceId === 'improv') cd *= 0.82;
    if (id === 'daneen' && this.hasCard('hold_my_ginger_ale')) cd *= 0.65;
    return Math.max(6, Math.round(cd * 10) / 10);
  }

  castSquad(id) {
    if (this.fsm !== 'PLAYING') return false;
    if (this.wavePhase !== 'active') return false;
    if (this.squadCooldowns[id] > 0) return false;
    const member = getSquadMember(id);
    const cd = this.getSquadBaseCooldown(id);
    this.squadCooldowns[id] = cd;

    const line = member.banter[Math.floor(Math.random() * member.banter.length)];

    if (id === 'brian') {
      // Find highest-density segment on path
      let best = { x: 180, y: 240, count: -1 };
      if (this.enemies.length > 0) {
        for (const e of this.enemies) {
          const near = this.enemies.filter((o) => dist2D(e.x, e.y, o.x, o.y) <= 68).length;
          if (near > best.count) best = { x: e.x, y: e.y, count: near };
        }
      } else {
        const p = this.mapDef.pads.find((x) => x.prime) || this.mapDef.pads[0];
        if (p) best = { x: p.x, y: p.y, count: 0 };
      }
      this.buffs.brianZone = { x: best.x, y: best.y, radius: 68, timer: 6.0, refundCount: 0 };
      this.spawnRing(best.x, best.y, 72, 'rgba(255,224,130,ALPHA)', 'rgba(244,201,93,0.16)', 0.55, 2.5);
      if (this.sound) this.sound.squadCast();
      this.onBanter({ speakers: ['brian'], name: 'Brian', line, combo: false });
    } else if (id === 'sam') {
      this.couchShields = Math.min(MAX_COUCH_SHIELDS, this.couchShields + 2);
      this.buffs.samTimer = 7.0;
      this.spawnRing(this.mapDef.goal.x, this.mapDef.goal.y, 90, 'rgba(215,161,232,ALPHA)', null, 0.6, 3);
      if (this.sound) this.sound.squadCast();
      this.onBanter({ speakers: ['sam'], name: 'Sam Savran', line, combo: false });
    } else if (id === 'hasan') {
      this.stats.hasanCasts += 1;
      if (this.stats.hasanCasts >= 8) this.unlockAchievement('chaos_gremlin');
      this.hasanChaosWindow = COMBO_WINDOW_SEC;
      const plays = this.hasCard('hold_my_ginger_ale') ? 2 : 1;
      for (let i = 0; i < plays; i++) {
        this.triggerHasanWildcard();
      }
      if (this.sound) this.sound.squadCast();
      this.onBanter({ speakers: ['hasan'], name: 'Hasan', line, combo: false });
    } else if (id === 'daneen') {
      const triggeredCombo = this.hasanChaosWindow > 0;
      // Strip enemy shields, hastes, heals & stun bosses 1.5s
      for (const e of this.enemies) {
        if (e.shield > 0) this.stats.socialDisrupted += e.channel === 'social' ? 1 : 0;
        e.shield = 0;
        e.hasteTimer = 0;
        e.hastePct = 0;
        e.secondWindAura = false;
        if (e.isBoss) e.stunTimer = Math.max(e.stunTimer, 1.5);
      }
      for (const tw of this.towers) {
        tw.chillTimer = 0;
        tw.chillFactor = 0;
      }
      this.buffs.daneenTimer = 6.0;
      this.spawnRing(180, 260, 240, 'rgba(100,223,223,ALPHA)', 'rgba(100,223,223,0.1)', 0.65, 3);

      if (triggeredCombo) {
        this.triggerTangentStabilized();
      } else {
        if (this.sound) this.sound.squadCast();
        this.onBanter({ speakers: ['daneen'], name: 'Daneen', line, combo: false });
      }
    }

    this.onStateChange();
    return true;
  }

  triggerHasanWildcard() {
    const roll = Math.floor(Math.random() * 3);
    const kind = roll === 0 ? 'fireworks' : roll === 1 ? 'hype' : 'crate';
    this.hasanPlayType = kind;

    if (kind === 'fireworks') {
      const dmg = Math.round(48 * getWaveHpMultiplier(this.wave));
      for (let i = 0; i < 6; i++) {
        const target = this.enemies[i % Math.max(1, this.enemies.length)];
        const tx = target ? target.x : 90 + Math.random() * 180;
        const ty = target ? target.y : 120 + Math.random() * 240;
        this.spawnRing(tx, ty, 44, 'rgba(255,190,90,ALPHA)', 'rgba(255,158,100,0.22)', 0.45, 2.5);
        this.burstParticles(tx, ty, '#FFE082', 10, 85);
        this.dealAoEDamage(tx, ty, 44, dmg, 'hybrid', null, false);
      }
      // Drawback: spawns 2 Confetti Drones flagged fromHasan
      for (let d = 0; d < 2; d++) {
        const drone = this.spawnEnemy('confetti', d, 0, false);
        if (drone) drone.fromHasan = true;
      }
      this.addShake(2.2, 0.22);
      this.onBanner('BOOTLEG FIREWORKS!', 1.5);
    } else if (kind === 'hype') {
      this.buffs.hasanHypeTimer = 6.0;
      this.buffs.hasanEnemyHasteTimer = 6.0;
      for (const e of this.enemies) {
        e.hasteTimer = Math.max(e.hasteTimer, 6.0);
        e.hastePct = Math.max(e.hastePct, 0.3);
      }
      this.onBanner('SECOND-WIND HYPE!', 1.5);
    } else {
      const ground = this.enemies.filter((e) => !e.isAir && e.hp > 0);
      let chosen = null;
      let bestScore = -1;
      for (const e of ground) {
        const near = ground.filter((o) => dist2D(e.x, e.y, o.x, o.y) <= 72).length;
        const score = near * 1000 + e.dist;
        if (score > bestScore) {
          bestScore = score;
          chosen = e;
        }
      }
      const laneId = chosen && this.pathLuts[chosen.pathId] ? chosen.pathId : this.mapDef.paths[0].id;
      const pathLut = this.pathLuts[laneId];
      const pt = chosen
        ? samplePath(pathLut, clamp(chosen.dist + 38, 40, pathLut.total - 50))
        : samplePath(pathLut, pathLut.total * 0.48);
      this.buffs.deliveryCrate = { x: pt.x, y: pt.y, armed: true };
      this.onBanner('SURPRISE DELIVERY DROP!', 1.5);
    }
  }

  triggerTangentStabilized() {
    this.hasanChaosWindow = 0;
    this.stats.combosTriggered += 1;
    if (this.stats.combosTriggered >= 3) this.unlockAchievement('tangent_stabilized');

    // Cancel Hasan's active drawback while keeping 100% of his upside
    this.buffs.hasanEnemyHasteTimer = 0;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.fromHasan) {
        this.burstParticles(e.x, e.y, '#FFE082', 12, 95);
        this.enemies.splice(i, 1);
        this.stats.kills += 1;
      } else {
        e.hasteTimer = 0;
        e.hastePct = 0;
        e.fromHasanHaste = false;
      }
    }

    // Golden map-wide shockwave
    const baseDmg = 68 * getWaveHpMultiplier(this.wave) * (this.stanceId === 'improv' ? 1.5 : 1.0);
    for (const e of [...this.enemies]) {
      e.stunTimer = Math.max(e.stunTimer, 1.5);
      this.applyDamage(e, baseDmg, 'hybrid', null, false, true);
    }

    this.warmth += 35;
    this.stats.totalWarmthEarned += 35;
    this.spawnRing(180, 260, 280, 'rgba(255,224,130,ALPHA)', 'rgba(244,201,93,0.18)', 0.75, 4);
    this.burstParticles(180, 260, '#FFE082', 26, 150, 'confetti');
    this.addShake(2.5, 0.25);
    if (this.sound) this.sound.comboFanfare();
    this.onBanner('TANGENT STABILIZED! +35☕', 2.4);
    this.onBanter({
      speakers: ['hasan', 'daneen'],
      name: 'Hasan → Daneen',
      line: 'Hasan: "See?! Totally worked!" • Daneen: "Only because I cleaned it up."',
      combo: true,
    });
  }

  // ---- Enemy Spawning & Behavior ----

  spawnEnemy(typeId, pathIdx = 0, shieldPct = 0, secondWind = false, overridePos = null) {
    const def = ENEMIES[typeId];
    if (!def) return null;
    const isAir = Boolean(def.airborne);
    const list = isAir ? this.mapDef.airPaths : this.mapDef.paths;
    const pathObj = list[pathIdx % list.length];
    const lut = isAir ? this.airLuts[pathObj.id] : this.pathLuts[pathObj.id];

    const feverMult = FEVER_TIERS[this.feverTier].hpMult;
    const hpMult = getWaveHpMultiplier(this.wave) * feverMult;
    let maxHp = Math.round(def.baseHP * hpMult);
    let armor = def.armor || 0;
    const twist = this.getActiveTwistId(this.wave);

    if (twist === 'drafty_window' && def.channel === 'bio') {
      armor = Math.min(0.65, armor + 0.25);
    }

    let shield = shieldPct > 0 ? Math.round(maxHp * shieldPct) : 0;
    if (def.isBoss && this.feverTier === 3) {
      shield += Math.round(maxHp * FEVER_TIERS[3].extraBossShield);
    }
    if (typeId === 'boss_midnight') {
      shield = Math.max(shield, Math.round(maxHp * 0.28));
    }

    const startDist = overridePos ? overridePos.dist : 0;
    const pt = samplePath(lut, startDist);
    const enemy = {
      uid: this.nextUid++,
      type: typeId,
      channel: def.channel,
      pathId: pathObj.id,
      isAir,
      dist: startDist,
      x: overridePos ? overridePos.x : pt.x,
      y: overridePos ? overridePos.y : pt.y,
      hp: maxHp,
      maxHp,
      shield,
      maxShield: shield,
      armor,
      baseSpeed: def.speed,
      reward: def.reward,
      leakDamage: def.leakDamage,
      radius: def.radius,
      isBoss: Boolean(def.isBoss),
      burnTimer: 0,
      burnDps: 0,
      burnSourceId: null,
      slowTimer: 0,
      slowPct: 0,
      sodaAmpTimer: 0,
      stunTimer: 0,
      silenceTimer: 0,
      reverseTimer: 0,
      hasteTimer: 0,
      hastePct: 0,
      undamagedTimer: 0,
      abilityTimer: typeId === 'raindate' ? 2.5 : 0,
      phase: 1,
      countdownTimer: 0,
      heldByTowerId: null,
      wobblePhase: Math.random() * Math.PI * 2,
      hitFlash: 0,
      secondWindAura: secondWind,
      fromHasan: false,
      pollSpawned: false,
      midnightBurstCount: 0,
      recoverySurged: false,
    };
    this.enemies.push(enemy);
    return enemy;
  }

  // ---- Damage & Dual-Channel Pipeline ----

  computeDamageMult(towerChannel, enemy, sourceTower, isBurnOrMist = false) {
    let mult = CHANNEL_MULT[towerChannel][enemy.channel] ?? 1.0;

    // Text20 has 40% Bio resist
    if (enemy.type === 'text20' && towerChannel === 'bio') {
      mult *= 0.6;
    }

    // Flat-Soda Sticky Spill (+25% Bio dmg taken)
    if (enemy.sodaAmpTimer > 0 && towerChannel === 'bio') {
      mult *= 1.25;
    }

    // Double Dose: slowed foes take +45% burn & mist damage
    if (isBurnOrMist && enemy.slowTimer > 0 && this.hasCard('double_dose')) {
      mult *= 1.45;
    }

    // Electrolyte IV: Bio specialist +25% vs armored/boss
    if (towerChannel === 'bio' && this.hasCard('electrolyte_iv') && (enemy.armor > 0.05 || enemy.isBoss)) {
      mult *= 1.25;
    }

    // Midnight Adrenaline: +35% to bosses & within 110px of Couch
    if (this.hasCard('midnight_adrenaline')) {
      const distGoal = dist2D(enemy.x, enemy.y, this.mapDef.goal.x, this.mapDef.goal.y);
      if (enemy.isBoss || distGoal <= 110) mult *= 1.35;
    }

    // Daneen Reality Check +25% global damage
    if (this.buffs.daneenTimer > 0) mult *= 1.25;

    // Armor mitigation
    if (enemy.armor > 0) {
      mult *= 1 - enemy.armor;
    }

    return mult;
  }

  applyDamage(enemy, rawDmg, towerChannel, sourceTower = null, allowCrit = true, isSpecial = false, isBurnOrMist = false) {
    if (!enemy || enemy.hp <= 0) return 0;
    let dmg = rawDmg * this.computeDamageMult(towerChannel, enemy, sourceTower, isBurnOrMist);

    // Crit check
    let isCrit = false;
    if (allowCrit && sourceTower) {
      let critChance = BASE_CRIT_CHANCE;
      if (this.hasCard('brians_ev')) critChance += 0.15;
      if (this.buffs.brianZone && this.buffs.brianZone.timer > 0) {
        if (dist2D(enemy.x, enemy.y, this.buffs.brianZone.x, this.buffs.brianZone.y) <= this.buffs.brianZone.radius) {
          critChance += 0.4;
        }
      }
      if (Math.random() < critChance) {
        isCrit = true;
        let critMult = this.stanceId === 'macro' ? 2.25 : BASE_CRIT_MULT;
        if (this.getActiveTwistId(this.wave) === 'low_battery' && enemy.channel === 'social') {
          critMult *= 1.4;
        }
        dmg *= critMult;
        if (this.hasCard('brians_ev')) {
          this.warmth += 2;
          this.stats.totalWarmthEarned += 2;
        }
      }
    }

    if (dmg <= 0) return 0;
    enemy.undamagedTimer = 0;
    enemy.hitFlash = 0.08;

    // Shield absorbs first
    let remaining = dmg;
    if (enemy.shield > 0) {
      const absorbed = Math.min(enemy.shield, remaining);
      enemy.shield -= absorbed;
      remaining -= absorbed;
    }
    if (remaining > 0) {
      enemy.hp -= remaining;
    }

    this.stats.damageDealt += dmg;
    if (sourceTower) sourceTower.totalDamage += dmg;

    if (isCrit || isSpecial || (Math.random() < 0.22 && rawDmg >= 4.5)) {
      const col = isCrit ? '#FFE082' : towerChannel === 'bio' ? '#79F2CF' : towerChannel === 'social' ? '#81D4FA' : '#F3E7D3';
      this.spawnFloater(
        enemy.x + (Math.random() - 0.5) * 10,
        enemy.y - enemy.radius - 4,
        `${Math.round(dmg)}${isCrit ? '!' : ''}`,
        col,
        isCrit ? 12 : 9.5
      );
    }

    if (enemy.hp <= 0) {
      this.handleEnemyDeath(enemy, sourceTower);
    }
    return dmg;
  }

  dealAoEDamage(cx, cy, radius, rawDmg, channel, sourceTower = null, isMist = false) {
    for (const e of [...this.enemies]) {
      if (e.hp <= 0) continue;
      if (dist2D(cx, cy, e.x, e.y) <= radius + e.radius) {
        this.applyDamage(e, rawDmg, channel, sourceTower, !isMist, false, isMist);
      }
    }
  }

  handleEnemyDeath(enemy, killerTower = null) {
    const idx = this.enemies.indexOf(enemy);
    if (idx === -1) return;
    this.enemies.splice(idx, 1);

    // Release from barricade
    if (enemy.heldByTowerId) {
      const bTw = this.towers.find((t) => t.uid === enemy.heldByTowerId);
      if (bTw && bTw.barricade) {
        bTw.barricade.heldEnemyIds = bTw.barricade.heldEnemyIds.filter((id) => id !== enemy.uid);
      }
    }

    if (killerTower) killerTower.kills += 1;
    this.stats.kills += 1;

    // Warmth reward
    let reward = enemy.reward;
    if (this.getActiveTwistId(this.wave) === 'group_chat' && enemy.channel === 'social') reward *= 1.25;
    if (this.mutators.includes('double_espresso')) reward *= 1.25;
    if (this.buffs.samTimer > 0) reward *= 1.3;
    reward = Math.round(reward);
    this.warmth += reward;
    this.stats.totalWarmthEarned += reward;

    // Squad Momentum cooldown acceleration on kills (capped per Brian zone, excludes Brian)
    const inBrianZone =
      this.buffs.brianZone &&
      this.buffs.brianZone.timer > 0 &&
      dist2D(enemy.x, enemy.y, this.buffs.brianZone.x, this.buffs.brianZone.y) <= this.buffs.brianZone.radius;
    const canZoneRefund = inBrianZone && (this.buffs.brianZone.refundCount || 0) < 3;
    if (canZoneRefund) this.buffs.brianZone.refundCount = (this.buffs.brianZone.refundCount || 0) + 1;
    const killBonusSec = this.hasCard('squad_synergy') ? 0.2 : 0.12;
    for (const id of ['brian', 'sam', 'hasan', 'daneen']) {
      if (this.squadCooldowns[id] > 0) {
        const base = this.getSquadBaseCooldown(id);
        const zoneBonus = canZoneRefund && id !== 'brian' ? base * 0.12 : 0;
        this.squadCooldowns[id] = Math.max(0, this.squadCooldowns[id] - killBonusSec - zoneBonus);
      }
    }

    // Burst particles
    const pCol = enemy.channel === 'bio' ? '#81D4FA' : enemy.channel === 'social' ? '#FFB74D' : '#D2A8F7';
    this.burstParticles(enemy.x, enemy.y, pCol, enemy.isBoss ? 22 : 7, enemy.isBoss ? 120 : 65);

    // Special Death Effects:
    // 1. Deep Chill chills towers within 90px unless burning
    if (enemy.type === 'chill' && enemy.burnTimer <= 0) {
      for (const tw of this.towers) {
        if (dist2D(enemy.x, enemy.y, tw.x, tw.y) <= 90) {
          if (this.isTowerChillImmune(tw)) continue;
          tw.chillTimer = 2.5;
          tw.chillFactor = 0.25;
        }
      }
    }

    // 2. NyQuil Grogginess splits into 3 Sniffles unless killed slowed/stasis
    if (enemy.type === 'groggy' && enemy.slowTimer <= 0 && enemy.stunTimer <= 0) {
      const pIdx = Math.max(0, this.mapDef.paths.findIndex((p) => p.id === enemy.pathId));
      for (let i = 0; i < 3; i++) {
        this.spawnEnemy('sniffle', pIdx, 0, false, {
          x: enemy.x + (i - 1) * 10,
          y: enemy.y + (Math.random() - 0.5) * 6,
          dist: Math.max(0, enemy.dist - 8 + i * 6),
        });
      }
      this.spawnFloater(enemy.x, enemy.y - 10, 'SPLIT!', '#D2A8F7', 9.5);
    }

    // 3. Ghosting Protocol: silenced Social foes explode for 20% max HP AoE
    if (this.hasCard('ghosting_protocol') && enemy.channel === 'social' && enemy.silenceTimer > 0) {
      this.spawnRing(enemy.x, enemy.y, 46, 'rgba(129,212,250,ALPHA)', 'rgba(79,195,247,0.16)', 0.35, 2);
      this.dealAoEDamage(enemy.x, enemy.y, 46, enemy.maxHp * 0.2, 'social', killerTower, false);
    }

    if (enemy.isBoss) {
      this.addShake(2.6, 0.26);
      this.onBanner(`${ENEMIES[enemy.type].name} DEFEATED!`, 2.0);
    }
  }

  isTowerChillImmune(tw) {
    for (const other of this.towers) {
      if (other.type === 'blanket') {
        const range = TOWERS.blanket.range * (other.level >= 2 ? 1.18 : 1);
        if (dist2D(other.x, other.y, tw.x, tw.y) <= range) return true;
      }
    }
    return false;
  }

  // ---- Main Simulation Tick ----

  step(rawDt) {
    const safeDt = clamp(rawDt, 0, 0.05);
    this.animTime += safeDt;

    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - safeDt);
    }

    // Fireworks celebration during Midnight Victory screen
    if (this.fsm === 'VICTORY_MIDNIGHT') {
      this.fireworkTimer -= safeDt;
      if (this.fireworkTimer <= 0) {
        this.fireworkTimer = 0.65 + Math.random() * 0.6;
        const fx = 55 + Math.random() * 250;
        const fy = 60 + Math.random() * 210;
        const colors = ['#FFE082', '#81D4FA', '#D2A8F7', '#FF9E64', '#79F2CF'];
        this.burstParticles(fx, fy, colors[Math.floor(Math.random() * colors.length)], 18, 110, 'confetti');
        this.spawnRing(fx, fy, 42, 'rgba(255,224,130,ALPHA)', null, 0.55, 2);
        if (this.sound) this.sound.firework();
      }
      this.updateVfx(safeDt);
      return;
    }

    if (this.fsm !== 'PLAYING') {
      this.updateVfx(safeDt * 0.5);
      return;
    }

    const dt = safeDt * this.gameSpeed;
    this.stats.runTimeSec += dt;

    // Timers
    if (this.hasanChaosWindow > 0) this.hasanChaosWindow = Math.max(0, this.hasanChaosWindow - dt);
    if (this.buffs.samTimer > 0) this.buffs.samTimer = Math.max(0, this.buffs.samTimer - dt);
    if (this.buffs.hasanHypeTimer > 0) this.buffs.hasanHypeTimer = Math.max(0, this.buffs.hasanHypeTimer - dt);
    if (this.buffs.hasanEnemyHasteTimer > 0) this.buffs.hasanEnemyHasteTimer = Math.max(0, this.buffs.hasanEnemyHasteTimer - dt);
    if (this.buffs.daneenTimer > 0) this.buffs.daneenTimer = Math.max(0, this.buffs.daneenTimer - dt);
    if (this.buffs.brianZone) {
      this.buffs.brianZone.timer -= dt;
      if (this.buffs.brianZone.timer <= 0) this.buffs.brianZone = null;
    }

    // Squad cooldowns tick during active waves
    if (this.wavePhase === 'active') {
      for (const id of ['brian', 'sam', 'hasan', 'daneen']) {
        if (this.squadCooldowns[id] > 0) {
          this.squadCooldowns[id] = Math.max(0, this.squadCooldowns[id] - dt);
        }
      }
    }

    // Spawn queue
    if (this.wavePhase === 'active') {
      this.waveElapsed += dt;
      while (this.spawnIndex < this.spawnQueue.length && this.spawnQueue[this.spawnIndex].time <= this.waveElapsed) {
        const s = this.spawnQueue[this.spawnIndex++];
        this.spawnEnemy(s.enemy, s.pathIndex, s.shieldPct, s.secondWind);
      }
    }

    // Update aura tether links for visual clarity
    this.auraLinks = [];
    for (const tw of this.towers) {
      if (tw.type === 'nyquil' && tw.branch === 'B') {
        const r = TOWERS.nyquil.range * (tw.level >= 2 ? 1.18 : 1) * (this.hasCard('menthol_steam') ? 1.15 : 1);
        for (const o of this.towers) {
          if (o.uid !== tw.uid && dist2D(tw.x, tw.y, o.x, o.y) <= r) {
            this.auraLinks.push({ x1: tw.x, y1: tw.y, x2: o.x, y2: o.y, kind: 'speed' });
          }
        }
      }
      if (tw.type === 'blanket' && tw.branch === 'B') {
        for (const o of this.towers) {
          if (o.uid !== tw.uid && dist2D(tw.x, tw.y, o.x, o.y) <= 105) {
            this.auraLinks.push({ x1: tw.x, y1: tw.y, x2: o.x, y2: o.y, kind: 'range' });
          }
        }
      }
    }

    this.updatePuddles(dt);
    this.updateTowers(dt);
    this.updateProjectiles(dt);
    this.updateEnemies(dt);
    this.updateVfx(dt);

    // Check wave completion
    if (this.wavePhase === 'active' && this.spawnIndex >= this.spawnQueue.length && this.enemies.length === 0) {
      this.wavePhase = 'clearing';
      this.clearDelay = 0.65;
    } else if (this.wavePhase === 'clearing') {
      this.clearDelay -= dt;
      if (this.clearDelay <= 0) {
        this.finishWave();
      }
    }
  }

  updatePuddles(dt) {
    for (let i = this.puddles.length - 1; i >= 0; i--) {
      const pud = this.puddles[i];
      pud.life -= dt;
      if (pud.life <= 0) {
        this.puddles.splice(i, 1);
        continue;
      }
      for (const e of this.enemies) {
        if (!e.isAir && dist2D(pud.x, pud.y, e.x, e.y) <= pud.radius + e.radius) {
          e.slowTimer = Math.max(e.slowTimer, 0.25);
          e.slowPct = Math.max(e.slowPct, 0.3);
          e.sodaAmpTimer = Math.max(e.sodaAmpTimer, 0.35);
        }
      }
    }
  }

  pickTarget(tw, range) {
    let best = null;
    let bestScore = -Infinity;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      if (dist2D(tw.x, tw.y, e.x, e.y) > range + e.radius * 0.4) continue;

      let score = e.dist;
      if (this.buffs.brianZone && this.buffs.brianZone.timer > 0) {
        if (dist2D(e.x, e.y, this.buffs.brianZone.x, this.buffs.brianZone.y) <= this.buffs.brianZone.radius) {
          score += 10000;
        }
      }
      if (tw.targetPriority === 'strong') score += e.hp * 2;
      else if (tw.targetPriority === 'bio' && e.channel === 'bio') score += 5000;
      else if (tw.targetPriority === 'social' && e.channel === 'social') score += 5000;

      if (score > bestScore) {
        bestScore = score;
        best = e;
      }
    }
    return best;
  }

  updateTowers(dt) {
    this.beams = this.beams.filter((b) => {
      if (b.kind === 'steam') return false;
      b.life -= dt;
      return b.life > 0;
    });

    for (const tw of this.towers) {
      if (tw.recoil > 0) tw.recoil = Math.max(0, tw.recoil - dt * 5);
      if (tw.chillTimer > 0) {
        tw.chillTimer = Math.max(0, tw.chillTimer - dt);
        if (tw.chillTimer === 0) tw.chillFactor = 0;
      }

      const eff = this.getTowerEffectiveStats(tw);

      if (tw.type === 'kettle') {
        const target = this.pickTarget(tw, eff.range);
        if (target) {
          if (tw.beamTargetId === target.uid) {
            const rampSpeed = this.hasCard('electric_kettle') ? 1.5 : 1.0;
            tw.beamRampTime = Math.min(2.5, tw.beamRampTime + dt * rampSpeed);
          } else {
            tw.beamTargetId = target.uid;
            tw.beamRampTime = 0;
          }
          tw.angle = Math.atan2(target.y - tw.y, target.x - tw.x);
          const rampFrac = tw.beamRampTime / 2.5;
          const dps = eff.damage * (1 + 0.8 * rampFrac) * eff.fireRate;

          // Melts frost armor steadily
          if (target.armor > 0) {
            target.armor = Math.max(0, target.armor - dt * 0.14);
          }

          // Continuous steam beam dmg on fixed 0.25s accumulator (FPS-independent, crits scale properly)
          const KETTLE_TICK = 0.25;
          tw.beamTickAccum = (tw.beamTickAccum || 0) + dt;
          while (tw.beamTickAccum >= KETTLE_TICK && target.hp > 0) {
            tw.beamTickAccum -= KETTLE_TICK;
            this.applyDamage(target, dps * KETTLE_TICK, 'bio', tw, true, false, false);
          }

          // Branch A: Throat Coat Infuser burn DoT
          if (tw.branch === 'A' && target.hp > 0) {
            target.burnTimer = 3.0;
            const twistBurn = this.getActiveTwistId(this.wave) === 'dry_radiator' ? 1.35 : 1.0;
            target.burnDps = Math.max(target.burnDps, dps * 0.35 * twistBurn);
            target.burnSourceId = tw.uid;
          }

          this.beams.push({
            kind: 'steam',
            x1: tw.x + Math.cos(tw.angle) * 14,
            y1: tw.y + Math.sin(tw.angle) * 14,
            x2: target.x,
            y2: target.y,
            ramp: rampFrac,
          });
          if (Math.random() < dt * 6) {
            this.spawnParticle(target.x, target.y - 4, (Math.random() - 0.5) * 16, -24, 3.5, '#FFF5E0', 0.45, true);
          }
          if (this.sound) this.sound.kettleHiss();

          // Branch B: Whistle Overpressure lance every 4.0s
          if (tw.branch === 'B') {
            tw.specialCounter = (tw.specialCounter || 0) + dt;
            if (tw.specialCounter >= 4.0) {
              tw.specialCounter = 0;
              const lanceLen = eff.range * 1.65;
              const ex = tw.x + Math.cos(tw.angle) * lanceLen;
              const ey = tw.y + Math.sin(tw.angle) * lanceLen;
              this.beams.push({ kind: 'lance', x1: tw.x, y1: tw.y, x2: ex, y2: ey, life: 0.28, maxLife: 0.28 });
              for (const e of [...this.enemies]) {
                if (pointToSegDist(e.x, e.y, tw.x, tw.y, ex, ey) <= e.radius + 10) {
                  this.applyDamage(e, eff.damage * 2.4, 'bio', tw, true, true);
                }
              }
            }
          }
        } else {
          tw.beamTargetId = null;
          tw.beamRampTime = 0;
          tw.beamTickAccum = Math.min(tw.beamTickAccum || 0, 0.15);
        }
        continue;
      }

      tw.cooldown -= dt;

      if (tw.type === 'blanket') {
        if (tw.barricade && tw.barricade.hp <= 0) {
          tw.barricade.respawnTimer += dt;
          if (tw.barricade.respawnTimer >= 4.0) {
            tw.barricade.respawnTimer = 0;
            tw.barricade.hp = Math.round(tw.barricade.maxHp * 0.6);
          }
        }
        // Active pillow-thump attack against stalled enemies
        if (tw.barricade && tw.barricade.hp > 0 && tw.cooldown <= 0 && tw.barricade.heldEnemyIds.length > 0) {
          tw.cooldown = 1 / eff.fireRate;
          tw.recoil = 0.8;
          for (const eid of [...tw.barricade.heldEnemyIds]) {
            const e = this.enemies.find((x) => x.uid === eid && x.hp > 0);
            if (e) {
              this.applyDamage(e, eff.damage, 'hybrid', tw, true, false, false);
            }
          }
          for (let p = 0; p < 2; p++) {
            this.spawnParticle(
              tw.barricade.x + (Math.random() - 0.5) * 16,
              tw.barricade.y + (Math.random() - 0.5) * 10,
              (Math.random() - 0.5) * 28,
              -12 - Math.random() * 14,
              2.6,
              '#F2DCC0',
              0.38,
              false
            );
          }
          if (this.sound) this.sound.blanketThud();
        }
        // Branch A: Weighted Blanket Crush every 3.5s
        if (tw.branch === 'A' && tw.barricade && tw.barricade.hp > 0) {
          tw.specialCounter = (tw.specialCounter || 0) + dt;
          if (tw.specialCounter >= 3.5 && tw.barricade.heldEnemyIds.length > 0) {
            tw.specialCounter = 0;
            this.spawnRing(tw.barricade.x, tw.barricade.y, 34, 'rgba(186,148,255,ALPHA)', 'rgba(112,88,130,0.22)', 0.4, 2.5);
            const bossCap = 110 * (1 + 0.15 * (tw.overclock || 0));
            for (const eid of [...tw.barricade.heldEnemyIds]) {
              const e = this.enemies.find((x) => x.uid === eid);
              if (e) {
                e.stunTimer = Math.max(e.stunTimer, 0.6);
                const crushDmg = e.isBoss ? Math.min(bossCap, e.maxHp * 0.05) : e.maxHp * 0.14;
                this.applyDamage(e, crushDmg, 'hybrid', tw, false, true);
              }
            }
            if (this.sound) this.sound.blanketThud();
          }
        }
        continue;
      }

      if (tw.cooldown > 0) continue;

      if (tw.type === 'mortar') {
        const target = this.pickTarget(tw, eff.range);
        if (!target) continue;
        tw.cooldown = 1 / eff.fireRate;
        tw.angle = Math.atan2(target.y - tw.y, target.x - tw.x);
        tw.recoil = 1;
        const speed = tw.level >= 2 ? 255 : 205;
        const d = dist2D(tw.x, tw.y, target.x, target.y);
        const dur = clamp(d / speed, 0.25, 0.65);
        this.projectiles.push({
          x1: tw.x,
          y1: tw.y,
          x2: target.x,
          y2: target.y,
          t: 0,
          duration: dur,
          damage: eff.damage,
          splashRadius: eff.splashRadius,
          branch: tw.branch,
          towerUid: tw.uid,
          isMini: false,
        });
        if (this.sound) this.sound.mortarPop();
      } else if (tw.type === 'nyquil') {
        const inRange = this.enemies.filter((e) => dist2D(tw.x, tw.y, e.x, e.y) <= eff.range + e.radius * 0.4);
        if (inRange.length === 0) continue;
        tw.cooldown = 1 / eff.fireRate;
        tw.specialCounter = (tw.specialCounter || 0) + 1;
        const isStasisPulse = tw.branch === 'A' && tw.specialCounter % 3 === 0;
        this.spawnRing(
          tw.x,
          tw.y,
          eff.range,
          isStasisPulse ? 'rgba(255,224,130,ALPHA)' : 'rgba(176,132,245,ALPHA)',
          isStasisPulse ? 'rgba(255,224,130,0.12)' : 'rgba(155,115,235,0.12)',
          0.55,
          isStasisPulse ? 3 : 2
        );
        for (const e of [...inRange]) {
          e.slowTimer = Math.max(e.slowTimer, eff.slowDuration);
          e.slowPct = Math.max(e.slowPct, eff.slowPct);
          if (isStasisPulse) {
            e.stunTimer = Math.max(e.stunTimer, 1.2);
          }
          this.applyDamage(e, eff.damage, 'hybrid', tw, false, false, true);
        }
        if (this.sound) this.sound.mistShimmer();
      } else if (tw.type === 'jammer') {
        const primary = this.pickTarget(tw, eff.range);
        if (!primary) continue;
        tw.cooldown = 1 / eff.fireRate;
        tw.specialCounter = (tw.specialCounter || 0) + 1;
        const isEmp = tw.branch === 'A' && tw.specialCounter % 3 === 0;

        if (isEmp) {
          this.spawnRing(tw.x, tw.y, eff.range, 'rgba(255,224,130,ALPHA)', 'rgba(79,195,247,0.15)', 0.45, 2.8);
          for (const e of [...this.enemies]) {
            if (dist2D(tw.x, tw.y, e.x, e.y) <= eff.range + e.radius) {
              e.shield = 0;
              e.silenceTimer = Math.max(e.silenceTimer, 2.2);
              if (e.channel === 'social') this.stats.socialDisrupted += 1;
              this.applyDamage(e, eff.damage * (e.isAir ? 2.0 : 1.05), 'social', tw, true, true);
            }
          }
        } else {
          // Chain jump
          const hitSet = new Set();
          let curr = primary;
          let prevX = tw.x;
          let prevY = tw.y;
          let jumpDmg = eff.damage;
          for (let j = 0; j < eff.chainCount && curr; j++) {
            hitSet.add(curr.uid);
            this.beams.push({ kind: 'chain', x1: prevX, y1: prevY, x2: curr.x, y2: curr.y, life: 0.16, maxLife: 0.16 });
            const wasDisrupted = curr.silenceTimer > 0 || curr.reverseTimer > 0;
            curr.silenceTimer = Math.max(curr.silenceTimer, TOWERS.jammer.silenceDuration);
            if (tw.branch === 'B' && curr.channel === 'social' && Math.random() < 0.35) {
              curr.reverseTimer = Math.max(curr.reverseTimer, 1.4);
              this.spawnFloater(curr.x, curr.y - 14, 'Seen 11:42 PM', '#81D4FA', 8.5);
            }
            if (curr.channel === 'social' && !wasDisrupted) {
              this.stats.socialDisrupted += 1;
            }
            this.applyDamage(curr, jumpDmg, 'social', tw, j === 0);
            prevX = curr.x;
            prevY = curr.y;
            jumpDmg *= 0.85;
            // Find next nearest unhit enemy
            let next = null;
            let bestD = 78;
            for (const cand of this.enemies) {
              if (hitSet.has(cand.uid) || cand.hp <= 0) continue;
              const d = dist2D(prevX, prevY, cand.x, cand.y);
              if (d < bestD) {
                bestD = d;
                next = cand;
              }
            }
            curr = next;
          }
        }
        if (this.stats.socialDisrupted >= 50) this.unlockAchievement('left_on_read');
        if (this.sound) this.sound.wifiChirp();
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.t += dt;
      if (pr.t < pr.duration) continue;
      this.projectiles.splice(i, 1);

      const tw = this.towers.find((t) => t.uid === pr.towerUid) || null;
      this.spawnRing(pr.x2, pr.y2, pr.splashRadius, 'rgba(232,210,130,ALPHA)', 'rgba(130,220,165,0.2)', 0.35, 2);
      this.burstParticles(pr.x2, pr.y2, '#E8F7CF', pr.isMini ? 5 : 9, 60);

      for (const e of [...this.enemies]) {
        if (dist2D(pr.x2, pr.y2, e.x, e.y) <= pr.splashRadius + e.radius) {
          this.applyDamage(e, pr.damage, 'hybrid', tw, !pr.isMini);
          if (pr.isMini && !e.isBoss && !e.isAir) {
            e.dist = Math.max(0, e.dist - 8);
          }
        }
      }

      if (!pr.isMini && pr.branch === 'A') {
        this.puddles.push({ x: pr.x2, y: pr.y2, radius: pr.splashRadius * 0.68, life: 3.5, seed: Math.random() * 10 });
      }
      if (!pr.isMini && pr.branch === 'B') {
        for (let b = 0; b < 3; b++) {
          const ang = (b / 3) * Math.PI * 2 + Math.random() * 0.7;
          this.projectiles.push({
            x1: pr.x2,
            y1: pr.y2,
            x2: clamp(pr.x2 + Math.cos(ang) * 26, 26, LOGICAL_WIDTH - 26),
            y2: clamp(pr.y2 + Math.sin(ang) * 26, 30, LOGICAL_HEIGHT - 55),
            t: 0,
            duration: 0.28,
            damage: pr.damage * 0.45,
            splashRadius: pr.splashRadius * 0.56,
            branch: null,
            towerUid: pr.towerUid,
            isMini: true,
          });
        }
      }
    }
  }

  updateEnemies(dt) {
    const twist = this.getActiveTwistId(this.wave);

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e || e.hp <= 0) continue;

      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.slowTimer > 0) {
        e.slowTimer = Math.max(0, e.slowTimer - dt);
        if (e.slowTimer === 0) e.slowPct = 0;
      }
      if (e.sodaAmpTimer > 0) e.sodaAmpTimer = Math.max(0, e.sodaAmpTimer - dt);
      if (e.stunTimer > 0) e.stunTimer = Math.max(0, e.stunTimer - dt);
      if (e.silenceTimer > 0) e.silenceTimer = Math.max(0, e.silenceTimer - dt);
      if (e.reverseTimer > 0) e.reverseTimer = Math.max(0, e.reverseTimer - dt);
      if (e.hasteTimer > 0) {
        e.hasteTimer = Math.max(0, e.hasteTimer - dt);
        if (e.hasteTimer === 0) e.hastePct = 0;
      }
      if (e.burnTimer > 0) {
        e.burnTimer = Math.max(0, e.burnTimer - dt);
        const src = e.burnSourceId ? this.towers.find((t) => t.uid === e.burnSourceId) : null;
        this.applyDamage(e, e.burnDps * dt, 'bio', src, false, false, true);
        if (e.hp <= 0) continue;
      }

      // Second Wind Wave 14 aura slows nearby towers until cleansed or shield+armor melted
      if (e.secondWindAura) {
        if (e.shield <= 0 && e.armor <= 0.05) {
          e.secondWindAura = false;
        } else if (e.silenceTimer <= 0) {
          for (const tw of this.towers) {
            if (dist2D(e.x, e.y, tw.x, tw.y) <= 70 && !this.isTowerChillImmune(tw)) {
              tw.chillTimer = Math.max(tw.chillTimer, 0.4);
              tw.chillFactor = Math.max(tw.chillFactor, 0.22);
            }
          }
        }
      }

      // Surprise Delivery Drop crate detonation
      if (this.buffs.deliveryCrate && dist2D(e.x, e.y, this.buffs.deliveryCrate.x, this.buffs.deliveryCrate.y) <= 22) {
        const dc = this.buffs.deliveryCrate;
        this.buffs.deliveryCrate = null;
        this.spawnRing(dc.x, dc.y, 76, 'rgba(255,224,130,ALPHA)', 'rgba(255,190,90,0.22)', 0.55, 3);
        this.burstParticles(dc.x, dc.y, '#FFE082', 18, 110);
        this.warmth += 45;
        this.stats.totalWarmthEarned += 45;
        for (const o of [...this.enemies]) {
          if (dist2D(dc.x, dc.y, o.x, o.y) <= 76) {
            o.stunTimer = Math.max(o.stunTimer, 1.8);
            this.applyDamage(o, 55 * getWaveHpMultiplier(this.wave), 'hybrid', null, false, true);
          } else {
            // Drawback: enemies outside blast gain +20% speed for 4s
            o.hasteTimer = Math.max(o.hasteTimer, 4.0);
            o.hastePct = Math.max(o.hastePct, 0.2);
          }
        }
        if (e.hp <= 0) continue;
      }

      // Boss Mechanics
      const bossPathIdx = Math.max(0, this.mapDef.paths.findIndex((p) => p.id === e.pathId));
      if (e.type === 'boss_poll' && !e.pollSpawned && e.hp / e.maxHp <= 0.5 && e.silenceTimer <= 0) {
        e.pollSpawned = true;
        this.onBanner('POLL SPAM! +4 RUNNERS', 1.4);
        for (let r = 0; r < 4; r++) {
          this.spawnEnemy('text20', bossPathIdx, 0, false, { x: e.x + (r - 1.5) * 8, y: e.y, dist: Math.max(0, e.dist - r * 6) });
        }
      }
      if (e.type === 'boss_recovery' && !e.recoverySurged && e.hp / e.maxHp <= 0.6) {
        e.recoverySurged = true;
        this.onBanner('"Wait... maybe I feel fine?"', 1.7);
      }
      if (e.type === 'boss_midnight') {
        const pct = e.hp / e.maxHp;
        if (pct <= 0.66 && e.midnightBurstCount === 0) {
          e.phase = 2;
          e.midnightBurstCount = 1;
          this.onBanner('BALL DROP PHASE 2: FOMO BURST #1!', 1.8);
          for (let f = 0; f < 3; f++) {
            this.spawnEnemy('fomo', bossPathIdx, 0.2, false, { x: e.x, y: e.y, dist: Math.max(0, e.dist - 12 * f) });
          }
        } else if (pct <= 0.48 && e.midnightBurstCount === 1) {
          e.midnightBurstCount = 2;
          this.onBanner('BALL DROP PHASE 2: FOMO BURST #2!', 1.8);
          for (let f = 0; f < 3; f++) {
            this.spawnEnemy('fomo', bossPathIdx, 0.2, false, { x: e.x, y: e.y, dist: Math.max(0, e.dist - 12 * f) });
          }
        } else if (pct <= 0.33 && e.phase < 3) {
          e.phase = 3;
          e.countdownTimer = 10.0;
          this.onBanner('10... 9... 8... COUNTDOWN SPRINT!', 2.2);
        }
        if (e.phase === 3) {
          e.countdownTimer = Math.max(0, e.countdownTimer - dt);
        }
      }

      // Active non-boss enemy abilities
      if (e.stunTimer <= 0 && e.silenceTimer <= 0) {
        if (e.type === 'fomo') {
          e.undamagedTimer += dt;
          if (e.undamagedTimer >= 2.5) {
            e.undamagedTimer = 0;
            const lut = this.pathLuts[e.pathId];
            if (lut) {
              e.dist = Math.min(lut.total - 10, e.dist + 55);
              this.spawnRing(e.x, e.y, 18, 'rgba(79,195,247,ALPHA)', null, 0.3, 2);
              this.spawnFloater(e.x, e.y - 12, 'BLINK!', '#81D4FA', 9);
            }
          }
        } else if (e.type === 'raindate') {
          e.abilityTimer -= dt;
          if (e.abilityTimer <= 0) {
            e.abilityTimer = 3.0;
            this.spawnRing(e.x, e.y, 58, 'rgba(255,183,77,ALPHA)', 'rgba(255,183,77,0.12)', 0.4, 2);
            for (const o of this.enemies) {
              if (dist2D(e.x, e.y, o.x, o.y) <= 58) {
                const healAmt = o.isBoss ? o.maxHp * 0.025 : o.maxHp * 0.1;
                o.hp = Math.min(o.maxHp, o.hp + healAmt);
                o.hasteTimer = Math.max(o.hasteTimer, 2.0);
                o.hastePct = Math.max(o.hastePct, 0.25);
              }
            }
          }
        }
      }

      // Blanket Fortress Barricade Stalling (ground enemies only)
      let stalled = false;
      if (!e.isAir && e.reverseTimer <= 0) {
        if (e.heldByTowerId) {
          const bTw = this.towers.find((t) => t.uid === e.heldByTowerId);
          if (bTw && bTw.barricade && bTw.barricade.hp > 0) {
            stalled = true;
            if (e.stunTimer <= 0) {
              bTw.barricade.hp -= (e.isBoss ? 22 : 12) * dt;
              if (bTw.barricade.hp <= 0) {
                bTw.barricade.hp = 0;
                for (const o of this.enemies) {
                  if (o.heldByTowerId === bTw.uid) o.heldByTowerId = null;
                }
                bTw.barricade.heldEnemyIds = [];
              }
            }
          } else {
            e.heldByTowerId = null;
          }
        } else {
          for (const bTw of this.towers) {
            if (bTw.type !== 'blanket' || !bTw.barricade || bTw.barricade.hp <= 0) continue;
            if (bTw.barricade.pathId !== e.pathId) continue;
            const eff = this.getTowerEffectiveStats(bTw);
            if (bTw.barricade.heldEnemyIds.length >= eff.barricadeCap) continue;
            if (Math.abs(e.dist - bTw.barricade.dist) <= 14) {
              bTw.barricade.heldEnemyIds.push(e.uid);
              e.heldByTowerId = bTw.uid;
              stalled = true;
              break;
            }
          }
        }
      }

      // Movement
      if (e.stunTimer <= 0 && !stalled) {
        let spd = e.baseSpeed;
        if (this.mutators.includes('double_espresso')) spd *= 1.4;
        if (twist === 'group_chat' && e.channel === 'social') spd *= 1.3;
        if (twist === 'dry_radiator') spd *= 1.12;
        if (this.hasCard('read_receipts_off') && e.channel === 'social') spd *= 0.85;
        if (e.type === 'fever') {
          const hpFrac = clamp(e.hp / e.maxHp, 0.15, 1);
          const ramp = (1 - hpFrac) / 0.85;
          spd *= 1 + 0.7 * ramp;
        }
        if (e.type === 'boss_recovery' && e.recoverySurged) spd *= 1.8;
        if (e.type === 'boss_midnight' && e.phase === 3) spd *= 1.55;
        if (e.hasteTimer > 0) spd *= 1 + e.hastePct;
        if (e.slowTimer > 0) spd *= 1 - e.slowPct;

        const dir = e.reverseTimer > 0 ? -0.8 : 1;
        e.dist = Math.max(0, e.dist + spd * dt * dir);
      }

      const lut = e.isAir ? this.airLuts[e.pathId] : this.pathLuts[e.pathId];
      if (!lut) continue;
      const sample = samplePath(lut, e.dist);
      if (Number.isFinite(sample.x) && Number.isFinite(sample.y)) {
        e.x = sample.x;
        e.y = sample.y;
      }

      // Goal leak check
      if (sample.done && e.dist >= lut.total) {
        this.handleLeak(e);
        this.enemies.splice(i, 1);
      }
    }
  }

  handleLeak(enemy) {
    if (enemy.heldByTowerId) {
      const bTw = this.towers.find((t) => t.uid === enemy.heldByTowerId);
      if (bTw && bTw.barricade) {
        bTw.barricade.heldEnemyIds = bTw.barricade.heldEnemyIds.filter((id) => id !== enemy.uid);
      }
    }

    if (this.couchShields > 0 && !enemy.isBoss) {
      this.couchShields -= 1;
      this.spawnFloater(this.mapDef.goal.x, this.mapDef.goal.y - 26, 'BLOCKED!', '#FFE082', 12);
      if (this.sound) this.sound.shieldBlock();
      return;
    }

    let dmg = enemy.leakDamage;
    while (this.couchShields > 0 && dmg > 0) {
      this.couchShields -= 1;
      dmg -= 1;
      if (this.sound) this.sound.shieldBlock();
    }
    if (dmg > 0) {
      this.cozyHP = Math.max(0, this.cozyHP - dmg);
      this.stats.leaksTaken += dmg;
      this.addShake(2.6, 0.24);
      this.spawnFloater(this.mapDef.goal.x, this.mapDef.goal.y - 26, `-${dmg} HP`, '#FF8A80', 13);
      if (this.sound) this.sound.leakHit();
    }

    if (this.cozyHP <= 0) {
      this.fsm = 'GAME_OVER';
      if (this.wave > this.meta.bestWave) this.meta.bestWave = this.wave;
      this.saveMeta();
      this.clearSavedRun();
      this.onStateChange();
    }
  }

  // ---- VFX Helpers ----

  addShake(mag, dur) {
    if (this.reducedMotion) return;
    this.shakeMag = Math.max(this.shakeMag, mag);
    this.shakeTimer = Math.max(this.shakeTimer, dur);
  }

  spawnRing(x, y, maxRadius, stroke, fill = null, maxAge = 0.45, lineWidth = 2) {
    this.rings.push({ x, y, maxRadius, stroke, fill, age: 0, maxAge, alpha: 0.72, lineWidth });
    if (this.rings.length > 28) this.rings.shift();
  }

  spawnParticle(x, y, vx, vy, r, color, maxLife, grow = false, shape = 'dot') {
    if (this.particles.length >= 220) return;
    this.particles.push({ x, y, vx, vy, r, color, life: maxLife, maxLife, grow, shape, rot: Math.random() * 6 });
  }

  burstParticles(x, y, color, count, speed, shape = 'dot') {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = speed * (0.4 + Math.random() * 0.7);
      this.spawnParticle(x, y, Math.cos(a) * spd, Math.sin(a) * spd, 2.2 + Math.random() * 2, color, 0.4 + Math.random() * 0.35, false, shape);
    }
  }

  spawnFloater(x, y, text, color = '#FFE082', size = 10.5) {
    if (this.floaters.length > 36) this.floaters.shift();
    this.floaters.push({ x, y, text, color, size, life: 0.85, maxLife: 0.85 });
  }

  updateVfx(dt) {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      this.rings[i].age += dt;
      if (this.rings[i].age >= this.rings[i].maxAge) this.rings.splice(i, 1);
    }
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.94;
      p.vy *= 0.94;
      p.rot += dt * 4;
    }
    for (let i = this.floaters.length - 1; i >= 0; i--) {
      const f = this.floaters[i];
      f.life -= dt;
      f.y -= 24 * dt;
      if (f.life <= 0) this.floaters.splice(i, 1);
    }
  }
}
