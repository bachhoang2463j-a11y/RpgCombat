// ==========================================
// 战棋技能特效演示 Demo：【救援】【共生愈合雾】【真实之音】
// 严格对齐 tactics/src/fx-registry.mjs GRADE_BUDGETS，定稿后可零改写合入 fx-library.mjs。
// ==========================================
import { installVfxTemplateStage } from './src/vfx-template-host.mjs';
import {
  PX, TAU, rnd, pick, worldPx, bez, orbHtml, particles, glowDefs, runeHtml, ringHtml,
  flyOrb, trail, floatText, tint, playWebmFx as webm, spin, grow,
} from './src/vfx-primitives.mjs';

const yamlText = await (await fetch('../doc/tactics/' + encodeURIComponent('典型对局-战棋版.yaml'))).text();
const stage = installVfxTemplateStage(document.getElementById('tactics-app'), { yamlText });

// ---------- 1. Demo 实录音效注册与按需解码 ----------
const DEMO_SFX_KEYS = [
  'sfx_rescue_aura', 'sfx_rescue_bloom',
  'sfx_heal_mist_charge', 'sfx_heal_mist_bloom', 'sfx_heal_mist_pad',
  'sfx_truth_fork', 'sfx_truth_chime', 'sfx_truth_dispel', 'sfx_truth_wind',
];

async function ensureDemoAudio(ctx, keys) {
  const base = ctx.av.ASSET_BASE;
  for (const k of DEMO_SFX_KEYS) {
    if (!ctx.av.audioUrls[k]) ctx.av.audioUrls[k] = base + '/' + k + '.mp3';
  }
  await Promise.all(keys.map(k => ctx.av.CombatAudioMixer.load(ctx.av.audioUrls[k]).catch(() => null)));
}

// ---------- 2. 定制 SVG 图形原语（无硬边折线，羽化辉光 + 柔边渐变） ----------
function healingVialHtml(uid, size = 34) {
  return '<svg width="' + size + '" height="' + (size * 1.45) + '" viewBox="-20 -32 40 58" style="position:absolute;left:0;top:0;margin:' + (-size * 0.72) + 'px 0 0 ' + (-size / 2) + 'px;overflow:visible;will-change:transform,opacity;">' +
    '<defs><linearGradient id="hvl' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fef08a"/><stop offset="0.45" stop-color="#34d399"/><stop offset="1" stop-color="#059669"/></linearGradient>' +
    '<filter id="hvg' + uid + '" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
    '<g filter="url(#hvg' + uid + ')">' +
    '<rect x="-4" y="-28" width="8" height="8" rx="2" fill="#d97706"/>' +
    '<path d="M-5,-20 L5,-20 L5,-14 C13,-10 15,-2 15,6 C15,17 8,23 0,23 C-8,23 -15,17 -15,6 C-15,-2 -13,-10 -5,-14Z" fill="rgba(209,250,229,0.22)" stroke="rgba(167,243,208,0.88)" stroke-width="1.5"/>' +
    '<path d="M-13,3 C-7,-1 7,6 13,2 C14,15 8,21 0,21 C-8,21 -14,15 -13,3Z" fill="url(#hvl' + uid + ')" opacity="0.94"/>' +
    '<path d="M-9,-6 C-11,0 -11,6 -9,11" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" opacity="0.72"/>' +
    '</g></svg>';
}

function throwHealingVial(fx, from, to, ms) {
  const layer = fx.top(healingVialHtml(fx.uid(), 32), ms + 80);
  const lift = Math.max(75, Math.hypot(to.x - from.x, to.y - from.y) * 0.34);
  const ctrl = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - lift };
  const spinDeg = (to.x >= from.x ? 1 : -1) * 480;
  const frames = [];
  for (let k = 0; k <= 16; k++) {
    const t = k / 16, p = bez(from, ctrl, to, t);
    frames.push({
      transform: 'translate(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px) rotate(' + (spinDeg * t).toFixed(0) + 'deg) scale(' + (0.65 + 0.38 * t).toFixed(3) + ')',
      opacity: k === 0 ? 0 : 1,
    });
  }
  layer.firstChild.animate(frames, { duration: ms, easing: 'cubic-bezier(0.35,0,0.65,1)', fill: 'both' });
  trail(fx, from, ctrl, to, { color: '#6ee7b7', width: 7, ms });
  particles(fx, Array.from({ length: 12 }, (_, i) => {
    const p = bez(from, ctrl, to, (i + 1) / 13);
    return { x: p.x, y: p.y, dx: rnd(-10, 10), dy: rnd(-20, -6), size: rnd(6, 11), color: pick(['#34d399', '#fde68a', '#6ee7b7']), core: '#fef9c3', s0: 1, s1: 0.25, dur: rnd(340, 500), delay: ms * (i + 1) / 13 };
  }), ms + 520);
  return layer;
}

function tuningForkHtml(uid, x, y, size = 76) {
  return '<svg class="arcane-rht-fork-vib" width="' + size + '" height="' + size + '" viewBox="-40 -50 80 90" style="position:absolute;left:' + x + 'px;top:' + y + 'px;overflow:visible;pointer-events:none;will-change:transform,opacity;">' +
    '<defs><linearGradient id="tfg' + uid + '" x1="0" y1="-44" x2="0" y2="34" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f8fafc"/><stop offset="0.55" stop-color="#67e8f9"/><stop offset="1" stop-color="#fde68a"/></linearGradient>' +
    '<filter id="tff' + uid + '" x="-70%" y="-70%" width="240%" height="240%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter></defs>' +
    '<g filter="url(#tff' + uid + ')">' +
    '<path d="M-11,-40 L-11,-8 C-11,4 -3,9 0,10 C3,9 11,4 11,-8 L11,-40" fill="none" stroke="url(#tfg' + uid + ')" stroke-width="4.2" stroke-linecap="round"/>' +
    '<path d="M0,10 L0,30" fill="none" stroke="url(#tfg' + uid + ')" stroke-width="4.5" stroke-linecap="round"/>' +
    '<circle cx="0" cy="-18" r="5.5" fill="#e0f2fe" opacity="0.85"/>' +
    '</g></svg>';
}

// ---------- 3. Demo 演练舞台区域与状态回调（移植时剥离） ----------
const demoRegions = [];
let demoRegionSeq = 0;

function makeCircleCells(cx, cy, radius) {
  const cells = [];
  const r2 = radius * radius + 0.05;
  for (let col = 2; col <= 21; col++) {
    for (let row = 1; row <= 13; row++) {
      const dx = (col + 0.5) - cx, dy = (row + 0.5) - cy;
      if (dx * dx + dy * dy <= r2) cells.push({ col, row });
    }
  }
  return cells;
}

function syncDemoRegions() {
  stage.director.syncRegions(demoRegions.map(r => structuredClone(r)));
}

function spawnTestFog() {
  for (let i = demoRegions.length - 1; i >= 0; i--) {
    if (demoRegions[i].type === 'fog') demoRegions.splice(i, 1);
  }
  const c = { x: 11.5, y: 11.0 };
  demoRegions.push({
    id: 'demo-fog-' + (++demoRegionSeq),
    type: 'fog',
    center: c,
    radius: 4,
    cells: makeCircleCells(c.x, c.y, 4),
    endAt: 999999,
  });
  syncDemoRegions();
  stage.shell.showLog('🌫️ 已铺设测试浓雾（中心 (11.5, 11.0)，半径 4m，用于检验 3m 裁切）');
}

function trimFogInRadius(center, radius) {
  const r2 = radius * radius + 0.05;
  let removedCells = 0;
  for (let i = demoRegions.length - 1; i >= 0; i--) {
    const reg = demoRegions[i];
    if (reg.type !== 'fog') continue;
    const before = reg.cells.length;
    reg.cells = reg.cells.filter(k => {
      const dx = (k.col + 0.5) - center.x, dy = (k.row + 0.5) - center.y;
      return dx * dx + dy * dy > r2;
    });
    removedCells += before - reg.cells.length;
    if (!reg.cells.length) demoRegions.splice(i, 1);
  }
  syncDemoRegions();
  return removedCells;
}

function setUnitDownDemo(unitId, down) {
  const u = stage.getUnits().find(x => x.id === unitId);
  if (!u) return;
  u.bars.hp = down ? 0 : u.ref.maxHp;
  const view = stage.shell;
  if (view && view.renderHeroes) view.renderHeroes(stage.getUnits());
  // 更新地图单位节点视觉态
  const nodes = document.querySelectorAll('[data-arcane-target-id]');
  nodes.forEach(el => {
    if (el.dataset.arcaneTargetId === unitId) {
      el.classList.toggle('t-unit-down-demo', !!down);
    }
  });
}

// ===== 新特效编写区 BEGIN（定稿后可直接原样拷入 tactics/src/fx-library.mjs） =====
const CUSTOM_FX_ENTRIES = [
  // 1. 【救援】 L2 中量（1120ms · 暖金青白）：起手双轨牵引 → #353/#098 护幕扶起 → 星尘余韵
  {
    id: 'rescue-lift',
    grade: 'L2',
    fxTags: ['救援'],
    timeline: { chargeMs: 280, totalMs: 1120, fullscreen: false, darken: false },
    cues: [{ key: 'sfx_rescue_aura', vol: 0.64 }, { key: 'sfx_rescue_bloom', vol: 0.68 }],
    prepareKeys() { return []; },
    async play(ctx) {
      const { fx, hits, result } = ctx;
      await ensureDemoAudio(ctx, ['sfx_rescue_aura', 'sfx_rescue_bloom']);
      const targetId = hits[0]?.targetId || result.aim?.targetId || ctx.casterId;
      const casterPt = worldPx(ctx.centerOf(ctx.casterId));
      const targetPt = worldPx(ctx.centerOf(targetId) || result.aim);
      const ctrl = { x: (casterPt.x + targetPt.x) / 2, y: Math.min(casterPt.y, targetPt.y) - 1.2 * PX };

      // ① 起手牵引（0–280ms）：共享贝塞尔双轨光丝 + 目标脚底暖金同心符文环
      fx.sfx('sfx_rescue_aura', 0.64);
      trail(fx, casterPt, ctrl, targetPt, { color: '#fbbf24', width: 5, ms: 280 });
      flyOrb(fx, casterPt, ctrl, targetPt, { size: 28, color: '#38bdf8', core: '#fffbeb', ms: 280, s0: 0.5, s1: 1.1, fade: true });
      const rune = fx.ground(runeHtml(fx.uid(), targetPt.x, targetPt.y + 8, 1.35 * PX, '#fbbf24', '#e0f2fe', '✦✧✦✧'), 960);
      grow(rune.firstChild, { ms: 960, s0: 0.35, s1: 1, hold: 0.68 });
      spin(rune.querySelector('[data-fx=spin]'), 120, 960);
      if (!(await ctx.wait(280))) return false;

      // ② 爆发扶起（280–720ms）：#353 暖金光环缠绕 + #098 青蓝伞状护幕 + 扶起回亮
      fx.sfx('sfx_rescue_bloom', 0.68);
      webm(ctx, '353.webm', targetPt.x, targetPt.y - 6, 3.2 * PX, { ms: 900, rate: 1.55, opacity: 0.95 });
      webm(ctx, '098.webm', targetPt.x, targetPt.y - 16, 3.6 * PX, { ms: 840, rate: 1.4, opacity: 0.85 });
      fx.top(ringHtml(targetPt.x, targetPt.y, 2.5 * PX, 'rgba(254,240,138,0.92)', 'rgba(56,189,248,0.52)'), 480)
        .firstChild.animate([{ transform: 'scale(0.2)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 460, easing: 'cubic-bezier(0.15,0.8,0.3,1)', fill: 'forwards' });
      particles(fx, Array.from({ length: 22 }, () => {
        const a = rnd(0, TAU), d = rnd(0.25, 1.05) * PX;
        return { x: targetPt.x + Math.cos(a) * d * 0.5, y: targetPt.y + 10, dx: Math.cos(a) * d * 0.6, dy: -rnd(28, 72), size: rnd(6, 12), color: pick(['#fbbf24', '#38bdf8', '#fde68a']), core: '#ffffff', s0: 0.9, s1: 0.25, dur: rnd(520, 780), delay: rnd(0, 120) };
      }), 840);
      ctx.after(120, () => {
        setUnitDownDemo(targetId, false);
        const sp = ctx.avHost?.host?.spriteOf?.(targetId);
        if (sp) sp.animate([{ filter: 'brightness(2) drop-shadow(0 0 12px #fbbf24)' }, { filter: 'none' }], { duration: 420 });
        (result.effects || []).forEach(e => ctx.revealEffect(e, true));
        floatText(fx, targetPt.x, targetPt.y - 36, '✨ 救援 · 扶起 +1 HP', '#fef3c7', '#b45309', { ms: 860, size: 14 });
      });
      return ctx.wait(840);
    },
  },

  // 2. 【共生愈合雾】 L3 重量（2350ms · 清透翡翠 + 淡金）：全屏色罩蓄势 → 抛瓶 → 收(100ms) → #207/#313 铺场 + 常驻heal领域
  {
    id: 'symbiotic-healing-mist',
    grade: 'L3',
    fxTags: ['共生愈合雾'],
    regionTypes: ['heal'],
    timeline: { chargeMs: 900, totalMs: 2350, fullscreen: true, darken: false },
    cues: [{ key: 'sfx_heal_mist_charge', vol: 0.56 }, { key: 'sfx_heal_mist_bloom', vol: 0.68 }, { key: 'sfx_heal_mist_pad', vol: 0.52 }],
    prepareKeys() { return []; },
    async play(ctx) {
      const { fx, result } = ctx;
      await ensureDemoAudio(ctx, ['sfx_heal_mist_charge', 'sfx_heal_mist_bloom', 'sfx_heal_mist_pad']);
      const region = (result.events || []).find(ev => ev.type === 'region-created')?.region || null;
      const shape = result.query?.shape || {};
      const bm = region ? region.center : (shape.center || result.aim);
      const R = (region ? region.radius : (shape.radius || 3)) * PX;
      const c = worldPx(ctx.centerOf(ctx.casterId)), b = worldPx(bm);
      const MIST_C = 'rgba(16,185,129,0.52)', MIST_CORE = 'rgba(110,231,183,0.56)'; // 同色系中心，杜绝白芯黑圈

      // ① 蓄势（0–900ms）：L3 翡翠金全屏色罩 + 施法阵 + 粒子汇聚 + 投掷药瓶
      fx.sfx('sfx_heal_mist_charge', 0.56);
      tint(fx, 'radial-gradient(circle at 50% 55%,rgba(16,185,129,0.28),rgba(6,78,59,0.72))', { inMs: 650, holdMs: 1200, outMs: 500, peak: 0.36 });
      const rune = fx.ground(runeHtml(fx.uid(), c.x, c.y, 1.65 * PX, '#10b981', '#fde68a', 'ᛒᛖᚱᚲᚨᚾᛟ'), 1350);
      grow(rune.firstChild, { ms: 1350, s0: 0.3, s1: 1, hold: 0.72 });
      spin(rune.querySelector('[data-fx=spin]'), 140, 1350, 'cubic-bezier(0.3,0,0.2,1)');
      particles(fx, Array.from({ length: 20 }, () => {
        const a = rnd(0, TAU), d = rnd(1.5, 2.4) * PX;
        return { x: c.x + Math.cos(a) * d, y: c.y - 10 + Math.sin(a) * d, dx: -Math.cos(a) * d, dy: -Math.sin(a) * d, size: rnd(7, 14), color: pick(['#34d399', '#fde68a', '#6ee7b7']), core: '#fef9c3', s0: 1, s1: 0.2, o0: 0.9, dur: rnd(460, 720), delay: rnd(0, 220), ease: 'cubic-bezier(0.5,0,0.8,0.6)' };
      }), 900);
      const tele = fx.ground(ringHtml(b.x, b.y, R * 2, 'rgba(110,231,183,0.45)', 'rgba(253,230,138,0.3)'), 1100);
      tele.firstChild.animate([{ transform: 'scale(1.15)', opacity: 0 }, { transform: 'scale(1)', opacity: 0.78 }], { duration: 820, fill: 'forwards' });
      ctx.after(520, () => throwHealingVial(fx, { x: c.x, y: c.y - 22 }, b, 380));
      if (!(await ctx.wait(900))) return false;

      // 收（900–1000ms）
      tele.firstChild.animate([{ transform: 'scale(1)', opacity: 0.78 }, { transform: 'scale(0.1)', opacity: 1 }], { duration: 100, fill: 'forwards' });
      if (!(await ctx.wait(100))) return false;
      tele.remove();

      // ② 爆发铺场（1000–1550ms）：#207 翠莲光柱 + #313 淡金微粒 + 柔雾扩张 + 揭示常驻治疗领域
      fx.sfx('sfx_heal_mist_bloom', 0.68);
      ctx.after(80, () => fx.sfx('sfx_heal_mist_pad', 0.52));
      fx.shake('light');
      ctx.atmos?.burst();
      webm(ctx, '207.webm', b.x, b.y - 18, R * 2.1, { ms: 1650, opacity: 0.94, cover: R * 2.1 });
      webm(ctx, '313.webm', b.x, b.y, R * 2.4, { ms: 1650, opacity: 0.88, cover: R * 2.4 });
      fx.top(ringHtml(b.x, b.y, R * 2.15, 'rgba(254,240,138,0.82)', 'rgba(52,211,153,0.45)'), 620)
        .firstChild.animate([{ transform: 'scale(0.12)', opacity: 1 }, { transform: 'scale(1)', opacity: 0 }], { duration: 580, easing: 'cubic-bezier(0.1,0.8,0.3,1)', fill: 'forwards' });
      particles(fx, Array.from({ length: 24 }, () => {
        const a = rnd(0, TAU), d = rnd(0.25, 0.92) * R;
        return { x: b.x, y: b.y, dx: Math.cos(a) * d, dy: Math.sin(a) * d, size: rnd(56, 100), color: MIST_C, core: MIST_CORE, o0: 0.82, s0: 0.3, s1: 1.35, dur: rnd(680, 960), ease: 'cubic-bezier(0.1,0.7,0.3,1)' };
      }), 1050, 'ground');
      if (region) ctx.after(60, () => {
        if (!demoRegions.some(r => r.id === region.id)) demoRegions.push(region);
        ctx.revealRegion(region.id);
        syncDemoRegions();
      });

      // ③ 余韵（1550–2350ms）：范围内友军揭示 +20 HP，翡翠与淡金微粒盘旋上浮
      (result.effects || []).forEach((e, idx) => {
        ctx.after(140 + idx * 75, () => {
          ctx.revealEffect(e, true);
          const tp = worldPx(ctx.centerOf(e.targetId));
          particles(fx, Array.from({ length: 8 }, () => ({ x: tp.x + rnd(-16, 16), y: tp.y + 8, dx: rnd(-8, 8), dy: -rnd(26, 54), size: rnd(5, 9), color: pick(['#6ee7b7', '#fde68a']), core: '#fef9c3', s0: 0.9, s1: 0.25, dur: rnd(500, 760) })), 820);
        });
      });
      particles(fx, Array.from({ length: 18 }, () => {
        const a = rnd(0, TAU), d = rnd(0.2, 0.85) * R;
        return { x: b.x + Math.cos(a) * d, y: b.y + Math.sin(a) * d * 0.7, dx: rnd(-12, 12), dy: -rnd(30, 68), size: rnd(6, 11), color: pick(['#34d399', '#fde68a']), core: '#ffffff', s0: 0.9, s1: 0.2, dur: rnd(650, 950), delay: rnd(120, 480) };
      }), 1300);
      return ctx.wait(1350);
    },
  },

  // 3. 【真实之音】 L2 中量（1180ms · 清冽银白 + 冰青）：音叉悬振 → #436/#131 晶爆音浪 → 精准裁除 3m 浓雾
  {
    id: 'sound-of-truth',
    grade: 'L2',
    fxTags: ['真实之音'],
    timeline: { chargeMs: 320, totalMs: 1180, fullscreen: false, darken: false },
    cues: [{ key: 'sfx_truth_fork', vol: 0.66 }, { key: 'sfx_truth_chime', vol: 0.68 }, { key: 'sfx_truth_dispel', vol: 0.62 }, { key: 'sfx_truth_wind', vol: 0.50 }],
    prepareKeys() { return []; },
    async play(ctx) {
      const { fx, result } = ctx;
      await ensureDemoAudio(ctx, ['sfx_truth_fork', 'sfx_truth_chime', 'sfx_truth_dispel', 'sfx_truth_wind']);
      const cm = ctx.centerOf(ctx.casterId);
      const c = worldPx(cm);
      const R = (result.query?.shape?.radius || 3) * PX;

      // ① 起手悬振（0–320ms）：施法者上方 SVG 安魂曲音叉 + 内收调音环 + 432Hz 音叉起振
      fx.sfx('sfx_truth_fork', 0.66);
      const forkLayer = fx.top(tuningForkHtml(fx.uid(), c.x, c.y - 44, 72), 680);
      fx.top(ringHtml(c.x, c.y - 36, 2.2 * PX, 'rgba(103,232,249,0.65)', 'rgba(248,250,252,0.4)'), 340)
        .firstChild.animate([{ transform: 'scale(1.2)', opacity: 0 }, { transform: 'scale(0.18)', opacity: 0.95 }], { duration: 310, easing: 'cubic-bezier(0.5,0,0.8,0.6)', fill: 'forwards' });
      if (!(await ctx.wait(320))) return false;
      forkLayer.firstChild?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' });

      // ② 爆发破雾（320–780ms）：#436 晶爆音浪 + #131 冷青波环 + 同心音波 + 裁除 3m 浓雾
      fx.sfx('sfx_truth_chime', 0.68);
      ctx.after(40, () => fx.sfx('sfx_truth_dispel', 0.62));
      ctx.after(140, () => fx.sfx('sfx_truth_wind', 0.50));
      fx.shake('light');
      webm(ctx, '436.webm', c.x, c.y, R * 2.25, { ms: 920, rate: 1.35, opacity: 0.95, cover: R * 2.25 });
      webm(ctx, '131.webm', c.x, c.y, R * 2.1, { ms: 760, rate: 1.0, opacity: 0.9, cover: R * 2.1 });
      [0, 120].forEach(d => {
        fx.top(ringHtml(c.x, c.y, R * 2.05, 'rgba(248,250,252,0.9)', 'rgba(34,211,238,0.45)'), 560 + d)
          .firstChild.animate([{ transform: 'scale(0.1)', opacity: 1 }, { transform: 'scale(1.05)', opacity: 0 }], { duration: 520, delay: d, easing: 'cubic-bezier(0.12,0.8,0.28,1)', fill: 'both' });
      });

      // 裁切 3m 内技能浓雾格
      ctx.after(90, () => {
        const cleared = trimFogInRadius(cm, result.query?.shape?.radius || 3);
        floatText(fx, c.x, c.y - 42, cleared > 0 ? '🔊 真实之音 · 驱雾 ' + cleared + ' 格' : '🔊 真实之音 · 共鸣清场', '#e0f2fe', '#0284c7', { ms: 880, size: 14 });
      });

      // ③ 余韵（780–1180ms）：冰青银白碎晶星尘上扬
      particles(fx, Array.from({ length: 24 }, () => {
        const a = rnd(0, TAU), d = rnd(0.3, 1.0) * R;
        return { x: c.x + Math.cos(a) * d * 0.4, y: c.y + Math.sin(a) * d * 0.4, dx: Math.cos(a) * d * 0.7, dy: Math.sin(a) * d * 0.5 - rnd(14, 34), size: rnd(5, 10), color: pick(['#f8fafc', '#67e8f9', '#fde68a']), core: '#ffffff', s0: 1, s1: 0.2, dur: rnd(460, 740), delay: rnd(40, 180) };
      }), 840);
      return ctx.wait(860);
    },
  },
];
// ===== 新特效编写区 END =====

// ---------- 4. 演练卡片与交互控制区（仅驱动 Demo，不参与移植） ----------
const CARDS = [
  {
    name: '救援（扶起友方）',
    level: 'L2',
    description: '1.12s 局部 · #353暖金缠绕 + #098青蓝护幕 · 实录音效',
    fxTag: '救援',
    casterId: 'h:埃利奥特',
    targetIds: ['h:玛德琳'],
    noDamage: true,
    range: { type: '单体', castRange: 2 },
    extraEffects: [{ kind: 'heal', targetId: 'h:玛德琳', value: 1 }],
  },
  {
    name: '共生愈合雾',
    level: 'L3',
    description: '2.35s 全屏铺场 · 抛瓶 + #207翠莲 + #313金尘 + heal领域',
    fxTag: '共生愈合雾',
    casterId: 'h:索恩',
    targetIds: ['h:索恩', 'h:弗兰克', 'h:埃利奥特', 'h:玛德琳'],
    aim: { x: 12, y: 11 },
    noDamage: true,
    range: { type: '爆炸', castRange: 6, radius: 3 },
    extraEffects: [
      { kind: 'heal', targetId: 'h:索恩', value: 20 },
      { kind: 'heal', targetId: 'h:弗兰克', value: 20 },
      { kind: 'heal', targetId: 'h:埃利奥特', value: 20 },
      { kind: 'heal', targetId: 'h:玛德琳', value: 20 },
    ],
  },
  {
    name: '真实之音（驱雾）',
    level: 'L2',
    description: '1.18s 局部 3m · 音叉悬振 + #436晶爆 + #131波环 · 裁雾',
    fxTag: '真实之音',
    casterId: 'h:埃利奥特',
    targetIds: ['h:埃利奥特'],
    noDamage: true,
    range: { type: '圆形', radius: 3 },
  },
];

// 封装带领域/状态联动的演练入口
async function playRhtCard(card) {
  if (card.fxTag === '救援') {
    setUnitDownDemo('h:玛德琳', true);
    await stage.playCard(card);
    return;
  }
  if (card.fxTag === '真实之音') {
    if (!demoRegions.some(r => r.type === 'fog')) spawnTestFog();
    await stage.playCard(card);
    return;
  }
  if (card.fxTag === '共生愈合雾') {
    const bm = card.aim || { x: 12, y: 11 };
    const healRegion = {
      id: 'demo-heal-' + (++demoRegionSeq),
      type: 'heal',
      center: bm,
      radius: 3,
      cells: makeCircleCells(bm.x, bm.y, 3),
      endAt: 999999,
    };
    const res = {
      ok: true,
      casterId: card.casterId,
      skill: { name: card.name, fxTag: card.fxTag, damageType: '法术', power: 0, range: card.range, regionEffect: { type: 'heal' } },
      aim: bm,
      query: { ok: true, aim: bm, shape: { type: '爆炸', center: bm, radius: 3 }, cells: healRegion.cells },
      hits: [],
      effects: card.extraEffects || [],
      events: [{ type: 'region-created', region: healRegion }],
    };
    stage.director.holdRegions(res);
    await stage.director.playAttack(res);
    return;
  }
  await stage.playCard(card);
}

function mountDemoToolbar() {
  const { menuBox, listWrap, activeHeroName } = stage.els;
  if (activeHeroName) activeHeroName.textContent = '新技能特效演练 · 救援/愈合雾/真实之音';
  const bar = document.createElement('div');
  bar.className = 'vfx-rht-toolbar';
  const actions = [
    { label: '🩹 置玛德琳倒地', fn: () => { setUnitDownDemo('h:玛德琳', true); stage.shell.showLog('已将玛德琳置为倒地态，可点【救援】'); } },
    { label: '🌫️ 铺设测试浓雾', fn: () => spawnTestFog() },
    { label: '🧹 清空场地领域', fn: () => { demoRegions.length = 0; syncDemoRegions(); stage.shell.showLog('已清空场上演示领域'); } },
  ];
  for (const a of actions) {
    const b = document.createElement('button');
    b.className = 'vfx-rht-btn';
    b.textContent = a.label;
    b.onclick = a.fn;
    bar.appendChild(b);
  }
  menuBox.insertBefore(bar, listWrap);
}

function renderRhtCards() {
  const { listWrap, subLabel } = stage.els;
  listWrap.replaceChildren();
  if (subLabel) subLabel.textContent = `已配置 ${CARDS.length} 项`;
  for (const card of CARDS) {
    const btn = document.createElement('button');
    btn.className = 'vfx-demo-card';
    btn.style.cssText = 'width:100%;padding:6px 8px;background:rgba(15,23,42,0.85);border:1px solid rgba(51,65,85,0.8);border-radius:8px;text-align:left;color:#f1f5f9;cursor:pointer;transition:border-color .15s;';
    btn.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:6px;"><span style="font-size:12px;font-weight:700;"></span><span style="font-size:10px;padding:1px 5px;border-radius:4px;border:1px solid rgba(34,211,238,0.5);color:#67e8f9;"></span></div><div style="font-size:10px;color:#94a3b8;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div>';
    const spans = btn.querySelectorAll('span');
    spans[0].textContent = card.name;
    spans[1].textContent = card.level;
    btn.lastElementChild.textContent = card.description;
    btn.addEventListener('click', () => playRhtCard(card));
    listWrap.appendChild(btn);
  }
}

stage.setResetHook(() => {
  demoRegions.length = 0;
  syncDemoRegions();
  setUnitDownDemo('h:玛德琳', false);
  renderRhtCards();
});

stage.boot({
  customEntries: CUSTOM_FX_ENTRIES,
  cards: CARDS,
  onReady: () => {
    mountDemoToolbar();
    renderRhtCards();
    // 校验 3 条目的预算合规情况并输出到控制台/日志
    const report = CUSTOM_FX_ENTRIES.map(e => ({ id: e.id, grade: e.grade, ...stage.checkBudget(e) }));
    console.log('[demo-rht-vfx] budget check:', report);
  },
});
