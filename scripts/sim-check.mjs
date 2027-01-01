#!/usr/bin/env node
import assert from 'node:assert/strict';
import {
  MAPS,
  TOWERS,
  ENEMIES,
  CARDS,
  DRAFT_WAVES,
  TWIST_WAVES,
  getWaveHpMultiplier,
  getWaveDef,
  computePadPathCoverage,
  dist2D,
} from '../src/config.js';
import { GameEngine } from '../src/engine.js';

function assertFiniteCoords(engine, label) {
  for (const e of engine.enemies) {
    assert(Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.hp), `NaN enemy in ${label}`);
  }
  for (const t of engine.towers) {
    assert(Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.totalDamage), `NaN tower in ${label}`);
  }
  assert(Number.isFinite(engine.warmth) && Number.isFinite(engine.cozyHP), `NaN economy in ${label}`);
}

console.log('=== 1. Map Geometry & Pad Path Coverage (>= 18% or 2+ prime pad overlap) ===');
let padFailures = [];
for (const m of MAPS) {
  console.log(`\nMap: ${m.name} (${m.pads.length} pads, ${m.paths.length} path(s))`);
  for (let i = 0; i < m.pads.length; i++) {
    const p = m.pads[i];
    const cov = computePadPathCoverage(m, p, 92);
    const auraOverlapsPrime = m.pads.filter((o) => o.id !== p.id && o.prime && dist2D(p.x, p.y, o.x, o.y) <= 105).length;
    const minDistToPad = Math.min(
      ...m.pads.filter((o) => o.id !== p.id).map((o) => dist2D(p.x, p.y, o.x, o.y))
    );
    const status = cov >= 0.18 || auraOverlapsPrime >= 2 ? 'OK' : 'LOW';
    if (status === 'LOW') padFailures.push(`${m.id}:${p.id} cov=${(cov * 100).toFixed(1)}% primeOverlap=${auraOverlapsPrime}`);
    console.log(
      `  ${p.id.padEnd(4)} (${String(p.x).padStart(3)},${String(p.y).padStart(3)}) cov=${(cov * 100).toFixed(1).padStart(5)}% nearPath=${String(p.nearPath).padEnd(5)} primeOverlap=${auraOverlapsPrime} minPadSep=${minDistToPad.toFixed(1)}px [${status}]`
    );
  }
}
if (padFailures.length > 0) {
  console.error('Pad coverage warnings:', padFailures);
}

console.log('\n=== 2. Wave HP Scaling Curve ===');
for (const w of [1, 5, 10, 11, 14, 15, 16, 21]) {
  const m = getWaveHpMultiplier(w);
  const def = getWaveDef(w);
  console.log(`  Wave ${String(w).padStart(2)} (${def.clockLabel.padStart(8)}): mult=${m.toFixed(2)}x | groups=${def.groups.length} | clearBonus=${def.clearBonus}`);
}
assert(getWaveHpMultiplier(10) > getWaveHpMultiplier(5));
assert(getWaveHpMultiplier(15) > getWaveHpMultiplier(10));
assert(getWaveHpMultiplier(21) > getWaveHpMultiplier(15));

console.log('\n=== 3. Dual-Channel Multipliers ===');
const engDC = new GameEngine();
const sniff = engDC.spawnEnemy('sniffle');
const text20 = engDC.spawnEnemy('text20');
const groggy = engDC.spawnEnemy('groggy');
assert(Math.abs(engDC.computeDamageMult('bio', sniff, null) - 1.3) < 0.001, 'Bio vs Bio should be 1.3x');
assert(Math.abs(engDC.computeDamageMult('social', sniff, null) - 0.75) < 0.001, 'Social vs Bio should be 0.75x');
assert(Math.abs(engDC.computeDamageMult('social', text20, null) - 1.3) < 0.001, 'Social vs Social should be 1.3x');
assert(Math.abs(engDC.computeDamageMult('bio', text20, null) - 0.75 * 0.6) < 0.001, 'Bio vs Text20 should include 40% resist');
assert(Math.abs(engDC.computeDamageMult('hybrid', groggy, null) - 1.0) < 0.001, 'Hybrid vs Hybrid should be 1.0x');
console.log('  Dual-channel math verified OK');

console.log('\n=== 4. Tower Build, L2, Branch A/B & Sell Refund (75%) ===');
const engTw = new GameEngine();
engTw.startNewRun('living_room', 'macro', 0, []);
engTw.warmth = 1000;
const t1 = engTw.buildTower('p2', 'kettle');
assert(t1 && t1.level === 1);
assert(engTw.upgradeTower(t1.uid) && t1.level === 2);
assert(engTw.upgradeTower(t1.uid, 'A') && t1.level === 3 && t1.branch === 'A');
const expectedRefund = Math.round((TOWERS.kettle.cost + TOWERS.kettle.l2Cost + TOWERS.kettle.branches.A.cost) * 0.75);
const gotRefund = engTw.sellTower(t1.uid);
assert.equal(gotRefund, expectedRefund, `Expected 75% refund ${expectedRefund}, got ${gotRefund}`);
console.log(`  Build -> L2 -> Branch A -> Sell 75% (${gotRefund}) OK`);

console.log('\n=== 5. Signature Combo (Hasan -> Daneen within 4.0s) ===');
let comboBanner = '';
const engCb = new GameEngine({
  onBanner: (txt) => {
    if (txt.includes('TANGENT STABILIZED')) comboBanner = txt;
  },
});
engCb.startNewRun('living_room', 'improv', 0, []);
engCb.callNextWave();
engCb.spawnEnemy('sniffle');
const warmthBefore = engCb.warmth;
engCb.castSquad('hasan');
assert(engCb.hasanChaosWindow > 0, 'Hasan must open chaos window');
engCb.castSquad('daneen');
assert.equal(engCb.stats.combosTriggered, 1, 'Combo counter must increment');
assert(comboBanner.includes('TANGENT STABILIZED'), 'Combo banner must fire');
assert(engCb.enemies.every((e) => !e.fromHasan), 'Hasan drawback drones must be cancelled');
assert(engCb.warmth >= warmthBefore + 35, 'Combo must award +35 Warmth');
console.log(`  Combo fired OK ("${comboBanner}", warmth delta=${engCb.warmth - warmthBefore})`);

console.log('\n=== 6. House Rules Draft Bad-Luck Protection (1,000 trials) ===');
const engDr = new GameEngine();
engDr.startNewRun('living_room', 'macro', 0, []);
engDr.cozyHP = 8; // <= 10 must guarantee Sustain/Control card
for (let i = 0; i < 1000; i++) {
  const offer = engDr.dealDraftOffer();
  assert.equal(offer.length, 3, 'Must offer 3 cards');
  const cards = offer.map((id) => CARDS.find((c) => c.id === id));
  const archetypes = new Set(cards.map((c) => c.archetype));
  assert(archetypes.size >= 2, `All 3 cards same archetype in trial ${i}`);
  assert(cards.some((c) => c.isSustainOrControl), `Missing Sustain/Control when cozyHP<=10 in trial ${i}`);
}
console.log('  1,000/1,000 draft trials passed bad-luck & sustain protection');

console.log('\n=== 7. Enemy, Boss & Wave 14 Special Mechanics ===');
// FOMO Ping blink suppressed while silenced/stunned, fires after 2.5s undamaged
const engSp = new GameEngine();
engSp.startNewRun('living_room', 'macro', 0, []);
const fomo = engSp.spawnEnemy('fomo');
const fomoStartDist = fomo.dist;
fomo.silenceTimer = 3.0;
for (let i = 0; i < 60; i++) engSp.updateEnemies(0.05); // 3s silenced
assert(fomo.dist < fomoStartDist + 160, 'Silenced FOMO should not blink');
fomo.silenceTimer = 0;
fomo.stunTimer = 0;
fomo.undamagedTimer = 2.46;
const beforeBlink = fomo.dist;
engSp.updateEnemies(0.05);
assert(fomo.dist >= beforeBlink + 45, `FOMO should blink +55px undamaged (before=${beforeBlink}, after=${fomo.dist})`);

// Confetti Drone ignores Blanket Fortress barricade
const engAir = new GameEngine();
engAir.startNewRun('living_room', 'macro', 0, []);
const bf = engAir.buildTower('p7', 'blanket');
assert(bf && bf.barricade, 'Blanket barricade must construct');
const drone = engAir.spawnEnemy('confetti');
drone.dist = 180;
for (let i = 0; i < 20; i++) engAir.updateEnemies(0.05);
assert.equal(drone.heldByTowerId, null, 'Confetti Drone must fly over Blanket barricade');

// Groggy split prevented when slowed, triggers when unslowed
const engGr = new GameEngine();
engGr.startNewRun('bedroom_fort', 'macro', 0, []);
const g1 = engGr.spawnEnemy('groggy', 1);
g1.slowTimer = 1.0;
engGr.handleEnemyDeath(g1);
assert.equal(engGr.enemies.length, 0, 'Slowed Groggy must NOT split');
const g2 = engGr.spawnEnemy('groggy', 1);
engGr.handleEnemyDeath(g2);
assert.equal(engGr.enemies.length, 3, 'Unslowed Groggy must split into 3 Sniffles');
assert(engGr.enemies.every((x) => x.pathId === g2.pathId), 'Groggy split children must inherit parent lane pathId');

// Boss 5 (poll 50% spawn), Boss 10 (recovery 60% surge), Wave 14 (secondWindAura clear), Boss 15 (2 FOMO bursts + Phase 3)
const engB = new GameEngine();
engB.startNewRun('bedroom_fort', 'macro', 0, []);
const b5 = engB.spawnEnemy('boss_poll', 1);
b5.hp = b5.maxHp * 0.45;
engB.updateEnemies(0.05);
assert(b5.pollSpawned && engB.enemies.filter((x) => x.type === 'text20' && x.pathId === b5.pathId).length === 4, 'Boss 5 must spawn 4 text20 runners on same pathId');

const b10 = engB.spawnEnemy('boss_recovery', 0);
b10.hp = b10.maxHp * 0.55;
engB.updateEnemies(0.05);
assert(b10.recoverySurged, 'Boss 10 must surge below 60% HP');

const sw = engB.spawnEnemy('fever', 0, 0.3, true);
assert(sw.secondWindAura, 'Wave 14 Second Wind flag must set aura');
sw.shield = 0;
sw.armor = 0;
engB.updateEnemies(0.05);
assert.equal(sw.secondWindAura, false, 'Second Wind aura must clear when shield & armor melted');

const b15 = engB.spawnEnemy('boss_midnight', 1);
b15.hp = b15.maxHp * 0.62;
engB.updateEnemies(0.05);
assert.equal(b15.midnightBurstCount, 1, 'Boss 15 Burst #1 should fire at <=66%');
b15.hp = b15.maxHp * 0.45;
engB.updateEnemies(0.05);
assert.equal(b15.midnightBurstCount, 2, 'Boss 15 Burst #2 should fire at <=48%');
assert.equal(engB.enemies.filter((x) => x.type === 'fomo' && x.pathId === b15.pathId).length, 6, 'Boss 15 must spawn 6 FOMOs across 2 bursts');
b15.hp = b15.maxHp * 0.25;
engB.updateEnemies(0.05);
assert(b15.phase === 3 && b15.countdownTimer > 9, 'Boss 15 Phase 3 countdown sprint must activate <=33%');

// The Cut: mid-wave callNextWave blocked (Wave 2 and Wave 15 boss-skip exploit eliminated)
const engEc = new GameEngine();
engEc.startNewRun('living_room', 'macro', 0, []);
assert.equal(engEc.castSquad('hasan'), false, 'Pre-wave squad cast must be blocked during prep');
engEc.wave = 2;
engEc.callNextWave();
engEc.spawnIndex = engEc.spawnQueue.length;
assert.equal(engEc.callNextWave(), false, 'Mid-wave callNextWave on Wave 2 must be blocked');
engEc.wavePhase = 'clearing';
assert.equal(engEc.callNextWave(), true, 'Clearing phase callNextWave must advance to DRAFT');
assert.equal(engEc.fsm, 'DRAFT', 'Cleared Wave 2 must open DRAFT');

const engW15 = new GameEngine();
engW15.startNewRun('living_room', 'macro', 0, []);
engW15.wave = 15;
engW15.callNextWave();
engW15.spawnIndex = engW15.spawnQueue.length;
engW15.spawnEnemy('boss_midnight');
assert.equal(engW15.callNextWave(), false, 'Wave 15 instant-win early-call exploit must be blocked');
assert.equal(engW15.fsm, 'PLAYING', 'Wave 15 must remain PLAYING while boss is alive');
console.log('  All enemy, boss, aura, lane, pre-wave squad, and wave-skip guard assertions passed OK');

console.log('\n=== 8. Audit Fixes: Kettle FPS/Crit, Double Dose, Rain-Date Cap, Crate Lane, Slow Reset, Brian Cap, Blanket & Overclock ===');
const realRandom = Math.random;
try {
  // 8a. Kettle FPS invariance (30 vs 60 vs 120fps) vs bio-resistant text20
  const dmgByFps = {};
  for (const fps of [30, 60, 120]) {
    Math.random = () => 0.99;
    const ek = new GameEngine();
    ek.startNewRun('living_room', 'macro', 0, []);
    const kt = ek.buildTower('p2', 'kettle');
    const tgt = ek.spawnEnemy('text20');
    tgt.maxHp = 5000;
    tgt.hp = 5000;
    tgt.x = kt.x + 25;
    tgt.y = kt.y;
    tgt.dist = 100;
    const dt = 1 / fps;
    const ticks = Math.round(4.0 * fps);
    for (let i = 0; i < ticks; i++) {
      ek.updateTowers(dt);
    }
    dmgByFps[fps] = 5000 - tgt.hp;
  }
  const vals = Object.values(dmgByFps);
  const fpsRatio = Math.max(...vals) / Math.min(...vals);
  console.log(`  Kettle 4s dmg vs text20: 30fps=${dmgByFps[30].toFixed(1)}, 60fps=${dmgByFps[60].toFixed(1)}, 120fps=${dmgByFps[120].toFixed(1)} (ratio=${fpsRatio.toFixed(3)})`);
  assert(fpsRatio <= 1.08, `Kettle DPS must be FPS-independent, got ratio ${fpsRatio}`);
  assert(dmgByFps[60] >= 36 && dmgByFps[60] <= 54, `Kettle 4s dmg vs text20 should be ~44.5, got ${dmgByFps[60]}`);

  // 8b. Kettle crit scaling (100% crit vs 0% crit over 2.0s)
  const critRun = (rVal) => {
    Math.random = () => rVal;
    const ec = new GameEngine();
    ec.startNewRun('living_room', 'improv', 0, []); // 2.0x base crit
    const kt = ec.buildTower('p2', 'kettle');
    const tgt = ec.spawnEnemy('fever');
    tgt.maxHp = 5000;
    tgt.hp = 5000;
    tgt.x = kt.x + 20;
    tgt.y = kt.y;
    tgt.dist = 100;
    for (let i = 0; i < 120; i++) ec.updateTowers(1 / 60);
    return 5000 - tgt.hp;
  };
  const critDmg = critRun(0.0);
  const noCritDmg = critRun(0.99);
  assert(critDmg / noCritDmg >= 1.95, `Kettle crit dmg should be >=1.95x non-crit, got ${(critDmg / noCritDmg).toFixed(2)}x`);
  console.log(`  Kettle crit scaling OK (${(critDmg / noCritDmg).toFixed(2)}x)`);

  // 8c. Double Dose applies to burn/mist only, not raw Kettle beam
  const edd = new GameEngine();
  edd.startNewRun('living_room', 'macro', 0, []);
  edd.cards.push('double_dose');
  const sSlow = edd.spawnEnemy('groggy');
  sSlow.slowTimer = 2.0;
  sSlow.slowPct = 0.35;
  assert(Math.abs(edd.computeDamageMult('bio', sSlow, null, false) - 1.0) < 0.001, 'Double Dose must NOT buff raw unburned Bio beam');
  assert(Math.abs(edd.computeDamageMult('bio', sSlow, null, true) - 1.45) < 0.001, 'Double Dose MUST buff burn DoT');
  assert(Math.abs(edd.computeDamageMult('hybrid', sSlow, null, true) - 1.45) < 0.001, 'Double Dose MUST buff NyQuil mist');

  // 8d. Rain-Date boss heal cap (<= 3%)
  const erd = new GameEngine();
  erd.startNewRun('living_room', 'macro', 0, []);
  erd.wave = 15;
  const boss = erd.spawnEnemy('boss_midnight');
  boss.hp = boss.maxHp * 0.5;
  boss.x = 180;
  boss.y = 200;
  const rd = erd.spawnEnemy('raindate');
  rd.x = 185;
  rd.y = 200;
  rd.abilityTimer = 0.01;
  erd.updateEnemies(0.05);
  const healPct = (boss.hp - boss.maxHp * 0.5) / boss.maxHp;
  assert(healPct > 0 && healPct <= 0.03, `Rain-Date boss heal must be <= 3%, got ${(healPct * 100).toFixed(2)}%`);

  // 8e. Hasan crate routes to right_hall on bedroom_fort
  Math.random = () => 0.9; // forces 'crate' roll
  const ehc = new GameEngine();
  ehc.startNewRun('bedroom_fort', 'improv', 0, []);
  ehc.wavePhase = 'active';
  const rhEnemy = ehc.spawnEnemy('sniffle', 1); // right_hall
  rhEnemy.dist = 180;
  ehc.updateEnemies(0.01);
  ehc.triggerHasanWildcard();
  assert(ehc.buffs.deliveryCrate && ehc.buffs.deliveryCrate.x > 180, `Crate should target right_hall (x>180), got x=${ehc.buffs.deliveryCrate && ehc.buffs.deliveryCrate.x}`);

  // 8f. Slow & haste reset on expiry
  const esr = new GameEngine();
  esr.startNewRun('living_room', 'macro', 0, []);
  const es = esr.spawnEnemy('sniffle');
  es.slowTimer = 0.02;
  es.slowPct = 0.4;
  es.hasteTimer = 0.02;
  es.hastePct = 0.3;
  esr.updateEnemies(0.05);
  assert.equal(es.slowPct, 0, 'slowPct must reset to 0 on expiry');
  assert.equal(es.hastePct, 0, 'hastePct must reset to 0 on expiry');

  // 8g. Brian zone cooldown refund cap (3 kills max, excludes Brian)
  const eb = new GameEngine();
  eb.startNewRun('living_room', 'macro', 0, []);
  eb.wavePhase = 'active';
  eb.castSquad('brian');
  eb.squadCooldowns.brian = 20;
  eb.squadCooldowns.sam = 25;
  eb.squadCooldowns.hasan = 18;
  eb.squadCooldowns.daneen = 22;
  const bz = eb.buffs.brianZone;
  for (let i = 0; i < 10; i++) {
    const f = eb.spawnEnemy('sniffle');
    f.x = bz.x;
    f.y = bz.y;
    eb.handleEnemyDeath(f);
  }
  assert.equal(bz.refundCount, 3, 'Brian zone must cap refunds at 3 kills');
  assert(Math.abs(eb.squadCooldowns.brian - (20 - 10 * 0.12)) < 0.01, `Brian must not refund himself: got ${eb.squadCooldowns.brian}`);
  const expectedSam = 25 - 10 * 0.12 - 3 * eb.getSquadBaseCooldown('sam') * 0.12;
  assert(Math.abs(eb.squadCooldowns.sam - expectedSam) < 0.05, `Sam should get exactly 3x 12% zone refund: expected ${expectedSam.toFixed(2)}, got ${eb.squadCooldowns.sam.toFixed(2)}`);

  // 8h. Blanket Fortress active melee thump + Overclock persistence & refund
  Math.random = () => 0.99;
  const ebl = new GameEngine();
  ebl.startNewRun('living_room', 'macro', 0, []);
  ebl.warmth = 2000;
  const bft = ebl.buildTower('p7', 'blanket');
  const held = ebl.spawnEnemy('fever');
  held.dist = bft.barricade.dist;
  ebl.updateEnemies(0.05);
  assert(bft.barricade.heldEnemyIds.includes(held.uid), 'Ground enemy should be held by Blanket barricade');
  const hpBeforeThump = held.hp;
  ebl.updateTowers(0.1);
  assert(held.hp < hpBeforeThump, 'Blanket Fortress must deal melee thump damage to stalled enemies');

  assert(ebl.upgradeTower(bft.uid) && ebl.upgradeTower(bft.uid, 'A'));
  const dmgL3 = ebl.getTowerEffectiveStats(bft).damage;
  assert(ebl.overclockTower(bft.uid) && ebl.overclockTower(bft.uid));
  assert.equal(bft.overclock, 2, 'Overclock must increment to 2');
  assert(ebl.getTowerEffectiveStats(bft).damage > dmgL3 * 1.25, 'Overclock +2 must boost damage >= 25%');

  // Verify saveRun / resumeSavedRun preserves overclock via in-memory mock storage
  const memStore = {};
  const prevLS = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (k) => (k in memStore ? memStore[k] : null),
    setItem: (k, v) => { memStore[k] = String(v); },
    removeItem: (k) => { delete memStore[k]; },
  };
  try {
    ebl.fsm = 'PLAYING';
    ebl.saveRun();
    const eRes = new GameEngine();
    assert(eRes.resumeSavedRun(), 'resumeSavedRun must succeed');
    const rBft = eRes.towers.find((t) => t.padId === 'p7');
    assert.equal(rBft.overclock, 2, 'Overclock level must persist across save/resume');
    const expRefund = Math.round(bft.totalSpent * 0.75);
    assert.equal(eRes.getSellRefund(rBft), expRefund, 'Sell refund must include Overclock spend');
  } finally {
    if (prevLS === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLS;
  }
  console.log('  Double Dose, Rain-Date cap, crate lane, slow reset, Brian cap, Blanket thump & Overclock save/resume OK');
} finally {
  Math.random = realRandom;
}

console.log('\n=== 9. Realistic Starting-Warmth Runs (Waves 1-15 -> Victory -> Endless 16-17, Zero Cheats/NaNs) ===');
function runRealisticSim(stanceId) {
  const eng = new GameEngine();
  eng.startNewRun('living_room', stanceId, 0, []);
  const buildPlan = [
    ['p2', 'kettle', 'A'],
    ['p3', 'jammer', 'A'],
    ['p6', 'mortar', 'B'],
    ['p5', 'nyquil', 'A'],
    ['p7', 'blanket', 'A'],
    ['p1', 'kettle', 'B'],
    ['p8', 'mortar', 'A'],
    ['p9', 'jammer', 'B'],
    ['p10', 'nyquil', 'B'],
    ['p4', 'kettle', 'A'],
  ];

  function spendWarmth() {
    let spent = true;
    while (spent) {
      spent = false;
      // 1. Build first 4 core towers (including mixed Bio/Social/Hybrid/Slow)
      if (eng.towers.length < 4) {
        for (const [pid, type] of buildPlan.slice(0, 4)) {
          if (eng.towers.some((t) => t.padId === pid)) continue;
          if (eng.warmth >= eng.getTowerBuildCost(type)) {
            if (eng.buildTower(pid, type)) { spent = true; break; }
          }
        }
        if (spent) continue;
      }
      // 2. Upgrade core towers to L2
      const l1 = eng.towers.find((t) => t.level === 1);
      if (l1 && eng.towers.length >= 4 && eng.warmth >= eng.getUpgradeCost(l1)) {
        if (eng.upgradeTower(l1.uid)) { spent = true; continue; }
      }
      // 3. Build remaining pads once core is L2
      if (eng.towers.length < buildPlan.length) {
        const nextSpec = buildPlan.find(([pid]) => !eng.towers.some((t) => t.padId === pid));
        if (nextSpec && eng.warmth >= eng.getTowerBuildCost(nextSpec[1])) {
          if (eng.buildTower(nextSpec[0], nextSpec[1])) { spent = true; continue; }
        }
      }
      // 4. Upgrade remaining L1 -> L2
      const anyL1 = eng.towers.find((t) => t.level === 1);
      if (anyL1 && eng.warmth >= eng.getUpgradeCost(anyL1)) {
        if (eng.upgradeTower(anyL1.uid)) { spent = true; continue; }
      }
      // 5. Branch L2 -> L3
      const l2 = eng.towers.find((t) => t.level === 2);
      if (l2) {
        const spec = buildPlan.find(([pid]) => pid === l2.padId);
        const br = spec ? spec[2] : 'A';
        if (eng.warmth >= eng.getUpgradeCost(l2, br)) {
          if (eng.upgradeTower(l2.uid, br)) { spent = true; continue; }
        }
      }
      // 6. Once all pads are L3, spend surplus Warmth on Overclock (lowest OC first on prime towers)
      if (eng.towers.length === buildPlan.length && eng.towers.every((t) => t.level === 3)) {
        const target = [...eng.towers].sort((a, b) => (a.overclock || 0) - (b.overclock || 0))[0];
        if (target && eng.warmth >= eng.getOverclockCost(target)) {
          if (eng.overclockTower(target.uid)) { spent = true; continue; }
        }
      }
    }
  }

  for (let w = 1; w <= 17; w++) {
    if (w === 16) {
      assert.equal(eng.fsm, 'VICTORY_MIDNIGHT', `[${stanceId}] Must reach VICTORY_MIDNIGHT after Wave 15`);
      eng.enterEndlessAfterparty();
    }
    spendWarmth();
    eng.callNextWave();
    let steps = 0;
    while (eng.fsm === 'PLAYING' && eng.wave === w && eng.wavePhase === 'active' && steps < 4500) {
      if (eng.enemies.length >= 3) {
        if (eng.squadCooldowns.brian <= 0) eng.castSquad('brian');
        if (eng.squadCooldowns.sam <= 0 && w >= 5) eng.castSquad('sam');
        if (eng.squadCooldowns.hasan <= 0 && eng.squadCooldowns.daneen <= 0 && w >= 4) {
          eng.castSquad('hasan');
          eng.castSquad('daneen');
        }
      }
      eng.step(0.04);
      assertFiniteCoords(eng, `${stanceId}-wave-${w}-step-${steps}`);
      if (eng.fsm === 'DRAFT') eng.pickDraftCard(eng.draftOffer[0]);
      steps++;
    }
    while (eng.fsm === 'PLAYING' && eng.wave === w && eng.wavePhase === 'clearing' && steps < 4600) {
      eng.step(0.04);
      steps++;
    }
    if (eng.fsm === 'DRAFT') eng.pickDraftCard(eng.draftOffer[0]);
    spendWarmth();
    assert(eng.fsm !== 'GAME_OVER', `[${stanceId}] Realistic run died on wave ${w}`);
    if (w === 15) {
      const totalOc = eng.towers.reduce((s, t) => s + (t.overclock || 0), 0);
      console.log(`  [${stanceId}] W15 CLEAR | HP=${eng.cozyHP} | Warmth=${Math.round(eng.warmth)} | Earned=${eng.stats.totalWarmthEarned} | Combos=${eng.stats.combosTriggered} | TotalOC=${totalOc}`);
      const maxCombos = stanceId === 'improv' ? 15 : 13;
      assert(eng.stats.combosTriggered <= maxCombos, `[${stanceId}] Combos runaway check failed: ${eng.stats.combosTriggered} > ${maxCombos}`);
      assert(totalOc >= 1, `[${stanceId}] Expected at least 1 Overclock stack by W15 clear (late-game Warmth sink), got ${totalOc}`);
    }
  }
  const totalOcEnd = eng.towers.reduce((s, t) => s + (t.overclock || 0), 0);
  console.log(`  [${stanceId}] W17 END  | HP=${eng.cozyHP} | Warmth=${Math.round(eng.warmth)} | Kills=${eng.stats.kills} | TotalOC=${totalOcEnd} | FSM=${eng.fsm}`);
}

runRealisticSim('improv');
runRealisticSim('macro');
assert(padFailures.length === 0, `Map pad coverage invariant failed: ${padFailures.join(', ')}`);
console.log('\nALL SIM CHECKS PASSED!');
