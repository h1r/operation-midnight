// Mobile-First UI Controller, Drawers, Native Dialogs, Toasts & Main Loop

import {
  MAPS,
  TOWERS,
  TOWER_ORDER,
  TWISTS,
  SQUAD,
  STANCES,
  FEVER_TIERS,
  MUTATORS,
  ACHIEVEMENTS,
  getCardById,
  getClockLabel,
  getMapById,
  dist2D,
} from './config.js';
import { SoundEngine } from './audio.js';
import { GameRenderer } from './renderer.js';
import { GameEngine } from './engine.js';

const TOWER_ICONS = Object.freeze({
  kettle: '🫖',
  mortar: '🍾',
  nyquil: '💜',
  jammer: '📡',
  blanket: '🛋️',
});

const RING_CIRC = 2 * Math.PI * 28; // r=28 SVG circle inside 62x62 viewBox
const SVG_WARMTH = '<svg class="ico-warmth" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6h9v5a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V6z" fill="currentColor"/><path d="M11 7h1.5a1.5 1.5 0 0 1 0 3H11" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M4.5 2.5c0 1-.8 1.5 0 2.5M7.5 2c0 1-.8 1.5 0 2.5" fill="none" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>';
const SVG_MUTED = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>';
const SVG_SOUND = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.8 5.2a9 9 0 0 1 0 13.6"/></svg>';

function fmtCost(amt, prefix = '') {
  return `<span class="nowrap">${prefix}${SVG_WARMTH}${amt}</span>`;
}

function getPortraitSrc(meta, id) {
  const custom = meta && meta.settings && meta.settings.customPortraits && meta.settings.customPortraits[id];
  if (custom) return custom;
  if (typeof PORTRAITS !== 'undefined' && PORTRAITS[id]) return PORTRAITS[id];
  return '';
}

function initClosedByFallback() {
  if (typeof HTMLDialogElement === 'undefined' || 'closedBy' in HTMLDialogElement.prototype) return;
  const outside = (e, dialog) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  for (const dialog of document.querySelectorAll('dialog[closedby="any"]')) {
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e, dialog);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e, dialog)) dialog.close();
    });
  }
}

function bootGame() {
  if (typeof document === 'undefined') return;
  initClosedByFallback();

  const $ = (id) => document.getElementById(id);

  const uiState = {
    selectedPadId: null,
    previewTower: null,
    selectedTowerId: null,
    sellConfirmTowerId: null,
    sellConfirmTimer: null,
    lastIntelKey: '',
    loadout: {
      mapId: 'living_room',
      stanceId: 'macro',
      feverTier: 0,
      mutators: [],
    },
    banterQueue: [],
    banterActive: false,
    banterHideTimer: null,
    banterNextTimer: null,
    achQueue: [],
    achActive: false,
    bannerTimer: null,
    rafId: 0,
    lastFrame: 0,
  };

  function clearSellConfirm() {
    if (uiState.sellConfirmTimer) {
      clearTimeout(uiState.sellConfirmTimer);
      uiState.sellConfirmTimer = null;
    }
    uiState.sellConfirmTowerId = null;
  }

  const sound = new SoundEngine();
  const canvas = $('game-canvas');
  const renderer = new GameRenderer(canvas);

  const engine = new GameEngine({
    sound,
    onBanter: (item) => enqueueBanter(item),
    onBanner: (text, dur) => showBanner(text, dur),
    onAchievement: (def) => enqueueAchievement(def),
    onStateChange: () => syncAllUI(),
  });

  // Always start strictly muted per spec
  engine.meta.settings.muted = true;
  sound.setMuted(true);

  // ---- Toasts & Banners ----

  function enqueueBanter(item) {
    if (item.combo || item.preview) {
      if (uiState.banterHideTimer) clearTimeout(uiState.banterHideTimer);
      if (uiState.banterNextTimer) clearTimeout(uiState.banterNextTimer);
      uiState.banterHideTimer = null;
      uiState.banterNextTimer = null;
      uiState.banterQueue = [item];
      uiState.banterActive = false;
      pumpBanter();
      return;
    }
    uiState.banterQueue.push(item);
    if (!uiState.banterActive) pumpBanter();
  }

  function pumpBanter() {
    const next = uiState.banterQueue.shift();
    if (!next) {
      uiState.banterActive = false;
      return;
    }
    uiState.banterActive = true;
    const toast = $('banter-toast');
    const avWrap = $('banter-avatars');
    avWrap.innerHTML = '';
    for (const sid of next.speakers) {
      const img = document.createElement('img');
      img.className = 'banter-avatar';
      img.src = getPortraitSrc(engine.meta, sid);
      img.alt = sid;
      avWrap.appendChild(img);
    }
    $('banter-speaker').textContent = next.name;
    $('banter-line').textContent = next.line;
    toast.classList.toggle('combo-toast', Boolean(next.combo));
    toast.classList.add('visible');

    const dur = next.combo ? 3800 : next.preview ? 2800 : 3200;
    uiState.banterHideTimer = setTimeout(() => {
      toast.classList.remove('visible');
      uiState.banterNextTimer = setTimeout(() => pumpBanter(), 220);
    }, dur);
  }

  function showBanner(text, durSec = 2.0) {
    const el = $('banner-pill');
    el.textContent = text;
    el.classList.add('visible');
    if (uiState.bannerTimer) clearTimeout(uiState.bannerTimer);
    uiState.bannerTimer = setTimeout(() => {
      el.classList.remove('visible');
    }, Math.round(durSec * 1000));
  }

  function enqueueAchievement(def) {
    uiState.achQueue.push(def);
    if (!uiState.achActive) pumpAchievement();
  }

  function pumpAchievement() {
    const def = uiState.achQueue.shift();
    if (!def) {
      uiState.achActive = false;
      return;
    }
    uiState.achActive = true;
    const el = $('ach-toast');
    el.textContent = `${def.icon} Achievement: ${def.name}`;
    el.classList.add('visible');
    setTimeout(() => {
      el.classList.remove('visible');
      setTimeout(() => pumpAchievement(), 260);
    }, 3000);
  }

  // ---- Build Squad Command Bar DOM ----

  function renderSquadButtons() {
    const row = $('squad-row');
    row.innerHTML = '';
    for (const s of SQUAD) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `squad-btn-${s.id}`;
      btn.className = 'squad-btn ready';
      btn.setAttribute('aria-label', `${s.name}: ${s.abilityName}. ${s.shortDesc}`);
      btn.innerHTML = `
        <span class="combo-tag">COMBO!</span>
        <span class="portrait-ring">
          <svg class="portrait-svg" viewBox="0 0 64 64" aria-hidden="true">
            <circle class="ring-track" cx="32" cy="32" r="28"></circle>
            <circle class="ring-progress" id="ring-${s.id}" cx="32" cy="32" r="28"
              style="stroke:${s.color};stroke-dasharray:${RING_CIRC};stroke-dashoffset:0"></circle>
          </svg>
          <img class="portrait-img" id="portrait-squad-${s.id}" src="${getPortraitSrc(engine.meta, s.id)}" alt="${s.name}" />
          <span class="cd-badge tabular" id="cd-${s.id}" style="display:none"></span>
        </span>
        <span class="squad-name">${s.name}</span>
        <span class="squad-skill">${s.abilityName}</span>
      `;
      btn.addEventListener('click', () => {
        if (engine.fsm !== 'PLAYING') return;
        if (engine.wavePhase !== 'active') {
          if (sound) sound.uiTap();
          enqueueBanter({
            speakers: [s.id],
            name: `${s.fullName} • ${s.abilityName} (${engine.getSquadBaseCooldown(s.id)}s CD)`,
            line: `${s.shortDesc} (Tap during wave)`,
            preview: true,
          });
          return;
        }
        engine.castSquad(s.id);
      });
      row.appendChild(btn);
    }
  }

  function refreshAllPortraits() {
    const titleCast = $('title-cast');
    titleCast.innerHTML = '';
    for (const s of SQUAD) {
      const src = getPortraitSrc(engine.meta, s.id);
      const wrap = document.createElement('div');
      wrap.className = 'title-portrait-wrap';
      wrap.innerHTML = `<img class="title-portrait" src="${src}" alt="${s.fullName}" /><span class="title-portrait-name">${s.name}</span>`;
      titleCast.appendChild(wrap);

      const sqImg = $(`portrait-squad-${s.id}`);
      if (sqImg) sqImg.src = src;
    }
    renderPortraitSwapGrid();
  }

  // ---- Drawers (Build & Inspector) ----

  function closeDrawers() {
    clearSellConfirm();
    uiState.selectedPadId = null;
    uiState.previewTower = null;
    uiState.selectedTowerId = null;
    $('build-drawer').classList.remove('open');
    $('inspector-drawer').classList.remove('open');
  }

  function openBuildDrawer(padId) {
    clearSellConfirm();
    uiState.selectedTowerId = null;
    $('inspector-drawer').classList.remove('open');
    uiState.selectedPadId = padId;
    if (!uiState.previewTower) uiState.previewTower = 'kettle';
    renderBuildDrawer();
    $('build-drawer').classList.add('open');
  }

  function renderBuildDrawer() {
    const pad = engine.mapDef.pads.find((p) => p.id === uiState.selectedPadId);
    if (!pad) return;
    const grid = $('build-grid');
    grid.innerHTML = '';

    for (const type of TOWER_ORDER) {
      const def = TOWERS[type];
      const cost = engine.getTowerBuildCost(type);
      const tooFar = Boolean(def.requiresNearPath && !pad.nearPath);
      const unaff = engine.warmth < cost;
      const selected = uiState.previewTower === type;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tower-card${selected ? ' selected' : ''}${unaff ? ' unaffordable' : ''}${tooFar ? ' locked-far' : ''}`;
      btn.innerHTML = `
        <span class="tower-icon">${TOWER_ICONS[type]}</span>
        <span class="tower-name">${def.shortName}</span>
        <span class="chan-badge chan-${def.channel}">${def.channel}</span>
        <span class="tower-cost tabular">${fmtCost(cost)}</span>
      `;
      btn.addEventListener('click', () => {
        if (sound) sound.uiTap();
        if (uiState.previewTower === type && !tooFar && !unaff) {
          // Second tap confirms placement immediately
          const placed = engine.buildTower(pad.id, type);
          if (placed) closeDrawers();
        } else {
          uiState.previewTower = type;
          renderBuildDrawer();
        }
      });
      grid.appendChild(btn);
    }

    const pDef = TOWERS[uiState.previewTower];
    const pCost = engine.getTowerBuildCost(uiState.previewTower);
    const blockedFar = Boolean(pDef.requiresNearPath && !pad.nearPath);
    const canBuild = !blockedFar && engine.warmth >= pCost;
    $('build-preview-text').innerHTML = blockedFar
      ? `<strong>${pDef.name}</strong> — Needs a pad closer to the rug path.`
      : `<strong>${pDef.name}</strong> — ${pDef.tagline}`;
    const confirmBtn = $('btn-confirm-build');
    confirmBtn.disabled = !canBuild;
    confirmBtn.innerHTML = `BUILD (${fmtCost(pCost)})`;
  }

  function openInspector(towerUid) {
    clearSellConfirm();
    uiState.selectedPadId = null;
    uiState.previewTower = null;
    $('build-drawer').classList.remove('open');
    uiState.selectedTowerId = towerUid;
    renderInspector();
    $('inspector-drawer').classList.add('open');
  }

  function renderInspector() {
    const tw = engine.towers.find((t) => t.uid === uiState.selectedTowerId);
    if (!tw) {
      closeDrawers();
      return;
    }
    const def = TOWERS[tw.type];
    const eff = engine.getTowerEffectiveStats(tw);
    const oc = tw.overclock || 0;
    const branchLabel = tw.branch ? ` • ${def.branches[tw.branch].name}` : '';
    const ocLabel = oc > 0 ? ` • OC +${oc}` : '';
    $('insp-title').textContent = `${TOWER_ICONS[tw.type]} ${def.name} (L${tw.level}${branchLabel}${ocLabel})`;
    if (tw.type === 'kettle') {
      $('insp-stats').innerHTML = `
        <span>DPS ${Math.round(eff.damage)}</span>
        <span>RNG ${Math.round(eff.range)}</span>
        <span>KILLS ${tw.kills}</span>
        <span>TOT ${Math.round(tw.totalDamage)}</span>
      `;
    } else if (tw.type === 'blanket') {
      const holdHp = tw.barricade ? `${Math.round(tw.barricade.hp)}/${tw.barricade.maxHp}` : eff.barricadeHP;
      $('insp-stats').innerHTML = `
        <span>HOLD ${holdHp}</span>
        <span>DMG ${Math.round(eff.damage)}</span>
        <span>KILLS ${tw.kills}</span>
        <span>TOT ${Math.round(tw.totalDamage)}</span>
      `;
    } else {
      $('insp-stats').innerHTML = `
        <span>DMG ${Math.round(eff.damage)}</span>
        <span>RNG ${Math.round(eff.range)}</span>
        <span>KILLS ${tw.kills}</span>
        <span>TOT ${Math.round(tw.totalDamage)}</span>
      `;
    }

    const actions = $('insp-actions');
    actions.innerHTML = '';

    if (tw.level === 1) {
      const cost = engine.getUpgradeCost(tw);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inspector-btn upgrade-primary tabular';
      btn.disabled = engine.warmth < cost;
      btn.innerHTML = `<span>Upgrade to L2 (${fmtCost(cost)})</span><span class="branch-sub">${def.l2Desc}</span>`;
      btn.addEventListener('click', () => {
        clearSellConfirm();
        if (engine.upgradeTower(tw.uid)) renderInspector();
      });
      actions.appendChild(btn);
    } else if (tw.level === 2) {
      for (const bKey of ['A', 'B']) {
        const b = def.branches[bKey];
        const cost = engine.getUpgradeCost(tw, bKey);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'inspector-btn branch-card tabular';
        btn.disabled = engine.warmth < cost;
        btn.innerHTML = `<span>${bKey}: ${b.name} (${fmtCost(cost)})</span><span class="branch-sub">${b.shortDesc}</span>`;
        btn.addEventListener('click', () => {
          clearSellConfirm();
          if (engine.upgradeTower(tw.uid, bKey)) renderInspector();
        });
        actions.appendChild(btn);
      }
    } else {
      const ocCost = engine.getOverclockCost(tw);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'inspector-btn upgrade-primary overclock-btn tabular';
      btn.disabled = engine.warmth < ocCost;
      btn.innerHTML = `<span>Overclock +${oc + 1} (${fmtCost(ocCost)})</span><span class="branch-sub">${def.branches[tw.branch].name} • +15% dmg, +5% rate${tw.type === 'blanket' ? ', +25% HP' : tw.type === 'nyquil' ? ', +2% slow' : ''}</span>`;
      btn.addEventListener('click', () => {
        clearSellConfirm();
        if (engine.overclockTower(tw.uid)) renderInspector();
      });
      actions.appendChild(btn);
    }

    const tMap = { first: 'First', strong: 'Strong', bio: 'Bio', social: 'Social' };
    const targetBtn = $('btn-target-mode');
    targetBtn.classList.toggle('hidden', tw.type === 'nyquil' || tw.type === 'blanket');
    targetBtn.textContent = `Target: ${tMap[tw.targetPriority] || 'First'}`;

    const refund = engine.getSellRefund(tw);
    const sellBtn = $('btn-sell-tower');
    const isConfirming = uiState.sellConfirmTowerId === tw.uid;
    sellBtn.classList.toggle('confirming', isConfirming);
    sellBtn.innerHTML = isConfirming
      ? `Confirm Sell? (${fmtCost(refund, '+')})`
      : `Sell (${fmtCost(refund, '+')})`;
  }

  // ---- Overlays & Dialog Renderers ----

  function renderTitleMeta() {
    const m = engine.meta;
    const fastest = m.fastestClearSec ? `${Math.floor(m.fastestClearSec / 60)}m${String(m.fastestClearSec % 60).padStart(2, '0')}s` : '—';
    $('title-meta-strip').innerHTML = `
      <span class="meta-chip">Best: Wave ${m.bestWave || 0}</span>
      <span class="meta-chip">Clears: ${m.midnightClears || 0}</span>
      <span class="meta-chip">Fastest: ${fastest}</span>
      <span class="meta-chip">Badges: ${m.achievements.length}/${ACHIEVEMENTS.length}</span>
    `;
    const resumeBtn = $('btn-resume-run');
    const saved = engine.readSavedRun();
    if (saved && saved.wave >= 1 && saved.cozyHP > 0 && saved.fsm !== 'GAME_OVER') {
      const clock = getClockLabel(saved.wave);
      resumeBtn.textContent = `RESUME WAVE ${saved.wave} (${clock})`;
      resumeBtn.classList.remove('hidden');
      resumeBtn.style.display = 'inline-flex';
    } else {
      resumeBtn.classList.add('hidden');
      resumeBtn.style.display = 'none';
    }
  }

  function renderLoadout() {
    const mapWrap = $('loadout-maps');
    mapWrap.innerHTML = '';
    for (const m of MAPS) {
      const unlocked = engine.isMapUnlocked(m.id);
      const selected = uiState.loadout.mapId === m.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.disabled = !unlocked;
      btn.className = `choice-card${selected ? ' selected' : ''}`;
      btn.innerHTML = `
        <span class="choice-title"><span>${m.name}</span><span>${unlocked ? (engine.meta.mapsWon.includes(m.id) ? '👑' : '') : '🔒'}</span></span>
        <span class="choice-desc">${unlocked ? m.subtitle : m.unlockHint}</span>
      `;
      btn.addEventListener('click', () => {
        uiState.loadout.mapId = m.id;
        renderLoadout();
      });
      mapWrap.appendChild(btn);
    }

    const stWrap = $('loadout-stances');
    stWrap.innerHTML = '';
    for (const st of STANCES) {
      const selected = uiState.loadout.stanceId === st.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `choice-card${selected ? ' selected' : ''}`;
      btn.innerHTML = `
        <span class="choice-title"><span>${st.name}</span><span style="font-size:10px;color:var(--gold)">${st.owner}</span></span>
        <span class="choice-desc">${st.desc}</span>
      `;
      btn.addEventListener('click', () => {
        uiState.loadout.stanceId = st.id;
        renderLoadout();
      });
      stWrap.appendChild(btn);
    }

    const fvWrap = $('loadout-fever');
    fvWrap.innerHTML = '';
    for (const fv of FEVER_TIERS) {
      const selected = uiState.loadout.feverTier === fv.tier;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `choice-card${selected ? ' selected' : ''}`;
      btn.innerHTML = `
        <span class="choice-title"><span>${fv.label}</span></span>
        <span class="choice-desc">${fv.desc}</span>
      `;
      btn.addEventListener('click', () => {
        uiState.loadout.feverTier = fv.tier;
        renderLoadout();
      });
      fvWrap.appendChild(btn);
    }

    const mutWrap = $('loadout-mutators');
    mutWrap.innerHTML = '';
    const mutUnlocked = engine.areMutatorsUnlocked();
    for (const mu of MUTATORS) {
      const selected = uiState.loadout.mutators.includes(mu.id);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.disabled = !mutUnlocked;
      btn.className = `choice-card${selected ? ' selected' : ''}`;
      btn.innerHTML = `
        <span class="choice-title"><span>${mu.name}</span><span>${mutUnlocked ? (selected ? '✓' : '') : '🔒'}</span></span>
        <span class="choice-desc">${mutUnlocked ? mu.desc : 'Reach Wave 5 or Unlock All'}</span>
      `;
      btn.addEventListener('click', () => {
        const idx = uiState.loadout.mutators.indexOf(mu.id);
        if (idx >= 0) uiState.loadout.mutators.splice(idx, 1);
        else uiState.loadout.mutators.push(mu.id);
        renderLoadout();
      });
      mutWrap.appendChild(btn);
    }
  }

  function renderDraftDialog() {
    const dlg = $('draft-dialog');
    if (engine.fsm !== 'DRAFT') {
      if (dlg.open) dlg.close();
      return;
    }
    const list = $('draft-cards');
    list.innerHTML = '';
    $('draft-subtitle').textContent = engine.cozyHP <= 10 ? 'Sustain Protected' : `Wave ${engine.wave - 1} Clear`;
    for (const cid of engine.draftOffer) {
      const c = getCardById(cid);
      if (!c) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `draft-card rarity-${c.rarity}`;
      btn.innerHTML = `
        <span class="draft-icon">${c.icon}</span>
        <span>
          <span class="draft-meta">
            <span class="draft-title">${c.name}</span>
            <span class="rarity-tag ${c.rarity}">${c.rarity}</span>
            <span class="rarity-tag">${c.archetype}</span>
          </span>
          <span class="draft-desc">${c.desc}</span>
        </span>
      `;
      btn.addEventListener('click', () => {
        engine.pickDraftCard(c.id);
      });
      list.appendChild(btn);
    }
    const rrCost = engine.getRerollCost();
    const rrBtn = $('btn-draft-reroll');
    rrBtn.innerHTML = rrCost === 0 ? 'Reroll (Free • 1 left)' : `Reroll (${fmtCost(rrCost)})`;
    rrBtn.disabled = engine.warmth < rrCost;
    if (!dlg.open) dlg.showModal();
  }

  function renderRulesDialog() {
    const wrap = $('rules-list');
    wrap.innerHTML = '';
    if (engine.cards.length === 0) {
      wrap.innerHTML = '<p class="muted-note">No House Rules drafted yet. Clear Waves 2, 4, 6, 8, 10, and 12 to draft cards!</p>';
      return;
    }
    for (const cid of engine.cards) {
      const c = getCardById(cid);
      if (!c) continue;
      const row = document.createElement('div');
      row.className = 'rule-row';
      row.innerHTML = `<span style="font-size:20px">${c.icon}</span><div><div style="font-size:12.5px;font-weight:800">${c.name} <span class="rarity-tag ${c.rarity}">${c.rarity}</span></div><div class="draft-desc">${c.desc}</div></div>`;
      wrap.appendChild(row);
    }
  }

  function renderAchievementsDialog() {
    const wrap = $('ach-list');
    wrap.innerHTML = '';
    for (const a of ACHIEVEMENTS) {
      const ok = engine.meta.achievements.includes(a.id);
      const row = document.createElement('div');
      row.className = `ach-row${ok ? ' unlocked' : ''}`;
      row.innerHTML = `<span style="font-size:20px">${ok ? a.icon : '🔒'}</span><div><div style="font-size:12.5px;font-weight:800">${a.name}</div><div class="draft-desc">${a.desc}</div></div>`;
      wrap.appendChild(row);
    }
  }

  function renderSettingsDialog() {
    const s = engine.meta.settings;
    const setBtn = (el, on) => {
      el.textContent = on ? 'ON' : 'OFF';
      el.classList.toggle('on', on);
    };
    setBtn($('btn-set-mute'), !s.muted);
    setBtn($('btn-set-unlock'), Boolean(s.unlockAll));
    setBtn($('btn-set-motion'), Boolean(s.reducedMotion));
    renderPortraitSwapGrid();
  }

  function renderPortraitSwapGrid() {
    const wrap = $('portrait-swap-grid');
    wrap.innerHTML = '';
    for (const s of SQUAD) {
      const lbl = document.createElement('label');
      lbl.className = 'swap-label';
      lbl.innerHTML = `<img src="${getPortraitSrc(engine.meta, s.id)}" alt="${s.name}" /><span>Swap ${s.name}</span><input type="file" accept="image/*" />`;
      const input = lbl.querySelector('input');
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          engine.meta.settings.customPortraits[s.id] = String(reader.result || '');
          engine.saveMeta();
          refreshAllPortraits();
        };
        reader.readAsDataURL(file);
      });
      wrap.appendChild(lbl);
    }
  }

  function renderSummary(targetId) {
    const st = engine.stats;
    const mins = Math.floor(st.runTimeSec / 60);
    const secs = Math.floor(st.runTimeSec % 60);
    $(targetId).innerHTML = `
      <div class="summary-tile"><div class="summary-val">${engine.wave}</div><div class="summary-lbl">Wave Reached</div></div>
      <div class="summary-tile"><div class="summary-val">${st.kills}</div><div class="summary-lbl">Foes Cleared</div></div>
      <div class="summary-tile"><div class="summary-val">${st.combosTriggered}</div><div class="summary-lbl">Combos Fired</div></div>
      <div class="summary-tile"><div class="summary-val">${mins}:${String(secs).padStart(2, '0')}</div><div class="summary-lbl">Run Time</div></div>
      <div class="summary-tile"><div class="summary-val">${engine.cards.length}</div><div class="summary-lbl">House Rules</div></div>
      <div class="summary-tile"><div class="summary-val">${engine.cozyHP}/${engine.maxCozyHP}</div><div class="summary-lbl">Cozy HP</div></div>
    `;
  }

  // ---- Central UI Sync ----

  function syncAllUI() {
    $('overlay-title').classList.toggle('hidden', engine.fsm !== 'TITLE');
    $('overlay-loadout').classList.toggle('hidden', engine.fsm !== 'LOADOUT');
    $('overlay-victory').classList.toggle('hidden', engine.fsm !== 'VICTORY_MIDNIGHT');
    $('overlay-gameover').classList.toggle('hidden', engine.fsm !== 'GAME_OVER');

    if (engine.fsm === 'TITLE') renderTitleMeta();
    if (engine.fsm === 'LOADOUT') renderLoadout();
    if (engine.fsm === 'VICTORY_MIDNIGHT') renderSummary('victory-stats');
    if (engine.fsm === 'GAME_OVER') renderSummary('gameover-stats');

    renderDraftDialog();
    syncHudAndSquad();

    if (uiState.selectedPadId && $('build-drawer').classList.contains('open')) {
      renderBuildDrawer();
    }
    if (uiState.selectedTowerId && $('inspector-drawer').classList.contains('open')) {
      renderInspector();
    }
  }

  function syncHudAndSquad() {
    $('hud-hp').textContent = `${engine.cozyHP}/${engine.maxCozyHP}`;
    const shWrap = $('hud-shields');
    if (shWrap.childElementCount !== engine.couchShields) {
      shWrap.innerHTML = '';
      for (let i = 0; i < engine.couchShields; i++) {
        const pip = document.createElement('span');
        pip.className = 'shield-pip';
        shWrap.appendChild(pip);
      }
    }
    $('hud-warmth').textContent = `${Math.round(engine.warmth)}`;
    $('hud-clock').textContent = engine.getDisplayClock();
    $('hud-wave').textContent = engine.wave <= 15 ? `WAVE ${engine.wave}/15` : `AFTERPARTY #${engine.wave - 15}`;

    const totalSpawns = engine.spawnQueue.length;
    const progress =
      engine.wavePhase === 'prep'
        ? 0
        : totalSpawns > 0
          ? Math.min(100, Math.round(((engine.spawnIndex - Math.min(engine.spawnIndex, engine.enemies.length * 0.6)) / totalSpawns) * 100))
          : 100;
    $('hud-wave-fill').style.width = `${progress}%`;

    // Telegraphed Wave Twist preview pill (active wave or next wave 1 wave early)
    const activeTwistId = engine.getActiveTwistId(engine.wave);
    const nextTwistId = engine.getActiveTwistId(engine.wave + 1);
    const twistPill = $('hud-twist-pill');
    if (activeTwistId) {
      const tw = TWISTS[activeTwistId];
      twistPill.textContent = `${tw.icon} ${tw.name}`;
      twistPill.classList.remove('hidden');
      twistPill.classList.add('active-twist');
    } else if (nextTwistId) {
      const tw = TWISTS[nextTwistId];
      twistPill.textContent = `Next: ${tw.icon} ${tw.name}`;
      twistPill.classList.remove('hidden', 'active-twist');
    } else {
      twistPill.classList.add('hidden');
    }

    $('btn-speed').textContent = `${engine.gameSpeed}x`;
    $('btn-speed').classList.toggle('active', engine.gameSpeed === 2);
    const muteBtn = $('btn-mute');
    const wantMuted = sound.muted ? '1' : '0';
    if (muteBtn.dataset.muted !== wantMuted) {
      muteBtn.dataset.muted = wantMuted;
      muteBtn.innerHTML = sound.muted ? SVG_MUTED : SVG_SOUND;
    }
    muteBtn.classList.toggle('muted-off', sound.muted);

    // Boss HP Bar
    const boss = engine.enemies.find((e) => e.isBoss);
    const bossWrap = $('boss-bar-wrap');
    const playfieldWrap = bossWrap.parentElement;
    if (playfieldWrap) playfieldWrap.classList.toggle('has-boss', Boolean(boss));
    if (boss) {
      bossWrap.classList.remove('hidden');
      const label = boss.type === 'boss_poll' ? 'GROUP CHAT POLL' : boss.type === 'boss_recovery' ? 'FALSE RECOVERY' : 'MIDNIGHT FOMO SPIKE';
      $('boss-name').textContent = boss.phase === 3 && boss.countdownTimer > 0 ? `${label} (${boss.countdownTimer.toFixed(1)}s!)` : label;
      $('boss-hp-text').textContent = `${Math.max(0, Math.round(boss.hp))} / ${boss.maxHp}`;
      $('boss-hp-fill').style.width = `${Math.max(0, (boss.hp / boss.maxHp) * 100)}%`;
      $('boss-shield-fill').style.width = boss.maxShield > 0 ? `${Math.max(0, (boss.shield / boss.maxHp) * 100)}%` : '0%';
    } else {
      bossWrap.classList.add('hidden');
    }

    // Next-Wave Intel Pill (shown during prep)
    const intelPill = $('wave-intel-pill');
    const showIntel = engine.fsm === 'PLAYING' && engine.wavePhase === 'prep' && !boss;
    if (playfieldWrap) playfieldWrap.classList.toggle('has-intel', showIntel);
    if (showIntel) {
      const intelKey = `${engine.wave}|${engine.getActiveTwistId(engine.wave) || ''}|${engine.mutators.join(',')}`;
      if (uiState.lastIntelKey !== intelKey) {
        uiState.lastIntelKey = intelKey;
        const intel = engine.getWaveIntel(engine.wave);
        const chips = [];
        if (intel.hasBoss) chips.push(`<span class="intel-chip intel-boss">BOSS</span>`);
        if (intel.bio > 0) chips.push(`<span class="intel-chip intel-bio">Bio ${intel.bio}</span>`);
        if (intel.social > 0) chips.push(`<span class="intel-chip intel-social">Soc ${intel.social}</span>`);
        if (intel.hybrid > 0) chips.push(`<span class="intel-chip intel-hybrid">Hyb ${intel.hybrid}</span>`);
        if (intel.air > 0) chips.push(`<span class="intel-chip intel-air">Air ${intel.air}</span>`);
        if (intel.hasShields) chips.push(`<span class="intel-chip intel-shield">Shield</span>`);
        intelPill.innerHTML = `<span>W${intel.wave}:</span>${chips.join('')}`;
      }
      intelPill.classList.remove('hidden');
    } else {
      intelPill.classList.add('hidden');
    }

    // Squad buttons & radial SVG rings
    const isStandby = engine.wavePhase !== 'active';
    for (const s of SQUAD) {
      const btn = $(`squad-btn-${s.id}`);
      if (!btn) continue;
      btn.classList.toggle('standby', isStandby);
      const cd = engine.squadCooldowns[s.id] || 0;
      const baseCd = engine.getSquadBaseCooldown(s.id);
      const frac = Math.min(1, cd / baseCd);
      const ring = $(`ring-${s.id}`);
      if (ring) ring.style.strokeDashoffset = (RING_CIRC * frac).toFixed(1);
      const badge = $(`cd-${s.id}`);
      if (cd > 0.05) {
        badge.style.display = 'inline-block';
        badge.textContent = `${Math.ceil(cd)}s`;
        btn.classList.remove('ready');
        btn.classList.add('on-cooldown');
      } else {
        badge.style.display = 'none';
        btn.classList.add('ready');
        btn.classList.remove('on-cooldown');
      }
      if (s.id === 'daneen') {
        btn.classList.toggle('combo-pulse', engine.hasanChaosWindow > 0 && cd <= 0 && !isStandby);
      }
    }

    // Utility strip buttons
    const callBtn = $('btn-call-wave');
    const canCall =
      engine.fsm === 'PLAYING' &&
      (engine.wavePhase === 'prep' || engine.wavePhase === 'clearing');
    callBtn.disabled = !canCall;
    if (engine.wavePhase === 'prep') {
      callBtn.textContent = `CALL WAVE ${engine.wave}`;
    } else if (engine.wavePhase === 'clearing') {
      callBtn.textContent = `NEXT WAVE ${engine.wave + 1}`;
    } else {
      const remaining = Math.max(0, engine.spawnQueue.length - engine.spawnIndex) + engine.enemies.length;
      callBtn.textContent = `${remaining} FOE${remaining === 1 ? '' : 'S'} LEFT`;
    }
    $('btn-rules').textContent = `RULES (${engine.cards.length})`;
  }

  // ---- Canvas Pointer Handling ----

  canvas.addEventListener('pointerdown', (e) => {
    if (engine.fsm !== 'PLAYING') return;
    const pt = renderer.clientToLogical(e.clientX, e.clientY);

    // Check existing tower hit first (26px forgiving touch hitbox)
    const hitTower = engine.towers.find((t) => dist2D(pt.x, pt.y, t.x, t.y) <= 24);
    if (hitTower) {
      if (sound) sound.uiTap();
      openInspector(hitTower.uid);
      return;
    }

    // Check empty pad hit (26px forgiving touch hitbox)
    const hitPad = engine.mapDef.pads.find(
      (p) => !engine.blockedPadIds.includes(p.id) && dist2D(pt.x, pt.y, p.x, p.y) <= 26
    );
    if (hitPad) {
      if (sound) sound.uiTap();
      openBuildDrawer(hitPad.id);
      return;
    }

    closeDrawers();
  });

  // ---- Wire Controls ----

  $('btn-close-build').addEventListener('click', closeDrawers);
  $('btn-close-insp').addEventListener('click', closeDrawers);
  $('btn-confirm-build').addEventListener('click', () => {
    if (!uiState.selectedPadId || !uiState.previewTower) return;
    const tw = engine.buildTower(uiState.selectedPadId, uiState.previewTower);
    if (tw) closeDrawers();
  });
  $('btn-target-mode').addEventListener('click', () => {
    if (uiState.selectedTowerId) {
      engine.cycleTargetPriority(uiState.selectedTowerId);
      renderInspector();
    }
  });
  $('btn-sell-tower').addEventListener('click', () => {
    const uid = uiState.selectedTowerId;
    if (!uid) return;
    if (uiState.sellConfirmTowerId === uid) {
      engine.sellTower(uid);
      closeDrawers();
      return;
    }
    clearSellConfirm();
    uiState.sellConfirmTowerId = uid;
    uiState.sellConfirmTimer = setTimeout(() => {
      if (uiState.sellConfirmTowerId === uid) {
        clearSellConfirm();
        if (uiState.selectedTowerId === uid && $('inspector-drawer').classList.contains('open')) {
          renderInspector();
        }
      }
    }, 3000);
    if (sound) sound.uiTap();
    renderInspector();
  });

  $('btn-call-wave').addEventListener('click', () => {
    closeDrawers();
    engine.callNextWave();
  });
  $('btn-rules').addEventListener('click', () => {
    renderRulesDialog();
    $('rules-dialog').showModal();
  });
  $('hud-twist-pill').addEventListener('click', () => {
    const active = engine.getActiveTwistId(engine.wave);
    const next = engine.getActiveTwistId(engine.wave + 1);
    const id = active || next;
    if (!id) return;
    const tw = TWISTS[id];
    $('twist-title').textContent = `${tw.icon} ${tw.name}`;
    $('twist-body').textContent = `${active ? 'Active this wave: ' : 'Coming next wave: '}${tw.shortDesc}.`;
    $('twist-dialog').showModal();
  });

  $('btn-speed').addEventListener('click', () => {
    engine.gameSpeed = engine.gameSpeed === 1 ? 2 : 1;
    if (sound) sound.uiTap();
    syncHudAndSquad();
  });
  $('btn-mute').addEventListener('click', () => {
    const nextMuted = !sound.muted;
    sound.setMuted(nextMuted);
    engine.meta.settings.muted = nextMuted;
    engine.saveMeta();
    syncHudAndSquad();
  });

  function openPauseDialog() {
    if (engine.fsm !== 'PLAYING' && engine.fsm !== 'PAUSED') return;
    engine.fsm = 'PAUSED';
    engine.saveRun();
    $('pause-info').textContent = `${engine.mapDef.name} • Wave ${engine.wave} (${engine.getDisplayClock()}) • Cozy HP ${engine.cozyHP}/${engine.maxCozyHP} • Auto-saved`;
    const dlg = $('pause-dialog');
    if (!dlg.open) dlg.showModal();
  }
  $('btn-pause').addEventListener('click', openPauseDialog);
  $('pause-dialog').addEventListener('close', () => {
    if (engine.fsm === 'PAUSED' && !$('settings-dialog').open && !$('achievements-dialog').open) {
      engine.fsm = 'PLAYING';
      syncAllUI();
    }
  });
  $('btn-pause-resume').addEventListener('click', () => $('pause-dialog').close());
  $('btn-pause-settings').addEventListener('click', () => {
    renderSettingsDialog();
    $('settings-dialog').showModal();
  });
  $('btn-pause-ach').addEventListener('click', () => {
    renderAchievementsDialog();
    $('achievements-dialog').showModal();
  });
  $('btn-pause-restart').addEventListener('click', () => {
    $('pause-dialog').close();
    closeDrawers();
    engine.startNewRun(engine.mapId, engine.stanceId, engine.feverTier, engine.mutators);
  });
  $('btn-pause-quit').addEventListener('click', () => {
    engine.saveRun();
    $('pause-dialog').close();
    closeDrawers();
    engine.fsm = 'TITLE';
    syncAllUI();
  });

  // Title & Loadout
  $('btn-resume-run').addEventListener('click', () => {
    closeDrawers();
    engine.resumeSavedRun();
  });
  $('btn-new-run').addEventListener('click', () => {
    engine.fsm = 'LOADOUT';
    syncAllUI();
  });
  $('btn-loadout-back').addEventListener('click', () => {
    engine.fsm = 'TITLE';
    syncAllUI();
  });
  $('btn-start-run').addEventListener('click', () => {
    closeDrawers();
    engine.startNewRun(
      uiState.loadout.mapId,
      uiState.loadout.stanceId,
      uiState.loadout.feverTier,
      uiState.loadout.mutators
    );
  });
  $('btn-open-ach').addEventListener('click', () => {
    renderAchievementsDialog();
    $('achievements-dialog').showModal();
  });
  $('btn-open-settings-title').addEventListener('click', () => {
    renderSettingsDialog();
    $('settings-dialog').showModal();
  });

  // Settings Toggles
  $('btn-set-mute').addEventListener('click', () => {
    const nextMuted = !sound.muted;
    sound.setMuted(nextMuted);
    engine.meta.settings.muted = nextMuted;
    engine.saveMeta();
    renderSettingsDialog();
    syncHudAndSquad();
  });
  $('btn-set-unlock').addEventListener('click', () => {
    engine.meta.settings.unlockAll = !engine.meta.settings.unlockAll;
    engine.saveMeta();
    renderSettingsDialog();
    if (engine.fsm === 'LOADOUT') renderLoadout();
  });
  $('btn-set-motion').addEventListener('click', () => {
    engine.meta.settings.reducedMotion = !engine.meta.settings.reducedMotion;
    engine.reducedMotion = engine.meta.settings.reducedMotion;
    engine.saveMeta();
    renderSettingsDialog();
  });

  // Draft reroll
  $('btn-draft-reroll').addEventListener('click', () => {
    engine.rerollDraft();
  });

  // Victory / Game Over
  $('btn-enter-endless').addEventListener('click', () => {
    engine.enterEndlessAfterparty();
  });
  $('btn-victory-title').addEventListener('click', () => {
    engine.fsm = 'TITLE';
    syncAllUI();
  });
  $('btn-retry-run').addEventListener('click', () => {
    closeDrawers();
    engine.startNewRun(engine.mapId, engine.stanceId, engine.feverTier, engine.mutators);
  });
  $('btn-gameover-title').addEventListener('click', () => {
    engine.fsm = 'TITLE';
    syncAllUI();
  });

  // Auto-pause & auto-save on visibility change / backgrounding
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && (engine.fsm === 'PLAYING' || engine.fsm === 'DRAFT')) {
      engine.saveRun();
      if (engine.fsm === 'PLAYING') {
        engine.fsm = 'PAUSED';
        const dlg = $('pause-dialog');
        if (!dlg.open) {
          $('pause-info').textContent = `${engine.mapDef.name} • Wave ${engine.wave} (${engine.getDisplayClock()}) • Auto-saved`;
          dlg.showModal();
        }
      }
    }
  });
  window.addEventListener('pagehide', () => {
    if (engine.fsm === 'PLAYING' || engine.fsm === 'PAUSED' || engine.fsm === 'DRAFT') {
      engine.saveRun();
    }
  });
  window.addEventListener('resize', () => renderer.resize());

  // Main Animation Loop
  let uiTickAccum = 0;
  function frame(now) {
    if (!uiState.lastFrame) uiState.lastFrame = now;
    const rawDt = Math.min((now - uiState.lastFrame) / 1000, 0.05);
    uiState.lastFrame = now;

    engine.step(rawDt);
    renderer.render(engine, uiState);

    uiTickAccum += rawDt;
    if (uiTickAccum >= 0.1) {
      uiTickAccum = 0;
      syncHudAndSquad();
    }
    uiState.rafId = requestAnimationFrame(frame);
  }

  // Init
  renderSquadButtons();
  refreshAllPortraits();
  syncAllUI();
  renderer.render(engine, uiState);
  uiState.rafId = requestAnimationFrame(frame);

  // Clean read-only/QA inspection handle
  window.__OM_GAME__ = {
    engine,
    renderer,
    uiState,
    openBuildDrawer,
    openInspector,
    closeDrawers,
    syncAllUI,
    getMapById,
  };
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootGame, { once: true });
  } else {
    bootGame();
  }
}
