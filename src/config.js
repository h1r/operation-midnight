// Game Configuration, Data Contracts, Geometry Helpers & Content Definitions

export const LOGICAL_WIDTH = 360;
export const LOGICAL_HEIGHT = 520;
export const MAX_COZY_HP = 20;
export const STARTING_WARMTH = 160;
export const MAX_COUCH_SHIELDS = 4;
export const BASE_CRIT_MULT = 2.0;
export const BASE_CRIT_CHANCE = 0.08;
export const COMBO_WINDOW_SEC = 4.0;
export const DRAFT_WAVES = Object.freeze([2, 4, 6, 8, 10, 12]);
export const TWIST_WAVES = Object.freeze([4, 7, 9, 12, 13]);
export const RUN_STORAGE_KEY = 'nye_savran_run_v1';
export const META_STORAGE_KEY = 'nye_savran_meta_v1';

// Dual-channel multiplier table: towerChannel -> enemyChannel -> multiplier
export const CHANNEL_MULT = Object.freeze({
  bio: Object.freeze({ bio: 1.3, social: 0.75, hybrid: 1.0 }),
  social: Object.freeze({ bio: 0.75, social: 1.3, hybrid: 1.0 }),
  hybrid: Object.freeze({ bio: 1.0, social: 1.0, hybrid: 1.0 }),
});

// ---- Path Arc-Length LUT & Geometry Helpers ----

export function dist2D(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

export function buildPathLut(points) {
  const segs = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const len = dist2D(a[0], a[1], b[0], b[1]);
    segs.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1], start: total, end: total + len, len });
    total += len;
  }
  return { points, segs, total };
}

export function samplePath(lut, distance) {
  if (distance <= 0) {
    const s = lut.segs[0];
    return { x: s.x1, y: s.y1, angle: Math.atan2(s.y2 - s.y1, s.x2 - s.x1), done: false };
  }
  if (distance >= lut.total) {
    const s = lut.segs[lut.segs.length - 1];
    return { x: s.x2, y: s.y2, angle: Math.atan2(s.y2 - s.y1, s.x2 - s.x1), done: true };
  }
  for (let i = 0; i < lut.segs.length; i++) {
    const s = lut.segs[i];
    if (distance <= s.end || i === lut.segs.length - 1) {
      const t = s.len > 0 ? (distance - s.start) / s.len : 0;
      return {
        x: s.x1 + (s.x2 - s.x1) * t,
        y: s.y1 + (s.y2 - s.y1) * t,
        angle: Math.atan2(s.y2 - s.y1, s.x2 - s.x1),
        done: false,
      };
    }
  }
  const last = lut.segs[lut.segs.length - 1];
  return { x: last.x2, y: last.y2, angle: 0, done: true };
}

export function nearestPointOnPath(lut, px, py) {
  let bestDistSq = Infinity;
  let best = { x: lut.points[0][0], y: lut.points[0][1], dist: 0, perpDist: Infinity };
  for (let i = 0; i < lut.segs.length; i++) {
    const s = lut.segs[i];
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    const lenSq = dx * dx + dy * dy;
    let t = lenSq > 0 ? ((px - s.x1) * dx + (py - s.y1) * dy) / lenSq : 0;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    const cx = s.x1 + dx * t;
    const cy = s.y1 + dy * t;
    const ex = px - cx;
    const ey = py - cy;
    const dSq = ex * ex + ey * ey;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = { x: cx, y: cy, dist: s.start + s.len * t, perpDist: Math.sqrt(dSq) };
    }
  }
  return best;
}

export function computePadPathCoverage(mapDef, pad, range = 92) {
  let totalPath = 0;
  let covered = 0;
  const step = 4;
  for (const pathObj of mapDef.paths) {
    const lut = buildPathLut(pathObj.points);
    totalPath += lut.total;
    for (let d = 0; d <= lut.total; d += step) {
      const p = samplePath(lut, d);
      if (dist2D(pad.x, pad.y, p.x, p.y) <= range) {
        covered += step;
      }
    }
  }
  return totalPath > 0 ? Math.min(1, covered / totalPath) : 0;
}

// Smooth Catmull-Rom spline sampling for architectural rug curves
function smoothPolyline(ctrl, samplesPerSeg = 12) {
  const out = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    const steps = i === ctrl.length - 2 ? samplesPerSeg : samplesPerSeg;
    for (let s = 0; s < steps; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1[0] +
          (-p0[0] + p2[0]) * t +
          (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 +
          (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3);
      const y =
        0.5 *
        (2 * p1[1] +
          (-p0[1] + p2[1]) * t +
          (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 +
          (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
      out.push([Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    }
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}

// ---- Maps (3 Unlockable Diorama Rooms) ----

const LIVING_PATH_POINTS = smoothPolyline([
  [84, 34],
  [84, 78],
  [124, 114],
  [214, 112],
  [272, 134],
  [274, 194],
  [214, 224],
  [136, 228],
  [84, 266],
  [86, 336],
  [136, 372],
  [180, 398],
  [180, 444],
], 10);

const BEDROOM_LEFT_POINTS = smoothPolyline([
  [78, 34],
  [78, 92],
  [104, 146],
  [158, 178],
  [180, 228],
  [180, 276],
  [242, 314],
  [242, 368],
  [180, 398],
  [180, 444],
], 10);

const BEDROOM_RIGHT_POINTS = smoothPolyline([
  [282, 34],
  [282, 92],
  [256, 146],
  [202, 178],
  [180, 228],
  [180, 276],
  [118, 314],
  [118, 368],
  [180, 398],
  [180, 444],
], 10);

const KITCHEN_PATH_POINTS = smoothPolyline([
  [68, 34],
  [68, 76],
  [124, 86],
  [254, 86],
  [298, 134],
  [298, 248],
  [256, 308],
  [116, 308],
  [76, 346],
  [108, 388],
  [180, 400],
  [180, 444],
], 8);

function finalizeMap(raw) {
  const pathLuts = raw.paths.map((p) => ({ id: p.id, lut: buildPathLut(p.points) }));
  const pads = raw.pads.map((pad) => {
    let best = null;
    for (const pl of pathLuts) {
      const hit = nearestPointOnPath(pl.lut, pad.x, pad.y);
      if (!best || hit.perpDist < best.perpDist) {
        best = { pathId: pl.id, dist: hit.dist, x: hit.x, y: hit.y, perpDist: hit.perpDist };
      }
    }
    const nearPath = best && best.perpDist <= 78;
    return {
      id: pad.id,
      x: pad.x,
      y: pad.y,
      nearPath: pad.nearPath !== undefined ? pad.nearPath : nearPath,
      barricadeAnchor: best ? { pathId: best.pathId, dist: Math.round(best.dist * 10) / 10, x: Math.round(best.x * 10) / 10, y: Math.round(best.y * 10) / 10 } : null,
      prime: Boolean(pad.prime),
    };
  });
  return { ...raw, logicalWidth: LOGICAL_WIDTH, logicalHeight: LOGICAL_HEIGHT, pads };
}

export const MAPS = Object.freeze([
  finalizeMap({
    id: 'living_room',
    name: 'The Living Room',
    subtitle: 'Classic S-curve knitted rug & navy couch',
    unlockRule: { type: 'always', value: 0 },
    unlockHint: 'Unlocked from the start',
    paths: [{ id: 'main', points: LIVING_PATH_POINTS, rugWidth: 38 }],
    airPaths: [
      { id: 'air_a', points: [[84, 34], [142, 232], [180, 444]] },
      { id: 'air_b', points: [[286, 46], [234, 240], [180, 444]] },
    ],
    goal: { x: 180, y: 462, width: 146, height: 58, style: 'couch' },
    pads: [
      { id: 'p1', x: 158, y: 74 },
      { id: 'p2', x: 214, y: 170, prime: true },
      { id: 'p3', x: 136, y: 172, prime: true },
      { id: 'p4', x: 304, y: 162 },
      { id: 'p5', x: 202, y: 274, prime: true },
      { id: 'p6', x: 138, y: 292, prime: true },
      { id: 'p7', x: 184, y: 342, prime: true },
      { id: 'p8', x: 246, y: 288 },
      { id: 'p9', x: 226, y: 368 },
      { id: 'p10', x: 106, y: 392 },
    ],
    architecture: {
      floorTone: 'honey_oak',
      wallTop: 22,
      wallBottom: 498,
      wallLeft: 18,
      wallRight: 342,
      doorways: [{ side: 'top', x: 84, w: 56 }],
      partitions: [
        { x: 18, y: 146, w: 74, h: 12 },
        { x: 256, y: 250, w: 86, h: 12 },
      ],
      windows: [
        { side: 'right', y: 124, h: 52 },
        { side: 'right', y: 344, h: 72 },
        { side: 'left', y: 244, h: 64 },
      ],
      stringLights: [
        { x1: 24, y1: 30, x2: 142, y2: 30, droop: 10, count: 9 },
        { x1: 148, y1: 30, x2: 336, y2: 30, droop: 12, count: 12 },
        { x1: 336, y1: 34, x2: 336, y2: 246, droop: 8, count: 11 },
        { x1: 24, y1: 162, x2: 24, y2: 432, droop: 8, count: 13 },
        { x1: 336, y1: 278, x2: 336, y2: 458, droop: 8, count: 9 },
      ],
      props: [
        { type: 'console', x: 182, y: 30, w: 72, h: 22 },
        { type: 'plant', x: 308, y: 54, r: 16 },
        { type: 'stool', x: 268, y: 50, r: 11 },
        { type: 'lamp', x: 46, y: 120, r: 12 },
        { type: 'plant', x: 46, y: 188, r: 15 },
        { type: 'sideTable', x: 24, y: 294, w: 18, h: 36 },
        { type: 'armchair', x: 306, y: 312, w: 30, h: 30 },
        { type: 'lamp', x: 316, y: 362, r: 11 },
        { type: 'mat', x: 38, y: 374, w: 28, h: 42 },
        { type: 'plant', x: 314, y: 456, r: 15 },
        { type: 'sideTableRound', x: 86, y: 466, r: 12 },
        { type: 'sideTableRound', x: 274, y: 466, r: 12 },
      ],
    },
  }),
  finalizeMap({
    id: 'bedroom_fort',
    name: 'The Bedroom Fort',
    subtitle: 'Dual hallways converging on a duvet chokepoint',
    unlockRule: { type: 'reach_wave', value: 8 },
    unlockHint: 'Reach Wave 8 once to unlock',
    paths: [
      { id: 'left_hall', points: BEDROOM_LEFT_POINTS, rugWidth: 32 },
      { id: 'right_hall', points: BEDROOM_RIGHT_POINTS, rugWidth: 32 },
    ],
    airPaths: [
      { id: 'air_l', points: [[78, 34], [134, 240], [180, 444]] },
      { id: 'air_r', points: [[282, 34], [226, 240], [180, 444]] },
    ],
    goal: { x: 180, y: 462, width: 146, height: 58, style: 'bed_fort' },
    pads: [
      { id: 'b1', x: 120, y: 404 },
      { id: 'b2', x: 122, y: 114 },
      { id: 'b3', x: 238, y: 114 },
      { id: 'b4', x: 102, y: 204 },
      { id: 'b5', x: 258, y: 204 },
      { id: 'b6', x: 122, y: 258, prime: true },
      { id: 'b7', x: 238, y: 258, prime: true },
      { id: 'b8', x: 180, y: 334, prime: true },
      { id: 'b9', x: 80, y: 342 },
      { id: 'b10', x: 280, y: 342 },
      { id: 'b11', x: 180, y: 150, prime: true },
    ],
    architecture: {
      floorTone: 'warm_walnut',
      wallTop: 22,
      wallBottom: 498,
      wallLeft: 18,
      wallRight: 342,
      doorways: [
        { side: 'top', x: 78, w: 48 },
        { side: 'top', x: 282, w: 48, frosty: true },
      ],
      partitions: [
        { x: 144, y: 22, w: 72, h: 12 },
        { x: 18, y: 234, w: 42, h: 12 },
        { x: 300, y: 234, w: 42, h: 12 },
      ],
      windows: [
        { side: 'left', y: 132, h: 58, frosty: true },
        { side: 'right', y: 132, h: 58, frosty: true },
        { side: 'right', y: 382, h: 54 },
      ],
      stringLights: [
        { x1: 24, y1: 30, x2: 140, y2: 30, droop: 10, count: 8 },
        { x1: 220, y1: 30, x2: 336, y2: 30, droop: 10, count: 8 },
        { x1: 148, y1: 42, x2: 212, y2: 42, droop: 8, count: 5 },
        { x1: 24, y1: 256, x2: 24, y2: 446, droop: 9, count: 10 },
        { x1: 336, y1: 256, x2: 336, y2: 446, droop: 9, count: 10 },
      ],
      props: [
        { type: 'console', x: 146, y: 36, w: 68, h: 20 },
        { type: 'lamp', x: 40, y: 104, r: 11 },
        { type: 'lamp', x: 320, y: 104, r: 11 },
        { type: 'plant', x: 42, y: 274, r: 14 },
        { type: 'plant', x: 318, y: 274, r: 14 },
        { type: 'mat', x: 34, y: 404, w: 30, h: 42 },
        { type: 'stool', x: 308, y: 428, r: 12 },
        { type: 'sideTableRound', x: 86, y: 466, r: 12 },
        { type: 'sideTableRound', x: 274, y: 466, r: 12 },
      ],
    },
  }),
  finalizeMap({
    id: 'kitchen_island',
    name: 'Den & Kitchen Island',
    subtitle: 'Wraparound loop around the granite island',
    unlockRule: { type: 'midnight_clears', value: 1 },
    unlockHint: 'Beat Wave 15 Midnight once to unlock',
    paths: [{ id: 'island_loop', points: KITCHEN_PATH_POINTS, rugWidth: 34 }],
    airPaths: [
      { id: 'air_k1', points: [[68, 34], [180, 210], [180, 444]] },
      { id: 'air_k2', points: [[298, 134], [224, 290], [180, 444]] },
    ],
    goal: { x: 180, y: 462, width: 146, height: 58, style: 'den_couch' },
    pads: [
      { id: 'k1', x: 188, y: 128, prime: true },
      { id: 'k2', x: 192, y: 226, prime: true },
      { id: 'k3', x: 238, y: 158 },
      { id: 'k4', x: 138, y: 276, prime: true },
      { id: 'k5', x: 242, y: 244 },
      { id: 'k6', x: 112, y: 120 },
      { id: 'k7', x: 148, y: 356 },
      { id: 'k8', x: 214, y: 356 },
      { id: 'k9', x: 152, y: 54 },
      { id: 'k10', x: 124, y: 204 },
    ],
    architecture: {
      floorTone: 'honey_oak',
      wallTop: 22,
      wallBottom: 498,
      wallLeft: 18,
      wallRight: 342,
      doorways: [{ side: 'top', x: 68, w: 50 }],
      island: { x: 152, y: 122, w: 108, h: 142 },
      partitions: [
        { x: 18, y: 326, w: 26, h: 12 },
        { x: 316, y: 326, w: 26, h: 12 },
      ],
      windows: [
        { side: 'right', y: 118, h: 72 },
        { side: 'left', y: 186, h: 56 },
        { side: 'right', y: 356, h: 58 },
      ],
      stringLights: [
        { x1: 118, y1: 30, x2: 336, y2: 30, droop: 10, count: 14 },
        { x1: 336, y1: 38, x2: 336, y2: 308, droop: 9, count: 14 },
        { x1: 24, y1: 68, x2: 24, y2: 312, droop: 8, count: 12 },
        { x1: 24, y1: 344, x2: 24, y2: 454, droop: 8, count: 6 },
      ],
      props: [
        { type: 'console', x: 206, y: 30, w: 92, h: 24 },
        { type: 'plant', x: 314, y: 54, r: 15 },
        { type: 'stool', x: 146, y: 186, r: 9 },
        { type: 'stool', x: 266, y: 196, r: 9 },
        { type: 'lamp', x: 316, y: 368, r: 11 },
        { type: 'plant', x: 42, y: 456, r: 14 },
        { type: 'plant', x: 314, y: 456, r: 14 },
        { type: 'sideTableRound', x: 86, y: 466, r: 12 },
        { type: 'sideTableRound', x: 274, y: 466, r: 12 },
      ],
    },
  }),
]);

export function getMapById(id) {
  return MAPS.find((m) => m.id === id) || MAPS[0];
}

// ---- Five Cozy Towers (L1 -> L2 -> Branch A or B) ----

export const TOWER_ORDER = Object.freeze(['kettle', 'mortar', 'nyquil', 'jammer', 'blanket']);

export const TOWERS = Object.freeze({
  kettle: {
    id: 'kettle',
    name: 'Copper Tea Kettle',
    shortName: 'Kettle',
    channel: 'bio',
    cost: 75,
    l2Cost: 65,
    range: 92,
    damage: 16, // DPS (beam ticks every frame)
    fireRate: 1.0,
    tagline: 'Ramping steam beam (+80% / 2.5s); melts frost armor',
    l2Desc: '+60% DPS, +12% range',
    branches: {
      A: { id: 'A', name: 'Throat Coat Infuser', cost: 145, shortDesc: '3s steam burn (35% DPS/s); blocks Deep Chill slow' },
      B: { id: 'B', name: 'Whistle Overpressure', cost: 155, shortDesc: 'Every 4.0s blasts piercing steam lance down angle' },
    },
  },
  mortar: {
    id: 'mortar',
    name: 'Ginger Ale Mortar',
    shortName: 'Mortar',
    channel: 'hybrid',
    cost: 85,
    l2Cost: 75,
    range: 116,
    damage: 21,
    fireRate: 0.72,
    splashRadius: 54,
    projectileSpeed: 210,
    tagline: 'Arcing Canada Dry splash bottle (54px AoE)',
    l2Desc: '+55% dmg, +8% rate, +15% splash',
    branches: {
      A: { id: 'A', name: 'Flat-Soda Sticky Spill', cost: 150, shortDesc: '3.5s puddle: 30% slow & +25% Bio dmg taken' },
      B: { id: 'B', name: 'Shaken 2-Liter Barrage', cost: 165, shortDesc: 'Splits into 3 mini-bursts (45% dmg) + knockback' },
    },
  },
  nyquil: {
    id: 'nyquil',
    name: 'NyQuil Mist Diffuser',
    shortName: 'NyQuil',
    channel: 'hybrid',
    cost: 75,
    l2Cost: 65,
    range: 86,
    damage: 10,
    fireRate: 1 / 1.8, // pulse every 1.8s
    slowPct: 0.35,
    slowDuration: 2.2,
    tagline: 'Pulse every 1.8s: 35% slow; blocks Groggy splits',
    l2Desc: '42% slow, +45% mist dmg, +18% radius, 1.5s pulse',
    branches: {
      A: { id: 'A', name: 'ZzzQuil Stasis', cost: 145, shortDesc: 'Every 3rd pulse sleeps enemies 1.2s (interrupts)' },
      B: { id: 'B', name: 'DayQuil Overclock', cost: 155, shortDesc: 'Aura grants +22% attack speed to nearby towers' },
    },
  },
  jammer: {
    id: 'jammer',
    name: 'DND Wi-Fi Jammer',
    shortName: 'Jammer',
    channel: 'social',
    cost: 70,
    l2Cost: 65,
    range: 98,
    damage: 14,
    fireRate: 0.92,
    chainCount: 3,
    chainFalloff: 0.15,
    silenceDuration: 2.0,
    tagline: 'Chain zaps 3 targets; silences abilities 2.0s',
    l2Desc: '4 targets, +50% dmg, +15% range',
    branches: {
      A: { id: 'A', name: 'Airplane Mode EMP', cost: 150, shortDesc: 'Every 3rd shot EMP: strips shields, 2x vs Drones' },
      B: { id: 'B', name: 'Auto-Reply Bot', cost: 155, shortDesc: '35% chance Social walks backward 1.4s' },
    },
  },
  blanket: {
    id: 'blanket',
    name: 'Blanket Fortress',
    shortName: 'Blanket',
    channel: 'hybrid',
    cost: 80,
    l2Cost: 70,
    range: 78,
    damage: 8,
    fireRate: 0.75,
    barricadeCap: 3,
    barricadeHP: 180,
    requiresNearPath: true,
    tagline: 'Pillow barricade stalls & thumps 3 foes; blocks chill',
    l2Desc: 'Holds 5 foes, +75% HP, +55% dmg, wider insulation',
    branches: {
      A: { id: 'A', name: 'Weighted Blanket Crush', cost: 155, shortDesc: 'Every 3.5s slams stalled foes for 14% HP + stun' },
      B: { id: 'B', name: 'Command Nest', cost: 140, shortDesc: '+20% range to nearby towers & +40 Warmth/wave' },
    },
  },
});

// ---- Eight Enemies & Three Bosses ----

export const ENEMIES = Object.freeze({
  sniffle: {
    id: 'sniffle', name: 'Sniffle Sprite', channel: 'bio',
    baseHP: 22, speed: 46, reward: 6, leakDamage: 1, radius: 9.5,
    desc: 'Fast, low-HP swarm cluster',
  },
  chill: {
    id: 'chill', name: 'Deep Chill', channel: 'bio',
    baseHP: 52, speed: 29, reward: 11, leakDamage: 1, radius: 12, armor: 0.30,
    desc: '30% frost armor; chills nearby towers on death unless burning',
  },
  text20: {
    id: 'text20', name: '"Just 20 Mins!" Text', channel: 'social',
    baseHP: 25, speed: 60, reward: 8, leakDamage: 1, radius: 10, bioResist: 0.40,
    desc: 'Very fast, 40% Bio resist',
  },
  fomo: {
    id: 'fomo', name: 'FOMO Ping', channel: 'social',
    baseHP: 42, speed: 39, reward: 11, leakDamage: 1, radius: 11,
    desc: 'Blinks 55px forward if undamaged 2.5s (unless silenced/stunned)',
  },
  confetti: {
    id: 'confetti', name: 'Confetti Drone', channel: 'social',
    baseHP: 30, speed: 45, reward: 10, leakDamage: 1, radius: 10.5, airborne: true,
    desc: 'Airborne: flies over furniture & Blanket barricades',
  },
  raindate: {
    id: 'raindate', name: 'Rain-Date Alert', channel: 'social',
    baseHP: 50, speed: 33, reward: 13, leakDamage: 1, radius: 11.5,
    desc: 'Every 3s heals nearby foes 10% & grants +25% haste',
  },
  fever: {
    id: 'fever', name: 'Fever Spike', channel: 'bio',
    baseHP: 96, speed: 25, reward: 16, leakDamage: 2, radius: 13.5,
    desc: 'Heavy tank: speeds up to +70% as HP falls',
  },
  groggy: {
    id: 'groggy', name: 'NyQuil Grogginess', channel: 'hybrid',
    baseHP: 64, speed: 32, reward: 12, leakDamage: 1, radius: 12.5,
    desc: 'Splits into 3 Sniffles unless killed slowed/stasis',
  },
  boss_poll: {
    id: 'boss_poll', name: 'The Group Chat Poll', channel: 'social',
    baseHP: 264, speed: 22, reward: 75, leakDamage: 5, radius: 19, isBoss: true, bossWave: 5,
    desc: 'Wave 5 Boss: spawns 4 "Just 20 Mins!" runners at 50% HP unless silenced',
  },
  boss_recovery: {
    id: 'boss_recovery', name: 'The False Recovery', channel: 'bio',
    baseHP: 484, speed: 20, reward: 110, leakDamage: 6, radius: 20, armor: 0.35, isBoss: true, bossWave: 10,
    desc: 'Wave 10 Boss: heavy armor; surges 1.8x speed below 60% HP',
  },
  boss_midnight: {
    id: 'boss_midnight', name: 'MIDNIGHT FOMO SPIKE', channel: 'hybrid',
    baseHP: 1300, speed: 19, reward: 200, leakDamage: 20, radius: 22, armor: 0.20, isBoss: true, bossWave: 15,
    desc: 'Final Boss: Frost Shield -> FOMO bursts -> 10s Ball Drop countdown sprint',
  },
});

// ---- Wave Twists ----

export const TWISTS = Object.freeze({
  group_chat: {
    id: 'group_chat',
    name: 'Group Chat Going Off',
    shortDesc: '+30% Social speed, +25% Social Warmth',
    icon: '💬',
  },
  drafty_window: {
    id: 'drafty_window',
    name: 'Drafty Window',
    shortDesc: 'Bio enemies gain 25% frost armor',
    icon: '🌬️',
  },
  low_battery: {
    id: 'low_battery',
    name: 'Phone at 4% Battery',
    shortDesc: 'Social takes +40% crit dmg; upgrades +15% cost',
    icon: '🪫',
  },
  dry_radiator: {
    id: 'dry_radiator',
    name: 'Dry Radiator Air',
    shortDesc: 'Kettle burn +35% dmg; enemies +12% faster',
    icon: '♨️',
  },
  early_fireworks: {
    id: 'early_fireworks',
    name: 'Early Fireworks Outside',
    shortDesc: 'Extra Confetti Drones; +40 Warmth on clear',
    icon: '🎆',
  },
});

export const TWIST_IDS = Object.freeze(Object.keys(TWISTS));

// ---- Scaling & Clock Formatting ----

export function getWaveHpMultiplier(wave) {
  if (wave <= 10) return Math.pow(1.18, wave - 1);
  if (wave <= 15) return Math.pow(1.18, 9) * Math.pow(1.24, wave - 10);
  return Math.pow(1.18, 9) * Math.pow(1.24, 5) * Math.pow(1.28, wave - 15);
}

export function formatWaveClock(wave) {
  if (wave <= 0) return '7:00 PM';
  if (wave <= 15) {
    const mins = 19 * 60 + wave * 20; // W1=7:20 PM, W5=8:40 PM, W10=10:20 PM/10:40 PM -> let's map accurately
    const clamped = wave === 15 ? 24 * 60 : mins;
    const h24 = Math.floor(clamped / 60) % 24;
    const m = clamped % 60;
    const ampm = clamped >= 24 * 60 || h24 < 12 ? 'AM' : 'PM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(m).padStart(2, '0')} ${ampm}`;
  }
  const endlessMins = (wave - 15) * 5;
  const h24 = Math.floor(endlessMins / 60) % 12;
  const m = endlessMins % 60;
  const h12 = h24 === 0 ? 12 : h24;
  return `${h12}:${String(m).padStart(2, '0')} AM`;
}

// Explicit wave clock labels matching prompt milestones (W5=8:40 PM, W10=10:40 PM, W14=11:40 PM, W15=12:00 AM)
const WAVE_CLOCK_MAP = Object.freeze({
  0: '7:00 PM',
  1: '7:20 PM',
  2: '7:40 PM',
  3: '8:00 PM',
  4: '8:20 PM',
  5: '8:40 PM',
  6: '9:00 PM',
  7: '9:20 PM',
  8: '9:40 PM',
  9: '10:00 PM',
  10: '10:40 PM',
  11: '11:00 PM',
  12: '11:15 PM',
  13: '11:30 PM',
  14: '11:40 PM',
  15: '12:00 AM',
});

export function getClockLabel(wave) {
  if (WAVE_CLOCK_MAP[wave]) return WAVE_CLOCK_MAP[wave];
  return formatWaveClock(wave);
}

// ---- Waves 1-15 ----

export const WAVES = Object.freeze([
  { wave: 1, clockLabel: '7:20 PM', title: 'First Sniffles', clearBonus: 22, groups: [
    { enemy: 'sniffle', count: 7, interval: 1.05, delay: 0.4 },
  ]},
  { wave: 2, clockLabel: '7:40 PM', title: 'Casual Group Text', clearBonus: 24, groups: [
    { enemy: 'sniffle', count: 6, interval: 0.95, delay: 0.3 },
    { enemy: 'text20', count: 4, interval: 1.25, delay: 3.5 },
  ]},
  { wave: 3, clockLabel: '8:00 PM', title: 'Chilly Draft', clearBonus: 26, groups: [
    { enemy: 'sniffle', count: 6, interval: 0.85, delay: 0.2 },
    { enemy: 'chill', count: 3, interval: 2.1, delay: 2.6 },
    { enemy: 'text20', count: 4, interval: 1.0, delay: 6.2 },
  ]},
  { wave: 4, clockLabel: '8:20 PM', title: 'FOMO Buzzes', clearBonus: 30, groups: [
    { enemy: 'fomo', count: 4, interval: 1.6, delay: 0.4 },
    { enemy: 'sniffle', count: 8, interval: 0.72, delay: 2.4 },
    { enemy: 'confetti', count: 3, interval: 1.7, delay: 5.5 },
  ]},
  { wave: 5, clockLabel: '8:40 PM', title: 'The Group Chat Poll', isBossWave: true, clearBonus: 42, groups: [
    { enemy: 'text20', count: 4, interval: 1.0, delay: 0.3 },
    { enemy: 'boss_poll', count: 1, interval: 1.0, delay: 2.8 },
    { enemy: 'fomo', count: 3, interval: 1.9, delay: 5.5 },
  ]},
  { wave: 6, clockLabel: '9:00 PM', title: 'Groggy Haze', clearBonus: 34, groups: [
    { enemy: 'groggy', count: 4, interval: 2.1, delay: 0.3 },
    { enemy: 'chill', count: 3, interval: 1.8, delay: 2.5 },
    { enemy: 'confetti', count: 4, interval: 1.35, delay: 4.5 },
  ]},
  { wave: 7, clockLabel: '9:20 PM', title: 'Rain-Date Rally', clearBonus: 36, groups: [
    { enemy: 'raindate', count: 3, interval: 2.4, delay: 0.5 },
    { enemy: 'text20', count: 7, interval: 0.85, delay: 1.5 },
    { enemy: 'chill', count: 4, interval: 1.6, delay: 4.6 },
  ]},
  { wave: 8, clockLabel: '9:40 PM', title: 'Rising Temperature', clearBonus: 38, groups: [
    { enemy: 'fever', count: 3, interval: 2.6, delay: 0.4 },
    { enemy: 'fomo', count: 5, interval: 1.25, delay: 2.2 },
    { enemy: 'groggy', count: 3, interval: 1.8, delay: 5.2 },
  ]},
  { wave: 9, clockLabel: '10:00 PM', title: 'Peak Notification Hour', clearBonus: 40, groups: [
    { enemy: 'confetti', count: 6, interval: 1.0, delay: 0.3 },
    { enemy: 'raindate', count: 3, interval: 2.1, delay: 1.8 },
    { enemy: 'text20', count: 8, interval: 0.65, delay: 4.0 },
    { enemy: 'fever', count: 2, interval: 2.4, delay: 6.5 },
  ]},
  { wave: 10, clockLabel: '10:40 PM', title: 'The False Recovery', isBossWave: true, clearBonus: 55, groups: [
    { enemy: 'chill', count: 4, interval: 1.5, delay: 0.2 },
    { enemy: 'boss_recovery', count: 1, interval: 1.0, delay: 2.6 },
    { enemy: 'sniffle', count: 8, interval: 0.58, delay: 4.8 },
    { enemy: 'raindate', count: 2, interval: 2.4, delay: 6.2 },
  ]},
  { wave: 11, clockLabel: '11:00 PM', title: 'Late-Night Cravings', clearBonus: 44, groups: [
    { enemy: 'groggy', count: 5, interval: 1.4, delay: 0.2 },
    { enemy: 'fomo', count: 6, interval: 1.0, delay: 2.0 },
    { enemy: 'fever', count: 3, interval: 2.1, delay: 4.2 },
    { enemy: 'confetti', count: 5, interval: 0.95, delay: 6.0 },
  ]},
  { wave: 12, clockLabel: '11:15 PM', title: 'Countdown Pressure', clearBonus: 48, groups: [
    { enemy: 'chill', count: 5, interval: 1.25, delay: 0.2 },
    { enemy: 'raindate', count: 4, interval: 1.8, delay: 1.8 },
    { enemy: 'text20', count: 9, interval: 0.55, delay: 3.8 },
    { enemy: 'fever', count: 3, interval: 1.9, delay: 5.5 },
  ]},
  { wave: 13, clockLabel: '11:30 PM', title: 'Last Call Texts', clearBonus: 52, groups: [
    { enemy: 'fomo', count: 7, interval: 0.85, delay: 0.3 },
    { enemy: 'confetti', count: 7, interval: 0.78, delay: 1.2 },
    { enemy: 'groggy', count: 5, interval: 1.35, delay: 3.4 },
    { enemy: 'raindate', count: 3, interval: 1.9, delay: 5.4 },
  ]},
  { wave: 14, clockLabel: '11:40 PM', title: '11:55 PM Second Wind', isSetPiece: true, clearBonus: 58, groups: [
    { enemy: 'text20', count: 8, interval: 0.55, delay: 0.2, shieldPct: 0.35, secondWind: true },
    { enemy: 'fever', count: 4, interval: 1.65, delay: 1.6, shieldPct: 0.40, secondWind: true },
    { enemy: 'fomo', count: 5, interval: 0.95, delay: 3.8, shieldPct: 0.35, secondWind: true },
    { enemy: 'confetti', count: 6, interval: 0.85, delay: 5.0, shieldPct: 0.30, secondWind: true },
  ]},
  { wave: 15, clockLabel: '12:00 AM', title: 'MIDNIGHT FOMO SPIKE', isBossWave: true, clearBonus: 100, groups: [
    { enemy: 'raindate', count: 2, interval: 2.0, delay: 0.4 },
    { enemy: 'boss_midnight', count: 1, interval: 1.0, delay: 1.8 },
    { enemy: 'chill', count: 4, interval: 1.8, delay: 4.5 },
    { enemy: 'confetti', count: 5, interval: 1.1, delay: 6.5 },
    { enemy: 'fever', count: 2, interval: 2.6, delay: 8.5 },
  ]},
]);

export function getWaveDef(waveNum) {
  if (waveNum <= 15) return WAVES[waveNum - 1];
  const e = waveNum - 15;
  const isMiniBoss = e % 3 === 0;
  const groups = [
    { enemy: 'sniffle', count: 6 + e * 2, interval: Math.max(0.32, 0.55 - e * 0.02), delay: 0.2, shieldPct: e >= 3 ? 0.25 : 0 },
    { enemy: e % 2 === 0 ? 'fomo' : 'text20', count: 5 + e, interval: Math.max(0.42, 0.78 - e * 0.02), delay: 1.4, shieldPct: 0.2 },
    { enemy: 'confetti', count: 4 + Math.floor(e * 0.8), interval: Math.max(0.45, 0.85 - e * 0.02), delay: 2.6, shieldPct: e >= 4 ? 0.2 : 0 },
    { enemy: e % 2 === 1 ? 'fever' : 'groggy', count: 3 + Math.floor(e * 0.5), interval: Math.max(0.9, 1.5 - e * 0.04), delay: 3.4 },
    { enemy: 'raindate', count: 2 + Math.floor(e / 3), interval: 1.7, delay: 4.6 },
  ];
  if (isMiniBoss) {
    groups.push({ enemy: e % 6 === 0 ? 'boss_midnight' : e % 2 === 0 ? 'boss_recovery' : 'boss_poll', count: 1, interval: 1, delay: 2.2, shieldPct: 0.35 });
  }
  return {
    wave: waveNum,
    clockLabel: formatWaveClock(waveNum),
    title: isMiniBoss ? `Afterparty Encore #${e}` : `Endless Afterparty #${e}`,
    isBossWave: isMiniBoss,
    clearBonus: 45 + e * 8,
    groups,
  };
}

// ---- Eighteen House Rules Cards ----

export const CARDS = Object.freeze([
  { id: 'double_dose', name: 'Double Dose', rarity: 'rare', archetype: 'pharmacy', isSustainOrControl: false, icon: '💊', desc: 'Slowed enemies take +45% burn & mist damage.' },
  { id: 'electric_kettle', name: 'Electric Kettle Upgrade', rarity: 'common', archetype: 'pharmacy', isSustainOrControl: false, icon: '🫖', desc: 'Tea Kettles ramp beam damage 50% faster.' },
  { id: 'menthol_steam', name: 'Menthol Steam', rarity: 'common', archetype: 'pharmacy', isSustainOrControl: true, icon: '🌿', desc: 'NyQuil Mist slow lasts +1.2s and +15% radius.' },
  { id: 'electrolyte_iv', name: 'Electrolyte IV', rarity: 'rare', archetype: 'pharmacy', isSustainOrControl: false, icon: '💧', desc: 'Bio specialist towers deal +25% vs armored/bosses.' },
  { id: 'ghosting_protocol', name: 'Ghosting Protocol', rarity: 'rare', archetype: 'antisocial', isSustainOrControl: false, icon: '👻', desc: 'Silenced Social foes explode for 20% max HP AoE.' },
  { id: 'airplane_forever', name: 'Airplane Mode Forever', rarity: 'rare', archetype: 'antisocial', isSustainOrControl: true, icon: '✈️', desc: 'Wi-Fi Jammers bounce to +2 extra targets.' },
  { id: 'read_receipts_off', name: 'Read Receipts Off', rarity: 'common', archetype: 'antisocial', isSustainOrControl: true, icon: '🔕', desc: 'Social enemies move 15% slower globally.' },
  { id: 'early_bedtime_div', name: 'Early Bedtime Dividend', rarity: 'rare', archetype: 'economy', isSustainOrControl: false, icon: '📈', desc: 'Earn 10% interest on unspent Warmth/wave (max +60).' },
  { id: 'sams_spreadsheet', name: "Sam's Spreadsheet", rarity: 'legendary', archetype: 'economy', isSustainOrControl: false, icon: '📊', desc: 'All tower upgrades cost -18% for the rest of the run.' },
  { id: 'bulk_ginger_ale', name: 'Bulk Ginger Ale Run', rarity: 'common', archetype: 'economy', isSustainOrControl: false, icon: '🛒', desc: '+55 Warmth now; tower sell refund becomes 90%.' },
  { id: 'hold_my_ginger_ale', name: 'Hold My Ginger Ale', rarity: 'legendary', archetype: 'chaos', isSustainOrControl: false, icon: '🥤', desc: 'Hasan triggers twice; Daneen cooldown -35%.' },
  { id: 'canada_dry_reserve', name: 'Canada Dry Reserve', rarity: 'common', archetype: 'chaos', isSustainOrControl: false, icon: '💥', desc: 'Ginger Ale Mortars gain +25% splash radius.' },
  { id: 'impulse_buy', name: 'Impulse Buy', rarity: 'rare', archetype: 'chaos', isSustainOrControl: false, icon: '🛍️', desc: 'Each new tower gives +8% fire rate next wave.' },
  { id: 'extra_throw_pillows', name: 'Extra Throw Pillows', rarity: 'common', archetype: 'sustain', isSustainOrControl: true, icon: '🛋️', desc: 'Heal +4 Cozy HP now; +1 Couch Shield every 2 waves.' },
  { id: 'memory_foam', name: 'Memory Foam Cushions', rarity: 'common', archetype: 'sustain', isSustainOrControl: true, icon: '🛏️', desc: 'Blanket barricades +50% HP; heal 100% between waves.' },
  { id: 'brians_ev', name: "Brian's Expected Value", rarity: 'legendary', archetype: 'crit', isSustainOrControl: false, icon: '🎯', desc: 'All towers +15% crit chance; crits refund +2 Warmth.' },
  { id: 'squad_synergy', name: 'Squad Synergy', rarity: 'rare', archetype: 'squad', isSustainOrControl: false, icon: '🤝', desc: 'Kills charge all squad cooldowns 30% faster.' },
  { id: 'midnight_adrenaline', name: 'Midnight Adrenaline', rarity: 'rare', archetype: 'boss', isSustainOrControl: false, icon: '⚡', desc: '+35% dmg to Bosses & foes within 110px of Couch.' },
]);

export function getCardById(id) {
  return CARDS.find((c) => c.id === id) || null;
}

// ---- Squad Members & Banter ----

export const SQUAD = Object.freeze([
  {
    id: 'brian', name: 'Brian', fullName: 'Brian Savran', abilityName: 'Optimal Line',
    cooldown: 22, color: '#F4C95D',
    shortDesc: '6s gold focus zone: +40% crit; up to 3 kills refund 12% teammate CDs.',
    banter: [
      'Statistically, staying horizontal was always the EV+ play.',
      'Tighten the chokepoint. Let the math work.',
      "Zero chance I'm putting on hard pants tonight.",
    ],
  },
  {
    id: 'sam', name: 'Sam', fullName: 'Sam Savran', abilityName: 'Master Schedule',
    cooldown: 28, color: '#D7A1E8',
    shortDesc: '+2 Couch Shields (cap 4), +25% atk speed & +30% Warmth (7s).',
    banter: [
      'Fluids timed to the minute. Texts silenced. Nobody move.',
      'I already RSVPed no for both of us at 6:15.',
      'Cozy logistics are non-negotiable.',
    ],
  },
  {
    id: 'hasan', name: 'Hasan', fullName: 'Hasan', abilityName: 'Wildcard Tangent',
    cooldown: 20, color: '#FF9E64',
    shortDesc: 'High-variance play + 4s window for Daneen combo!',
    banter: [
      "Hear me out—this is a terrible idea that's definitely going to work.",
      'What if we just improvise the back nine?',
      'Trust the process. Mostly.',
    ],
  },
  {
    id: 'daneen', name: 'Daneen', fullName: 'Daneen', abilityName: 'Reality Check',
    cooldown: 24, color: '#64DFDF',
    shortDesc: 'Strip shields/haste/heals, stun bosses 1.5s, +25% dmg (6s).',
    banter: [
      "Okay, deep breath. Let's actually fix this.",
      'Nobody is driving anywhere in this weather.',
      'Cut the noise. Focus on what actually matters.',
    ],
  },
]);

export function getSquadMember(id) {
  return SQUAD.find((s) => s.id === id) || SQUAD[0];
}

// ---- Opening Gameplan Stances ----

export const STANCES = Object.freeze([
  { id: 'macro', name: 'Calculated Macro', owner: 'Brian', desc: 'Start +30 Warmth; crits deal 2.25× instead of 2.0×.' },
  { id: 'lockdown', name: 'Lockdown Fort', owner: 'Sam', desc: 'Start +3 Couch Shields; Blanket & NyQuil cost -15%.' },
  { id: 'improv', name: 'High-Variance Improv', owner: 'Hasan & Daneen', desc: 'Squad CDs -18%; TANGENT STABILIZED! deals +50% dmg.' },
]);

// ---- Fever Ascension Tiers ----

export const FEVER_TIERS = Object.freeze([
  { tier: 0, label: '99.5°F', title: 'Standard Couch', hpMult: 1.0, startWarmthDelta: 0, extraBossShield: 0, desc: 'Baseline cozy defense' },
  { tier: 1, label: '100.5°F', title: 'Warm Forehead', hpMult: 1.12, startWarmthDelta: 0, extraBossShield: 0, desc: '+12% enemy HP' },
  { tier: 2, label: '101.5°F', title: 'Cold Compress', hpMult: 1.22, startWarmthDelta: -20, extraBossShield: 0, desc: '+22% enemy HP, -20 start Warmth' },
  { tier: 3, label: '102.5°F', title: 'Full Fever', hpMult: 1.35, startWarmthDelta: -20, extraBossShield: 0.35, desc: '+35% HP, extra boss shield' },
]);

// ---- Challenge Mutators ----

export const MUTATORS = Object.freeze([
  { id: 'double_espresso', name: 'Double Espresso', desc: '1.4× enemy speed, +25% Warmth rewards' },
  { id: 'group_chat_meltdown', name: 'Group Chat Meltdown', desc: '+40% Social spawns with shields' },
  { id: 'tight_quarters', name: 'Tight Quarters', desc: '3 random pads blocked, upgrades -25%' },
  { id: 'fever_dream', name: 'Fever Dream', desc: 'Wave Twist every wave after Wave 3' },
]);

// ---- Twelve Achievements ----

export const ACHIEVEMENTS = Object.freeze([
  { id: 'first_sip', name: 'First Sip', desc: 'Clear Wave 5', icon: '☕' },
  { id: 'midnight_survivor', name: 'Midnight Survivor', desc: 'Beat Wave 15', icon: '🕛' },
  { id: 'tangent_stabilized', name: 'Tangent Stabilized', desc: 'Trigger Hasan→Daneen combo 3× in one run', icon: '✨' },
  { id: 'do_not_disturb', name: 'Do Not Disturb', desc: 'Beat Midnight with 20/20 Cozy HP', icon: '🔕' },
  { id: 'chief_couch', name: 'Chief Couch Strategist', desc: 'Win on all 3 maps', icon: '👑' },
  { id: 'afterparty_1230', name: '12:30 AM Afterparty', desc: 'Reach Wave 21 in Endless', icon: '🎉' },
  { id: 'compound_interest', name: 'Compound Interest', desc: 'Earn max +60 interest in a single wave', icon: '💰' },
  { id: 'pharmacy_monopoly', name: 'Pharmacy Monopoly', desc: 'Have 3 maxed Bio/NyQuil towers at once', icon: '💊' },
  { id: 'left_on_read', name: 'Left on Read', desc: 'Silence or reverse 50 Social foes in one run', icon: '📵' },
  { id: 'fever_breaker', name: 'Fever Breaker', desc: 'Win on 101.5°F or higher', icon: '🌡️' },
  { id: 'chaos_gremlin', name: 'Chaos Gremlin', desc: "Cast Hasan's Wildcard Tangent 8× in one run", icon: '🎆' },
  { id: 'zero_hard_pants', name: 'Zero Hard Pants', desc: 'Win with at least 1 Mutator active', icon: '🩳' },
]);
