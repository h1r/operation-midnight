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

// Early-call Warmth bonus & Draft guard
const engEc = new GameEngine();
engEc.startNewRun('living_room', 'macro', 0, []);
engEc.wave = 2;
engEc.callNextWave();
engEc.spawnIndex = engEc.spawnQueue.length;
const wPre = engEc.warmth;
engEc.callNextWave();
assert.equal(engEc.fsm, 'DRAFT', 'Early call on Wave 2 tail must open DRAFT without skipping');
assert(engEc.warmth >= wPre + 15, 'Early call must award +15 Warmth bonus');
console.log('  All enemy, boss, aura, lane, and early-call assertions passed OK');

console.log('\n=== 8. Simulated Waves 1-15 -> Victory -> Endless 16-17 (Zero NaNs) ===');
const engSim = new GameEngine();
engSim.startNewRun('living_room', 'macro', 0, []);
engSim.warmth = 3200;
const layout = [
  ['p2', 'kettle', 'A'],
  ['p3', 'jammer', 'A'],
  ['p5', 'nyquil', 'A'],
  ['p6', 'mortar', 'A'],
  ['p7', 'blanket', 'B'],
  ['p1', 'kettle', 'B'],
  ['p8', 'mortar', 'B'],
  ['p9', 'jammer', 'B'],
  ['p10', 'nyquil', 'B'],
];
for (const [pid, type, br] of layout) {
  const tw = engSim.buildTower(pid, type);
  if (tw) {
    engSim.upgradeTower(tw.uid);
    engSim.upgradeTower(tw.uid, br);
  }
}
for (let w = 1; w <= 17; w++) {
  if (w === 16) {
    assert.equal(engSim.fsm, 'VICTORY_MIDNIGHT', 'Must reach VICTORY_MIDNIGHT after Wave 15');
    engSim.enterEndlessAfterparty();
  }
  engSim.callNextWave();
  let steps = 0;
  while (engSim.fsm === 'PLAYING' && engSim.wave === w && steps < 4500) {
    // Use Hasan->Daneen & Brian periodically like a real player on tough waves
    if (w >= 10 && engSim.enemies.length >= 3) {
      if (engSim.squadCooldowns.brian <= 0) engSim.castSquad('brian');
      if (engSim.squadCooldowns.hasan <= 0 && engSim.squadCooldowns.daneen <= 0) {
        engSim.castSquad('hasan');
        engSim.castSquad('daneen');
      }
    }
    engSim.step(0.04);
    assertFiniteCoords(engSim, `wave-${w}-step-${steps}`);
    if (engSim.fsm === 'DRAFT') engSim.pickDraftCard(engSim.draftOffer[0]);
    steps++;
  }
  if (engSim.fsm === 'DRAFT') engSim.pickDraftCard(engSim.draftOffer[0]);
  assert(engSim.fsm !== 'GAME_OVER', `Full 9-tower + squad run should survive wave ${w}`);
  console.log(`  Wave ${String(w).padStart(2)} done in ${(steps * 0.04).toFixed(1)}s | HP=${engSim.cozyHP} | Warmth=${Math.round(engSim.warmth)} | Kills=${engSim.stats.kills} | FSM=${engSim.fsm}`);
}
assert(padFailures.length === 0, `Map pad coverage invariant failed: ${padFailures.join(', ')}`);
console.log('\nALL SIM CHECKS PASSED!');
