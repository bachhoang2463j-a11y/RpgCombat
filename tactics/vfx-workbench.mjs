// ==========================================
// 战棋新特效研发工作台（多文件开发入口 · 纯明文小文件）
// 本地静态服务打开 tactics/vfx-template.html 时加载本文件。
// ==========================================
import { installVfxTemplateStage } from './src/vfx-template-host.mjs';
import {
  PX, worldPx, bez, orbHtml, particles, glowDefs, runeHtml, ringHtml,
  flyOrb, trail, floatText, tint, worldDarken, playWebmFx as webm, spin, grow,
} from './src/vfx-primitives.mjs';

const yamlText = await (await fetch('../doc/tactics/' + encodeURIComponent('典型对局-战棋版.yaml'))).text();
const stage = installVfxTemplateStage(document.getElementById('tactics-app'), { yamlText });

// ===== 新特效编写区 BEGIN（定稿后直接原样拷入 tactics/src/fx-library.mjs） =====
// 可用工具：PX, worldPx, bez, orbHtml, particles, glowDefs, runeHtml, ringHtml, flyOrb, trail, floatText, tint, worldDarken, webm, spin, grow
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const deg = rad => rad * 180 / Math.PI;
const ICE = { white: '#ffffff', mist: '#e0f2fe', cyan: '#7dd3fc', blue: '#38bdf8', deep: '#0284c7', abyss: '#082f49' };

function localAssetUrl(relPath) {
  return '../' + relPath.split('/').map(seg => encodeURIComponent(seg)).join('/');
}

// 播放工作区本地 WebM 透明通道特效（支持角度旋转与透视压扁，并自动随层生命周期回收）
function playLocalWebm(ctx, numStr, x, y, width, { ms = 1000, rate = 1, opacity = 0.95, angleDeg = 0, scaleY = 1, where = 'top' } = {}) {
  const url = localAssetUrl('技能特效【PNG序列】/技能特效【PNG序列】/webm_outputs/' + numStr + '.webm');
  const layer = ctx.fx[where]('', ms + 80);
  const wrap = document.createElement('div');
  wrap.style.cssText = 'position:absolute;left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px;width:' + width.toFixed(0) + 'px;pointer-events:none;' +
    'transform:translate(-50%,-50%) rotate(' + angleDeg.toFixed(1) + 'deg) scaleY(' + scaleY + ');mix-blend-mode:screen;opacity:' + opacity + ';';
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.loop = false;
  v.playbackRate = rate;
  v.style.cssText = 'display:block;width:100%;height:auto;pointer-events:none;';
  const release = () => {
    v.pause();
    v.removeAttribute('src');
    v.load();
    wrap.remove();
  };
  v.onended = release;
  v.onerror = release;
  v.src = url;
  wrap.appendChild(v);
  layer.appendChild(wrap);
  const p = v.play();
  if (p && typeof p.catch === 'function') p.catch(() => {});
  return wrap;
}

// 播放工作区本地 Octopath 战斗音效（编码 # / ; / 空格，支持并发叠音与静音兜底）
const _localAudioCache = new Map();
function playLocalSfx(relPath, vol = 0.65, rate = 1) {
  try {
    const url = localAssetUrl(relPath);
    let base = _localAudioCache.get(url);
    if (!base) {
      base = new Audio(url);
      base.preload = 'auto';
      _localAudioCache.set(url, base);
    }
    const a = base.cloneNode();
    a.volume = Math.max(0, Math.min(1, vol));
    a.playbackRate = rate;
    const p = a.play();
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch (_) {}
}

// 本地音效路径常量
const SFX_OMEN_ENEMY = '资源/octopath-battle-sfx/Enemy/Enemy/#524 (se_bat_enemy_ability_omen).wav';
const SFX_OMEN_ICE = '资源/octopath-battle-sfx/Abilities/Abilities/#214 (se_bat_ability_shaman_04_02; se_bat_omen_ice).wav';
const SFX_WHOOSH_THRUST = '资源/octopath-battle-sfx/Attack_Sounds/ATK/#321 (se_bat_atk_spear_01; se_bat_mt_atk_1170; se_bat_mt_spear_950; se_bat_mt_whoosh_1130).wav';
const SFX_CHARGE_BLOW = '资源/octopath-battle-sfx/Boss/Boss/#395 (se_bat_boss_enemy_ability_hukitobasu).wav';
const SFX_DMG_BLOW = '资源/octopath-battle-sfx/Damage/Damage/#464 (se_bat_atk_axe_03; se_bat_damage_blow01; se_bat_damage_blow03; se_bat_damage_blow04).wav';
const SFX_WIND_SLASH = '资源/octopath-battle-sfx/Boss/Boss/#451 (se_bat_boss_enemy_ability_windslash).wav';
const SFX_SWEEP = '资源/octopath-battle-sfx/Boss/Boss/#230 (se_bat_boss_enemy_ability_nagiharai).wav';
const SFX_CLAW_TEAR = '资源/octopath-battle-sfx/Damage/Damage/#484 (se_bat_atk_hikkakimawashi; se_bat_damage_slash02; se_bat_damage_slash03).wav';
const SFX_DMG_ICE2 = '资源/octopath-battle-sfx/Damage/Damage/#475 (se_bat_damage_ice02).wav';
const SFX_ICE_BURST3 = '资源/octopath-battle-sfx/Enemy/Enemy/#515 (se_bat_enemy_ability_ice3).wav';
const SFX_ICE_BURST4 = '资源/octopath-battle-sfx/Enemy/Enemy/#516 (se_bat_enemy_ability_ice4).wav';
const SFX_PIERCE_SPIKE = '资源/octopath-battle-sfx/Damage/Damage/#487 (se_bat_damage_tukisasu1).wav';
const SFX_DMG_ICE1 = '资源/octopath-battle-sfx/Damage/Damage/#474 (se_bat_damage_ice01).wav';

// 冰晶碎裂与霜痕辅助原语
function frostClawMarks(fx, p, angleDeg, ms = 620) {
  const uid = fx.uid();
  const html = '<svg viewBox="-60 -60 120 120" width="120" height="120" style="position:absolute;left:' + p.x + 'px;top:' + p.y + 'px;' +
    'transform:translate(-50%,-50%) rotate(' + angleDeg.toFixed(1) + 'deg);overflow:visible;filter:drop-shadow(0 0 6px #38bdf8);">' +
    '<defs><linearGradient id="clw' + uid + '" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffffff"/><stop offset="55%" stop-color="#7dd3fc"/><stop offset="100%" stop-color="#0284c7" stop-opacity="0"/></linearGradient></defs>' +
    '<g stroke="url(#clw' + uid + ')" stroke-linecap="round" fill="none">' +
    '<path d="M-38,-22 Q0,-6 42,14" stroke-width="5"/>' +
    '<path d="M-44,0 Q0,2 44,4" stroke-width="6.5"/>' +
    '<path d="M-38,22 Q0,10 42,-8" stroke-width="5"/>' +
    '</g></svg>';
  const l = fx.top(html, ms);
  l.firstChild.animate([
    { transform: 'translate(-50%,-50%) rotate(' + angleDeg.toFixed(1) + 'deg) scale(0.45)', opacity: 0 },
    { transform: 'translate(-50%,-50%) rotate(' + angleDeg.toFixed(1) + 'deg) scale(1.08)', opacity: 1, offset: 0.22 },
    { transform: 'translate(-50%,-50%) rotate(' + angleDeg.toFixed(1) + 'deg) scale(1.18)', opacity: 0 },
  ], { duration: ms, easing: 'cubic-bezier(0.15,0.85,0.3,1)', fill: 'forwards' });
}

function iceSpikeCluster(fx, p, R, ms = 780) {
  const spikes = Array.from({ length: 8 }, (_, i) => {
    const a = i / 8 * 360 + rnd(-10, 10);
    const h = rnd(0.55, 0.92) * R;
    const w = rnd(14, 22);
    return '<i style="position:absolute;left:' + p.x + 'px;top:' + p.y + 'px;width:' + w.toFixed(0) + 'px;height:' + h.toFixed(0) + 'px;' +
      'margin:' + (-h).toFixed(0) + 'px 0 0 ' + (-w / 2).toFixed(0) + 'px;transform-origin:50% 100%;--rot:' + a.toFixed(1) + 'deg;' +
      'clip-path:polygon(50% 0%,100% 78%,50% 100%,0% 78%);' +
      'background:linear-gradient(180deg,#ffffff 0%,#bae6fd 35%,#38bdf8 75%,#0369a1 100%);filter:drop-shadow(0 0 8px #7dd3fc);"></i>';
  }).join('');
  const l = fx.top(spikes, ms);
  [...l.children].forEach((el, idx) => {
    const r = el.style.getPropertyValue('--rot');
    const tilt = (idx % 2 ? 18 : -18);
    el.animate([
      { transform: 'rotate(' + r + ') translateY(28px) scaleY(0.1)', opacity: 0 },
      { transform: 'rotate(' + (parseFloat(r) + tilt * 0.35).toFixed(1) + 'deg) translateY(-6px) scaleY(1.08)', opacity: 1, offset: 0.26 },
      { transform: 'rotate(' + (parseFloat(r) + tilt * 0.6).toFixed(1) + 'deg) translateY(0px) scaleY(0.96)', opacity: 0.92, offset: 0.65 },
      { transform: 'rotate(' + (parseFloat(r) + tilt).toFixed(1) + 'deg) translateY(10px) scaleY(0.4)', opacity: 0 },
    ], { duration: ms, delay: (idx % 4) * 28, easing: 'cubic-bezier(0.18,0.85,0.3,1)', fill: 'both' });
  });
}

const CUSTOM_FX_ENTRIES = [
  // 1. 凛风破阵冲 L2（冲撞 · 直线 6m×2m 自身冲锋 + 沿冲锋向击退 2m）
  {
    id: 'itakua-gale-charge', grade: 'L2', fxTags: ['凛风破阵冲'],
    timeline: { chargeMs: 320, totalMs: 1180, fullscreen: false, darken: false },
    cues: [{ key: 'ot_ice_omen', vol: 0.56 }, { key: 'frost_crystal_impact_fs550267', vol: 0.70 }, { key: 'mx_deep_impact', vol: 0.68 }],
    prepareKeys() { return this.cues.map(c => c.key); },
    async play(ctx) {
      const { fx, hits, charge } = ctx;
      const view = ctx.sandbox?.getUnitView?.();
      const fp = charge?.footprint || view?.nodes.get(ctx.casterId)?.unit?.footprint || { width: 2, height: 2 };
      const K = Math.max(fp.width, fp.height);
      const from = charge ? { x: charge.from.col + fp.width / 2, y: charge.from.row + fp.height / 2 } : ctx.centerOf(ctx.casterId);
      const aimTarget = hits[0] ? ctx.centerOf(hits[0].targetId) : (ctx.result.aim || from);
      const rawDist = Math.hypot(aimTarget.x - from.x, aimTarget.y - from.y);
      const dir = rawDist > 0.05 ? Math.atan2(aimTarget.y - from.y, aimTarget.x - from.x) : Math.PI / 2;
      const ux = Math.cos(dir), uy = Math.sin(dir);
      const dashDist = charge ? rawDist : Math.max(5.5, Math.min(8.5, rawDist - 0.8));
      const end = charge ? { x: charge.path.at(-1).col + fp.width / 2, y: charge.path.at(-1).row + fp.height / 2 }
        : { x: from.x + ux * dashDist, y: from.y + uy * dashDist };
      const a = worldPx(from), b = worldPx(end);
      const laneW = 2 * PX, laneL = Math.hypot(b.x - a.x, b.y - a.y) + K * PX * 0.45;

      // ① 起手蓄势（0–320ms）
      playLocalSfx(SFX_OMEN_ENEMY, 0.52, 1.05);
      playLocalSfx(SFX_OMEN_ICE, 0.58, 1.0);
      if (view) view.setDisplayFacing(ctx.casterId, (deg(dir) + 90 + 360) % 360);
      const rune = fx.ground(runeHtml(fx.uid(), a.x, a.y + K * PX * 0.18, K * PX * 0.72, ICE.cyan, ICE.mist, 'ᚹᛁᚾᛞ'), 680);
      grow(rune.firstChild, { ms: 660, s0: 0.4, s1: 1, hold: 0.5, o: 0.85 });
      spin(rune.querySelector('[data-fx=spin]'), -140, 660);

      const laneWrap = fx.ground('<div style="position:absolute;left:' + a.x + 'px;top:' + a.y + 'px;width:0;height:0;transform:rotate(' + deg(dir).toFixed(2) + 'deg);">' +
        '<i style="position:absolute;left:0;top:' + (-laneW / 2) + 'px;width:' + laneL.toFixed(0) + 'px;height:' + laneW + 'px;border-radius:' + (laneW / 2) + 'px;' +
        'background:linear-gradient(90deg,rgba(56,189,248,0.42),rgba(186,230,253,0.28) 70%,transparent);box-shadow:0 0 18px rgba(56,189,248,0.35);"></i></div>', 960);
      const laneBar = laneWrap.firstChild.firstChild;
      laneBar.style.transformOrigin = '0 50%';
      laneBar.animate([{ opacity: 0, transform: 'scaleX(0.15)' }, { opacity: 1, transform: 'scaleX(1)', offset: 0.65 }, { opacity: 0.75, transform: 'scaleX(1)' }], { duration: 320, fill: 'forwards' });
      particles(fx, Array.from({ length: 18 }, () => {
        const t = rnd(0, TAU), d = rnd(0.8, 1.5) * K * PX;
        return { x: a.x + Math.cos(t) * d, y: a.y + Math.sin(t) * d * 0.65, dx: -Math.cos(t) * d * 0.9, dy: -Math.sin(t) * d * 0.58,
          size: rnd(4, 8), color: pick([ICE.cyan, ICE.mist]), core: ICE.white, s0: 1, s1: 0.25, dur: rnd(240, 310) };
      }), 340);

      if (!(await ctx.wait(320))) return false;

      // ② 高速冲撞突进（320–680ms）
      playLocalSfx(SFX_WHOOSH_THRUST, 0.68, 1.05);
      fx.shake('medium');
      const dashMs = 340;
      const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
      playLocalWebm(ctx, '078', midX, midY, Math.max(240, laneL * 0.92), { ms: 460, rate: 1.05, opacity: 0.95, angleDeg: deg(dir), where: 'top' });
      playLocalWebm(ctx, '146', a.x + ux * laneL * 0.45, a.y + uy * laneL * 0.45, Math.max(180, laneL * 0.65), { ms: 380, rate: 1.1, opacity: 0.9, angleDeg: deg(dir), where: 'top' });

      // 残影与寒霜地面轨迹
      for (let step = 0; step <= 8; step++) {
        const k = step / 8;
        ctx.after(Math.round(k * dashMs), () => {
          const cx = from.x + (end.x - from.x) * k, cy = from.y + (end.y - from.y) * k;
          if (!charge && view) view.setDisplayPos(ctx.casterId, cx, cy);
          const px = a.x + (b.x - a.x) * k, py = a.y + (b.y - a.y) * k;
          if (step % 2 === 0) {
            fx.top(ringHtml(px, py, K * PX * 0.95, 'rgba(224,242,254,0.55)', 'rgba(56,189,248,0.25)'), 340).firstChild
              .animate([{ transform: 'scale(0.85)', opacity: 0.7 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 320, fill: 'forwards' });
          }
          // 速度线
          fx.top('<i style="position:absolute;left:' + (px - ux * 24).toFixed(1) + 'px;top:' + (py + rnd(-34, 34)).toFixed(1) + 'px;width:90px;height:2.5px;' +
            'transform-origin:0 50%;transform:rotate(' + deg(dir + Math.PI).toFixed(1) + 'deg);background:linear-gradient(90deg,#ffffff,rgba(125,211,252,0.5),transparent);mix-blend-mode:screen;"></i>', 240)
            .firstChild.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
        });
      }

      const triggerImpact = (pWorld, targetId) => {
        playLocalSfx(SFX_CHARGE_BLOW, 0.72, 1.0);
        playLocalSfx(SFX_DMG_BLOW, 0.68, 1.0);
        fx.shake('heavy');
        playLocalWebm(ctx, '131', pWorld.x, pWorld.y, 170, { ms: 620, rate: 1.15, opacity: 0.95, where: 'top' });
        fx.top(orbHtml(pWorld.x, pWorld.y, 92, 'rgba(186,230,253,0.8)', '#ffffff'), 280).firstChild
          .animate([{ transform: 'scale(0.35)', opacity: 1 }, { transform: 'scale(1.3)', opacity: 0 }], { duration: 260, fill: 'forwards' });
        particles(fx, Array.from({ length: 14 }, () => {
          const ang = dir + rnd(-0.95, 0.95), dist = rnd(30, 85);
          return { x: pWorld.x, y: pWorld.y, dx: Math.cos(ang) * dist, dy: Math.sin(ang) * dist,
            size: rnd(4, 9), color: pick([ICE.mist, ICE.cyan, ICE.blue]), core: ICE.white, s0: 1, s1: 0.2, dur: rnd(320, 480) };
        }), 520);
        if (targetId) {
          ctx.reveal(targetId);
          // 演练态轻量击退视觉反馈
          if (!charge && view) {
            const tc = ctx.centerOf(targetId);
            view.setDisplayPos(targetId, tc.x + ux * 1.1, tc.y + uy * 1.1);
          }
        }
      };

      if (charge) {
        const ok = await ctx.playCharge(step => {
          const c = charge.path[Math.min(step, charge.path.length - 1)];
          triggerImpact(worldPx({ x: c.col + fp.width / 2, y: c.row + fp.height / 2 }), null);
        });
        if (!ok) return false;
      } else {
        hits.forEach((h, i) => {
          ctx.after(140 + i * 95, () => triggerImpact(worldPx(ctx.centerOf(h.targetId)), h.targetId));
        });
        if (!(await ctx.wait(360))) return false;
      }

      // ③ 刹停余韵（680–1180ms）
      laneBar.animate([{ opacity: 0.75 }, { opacity: 0 }], { duration: 360, fill: 'forwards' });
      fx.ground(ringHtml(b.x, b.y, K * PX * 1.4, 'rgba(224,242,254,0.65)', 'rgba(56,189,248,0.2)'), 480).firstChild
        .animate([{ transform: 'scale(0.3)', opacity: 0.9 }, { transform: 'scale(1.1)', opacity: 0 }], { duration: 460, fill: 'forwards' });
      particles(fx, Array.from({ length: 16 }, () => {
        const ang = dir + rnd(-0.7, 0.7), dist = rnd(24, 72);
        return { x: b.x + ux * 20, y: b.y + uy * 20, dx: Math.cos(ang) * dist, dy: Math.sin(ang) * dist,
          size: rnd(12, 24), color: 'rgba(224,242,254,0.4)', core: 'rgba(255,255,255,0.55)', s0: 0.6, s1: 1.4, dur: rnd(380, 500) };
      }), 500, 'ground');
      return ctx.wait(500);
    },
  },

  // 2. 霜爪裂风斩 L2（扇形横扫 · 120° / 半径 4m）
  {
    id: 'itakua-frost-cleave', grade: 'L2', fxTags: ['霜爪裂风斩'],
    timeline: { chargeMs: 300, totalMs: 1150, fullscreen: false, darken: false },
    cues: [{ key: 'aoe_wind_spin_fs772867', vol: 0.54 }, { key: 'claw_bloody_blade_fs323526', vol: 0.68 }, { key: 'slash_whoosh_hit_fs434873', vol: 0.65 }],
    prepareKeys() { return this.cues.map(c => c.key); },
    async play(ctx) {
      const { fx, hits } = ctx;
      const view = ctx.sandbox?.getUnitView?.();
      const t0 = hits[0] ? ctx.centerOf(hits[0].targetId) : (ctx.result.aim || ctx.centerOf(ctx.casterId));
      let origin = ctx.centerOf(ctx.casterId);
      const rawD = Math.hypot(t0.x - origin.x, t0.y - origin.y);
      // 靶场默认站位较远时，演练前平滑踏步切入目标群前 2.6m 挥出 4m 扇形
      if (rawD > 4.6 && view) {
        const ang = Math.atan2(t0.y - origin.y, t0.x - origin.x);
        origin = { x: t0.x - Math.cos(ang) * 2.6, y: t0.y - Math.sin(ang) * 2.6 };
        view.setDisplayPos(ctx.casterId, origin.x, origin.y);
      }
      const o = worldPx(origin), R = 4 * PX;
      const dir = Math.atan2(t0.y - origin.y, t0.x - origin.x);
      if (view) view.setDisplayFacing(ctx.casterId, (deg(dir) + 90 + 360) % 360);

      // ① 扇形预警与寒芒起手（0–300ms）
      playLocalSfx(SFX_WIND_SLASH, 0.56, 1.08);
      const half = Math.PI / 3; // 60度，总120度
      const a1 = dir - half, a2 = dir + half;
      const x1 = Math.cos(a1) * R, y1 = Math.sin(a1) * R;
      const x2 = Math.cos(a2) * R, y2 = Math.sin(a2) * R;
      const uid = fx.uid();
      const fanSvg = '<svg viewBox="' + (-R - 20) + ' ' + (-R - 20) + ' ' + (R * 2 + 40) + ' ' + (R * 2 + 40) + '" width="' + (R * 2 + 40) + '" height="' + (R * 2 + 40) + '" ' +
        'style="position:absolute;left:' + o.x + 'px;top:' + o.y + 'px;transform:translate(-50%,-50%);overflow:visible;pointer-events:none;">' +
        '<defs><radialGradient id="fan' + uid + '" cx="50%" cy="50%" r="50%"><stop offset="10%" stop-color="#e0f2fe" stop-opacity="0.06"/><stop offset="75%" stop-color="#38bdf8" stop-opacity="0.34"/><stop offset="100%" stop-color="#bae6fd" stop-opacity="0.72"/></radialGradient></defs>' +
        '<path d="M0,0 L' + x1.toFixed(1) + ',' + y1.toFixed(1) + ' A' + R + ',' + R + ' 0 0 1 ' + x2.toFixed(1) + ',' + y2.toFixed(1) + ' Z" ' +
        'fill="url(#fan' + uid + ')" stroke="rgba(186,230,253,0.75)" stroke-width="2"/></svg>';
      const fanLayer = fx.ground(fanSvg, 780);
      fanLayer.firstChild.animate([{ transform: 'translate(-50%,-50%) scale(0.45)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: 0.35 }, { transform: 'translate(-50%,-50%) scale(1)', opacity: 0.75 }], { duration: 300, fill: 'forwards' });
      particles(fx, Array.from({ length: 12 }, (_, i) => {
        const a = a1 + (i / 11) * (half * 2), d = R * 0.25;
        return { x: o.x + Math.cos(a) * d, y: o.y + Math.sin(a) * d, dx: -Math.cos(a) * 18, dy: -Math.sin(a) * 18,
          size: rnd(5, 9), color: ICE.mist, core: ICE.white, s0: 1.1, s1: 0.2, dur: 270 };
      }), 300);

      if (!(await ctx.wait(300))) return false;

      // ② 三爪冰弧横扫（300–650ms）
      playLocalSfx(SFX_SWEEP, 0.70, 1.0);
      playLocalSfx(SFX_CLAW_TEAR, 0.66, 0.96);
      fx.shake('medium');
      const arcCenter = { x: o.x + Math.cos(dir) * R * 0.56, y: o.y + Math.sin(dir) * R * 0.56 };
      playLocalWebm(ctx, '385', arcCenter.x, arcCenter.y, R * 2.15, { ms: 520, rate: 1.0, opacity: 0.98, angleDeg: deg(dir) - 90, where: 'top' });
      ctx.after(75, () => {
        playLocalWebm(ctx, '017', arcCenter.x, arcCenter.y, R * 1.9, { ms: 460, rate: 1.05, opacity: 0.88, angleDeg: deg(dir) - 65, where: 'top' });
      });

      // SVG 三道错层巨爪光弧
      [0.72, 0.88, 1.02].forEach((rk, i) => {
        const rr = R * rk, sx = Math.cos(a1) * rr, sy = Math.sin(a1) * rr, ex = Math.cos(a2) * rr, ey = Math.sin(a2) * rr;
        const slash = fx.top('<svg viewBox="' + (-R - 30) + ' ' + (-R - 30) + ' ' + (R * 2 + 60) + ' ' + (R * 2 + 60) + '" width="' + (R * 2 + 60) + '" height="' + (R * 2 + 60) + '" ' +
          'style="position:absolute;left:' + o.x + 'px;top:' + o.y + 'px;transform:translate(-50%,-50%);overflow:visible;filter:drop-shadow(0 0 7px #7dd3fc);">' +
          '<path d="M' + sx.toFixed(1) + ',' + sy.toFixed(1) + ' A' + rr.toFixed(1) + ',' + rr.toFixed(1) + ' 0 0 1 ' + ex.toFixed(1) + ',' + ey.toFixed(1) + '" ' +
          'fill="none" stroke="' + (i === 1 ? '#ffffff' : '#7dd3fc') + '" stroke-width="' + (i === 1 ? 7 : 4.5) + '" stroke-linecap="round" pathLength="100" stroke-dasharray="60 140"/></svg>', 420);
        slash.querySelector('path').animate([
          { strokeDashoffset: 60, opacity: 0.95 },
          { strokeDashoffset: -45, opacity: 1, offset: 0.6 },
          { strokeDashoffset: -110, opacity: 0 },
        ], { duration: 310, delay: i * 45, easing: 'cubic-bezier(0.2,0.85,0.35,1)', fill: 'both' });
      });

      // 目标按扇面角度错拍揭示
      const sortedHits = hits.map(h => {
        const p = ctx.centerOf(h.targetId);
        const rel = Math.atan2(Math.sin(Math.atan2(p.y - origin.y, p.x - origin.x) - a1), Math.cos(Math.atan2(p.y - origin.y, p.x - origin.x) - a1));
        return { h, p: worldPx(p), rel };
      }).sort((u, v) => u.rel - v.rel);

      sortedHits.forEach((item, k) => {
        ctx.after(70 + k * 75, () => {
          playLocalSfx(SFX_DMG_ICE2, 0.62, 0.98 + k * 0.05);
          playLocalWebm(ctx, k % 2 ? '262' : '025', item.p.x, item.p.y, 130, { ms: 440, rate: 1.05, opacity: 0.95, angleDeg: deg(dir), where: 'top' });
          frostClawMarks(fx, item.p, deg(dir) - 20 + k * 14, 560);
          particles(fx, Array.from({ length: 10 }, () => {
            const ang = dir + rnd(-0.8, 0.8), d = rnd(22, 65);
            return { x: item.p.x, y: item.p.y, dx: Math.cos(ang) * d, dy: Math.sin(ang) * d,
              size: rnd(4, 8), color: pick([ICE.mist, ICE.cyan]), core: ICE.white, s0: 1, s1: 0.2, dur: 380 };
          }), 420);
          ctx.reveal(item.h.targetId);
        });
      });

      if (!(await ctx.wait(350))) return false;

      // ③ 霜痕残雪余韵（650–1150ms）
      fanLayer.firstChild.animate([{ opacity: 0.75 }, { opacity: 0 }], { duration: 380, fill: 'forwards' });
      particles(fx, Array.from({ length: 24 }, () => {
        const a = rnd(a1, a2), d = rnd(0.25, 1.0) * R;
        return { x: o.x + Math.cos(a) * d, y: o.y + Math.sin(a) * d, dx: Math.cos(a + 0.5) * 35, dy: Math.sin(a + 0.5) * 35 + 12,
          size: rnd(3, 6), color: pick([ICE.white, ICE.mist]), core: ICE.white, s0: 1, s1: 0.35, dur: rnd(360, 480) };
      }), 500);
      return ctx.wait(500);
    },
  },

  // 3. 寒渊冰棘刺 L2（指定爆炸 · 射程 12 / 半径 3m · 破土冰棘合拢 + 缓速）
  {
    id: 'itakua-abyss-spikes', grade: 'L2', fxTags: ['寒渊冰棘刺'],
    timeline: { chargeMs: 340, totalMs: 1200, fullscreen: false, darken: false },
    cues: [{ key: 'ot_ice_omen', vol: 0.56 }, { key: 'freeze01', vol: 0.64 }, { key: 'frost_crystal_impact_fs550267', vol: 0.72 }],
    prepareKeys() { return this.cues.map(c => c.key); },
    async play(ctx) {
      const { fx, hits, result } = ctx;
      const shape = result.query?.shape || {};
      const center = shape.center || result.aim || ctx.centerOf(hits[0]?.targetId || ctx.casterId);
      const b = worldPx(center), R = (shape.radius || 3) * PX;

      // ① 地表冰裂前兆（0–340ms）
      playLocalSfx(SFX_OMEN_ICE, 0.58, 0.96);
      playLocalWebm(ctx, '151', b.x, b.y, R * 2.35, { ms: 1100, rate: 1.15, opacity: 0.92, scaleY: 0.72, where: 'ground' });
      const tele = fx.ground(ringHtml(b.x, b.y, R * 2, 'rgba(224,242,254,0.55)', 'rgba(2,132,199,0.42)'), 400);
      tele.firstChild.animate([{ transform: 'scale(1.25)', opacity: 0 }, { transform: 'scale(0.95)', opacity: 0.9 }], { duration: 330, fill: 'forwards' });
      particles(fx, Array.from({ length: 14 }, () => {
        const a = rnd(0, TAU), d = rnd(0.2, 0.95) * R;
        return { x: b.x + Math.cos(a) * d, y: b.y + Math.sin(a) * d * 0.68, dx: rnd(-12, 12), dy: rnd(-28, -10),
          size: rnd(5, 10), color: pick([ICE.mist, ICE.cyan]), core: ICE.white, s0: 0.8, s1: 0.3, dur: 320 };
      }), 340);

      if (!(await ctx.wait(340))) return false;

      // ② 巨型冰棘破土合拢（340–760ms）
      playLocalSfx(SFX_ICE_BURST3, 0.72, 1.0);
      playLocalSfx(SFX_PIERCE_SPIKE, 0.68, 0.95);
      fx.shake('heavy');
      playLocalWebm(ctx, '048', b.x, b.y - 26, R * 2.2, { ms: 820, rate: 1.35, opacity: 0.98, where: 'top' });
      iceSpikeCluster(fx, b, R * 0.9, 760);
      fx.ground(ringHtml(b.x, b.y, R * 2.2, 'rgba(240,249,255,0.88)', 'rgba(56,189,248,0.4)'), 540).firstChild
        .animate([{ transform: 'scale(0.2)', opacity: 1 }, { transform: 'scale(1.06)', opacity: 0 }], { duration: 520, easing: 'cubic-bezier(0.1,0.8,0.3,1)', fill: 'forwards' });

      // 目标脚下错拍破土小冰刺 + 揭示伤害
      const order = hits.map(h => {
        const p = ctx.centerOf(h.targetId);
        return { h, p: worldPx(p), d: Math.hypot(p.x - center.x, p.y - center.y) };
      }).sort((u, v) => u.d - v.d);

      order.forEach((o, k) => {
        ctx.after(45 + k * 75, () => {
          playLocalSfx(SFX_DMG_ICE1, 0.62, 1.0 + k * 0.04);
          playLocalWebm(ctx, '200', o.p.x, o.p.y - 12, 120, { ms: 540, rate: 1.1, opacity: 0.96, where: 'top' });
          ctx.reveal(o.h.targetId);
        });
      });

      if (!(await ctx.wait(420))) return false;

      // ③ 冰棘崩解与碎晶余韵（760–1200ms）
      playLocalSfx(SFX_ICE_BURST4, 0.56, 1.1);
      playLocalWebm(ctx, '145', b.x, b.y - 12, R * 1.9, { ms: 420, rate: 1.0, opacity: 0.9, where: 'top' });
      particles(fx, Array.from({ length: 28 }, () => {
        const a = rnd(0, TAU), d = rnd(0.35, 1.2) * R;
        return { x: b.x, y: b.y - 16, dx: Math.cos(a) * d, dy: Math.sin(a) * d * 0.68 - rnd(10, 28),
          size: rnd(4, 9), color: pick([ICE.white, ICE.mist, ICE.cyan]), core: ICE.white, s0: 1.1, s1: 0.25, dur: rnd(320, 440) };
      }), 440);
      return ctx.wait(440);
    },
  },
];
// ===== 新特效编写区 END =====

// ===== 演示按钮 CARDS 区 BEGIN（仅驱动演练面板，不参与移植） =====
// casterId: 'h:埃利奥特' | 'h:弗兰克' | 'h:玛德琳' | 'h:索恩'
// targetIds: ['e:深潜者A', 'e:深潜者B', 'e:食尸鬼A', 'e:食尸鬼B', 'e:伊塔库亚的眷族', 'e:犹格索托斯之子']
const CARDS = [
  {
    name: '凛风破阵冲',
    level: 'L2',
    fxTag: '凛风破阵冲',
    damageType: '近战',
    description: '直线 6m×2m 破风冲锋 · 命中击退 2m',
    casterId: 'e:伊塔库亚的眷族',
    targetIds: ['h:索恩', 'h:弗兰克'],
    dmg: 145,
    range: { type: '直线', 长度: 6, 宽度: 2 },
  },
  {
    name: '凛风破阵冲（暴击）',
    level: 'L2',
    fxTag: '凛风破阵冲',
    damageType: '近战',
    description: '暴击演示 · 破风音障 + 冰环碎裂',
    casterId: 'e:伊塔库亚的眷族',
    targetIds: ['h:索恩', 'h:弗兰克'],
    dmg: 220,
    crit: true,
    range: { type: '直线', 长度: 6, 宽度: 2 },
  },
  {
    name: '霜爪裂风斩',
    level: 'L2',
    fxTag: '霜爪裂风斩',
    damageType: '近战',
    description: '扇形 120° / 4m 三爪冰弧横扫',
    casterId: 'e:伊塔库亚的眷族',
    targetIds: ['h:索恩', 'h:弗兰克', 'h:埃利奥特'],
    dmg: 130,
    range: { type: '扇形', 半径: 4, 角度: 120 },
  },
  {
    name: '寒渊冰棘刺',
    level: 'L2',
    fxTag: '寒渊冰棘刺',
    damageType: '法术',
    description: '指定爆炸 半径 3m · 破土冰棘合拢',
    casterId: 'e:伊塔库亚的眷族',
    targetIds: ['h:弗兰克', 'h:埃利奥特', 'h:玛德琳'],
    dmg: 125,
    range: { type: '爆炸', castRange: 12, radius: 3 },
  },
  {
    name: '寒渊冰棘刺（暴击）',
    level: 'L2',
    fxTag: '寒渊冰棘刺',
    damageType: '法术',
    description: '暴击演示 · 冰狱穿刺 + 碎晶崩解',
    casterId: 'e:伊塔库亚的眷族',
    targetIds: ['h:弗兰克', 'h:埃利奥特', 'h:玛德琳'],
    dmg: 195,
    crit: true,
    range: { type: '爆炸', castRange: 12, radius: 3 },
  },
];
// ===== 演示按钮 CARDS 区 END =====

stage.boot({ customEntries: CUSTOM_FX_ENTRIES, cards: CARDS });
