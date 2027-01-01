// Direction A — Warm Architectural Diorama Renderer
// Retina DPR Canvas + Offscreen Static Room Cache + Layered Vector Sprites

import { LOGICAL_WIDTH, LOGICAL_HEIGHT, TOWERS, ENEMIES, buildPathLut, samplePath } from './config.js';

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.width = 0;
    this.height = 0;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.cacheCanvas = null;
    this.cachedMapId = null;
    this.cachedKey = '';
    this.pathLuts = {};
    this.stringLightPoints = [];
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (w !== this.width || h !== this.height || dpr !== this.dpr) {
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
      const sx = w / LOGICAL_WIDTH;
      const sy = h / LOGICAL_HEIGHT;
      this.scale = Math.min(sx, sy);
      this.offsetX = (w - LOGICAL_WIDTH * this.scale) * 0.5;
      this.offsetY = (h - LOGICAL_HEIGHT * this.scale) * 0.5;
      this.cachedKey = '';
    }
  }

  clientToLogical(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const lx = (clientX - rect.left - this.offsetX) / this.scale;
    const ly = (clientY - rect.top - this.offsetY) / this.scale;
    return { x: lx, y: ly };
  }

  ensureCache(mapDef) {
    const key = `${mapDef.id}|${this.dpr.toFixed(2)}|${Math.round(this.scale * 100)}`;
    if (this.cacheCanvas && this.cachedKey === key) return;
    this.cachedMapId = mapDef.id;
    this.cachedKey = key;

    // Cache path LUTs for crisp preview arrows
    this.pathLuts = {};
    for (const p of mapDef.paths) {
      this.pathLuts[p.id] = buildPathLut(p.points);
    }

    // Precompute string light bulb locations along wall wires
    this.stringLightPoints = [];
    for (const s of mapDef.architecture.stringLights || []) {
      const n = s.count || 8;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = s.x1 + (s.x2 - s.x1) * t;
        const y = s.y1 + (s.y2 - s.y1) * t + Math.sin(t * Math.PI) * (s.droop || 8);
        this.stringLightPoints.push({ x, y, phase: i * 0.9 + s.x1 * 0.05 });
      }
    }

    const cacheScale = Math.max(1.5, Math.min(3, this.dpr * this.scale));
    const off = document.createElement('canvas');
    off.width = Math.round(LOGICAL_WIDTH * cacheScale);
    off.height = Math.round(LOGICAL_HEIGHT * cacheScale);
    const ctx = off.getContext('2d');
    ctx.scale(cacheScale, cacheScale);

    this.drawStaticDiorama(ctx, mapDef);
    this.cacheCanvas = off;
  }

  drawStaticDiorama(ctx, mapDef) {
    const arch = mapDef.architecture;
    const L = arch.wallLeft;
    const R = arch.wallRight;
    const T = arch.wallTop;
    const B = arch.wallBottom;
    const floorW = R - L;
    const floorH = B - T;

    // Outer deep slate gutter around architectural plan
    const bgGrad = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    bgGrad.addColorStop(0, '#1B2535');
    bgGrad.addColorStop(1, '#141B27');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    // Subtle soft ambient drop shadow outside room footprint
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = '#3B281B';
    ctx.fillRect(L - 10, T - 10, floorW + 20, floorH + 20);
    ctx.restore();

    // 1. Hardwood floor planks with vertical seam grain & warm tone variation
    ctx.save();
    ctx.beginPath();
    ctx.rect(L, T, floorW, floorH);
    ctx.clip();

    const basePalette =
      arch.floorTone === 'warm_walnut'
        ? ['#B4865B', '#AB7E54', '#BA8E63', '#A6784E']
        : ['#C89B6E', '#BF9163', '#CFA478', '#B8895C'];
    const plankW = 18;
    for (let px = L, col = 0; px < R; px += plankW, col++) {
      let py = T - ((col * 37) % 68);
      let row = 0;
      while (py < B) {
        const ph = 72 + ((col * 17 + row * 29) % 34);
        const shade = basePalette[(col * 3 + row * 5) % basePalette.length];
        ctx.fillStyle = shade;
        ctx.fillRect(px, py, plankW, ph);

        // Soft highlight edge & wood grain strokes
        ctx.fillStyle = 'rgba(255, 232, 198, 0.14)';
        ctx.fillRect(px + 1, py, 2, ph);
        ctx.strokeStyle = 'rgba(90, 62, 43, 0.24)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(px + 0.4, py + 0.4, plankW - 0.8, ph - 0.8);

        // Subtle curved wood grain line
        ctx.strokeStyle = 'rgba(90, 62, 43, 0.09)';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        const gx = px + 6 + ((col + row) % 6);
        ctx.moveTo(gx, py + 6);
        ctx.bezierCurveTo(gx + 3, py + ph * 0.35, gx - 2, py + ph * 0.65, gx + 1, py + ph - 6);
        ctx.stroke();

        py += ph;
        row++;
      }
    }

    // Cozy warm room center glow
    const warmPool = ctx.createRadialGradient(180, 265, 25, 180, 265, 240);
    warmPool.addColorStop(0, 'rgba(255, 230, 170, 0.18)');
    warmPool.addColorStop(1, 'rgba(38, 24, 14, 0.22)');
    ctx.fillStyle = warmPool;
    ctx.fillRect(L, T, floorW, floorH);

    // 2. Knitted cream area rug under couch fortress
    const gx = mapDef.goal.x;
    const gy = mapDef.goal.y;
    const rugX = gx - 96;
    const rugY = gy - 54;
    const rugW = 192;
    const rugH = 74;
    this.drawAreaRug(ctx, rugX, rugY, rugW, rugH);

    // 3. Soft directional cast shadow inside perimeter walls
    const shTop = ctx.createLinearGradient(0, T, 0, T + 22);
    shTop.addColorStop(0, 'rgba(32, 20, 12, 0.26)');
    shTop.addColorStop(1, 'rgba(32, 20, 12, 0)');
    ctx.fillStyle = shTop;
    ctx.fillRect(L, T, floorW, 22);
    const shLeft = ctx.createLinearGradient(L, 0, L + 18, 0);
    shLeft.addColorStop(0, 'rgba(32, 20, 12, 0.22)');
    shLeft.addColorStop(1, 'rgba(32, 20, 12, 0)');
    ctx.fillStyle = shLeft;
    ctx.fillRect(L, T, 18, floorH);

    // 4. Knitted cream runner rug path(s)
    for (const p of mapDef.paths) {
      this.drawKnittedRugPath(ctx, p.points, p.rugWidth || 36);
    }

    // 5. Optional subtle dashed diagonal air lanes for Confetti Drones
    for (const ap of mapDef.airPaths || []) {
      ctx.save();
      ctx.strokeStyle = 'rgba(129, 212, 250, 0.26)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ap.points.forEach((pt, idx) => (idx === 0 ? ctx.moveTo(pt[0], pt[1]) : ctx.lineTo(pt[0], pt[1])));
      ctx.stroke();
      ctx.restore();
    }

    // 6. Central kitchen island (Map 3)
    if (arch.island) {
      this.drawKitchenIsland(ctx, arch.island);
    }

    // 7. Interior architectural props
    for (const prop of arch.props || []) {
      this.drawProp(ctx, prop);
    }

    // 8. Interior partition walls with cast shadows
    for (const part of arch.partitions || []) {
      ctx.save();
      ctx.fillStyle = 'rgba(32, 20, 12, 0.24)';
      ctx.fillRect(part.x + 4, part.y + 6, part.w, part.h);
      ctx.fillStyle = '#F3E7D3';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 2;
      ctx.fillRect(part.x, part.y, part.w, part.h);
      ctx.strokeRect(part.x, part.y, part.w, part.h);
      // Warm inner bevel strip
      ctx.fillStyle = '#DFCEB4';
      ctx.fillRect(part.x + 2, part.y + part.h - 4, part.w - 4, 2.5);
      ctx.restore();
    }

    ctx.restore(); // end floor clip

    // 9. Exterior cream architectural walls & trim
    this.drawOuterWalls(ctx, arch);

    // 10. Doorway thresholds & frosty windows
    for (const d of arch.doorways || []) {
      if (d.side === 'top') {
        ctx.fillStyle = d.frosty ? '#BFE6F7' : '#C89B6E';
        ctx.fillRect(d.x - d.w * 0.5, T - 10, d.w, 14);
        ctx.strokeStyle = '#5A3E2B';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(d.x - d.w * 0.5, T - 10);
        ctx.lineTo(d.x - d.w * 0.5, T + 4);
        ctx.moveTo(d.x + d.w * 0.5, T - 10);
        ctx.lineTo(d.x + d.w * 0.5, T + 4);
        ctx.stroke();
        if (d.frosty) {
          ctx.fillStyle = 'rgba(129, 212, 250, 0.35)';
          ctx.fillRect(d.x - d.w * 0.5 + 2, T - 8, d.w - 4, 18);
        }
      }
    }

    for (const win of arch.windows || []) {
      ctx.save();
      const wx = win.side === 'left' ? L - 10 : R - 2;
      ctx.fillStyle = win.frosty ? '#9EDBFA' : '#C5E7F5';
      ctx.fillRect(wx, win.y, 12, win.h);
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(wx, win.y, 12, win.h);
      // Warm moonlit frame mullions
      ctx.beginPath();
      ctx.moveTo(wx, win.y + win.h * 0.5);
      ctx.lineTo(wx + 12, win.y + win.h * 0.5);
      ctx.stroke();
      // Subtle floor window spill
      const spillGrad =
        win.side === 'left'
          ? ctx.createLinearGradient(L, 0, L + 26, 0)
          : ctx.createLinearGradient(R, 0, R - 26, 0);
      spillGrad.addColorStop(0, win.frosty ? 'rgba(140, 215, 255, 0.25)' : 'rgba(255, 240, 200, 0.22)');
      spillGrad.addColorStop(1, 'rgba(255, 240, 200, 0)');
      ctx.fillStyle = spillGrad;
      ctx.fillRect(win.side === 'left' ? L : R - 26, win.y, 26, win.h);
      ctx.restore();
    }

    // 11. NYE String light wires (dynamic bulbs pulse in 60fps pass)
    ctx.save();
    ctx.strokeStyle = 'rgba(90, 62, 43, 0.65)';
    ctx.lineWidth = 1.1;
    for (const s of arch.stringLights || []) {
      ctx.beginPath();
      const n = 16;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = s.x1 + (s.x2 - s.x1) * t;
        const y = s.y1 + (s.y2 - s.y1) * t + Math.sin(t * Math.PI) * (s.droop || 8);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // 12. Base couch/bed-fort/sectional fortress
    this.drawGoalFortress(ctx, mapDef.goal);
  }

  drawOuterWalls(ctx, arch) {
    const L = arch.wallLeft;
    const R = arch.wallRight;
    const T = arch.wallTop;
    const B = arch.wallBottom;
    const thick = 10;

    ctx.save();
    ctx.fillStyle = '#F3E7D3';
    ctx.strokeStyle = '#5A3E2B';
    ctx.lineWidth = 2.2;

    // Top, bottom, left, right strips
    ctx.fillRect(L - thick, T - thick, R - L + thick * 2, thick);
    ctx.fillRect(L - thick, B, R - L + thick * 2, thick);
    ctx.fillRect(L - thick, T, thick, B - T);
    ctx.fillRect(R, T, thick, B - T);

    // Outer & inner crisp walnut outlines
    ctx.strokeRect(L - thick, T - thick, R - L + thick * 2, B - T + thick * 2);
    ctx.lineWidth = 1.8;
    ctx.strokeRect(L, T, R - L, B - T);

    // Warm baseboard highlight
    ctx.fillStyle = '#E5D5BA';
    ctx.fillRect(L - thick + 2, T - thick + 2, R - L + thick * 2 - 4, 3);
    ctx.restore();
  }

  drawAreaRug(ctx, x, y, w, h) {
    ctx.save();
    ctx.fillStyle = 'rgba(32, 20, 12, 0.16)';
    ctx.fillRect(x + 2, y + 3, w, h);

    ctx.fillStyle = '#EFE3CF';
    ctx.strokeStyle = '#B89D80';
    ctx.lineWidth = 1.2;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);

    // Subtle geometric knit stripes & border
    ctx.strokeStyle = '#C9AE90';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 5, y + 5, w - 10, h - 10);
    ctx.strokeStyle = 'rgba(148, 114, 82, 0.24)';
    ctx.setLineDash([4, 4]);
    for (let ry = y + 14; ry < y + h - 8; ry += 10) {
      ctx.beginPath();
      ctx.moveTo(x + 10, ry);
      ctx.lineTo(x + w - 10, ry);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Left/right tassels
    ctx.strokeStyle = '#E5D5BB';
    ctx.lineWidth = 1.2;
    for (let ty = y + 4; ty < y + h - 2; ty += 5) {
      ctx.beginPath();
      ctx.moveTo(x, ty);
      ctx.lineTo(x - 5, ty);
      ctx.moveTo(x + w, ty);
      ctx.lineTo(x + w + 5, ty);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawKnittedRugPath(ctx, points, width) {
    const trace = () => {
      ctx.beginPath();
      for (let i = 0; i < points.length; i++) {
        if (i === 0) ctx.moveTo(points[i][0], points[i][1]);
        else ctx.lineTo(points[i][0], points[i][1]);
      }
    };

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Cast shadow beneath runner
    ctx.save();
    ctx.translate(1.5, 3);
    trace();
    ctx.strokeStyle = 'rgba(38, 22, 10, 0.24)';
    ctx.lineWidth = width + 5;
    ctx.stroke();
    ctx.restore();

    // Terracotta-walnut outer hem
    trace();
    ctx.strokeStyle = '#9C7A5B';
    ctx.lineWidth = width + 3.5;
    ctx.stroke();

    // Main cream knitted runner
    trace();
    ctx.strokeStyle = '#F5EDE0';
    ctx.lineWidth = width;
    ctx.stroke();

    // Subtle soft bright inner core
    trace();
    ctx.strokeStyle = '#FAF5EC';
    ctx.lineWidth = width - 8;
    ctx.stroke();

    // Delicate woven center cross-stitch
    trace();
    ctx.strokeStyle = 'rgba(156, 118, 86, 0.15)';
    ctx.lineWidth = width - 10;
    ctx.setLineDash([2, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Knitted stitch borders
    trace();
    ctx.strokeStyle = 'rgba(168, 126, 88, 0.32)';
    ctx.lineWidth = width - 5;
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Tiny subtle centerline chevron dots
    trace();
    ctx.strokeStyle = 'rgba(182, 146, 112, 0.32)';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 12]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.restore();
  }

  drawKitchenIsland(ctx, isl) {
    ctx.save();
    ctx.fillStyle = 'rgba(32, 20, 12, 0.26)';
    this.roundRect(ctx, isl.x + 5, isl.y + 7, isl.w, isl.h, 12);
    ctx.fill();

    // Walnut cabinet base
    ctx.fillStyle = '#73533C';
    ctx.strokeStyle = '#4A3323';
    ctx.lineWidth = 2;
    this.roundRect(ctx, isl.x, isl.y, isl.w, isl.h, 11);
    ctx.fill();
    ctx.stroke();

    // Soft cream speckled granite countertop
    const grad = ctx.createLinearGradient(isl.x, isl.y, isl.x + isl.w, isl.y + isl.h);
    grad.addColorStop(0, '#E9E2D7');
    grad.addColorStop(1, '#CFC7BA');
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#5A3E2B';
    ctx.lineWidth = 1.6;
    this.roundRect(ctx, isl.x + 3, isl.y + 3, isl.w - 6, isl.h - 6, 9);
    ctx.fill();
    ctx.stroke();

    // Subtle granite flecks
    ctx.fillStyle = 'rgba(90, 72, 58, 0.16)';
    for (let i = 0; i < 18; i++) {
      const fx = isl.x + 12 + ((i * 29) % (isl.w - 24));
      const fy = isl.y + 12 + ((i * 43) % (isl.h - 24));
      ctx.beginPath();
      ctx.arc(fx, fy, 1.3 + (i % 2) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawProp(ctx, p) {
    ctx.save();
    if (p.type === 'console') {
      ctx.fillStyle = 'rgba(32, 20, 12, 0.22)';
      ctx.fillRect(p.x + 2, p.y + 4, p.w, p.h);
      ctx.fillStyle = '#A87C53';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.5;
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeRect(p.x, p.y, p.w, p.h);
      // Decorative books & frame
      ctx.fillStyle = '#54738E';
      ctx.fillRect(p.x + 10, p.y + 5, 11, 13);
      ctx.fillStyle = '#8FA382';
      ctx.fillRect(p.x + 22, p.y + 6, 9, 11);
      ctx.fillStyle = '#F3E7D3';
      ctx.fillRect(p.x + p.w - 22, p.y + 4, 14, 13);
      ctx.strokeRect(p.x + p.w - 22, p.y + 4, 14, 13);
    } else if (p.type === 'plant') {
      ctx.fillStyle = 'rgba(32, 20, 12, 0.22)';
      ctx.beginPath();
      ctx.arc(p.x + 2, p.y + 4, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#9E6B47';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 0.62, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Monstera-style leafy fronds
      const leaves = 6;
      for (let i = 0; i < leaves; i++) {
        const a = (i / leaves) * Math.PI * 2 + 0.3;
        ctx.save();
        ctx.translate(p.x + Math.cos(a) * p.r * 0.36, p.y + Math.sin(a) * p.r * 0.36);
        ctx.rotate(a);
        ctx.fillStyle = i % 2 === 0 ? '#5C8D5B' : '#73A66F';
        ctx.strokeStyle = '#334E34';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.ellipse(3, 0, p.r * 0.52, p.r * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }
    } else if (p.type === 'lamp') {
      // Soft floor glow
      const g = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, p.r * 3.1);
      g.addColorStop(0, 'rgba(255, 224, 130, 0.45)');
      g.addColorStop(1, 'rgba(255, 224, 130, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 3.1, 0, Math.PI * 2);
      ctx.fill();
      // Shade
      ctx.fillStyle = '#F7DFAB';
      ctx.strokeStyle = '#8C683E';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFEFA8';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 0.45, 0, Math.PI * 2);
      ctx.fill();
    } else if (p.type === 'stool' || p.type === 'sideTableRound') {
      ctx.fillStyle = 'rgba(32, 20, 12, 0.2)';
      ctx.beginPath();
      ctx.arc(p.x + 2, p.y + 3, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = p.type === 'stool' ? '#BC9066' : '#A97B50';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (p.type === 'sideTableRound') {
        ctx.fillStyle = 'rgba(244, 201, 93, 0.35)';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r * 0.48, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (p.type === 'sideTable') {
      ctx.fillStyle = 'rgba(32, 20, 12, 0.2)';
      ctx.fillRect(p.x + 2, p.y + 3, p.w, p.h);
      ctx.fillStyle = '#B38558';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.4;
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeRect(p.x, p.y, p.w, p.h);
    } else if (p.type === 'armchair') {
      ctx.fillStyle = 'rgba(32, 20, 12, 0.24)';
      this.roundRect(ctx, p.x - p.w * 0.5 + 2, p.y - p.h * 0.5 + 3, p.w, p.h, 6);
      ctx.fill();
      ctx.fillStyle = '#D6C5AF';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.5;
      this.roundRect(ctx, p.x - p.w * 0.5, p.y - p.h * 0.5, p.w, p.h, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#C5B096';
      this.roundRect(ctx, p.x - p.w * 0.36, p.y - p.h * 0.16, p.w * 0.72, p.h * 0.54, 4);
      ctx.fill();
      ctx.stroke();
    } else if (p.type === 'mat') {
      ctx.fillStyle = '#E0CDB2';
      ctx.strokeStyle = '#9D7F5F';
      ctx.lineWidth = 1.2;
      ctx.fillRect(p.x, p.y, p.w, p.h);
      ctx.strokeRect(p.x, p.y, p.w, p.h);
      ctx.strokeStyle = 'rgba(145, 112, 82, 0.35)';
      ctx.strokeRect(p.x + 3, p.y + 3, p.w - 6, p.h - 6);
    }
    ctx.restore();
  }

  drawGoalFortress(ctx, goal) {
    const { x, y, width, height, style } = goal;
    const left = x - width * 0.5;
    const top = y - height * 0.5;
    ctx.save();

    // Heavy grounded shadow
    ctx.fillStyle = 'rgba(20, 14, 8, 0.35)';
    this.roundRect(ctx, left + 2, top + 6, width, height, 12);
    ctx.fill();

    // Couch body (Plush Navy Sectional)
    const couchColor = style === 'bed_fort' ? '#364A72' : style === 'den_couch' ? '#263D5E' : '#2C4366';
    const cushionLight = style === 'bed_fort' ? '#496394' : '#3B5782';
    ctx.fillStyle = couchColor;
    ctx.strokeStyle = '#182436';
    ctx.lineWidth = 2.2;
    this.roundRect(ctx, left, top + 6, width, height - 4, 11);
    ctx.fill();
    ctx.stroke();

    // Backrest ridge
    ctx.fillStyle = '#223552';
    this.roundRect(ctx, left + 6, top + 28, width - 12, height - 30, 8);
    ctx.fill();
    ctx.stroke();

    // 3 Quilted seat cushions
    const cw = (width - 24) / 3;
    for (let i = 0; i < 3; i++) {
      const cx = left + 12 + i * cw;
      const cg = ctx.createLinearGradient(cx, top + 8, cx, top + 34);
      cg.addColorStop(0, cushionLight);
      cg.addColorStop(1, couchColor);
      ctx.fillStyle = cg;
      this.roundRect(ctx, cx + 1, top + 9, cw - 2, 26, 6);
      ctx.fill();
      ctx.strokeStyle = '#182436';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    // Armrests
    ctx.fillStyle = '#263A58';
    this.roundRect(ctx, left, top + 6, 13, height - 8, 6);
    ctx.fill();
    ctx.stroke();
    this.roundRect(ctx, left + width - 13, top + 6, 13, height - 8, 6);
    ctx.fill();
    ctx.stroke();

    // Draped warm plaid throw blanket on right side
    ctx.save();
    ctx.fillStyle = '#E6CFAF';
    ctx.strokeStyle = '#6A4E36';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x + 28, top + 6);
    ctx.quadraticCurveTo(x + 48, top + 2, x + 56, top + 14);
    ctx.quadraticCurveTo(x + 58, top + 32, x + 48, top + 46);
    ctx.lineTo(x + 24, top + 42);
    ctx.quadraticCurveTo(x + 26, top + 22, x + 28, top + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Plaid lines
    ctx.strokeStyle = 'rgba(138, 86, 56, 0.38)';
    ctx.lineWidth = 1.1;
    for (let px = x + 31; px < x + 53; px += 7) {
      ctx.beginPath();
      ctx.moveTo(px, top + 7);
      ctx.lineTo(px - 2, top + 42);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(65, 92, 128, 0.38)';
    for (let py = top + 14; py < top + 40; py += 8) {
      ctx.beginPath();
      ctx.moveTo(x + 27, py);
      ctx.lineTo(x + 54, py);
      ctx.stroke();
    }
    ctx.restore();

    // Quilted cozy pillows on left
    this.drawPillow(ctx, left + 22, top + 24, 18, 16, -0.25, '#D7A47A');
    this.drawPillow(ctx, left + 38, top + 28, 17, 15, 0.22, '#D9C0A3');
    this.drawPillow(ctx, left + width - 22, top + 26, 17, 15, 0.32, '#C98A6B');

    // Extra duvet arch if Bed Fort
    if (style === 'bed_fort') {
      ctx.fillStyle = 'rgba(243, 231, 211, 0.85)';
      ctx.strokeStyle = '#5A3E2B';
      ctx.lineWidth = 1.4;
      this.roundRect(ctx, left + 16, top - 3, width - 32, 10, 5);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  drawPillow(ctx, cx, cy, w, h, rot, baseColor) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.fillStyle = baseColor;
    ctx.strokeStyle = '#5A3E2B';
    ctx.lineWidth = 1.2;
    this.roundRect(ctx, -w * 0.5, -h * 0.5, w, h, 4);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 245, 225, 0.5)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-w * 0.28, -h * 0.2);
    ctx.lineTo(w * 0.28, h * 0.2);
    ctx.stroke();
    ctx.restore();
  }

  // ---- 60FPS DYNAMIC PASS ----

  render(state, uiState) {
    this.resize();
    const mapDef = state.mapDef;
    this.ensureCache(mapDef);

    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Outer background
    ctx.fillStyle = '#141B27';
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle camera shake (max ~2.5px)
    let shakeX = 0;
    let shakeY = 0;
    if (state.shakeTimer > 0 && !state.reducedMotion) {
      const mag = Math.min(2.6, state.shakeMag * (state.shakeTimer / 0.22));
      shakeX = (Math.random() - 0.5) * 2 * mag;
      shakeY = (Math.random() - 0.5) * 2 * mag;
    }

    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);
    ctx.scale(this.scale, this.scale);

    // Static pre-rendered room diorama
    if (this.cacheCanvas) {
      ctx.drawImage(this.cacheCanvas, 0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);
    }

    const t = state.animTime;

    // Animated floor puddles (Flat-Soda Sticky Spill)
    for (const pud of state.puddles) {
      const a = Math.min(1, pud.life / 0.7) * 0.58;
      ctx.save();
      ctx.fillStyle = `rgba(116, 206, 152, ${a})`;
      ctx.strokeStyle = `rgba(218, 255, 224, ${a * 0.9})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.ellipse(pud.x, pud.y, pud.radius, pud.radius * 0.72, 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Rising fizz bubbles
      ctx.fillStyle = `rgba(255, 255, 255, ${a})`;
      for (let i = 0; i < 4; i++) {
        const bx = pud.x + Math.sin(t * 2.5 + i * 1.9 + pud.seed) * pud.radius * 0.45;
        const by = pud.y + Math.cos(t * 2.2 + i * 1.5 + pud.seed) * pud.radius * 0.3;
        ctx.beginPath();
        ctx.arc(bx, by, 1.5 + ((i + Math.floor(t * 4)) % 2), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Brian's Optimal Line golden focus zone
    if (state.buffs.brianZone && state.buffs.brianZone.timer > 0) {
      const bz = state.buffs.brianZone;
      const pulse = 0.5 + 0.5 * Math.sin(t * 6);
      ctx.save();
      ctx.fillStyle = `rgba(244, 201, 93, ${0.14 + pulse * 0.1})`;
      ctx.strokeStyle = `rgba(255, 224, 130, ${0.65 + pulse * 0.3})`;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(bz.x, bz.y, bz.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '800 8px system-ui, sans-serif';
      ctx.fillStyle = '#FFE082';
      ctx.textAlign = 'center';
      ctx.fillText('OPTIMAL LINE', bz.x, bz.y - bz.radius - 4);
      ctx.restore();
    }

    // Hasan's Surprise Delivery Drop crate
    if (state.buffs.deliveryCrate) {
      const dc = state.buffs.deliveryCrate;
      const bob = Math.sin(t * 5) * 1.5;
      ctx.save();
      ctx.translate(dc.x, dc.y + bob);
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 24);
      glow.addColorStop(0, 'rgba(255, 209, 102, 0.5)');
      glow.addColorStop(1, 'rgba(255, 209, 102, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#D99E57';
      ctx.strokeStyle = '#4A2F18';
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, -9, -8, 18, 16, 3);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#FFE082';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -8);
      ctx.lineTo(0, 8);
      ctx.moveTo(-9, 0);
      ctx.lineTo(9, 0);
      ctx.stroke();
      ctx.restore();
    }

    // Build Pads
    const canAffordAny = state.warmth >= 70;
    for (const pad of mapDef.pads) {
      const blocked = state.blockedPadIds.includes(pad.id);
      const occupied = state.towers.some((tw) => tw.padId === pad.id);
      const selected = uiState && uiState.selectedPadId === pad.id;
      if (occupied && !selected) continue;
      this.drawBuildPad(ctx, pad, occupied, blocked, selected, canAffordAny, t);
    }

    // Blanket Fortress pillow barricades on path anchors
    for (const tw of state.towers) {
      if (tw.type === 'blanket' && tw.barricade && tw.barricade.hp > 0) {
        this.drawBarricade(ctx, tw, t);
      }
    }

    // DayQuil / Command Nest golden aura tether lines
    for (const link of state.auraLinks || []) {
      ctx.save();
      ctx.strokeStyle = link.kind === 'range' ? 'rgba(130, 224, 255, 0.36)' : 'rgba(255, 224, 130, 0.42)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 4]);
      ctx.beginPath();
      ctx.moveTo(link.x1, link.y1);
      ctx.lineTo(link.x2, link.y2);
      ctx.stroke();
      ctx.restore();
    }

    // Selected tower or preview range circle
    if (uiState) {
      if (uiState.previewTower && uiState.selectedPadId) {
        const pad = mapDef.pads.find((p) => p.id === uiState.selectedPadId);
        if (pad) {
          const def = TOWERS[uiState.previewTower];
          if (def) {
            this.drawRangeCircle(ctx, pad.x, pad.y, def.range, def.channel, true);
          }
        }
      } else if (uiState.selectedTowerId) {
        const tw = state.towers.find((x) => x.uid === uiState.selectedTowerId);
        if (tw) {
          const stats = state.getTowerEffectiveStats(tw);
          this.drawRangeCircle(ctx, tw.x, tw.y, stats.range, TOWERS[tw.type].channel, false);
        }
      }
    }

    // NyQuil Mist expanding rings
    for (const ring of state.rings) {
      const p = ring.age / ring.maxAge;
      const r = ring.maxRadius * (0.25 + 0.75 * p);
      const a = (1 - p) * ring.alpha;
      ctx.save();
      if (ring.fill) {
        ctx.fillStyle = ring.fill.replace('ALPHA', a.toFixed(3));
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = ring.stroke.replace('ALPHA', Math.min(1, a * 1.6).toFixed(3));
      ctx.lineWidth = ring.lineWidth || 2.2;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Ground Enemies (non-airborne)
    const sortedGround = state.enemies.filter((e) => !e.isAir).sort((a, b) => a.y - b.y);
    for (const e of sortedGround) {
      this.drawEnemy(ctx, e, t);
    }

    // Towers
    for (const tw of state.towers) {
      this.drawTower(ctx, tw, t, uiState && uiState.selectedTowerId === tw.uid);
    }

    // Active Steam Beams & Chain Lightning
    for (const beam of state.beams) {
      this.drawBeam(ctx, beam, t);
    }

    // Projectiles (Ginger Ale Bottles & Mini-Bursts)
    for (const proj of state.projectiles) {
      this.drawProjectile(ctx, proj);
    }

    // Airborne Confetti Drones (fly above furniture & towers)
    const sortedAir = state.enemies.filter((e) => e.isAir).sort((a, b) => a.y - b.y);
    for (const e of sortedAir) {
      this.drawEnemy(ctx, e, t);
    }

    // Couch proximity danger level (0..1)
    let dangerLevel = 0;
    for (const e of state.enemies) {
      if (!e || e.hp <= 0) continue;
      const lut = e.isAir ? null : this.pathLuts[e.pathId];
      const prog = lut && lut.total > 0 ? e.dist / lut.total : 0;
      const dGoal = Math.hypot(e.x - mapDef.goal.x, e.y - mapDef.goal.y);
      if (prog >= 0.78 || dGoal <= 95) {
        const pFactor = prog >= 0.78 ? (prog - 0.78) / 0.22 : 0;
        const dFactor = dGoal <= 95 ? (95 - dGoal) / 95 : 0;
        dangerLevel = Math.max(dangerLevel, Math.min(1, Math.max(pFactor, dFactor)));
      }
    }
    if (dangerLevel > 0) {
      const dPulse = state.reducedMotion ? 0.75 : 0.55 + 0.45 * Math.sin(t * 7.5);
      const alpha = (0.14 + 0.26 * dangerLevel) * dPulse;
      const arch = mapDef.architecture;
      const dGrad = ctx.createLinearGradient(0, arch.wallBottom, 0, arch.wallBottom - 84);
      dGrad.addColorStop(0, `rgba(242, 92, 92, ${alpha.toFixed(3)})`);
      dGrad.addColorStop(1, 'rgba(242, 92, 92, 0)');
      ctx.save();
      ctx.fillStyle = dGrad;
      ctx.fillRect(arch.wallLeft, arch.wallBottom - 84, arch.wallRight - arch.wallLeft, 84);
      ctx.restore();
    }

    // Couch Fortress Shield Crest (animated glow over sofa center)
    this.drawCouchCrest(ctx, mapDef.goal, state.couchShields, state.cozyHP, t, dangerLevel);

    // Pulsing NYE String Lights (additive warm glow)
    this.drawStringLights(ctx, t);

    // Particles (steam puffs, fizz, confetti, fireworks)
    for (const pt of state.particles) {
      const lifeRatio = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = lifeRatio * (pt.alpha || 1);
      ctx.fillStyle = pt.color;
      if (pt.shape === 'confetti') {
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.rot || 0);
        ctx.fillRect(-pt.r, -pt.r * 0.45, pt.r * 2, pt.r * 0.9);
      } else {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.r * (pt.grow ? 1.5 - lifeRatio * 0.7 : lifeRatio * 0.5 + 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Floating Combat Text
    for (const ft of state.floaters) {
      const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = `900 ${ft.size || 10.5}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(20, 16, 12, 0.85)';
      ctx.strokeText(ft.text, ft.x, ft.y);
      ctx.fillStyle = ft.color || '#FFE082';
      ctx.fillText(ft.text, ft.x, ft.y);
      ctx.restore();
    }

    ctx.restore();
  }

  drawBuildPad(ctx, pad, occupied, blocked, selected, canAffordAny, t) {
    ctx.save();
    const r = 17;
    if (blocked) {
      ctx.fillStyle = 'rgba(60, 42, 34, 0.52)';
      ctx.strokeStyle = 'rgba(180, 120, 90, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(pad.x, pad.y, r - 1, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = 'rgba(242, 108, 108, 0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pad.x - 6, pad.y - 6);
      ctx.lineTo(pad.x + 6, pad.y + 6);
      ctx.moveTo(pad.x + 6, pad.y - 6);
      ctx.lineTo(pad.x - 6, pad.y + 6);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (occupied) {
      ctx.strokeStyle = '#FFE082';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(pad.x, pad.y, 20, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const pulse = 0.5 + 0.5 * Math.sin(t * 3 + pad.x * 0.1);
    ctx.fillStyle = selected ? 'rgba(255, 224, 130, 0.34)' : 'rgba(243, 231, 211, 0.30)';
    ctx.beginPath();
    ctx.arc(pad.x, pad.y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = selected
      ? '#FFE082'
      : canAffordAny
        ? `rgba(244, 201, 93, ${0.52 + pulse * 0.34})`
        : 'rgba(90, 62, 43, 0.38)';
    ctx.lineWidth = selected ? 2.4 : 1.6;
    ctx.setLineDash(selected ? [] : [4, 3]);
    ctx.beginPath();
    ctx.arc(pad.x, pad.y, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Small golden '+' glyph
    ctx.strokeStyle = selected ? '#FFE082' : canAffordAny ? 'rgba(90, 62, 43, 0.72)' : 'rgba(90, 62, 43, 0.35)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(pad.x - 4.5, pad.y);
    ctx.lineTo(pad.x + 4.5, pad.y);
    ctx.moveTo(pad.x, pad.y - 4.5);
    ctx.lineTo(pad.x, pad.y + 4.5);
    ctx.stroke();

    ctx.restore();
  }

  drawRangeCircle(ctx, x, y, radius, channel, isPreview) {
    ctx.save();
    const color =
      channel === 'bio' ? '91, 214, 178' : channel === 'social' ? '79, 195, 247' : '244, 201, 93';
    ctx.fillStyle = `rgba(${color}, ${isPreview ? 0.14 : 0.10})`;
    ctx.strokeStyle = `rgba(${color}, ${isPreview ? 0.85 : 0.65})`;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  drawBarricade(ctx, tw, t) {
    const b = tw.barricade;
    const hpRatio = Math.max(0, b.hp / b.maxHp);
    const puff = Math.sin(t * 2.5 + tw.x) * 0.8 + (tw.recoil || 0) * 2.5;
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.fillStyle = 'rgba(32, 20, 12, 0.25)';
    this.roundRect(ctx, -14, -7, 28, 17, 6);
    ctx.fill();

    // Plush quilt pillow wall
    ctx.fillStyle = tw.branch === 'A' ? '#705882' : '#E7C99C';
    ctx.strokeStyle = '#5A3E2B';
    ctx.lineWidth = 1.6;
    this.roundRect(ctx, -13, -9 - puff * 0.5, 26, 15 + puff * 0.5, 6);
    ctx.fill();
    ctx.stroke();

    // Quilt seam buttons
    ctx.fillStyle = '#FFE082';
    ctx.beginPath();
    ctx.arc(-5, -1.5, 1.5, 0, Math.PI * 2);
    ctx.arc(5, -1.5, 1.5, 0, Math.PI * 2);
    ctx.fill();

    // Barricade HP bar
    ctx.fillStyle = 'rgba(18, 22, 30, 0.78)';
    ctx.fillRect(-12, 8, 24, 3.2);
    ctx.fillStyle = hpRatio > 0.45 ? '#6CE0B3' : '#F4B95D';
    ctx.fillRect(-12, 8, 24 * hpRatio, 3.2);
    ctx.restore();
  }

  drawTower(ctx, tw, t, selected) {
    ctx.save();
    ctx.translate(tw.x, tw.y);

    // Contact shadow & cozy brass saucer pedestal
    ctx.fillStyle = 'rgba(28, 18, 10, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, 5, 17, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    const baseFill =
      tw.branch === 'A' ? '#E9D39D' : tw.branch === 'B' ? '#C2DEF2' : tw.level === 2 ? '#E7CFA0' : '#D9C09D';
    ctx.fillStyle = baseFill;
    ctx.strokeStyle = selected ? '#FFE082' : '#5A3E2B';
    ctx.lineWidth = selected ? 2.4 : 1.7;
    ctx.beginPath();
    ctx.arc(0, 0, 15.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Chill frost indicator if slowed by Deep Chill / Second Wind
    if (tw.chillTimer > 0) {
      ctx.strokeStyle = 'rgba(129, 212, 250, 0.9)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.stroke();
    }

    const recoil = tw.recoil || 0;

    if (tw.type === 'kettle') {
      const wobble = tw.beamTargetId ? Math.sin(t * 28) * 0.08 : Math.sin(t * 3 + tw.x) * 0.025;
      ctx.save();
      ctx.rotate(tw.angle + wobble);
      // Spout
      ctx.fillStyle = '#B86A36';
      ctx.strokeStyle = '#4A2B16';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(6, -3);
      ctx.lineTo(18, -1.5);
      ctx.lineTo(18, 1.5);
      ctx.lineTo(6, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Copper body
      const cg = ctx.createRadialGradient(-3, -4, 1, 0, 0, 12);
      cg.addColorStop(0, '#F5B883');
      cg.addColorStop(0.55, '#CF7940');
      cg.addColorStop(1, '#8C4920');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Handle arc
      ctx.strokeStyle = '#4A2B16';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.arc(-2, 0, 8.5, Math.PI * 0.65, Math.PI * 1.35);
      ctx.stroke();
      // Lid knob
      ctx.fillStyle = tw.branch === 'B' ? '#FFE082' : '#52341F';
      ctx.beginPath();
      ctx.arc(0, 0, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (tw.type === 'mortar') {
      ctx.save();
      ctx.rotate(tw.angle);
      ctx.translate(-recoil * 3.5, 0);
      // Green Canada Dry Ginger Ale bottle
      ctx.fillStyle = '#3C8A4E';
      ctx.strokeStyle = '#1D4226';
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, -10, -6.5, 16, 13, 5);
      ctx.fill();
      ctx.stroke();
      // Neck
      ctx.fillRect(5, -3.5, 9, 7);
      ctx.strokeRect(5, -3.5, 9, 7);
      // Gold foil collar & label
      ctx.fillStyle = '#E8C568';
      ctx.fillRect(-5, -5.5, 6, 11);
      ctx.fillStyle = '#D9493D';
      ctx.fillRect(-3.5, -3, 3, 6);
      // Fizz cork tip
      ctx.fillStyle = '#FFE7A3';
      ctx.beginPath();
      ctx.arc(14.5, 0, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (tw.type === 'nyquil') {
      const glowPulse = 0.5 + 0.5 * Math.sin(t * 4 + tw.y * 0.1);
      const mist = ctx.createRadialGradient(0, 0, 3, 0, 0, 14 + glowPulse * 4);
      mist.addColorStop(0, tw.branch === 'B' ? 'rgba(255, 218, 121, 0.55)' : 'rgba(176, 132, 245, 0.55)');
      mist.addColorStop(1, 'rgba(120, 200, 175, 0)');
      ctx.fillStyle = mist;
      ctx.beginPath();
      ctx.arc(0, 0, 18, 0, Math.PI * 2);
      ctx.fill();
      // Teardrop ceramic diffuser
      const dg = ctx.createLinearGradient(0, -10, 0, 10);
      dg.addColorStop(0, tw.branch === 'B' ? '#F7D794' : '#B794E6');
      dg.addColorStop(1, tw.branch === 'B' ? '#D6A14A' : '#6F4FA3');
      ctx.fillStyle = dg;
      ctx.strokeStyle = '#382552';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 2, 9.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F6F2FB';
      ctx.beginPath();
      ctx.arc(0, -6, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Tiny emerald mist jewel
      ctx.fillStyle = '#6AE3BE';
      ctx.beginPath();
      ctx.arc(0, 3, 2.5 + glowPulse * 0.7, 0, Math.PI * 2);
      ctx.fill();
    } else if (tw.type === 'jammer') {
      // Router body + twin antennae
      ctx.fillStyle = '#2B3E59';
      ctx.strokeStyle = '#15202E';
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, -10, -5.5, 20, 13, 4);
      ctx.fill();
      ctx.stroke();
      // Antennae
      ctx.strokeStyle = '#1E2D40';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-6, -5);
      ctx.lineTo(-9, -13);
      ctx.moveTo(6, -5);
      ctx.lineTo(9, -13);
      ctx.stroke();
      // Glowing cyan DND moon LED
      ctx.fillStyle = tw.branch === 'A' ? '#FFE082' : '#4FC3F7';
      ctx.beginPath();
      ctx.arc(0, 1, 3.8, 0, Math.PI * 2);
      ctx.fill();
      // Subtle silent-wave arcs
      const wave = (t * 2.2) % 1;
      ctx.strokeStyle = `rgba(79, 195, 247, ${(1 - wave) * 0.75})`;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(0, -4, 7 + wave * 9, -Math.PI * 0.8, -Math.PI * 0.2);
      ctx.stroke();
    } else if (tw.type === 'blanket') {
      const puff = Math.sin(t * 2.6 + tw.x) * 0.7;
      ctx.fillStyle = tw.branch === 'A' ? '#6D547E' : '#4D6A8F';
      ctx.strokeStyle = '#243146';
      ctx.lineWidth = 1.6;
      this.roundRect(ctx, -10, -10 - puff * 0.4, 20, 18 + puff * 0.4, 6);
      ctx.fill();
      ctx.stroke();
      // Cozy plaid throw corner
      ctx.fillStyle = '#F2DCC0';
      ctx.beginPath();
      ctx.moveTo(-9, -8);
      ctx.lineTo(4, -8);
      ctx.lineTo(-9, 5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#8B5A3C';
      ctx.lineWidth = 1;
      ctx.stroke();
      // Gold star button for Command Nest
      ctx.fillStyle = '#FFE082';
      ctx.beginPath();
      ctx.arc(3, 2, tw.branch === 'B' ? 3.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Level stars / branch badge
    const pips = tw.level;
    for (let i = 0; i < pips; i++) {
      const px = (i - (pips - 1) * 0.5) * 6;
      ctx.fillStyle = tw.branch === 'A' ? '#79F2CF' : tw.branch === 'B' ? '#FFE082' : '#F4C95D';
      ctx.strokeStyle = '#3B2814';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(px, 14.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Overclock outer gold ring & +N pill badge
    const oc = tw.overclock || 0;
    if (oc > 0) {
      ctx.strokeStyle = 'rgba(255, 224, 130, 0.78)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 17.5, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#3B2814';
      ctx.strokeStyle = '#FFE082';
      ctx.lineWidth = 1.2;
      this.roundRect(ctx, 3.5, -18, 16, 11.5, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFE082';
      ctx.font = '900 8px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`+${oc}`, 11.5, -12);
    }
    ctx.restore();
  }

  drawEnemy(ctx, e, t) {
    const def = ENEMIES[e.type];
    const r = e.radius;
    const wob = Math.sin(t * 9 + e.wobblePhase) * (e.stunTimer > 0 ? 0.3 : 1.5);
    const hit = e.hitFlash > 0;
    ctx.save();
    ctx.translate(e.x, e.y + (e.isAir ? -8 + Math.sin(t * 5 + e.wobblePhase) * 2.5 : 0));

    // Ground contact shadow (offset lower if airborne)
    ctx.fillStyle = e.isAir ? 'rgba(20, 14, 8, 0.16)' : 'rgba(20, 14, 8, 0.28)';
    ctx.beginPath();
    ctx.ellipse(0, e.isAir ? r + 10 : r * 0.65, r * 0.85, r * 0.38, 0, 0, Math.PI * 2);
    ctx.fill();

    // Second Wind aura ring (Wave 14)
    if (e.secondWindAura) {
      ctx.strokeStyle = 'rgba(255, 213, 79, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r + 5 + Math.sin(t * 7) * 1.5, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Midnight Boss countdown golden aura
    if (e.type === 'boss_midnight' && e.phase === 3) {
      const p = 0.5 + 0.5 * Math.sin(t * 14);
      ctx.fillStyle = `rgba(255, 214, 102, ${0.24 + p * 0.22})`;
      ctx.beginPath();
      ctx.arc(0, 0, r + 10, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.rotate(wob * 0.04);

    if (e.channel === 'social' && !e.isBoss && e.type !== 'confetti') {
      // Crisp Cyan/Amber Notification Bubble sprite
      const bubbleFill = hit ? '#FFFFFF' : e.type === 'raindate' ? '#FFB74D' : e.type === 'fomo' ? '#29B6F6' : '#5FD3FA';
      ctx.fillStyle = bubbleFill;
      ctx.strokeStyle = '#183852';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.arc(0, -1, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Speech tail
      ctx.beginPath();
      ctx.moveTo(-4, r - 3);
      ctx.lineTo(-9, r + 3);
      ctx.lineTo(1, r - 1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      // Inner glyph
      ctx.fillStyle = '#0F273B';
      ctx.font = `900 ${Math.round(r * 1.05)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(e.type === 'raindate' ? '+' : e.type === 'fomo' ? '!' : '20m', 0, -0.5);
    } else if (e.type === 'confetti') {
      // Airborne Confetti Drone
      ctx.fillStyle = hit ? '#FFFFFF' : '#FFB74D';
      ctx.strokeStyle = '#2B3A4D';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.72, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      // Spinning rotors
      const spin = t * 18;
      ctx.strokeStyle = '#81D4FA';
      ctx.lineWidth = 2;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * r * 0.9 - Math.cos(spin) * 5, -5);
        ctx.lineTo(side * r * 0.9 + Math.cos(spin) * 5, -5);
        ctx.stroke();
      }
      ctx.fillStyle = '#FFE082';
      ctx.beginPath();
      ctx.arc(0, 0, 2.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (e.isBoss) {
      // Boss layered emblem sprite
      const bossFill =
        hit ? '#FFFFFF' : e.type === 'boss_poll' ? '#29B6F6' : e.type === 'boss_recovery' ? '#4FC3F7' : '#FFB74D';
      ctx.fillStyle = bossFill;
      ctx.strokeStyle = '#1B2838';
      ctx.lineWidth = 2.4;
      const spikes = e.type === 'boss_midnight' ? 12 : 8;
      ctx.beginPath();
      for (let i = 0; i < spikes * 2; i++) {
        const rad = i % 2 === 0 ? r + 3 : r - 3;
        const a = (i / (spikes * 2)) * Math.PI * 2 + t * 0.6;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Inner crown/ball-drop core
      ctx.fillStyle = e.type === 'boss_midnight' ? '#FFF1B8' : '#E3F6FF';
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#243448';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#1B2838';
      ctx.font = '900 10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(e.type === 'boss_poll' ? 'POLL' : e.type === 'boss_recovery' ? 'FINE?' : '12AM', 0, 0.5);
    } else {
      // Bio / Hybrid icy-blue virus sprite with cute expressive grumpy eyes
      const baseCol =
        hit
          ? '#FFFFFF'
          : e.type === 'fever'
            ? '#FF8A65'
            : e.type === 'groggy'
              ? '#B39DDB'
              : e.type === 'chill'
                ? '#4FC3F7'
                : '#81D4FA';
      const spikes = e.type === 'fever' ? 10 : 7;
      ctx.fillStyle = baseCol;
      ctx.strokeStyle = '#1A3B54';
      ctx.lineWidth = 1.6;
      // Spikes
      for (let i = 0; i < spikes; i++) {
        const a = (i / spikes) * Math.PI * 2 + t * 0.9 + e.wobblePhase;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (r * 0.7), Math.sin(a) * (r * 0.7));
        ctx.lineTo(Math.cos(a) * (r + 2.8), Math.sin(a) * (r + 2.8));
        ctx.strokeStyle = '#1A3B54';
        ctx.lineWidth = 2.6;
        ctx.stroke();
        ctx.fillStyle = baseCol;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * (r + 2.8), Math.sin(a) * (r + 2.8), 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.strokeStyle = '#1A3B54';
      ctx.lineWidth = 1.6;
      ctx.fillStyle = baseCol;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.88, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Tiny grumpy eyes
      ctx.fillStyle = '#142B3D';
      ctx.beginPath();
      ctx.arc(-r * 0.28, -1, 1.5, 0, Math.PI * 2);
      ctx.arc(r * 0.28, -1, 1.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#142B3D';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, r * 0.3, r * 0.22, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }

    // Frost armor sheen ring
    if (e.armor > 0.05) {
      ctx.strokeStyle = 'rgba(200, 240, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Shield bubble
    if (e.shield > 0) {
      ctx.strokeStyle = '#81D4FA';
      ctx.fillStyle = 'rgba(79, 195, 247, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, r + 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Status glyphs (Sleep Zzz, Silence, Burn, Slow)
    if (e.stunTimer > 0) {
      ctx.fillStyle = '#FFE082';
      ctx.font = '900 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Zz', r * 0.7, -r - 2);
    } else if (e.silenceTimer > 0) {
      ctx.fillStyle = '#81D4FA';
      ctx.font = '900 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('✕', 0, -r - 3);
    }
    if (e.burnTimer > 0) {
      ctx.fillStyle = '#FF9E64';
      ctx.beginPath();
      ctx.arc(-r * 0.65, -r * 0.65, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    if (e.slowTimer > 0) {
      ctx.strokeStyle = 'rgba(186, 148, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, r * 0.55, r * 0.8, 0, Math.PI);
      ctx.stroke();
    }

    // Mini HP bar for damaged non-boss enemies
    if (!e.isBoss && (e.hp < e.maxHp || e.shield > 0)) {
      const bw = r * 2;
      const ratio = Math.max(0, e.hp / e.maxHp);
      ctx.rotate(-wob * 0.04);
      ctx.fillStyle = 'rgba(15, 22, 32, 0.8)';
      ctx.fillRect(-bw * 0.5, -r - 7, bw, 3.2);
      ctx.fillStyle = e.channel === 'bio' ? '#5BD6B2' : e.channel === 'social' ? '#4FC3F7' : '#D2A8F7';
      ctx.fillRect(-bw * 0.5, -r - 7, bw * ratio, 3.2);
      if (e.shield > 0 && e.maxShield > 0) {
        ctx.fillStyle = '#B3E5FC';
        ctx.fillRect(-bw * 0.5, -r - 8.5, bw * Math.min(1, e.shield / e.maxShield), 1.6);
      }
    }

    ctx.restore();
  }

  drawBeam(ctx, beam, t) {
    ctx.save();
    if (beam.kind === 'steam') {
      const w = 3 + beam.ramp * 4;
      ctx.strokeStyle = `rgba(255, 224, 150, ${0.42 + beam.ramp * 0.3})`;
      ctx.lineWidth = w + 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 249, 232, ${0.78 + beam.ramp * 0.2})`;
      ctx.lineWidth = Math.max(1.8, w * 0.48);
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();
    } else if (beam.kind === 'lance') {
      const alpha = Math.max(0, beam.life / beam.maxLife);
      ctx.strokeStyle = `rgba(255, 214, 120, ${alpha * 0.8})`;
      ctx.lineWidth = 8 * alpha + 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 240, ${alpha})`;
      ctx.lineWidth = 3 * alpha;
      ctx.stroke();
    } else if (beam.kind === 'chain') {
      const alpha = Math.max(0, beam.life / beam.maxLife);
      ctx.strokeStyle = `rgba(79, 195, 247, ${alpha})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(beam.x1, beam.y1);
      const mx = (beam.x1 + beam.x2) * 0.5 + Math.sin(t * 70 + beam.x1) * 5;
      const my = (beam.y1 + beam.y2) * 0.5 + Math.cos(t * 70 + beam.y2) * 5;
      ctx.lineTo(mx, my);
      ctx.lineTo(beam.x2, beam.y2);
      ctx.stroke();
      ctx.strokeStyle = `rgba(232, 249, 255, ${alpha})`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  drawProjectile(ctx, proj) {
    const p = proj.t / proj.duration;
    const x = proj.x1 + (proj.x2 - proj.x1) * p;
    const arc = Math.sin(p * Math.PI) * (proj.isMini ? 16 : 32);
    const y = proj.y1 + (proj.y2 - proj.y1) * p - arc;

    ctx.save();
    // Ground shadow
    ctx.fillStyle = 'rgba(20, 14, 8, 0.2)';
    ctx.beginPath();
    ctx.ellipse(x, y + arc + 4, proj.isMini ? 3 : 5, proj.isMini ? 1.8 : 2.8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(x, y);
    ctx.rotate(p * Math.PI * 3.5);
    if (proj.isMini) {
      ctx.fillStyle = '#E8C568';
      ctx.strokeStyle = '#316D3F';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      ctx.fillStyle = '#3C8A4E';
      ctx.strokeStyle = '#1D4226';
      ctx.lineWidth = 1.3;
      this.roundRect(ctx, -4, -6, 8, 12, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#FFE082';
      ctx.fillRect(-3.5, -1, 7, 3);
    }
    ctx.restore();
  }

  drawCouchCrest(ctx, goal, shields, hp, t, dangerLevel = 0) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 3.2);
    const cx = goal.x;
    const cy = goal.y - 3;
    ctx.save();
    // Soft golden shield aura
    const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, 24 + pulse * 6);
    glow.addColorStop(0, shields > 0 ? 'rgba(255, 224, 130, 0.45)' : 'rgba(244, 201, 93, 0.22)');
    glow.addColorStop(1, 'rgba(244, 201, 93, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, 28, 0, Math.PI * 2);
    ctx.fill();

    // Crimson-amber danger halo when enemies approach the couch
    if (dangerLevel > 0) {
      const dPulse = 0.55 + 0.45 * Math.sin(t * 7.5);
      const alertR = 22 + dangerLevel * 12 + dPulse * 4;
      ctx.strokeStyle = `rgba(255, 112, 92, ${((0.4 + 0.5 * dangerLevel) * dPulse).toFixed(3)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, alertR, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Brass shield crest
    ctx.translate(cx, cy);
    const sg = ctx.createLinearGradient(0, -14, 0, 14);
    sg.addColorStop(0, hp <= 6 ? '#FFAB91' : '#FFE89E');
    sg.addColorStop(1, hp <= 6 ? '#D84315' : '#C98E26');
    ctx.fillStyle = sg;
    ctx.strokeStyle = '#3D2912';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(11, -8.5);
    ctx.lineTo(9.5, 4);
    ctx.quadraticCurveTo(5, 11, 0, 14);
    ctx.quadraticCurveTo(-5, 11, -9.5, 4);
    ctx.lineTo(-11, -8.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Inner heart / shield count
    ctx.fillStyle = '#2B1D0D';
    ctx.font = '900 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(shields > 0 ? `+${shields}` : `${hp}`, 0, 0.5);
    ctx.restore();
  }

  drawStringLights(ctx, t) {
    ctx.save();
    for (const b of this.stringLightPoints) {
      const tw = 0.65 + 0.35 * Math.sin(t * 2.6 + b.phase);
      const glow = ctx.createRadialGradient(b.x, b.y, 0.5, b.x, b.y, 9.5);
      glow.addColorStop(0, `rgba(255, 224, 130, ${(0.55 * tw).toFixed(3)})`);
      glow.addColorStop(0.5, `rgba(255, 214, 102, ${(0.22 * tw).toFixed(3)})`);
      glow.addColorStop(1, 'rgba(255, 214, 102, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 9.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = `rgba(255, 240, 180, ${(0.85 + 0.15 * tw).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(b.x, b.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }
}
