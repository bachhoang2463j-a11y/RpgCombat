// ==========================================
// 战棋动作协调（玩家与敌方共用）：
//   取得行动 → 镜头引导 → 连续移动 → 前摇（敌方，复用回合制八类） → 攻击身份演出（复用） →
//   各目标在各自接触拍点展示结果（血条/浮字/受击或闪避/倒地） → 收尾 → 交还控制
// 规则先结算，导演按接触拍点揭示快照；直击触发的自爆例外，由规则在爆点结算。
// 特效函数不负责扣血；动画时长不推进虚拟时间。scope 失活（重置/换场）时所有等待以 false 结算。
// 攻击演出统一经 fx-registry 分发（fxTag → 形状/效果槽谓词 → 兜底身份演出），本层不再为任何单个技能写特判。
// ==========================================

import { playPathMotion, pathSegments, pointAtDistance } from './motion.mjs';
import { unitCenter, occupiedCells, cellKey } from './geometry.mjs';
import { createFxRegistry, actionInput, reactionInput, prepareInput } from './fx-registry.mjs';
import { registerDefaultFx, EXTRA_AUDIO, fogFieldHtml, animateFogField, elementFieldHtml, animateElementField,
  playRegionPulse, REGION_PULSE_AUDIO, playPassiveGain, PASSIVE_AUDIO, playEnemyAlarm, ALARM_AUDIO, playJumpDust, glide, READY_AUDIO, playReadyFx,
  playObstacleBreak, playBackstabMark, playScreenBlood, playRangedKillBass } from './fx-library.mjs';
import { playKillCharge, playUnitShatter } from './kill-fx.mjs';
import { createVfxHost } from './vfx-host.mjs';
import { skillSlots } from './effect-definitions.mjs';
import { startAtmos, atmosStyleOf } from './screen-atmos.mjs';
import { startCine, planKillBeat, startKillCamera, killTimingFor, planHitStopWaves, timeStop, KILL_TIMING } from './cinematic.mjs';
import { GUARD_AUDIO_KEYS, BARRIER_AUDIO_KEYS, playGuardDash, playGuardBlock, mountBarrierDome, updateBarrierBadge,
  playBarrierRaise, playBarrierHit, playBarrierBlocked, playBarrierShatter, fadeBarrierDome } from './guard-barrier-fx.mjs';
import { effectFloat, variantFloat, expireFloat } from './status-ui.mjs';
import { floatText, worldPx } from './vfx-primitives.mjs';
import { fxDateNow, fxTimeout, getTimeScale } from './time-scale.mjs';
import { createBattleMarks, lightTier, seedOf } from './battle-marks.mjs';
import { skillElement, ELEMENT_COLORS } from './fx-infer.mjs';

export const WINDUP_BEAT_MS = 330;   // 回合制敌方前摇拍点（OMEN_BEAT）：起手后此刻出手
const KILL_IMPACT = { '近战': 'parry_heavy', '远程': 'hitDown', '法术': 'light_impact' };

// 演出身份只来自显式特效标签；伤害类型与旧括号不参与选择。
export function resolveAttackIdentity(skill) {
  return { mode: 'tag', subtype: skill?.fxTag || null };
}

// 原版出手反馈八档；空间只读显式范围，不改变已经选定的 fxTag 身份。
export function resolveWindupKind(skill) {
  if (!skill) return 'red-single';
  const slots = skillSlots(skill);
  if (slots.some(s => s.attack || ['dot', 'stun', 'paralyze'].includes(s.definition.kind))) {
    const color = skill.damageType === '远程' ? 'amber' : skill.damageType === '法术' ? 'violet' : 'red';
    const wide = !!(skill.range && skill.range.type !== '单体' && skill.range.type !== '自身');
    return color + '-' + (wide ? 'wide' : 'single');
  }
  if (slots.some(s => !s.debuff && ['heal', 'healMp', 'healTp', 'buff', 'shield', 'taunt', 'mainPoint', 'damageGuard', 'counter', 'dispel', 'barrier'].includes(s.definition.kind))) return 'rose-self';
  if (slots.some(s => s.debuff && !s.definition.selfCost)) return 'gloom-foe';
  return null;
}

// 只映射已结算字段，原版 classifyHit 决定分档；不在演出端重算伤害或暴击。
export function buildHitFeedback(result, hit, segment = hit, incomingDmg = result.skill?.power || 0) {
  return {
    targetId: hit.targetId, sourceId: result.casterId, outcome: segment.outcome || (segment.hit ? 'hit' : 'dodge'),
    maxHp: segment.maxHp ?? hit.maxHp, hpBefore: segment.hpBefore, hpAfter: segment.hpAfter, hpDmg: segment.hpDmg,
    shieldBefore: segment.shieldBefore || 0, shieldAfter: segment.shieldAfter || 0, shieldDmg: segment.shieldDmg || 0,
    guardBroken: !!segment.guardBroken, incomingDmg: segment.rawDmg ?? incomingDmg,
    isHero: (segment.side || hit.side) === 'hero', isCrit: segment.isCrit ?? !!result.crit, isBurst: segment.isBurst ?? !!result.isBurst,
    isPierce: !!segment.isPierce, damageType: segment.damageType || result.incomingType || result.skill?.damageType || null,
    damageCategory: segment.damageCategory || null, segmentId: segment.segmentId || null,
    resistance: segment.resistance || null, fatalResult: segment.fatalResult || null,
  };
}

export function createActionDirector(deps) {
  const { sandbox, avHost, getViewData, onReveal, onMoveFeedback, getUnitStyle } = deps;
  const onEffectReveal = deps.onEffectReveal || null;
  const promptReaction = deps.promptReaction || (() => Promise.resolve(null));
  const promptRetarget = deps.promptRetarget || null;
  const promptTeleport = deps.promptTeleport || null;
  const onMovementRequest = deps.onMovementRequest || null;
  const onSelfDestruct = deps.onSelfDestruct || null;
  const battleOf = deps.battle || (() => null);
  const av = avHost.av;
  const registry = deps.registry || registerDefaultFx(createFxRegistry());

  function scope() { return sandbox.getScope(); }
  function wait(ms) {
    const s = scope();
    if (!s || !s.isLive) return Promise.resolve(false);
    return new Promise(resolve => {
      const cancel = s.settleOnDispose(resolve);
      s.after(ms, () => { if (cancel) cancel(); resolve(true); });
    });
  }
  function awaitHandle(handle, fallbackMs) {
    if (!handle) return wait(fallbackMs || 0);
    const s = scope();
    if (!s || !s.isLive) return Promise.resolve(false);
    return new Promise(resolve => {
      let done = false;
      const finish = ok => { if (done) return; done = true; resolve(ok); };
      const cancel = s.settleOnDispose(finish);
      if (handle.onFinish && handle.onFinish.add) handle.onFinish.add(ok => { if (cancel) cancel(); finish(ok !== false); });
      const ms = Math.max(0, (handle.doneAt || fxDateNow()) - fxDateNow()) + 400;
      s.after(Math.max(ms, fallbackMs || 0), () => { if (cancel) cancel(); finish(true); });
    });
  }
  const centerOf = id => sandbox.unitWorldCenter(id);
  // 时停/顿帧：演出时钟暂停 ms（期间计时与补间整体顺延），同一同步段内新建的视口动画一并冻结（微任务快照），视频零速；
  // during 在冻结之后执行，其中新建的定格画面照常播放。音频不停（画面定格、声音延续）。
  function hold(ms, during) {
    const s = scope();
    if (!s || !s.isLive) return Promise.resolve(false);
    return new Promise(resolve => {
      let frozen = [], vids = [];
      const cancel = s.settleOnDispose(resolve);
      s.hold(ms, () => {
        frozen.forEach(a => { if (a.playState === 'paused') a.play(); });
        vids.forEach(([v, r]) => { v.playbackRate = r; });
        if (cancel) cancel();
        resolve(true);
      });
      queueMicrotask(() => {
        const vp = sandbox.getDom().viewport;
        frozen = vp.getAnimations({ subtree: true }).filter(a => a.playState === 'running');
        frozen.forEach(a => a.pause());
        vids = [...vp.querySelectorAll('video')].filter(v => !v.paused).map(v => [v, v.playbackRate]);
        vids.forEach(([v]) => { v.playbackRate = 0; });
        if (during) during();
      });
    });
  }
  // 逐帧补间：t∈[0,1]；scope 失活即以 false 结算
  function tween(ms, fn) {
    const s = scope();
    if (!s || !s.isLive) return Promise.resolve(false);
    return new Promise(resolve => {
      let done = false;
      const h0 = s.heldMs();
      let last = performance.now(), elapsed = 0;   // 逐帧按演出倍速累加（帧时刻取循环给出的时间戳）
      const finish = ok => { if (done) return; done = true; resolve(ok); };
      const stop = s.settleOnDispose(() => finish(false));
      s.loop(now => {
        elapsed += (now - last) * getTimeScale(); last = now;
        const t = Math.max(0, Math.min(1, (elapsed - (s.heldMs() - h0)) / ms));
        fn(t);
        if (t >= 1) { if (stop) stop(); finish(true); return false; }
      });
    });
  }
  // 路径端点和接触拍点共用同一距离游标；掉帧跨过多个端点时依次揭示。
  function playDisplacement(ev, footprint, onStep) {
    const segs = pathSegments(ev.path || [ev.from, ev.to], footprint);
    const dist = segs.reduce((sum, seg) => sum + seg.len, 0);
    if (!dist) return Promise.resolve(true);
    const view = sandbox.getUnitView();
    let step = 0, nextAt = segs[0].len;
    const dur = Math.min(420, Math.max(160, Math.round(dist * 75)));
    return tween(dur, t => {
      const at = dist * (1 - Math.pow(1 - t, 3));
      while (onStep && step < segs.length && at >= nextAt) {
        const p = segs[step].b;
        view.setDisplayPos(ev.unitId, p.x, p.y);
        onStep(++step);
        if (step < segs.length) nextAt += segs[step].len;
      }
      const p = pointAtDistance(segs, at);
      view.setDisplayPos(ev.unitId, p.x, p.y);
    });
  }
  const feedback = (id, kind, p) => { if (onMoveFeedback) onMoveFeedback(id, kind, p); };
  const facingOf = (a, b) => ((Math.atan2(b.x - a.x, -(b.y - a.y)) * 180 / Math.PI) + 360) % 360;
  // 地形破坏：碎裂拍点请宿主换上新底图（宿主在演出前保留旧底图），再按材质播碎裂
  function playBreaks(cells) {
    const s = scope();
    if (!cells || !cells.length || !s || !s.isLive) return;
    deps.onObstacleBreak?.();
    playObstacleBreak(makeFx('C'), cells, (key, vol, rate, ms) => s.after(ms, () => av.playSound(key, vol, rate, { track: 'skill', category: 'C' })));
  }

  // ---------- 跳跃：下蹲蓄势 → 起跳拉伸 → 抛物线飞行（弧高随距离，地影缩小，镜头跟随）→ 落地压扁 + 尘环 ----------
  async function playJump(res) {
    if (!res || !res.ok) return false;
    const vd = getViewData(), id = res.unitId, view = sandbox.getUnitView();
    const fp = vd.footprintsById[id] || { width: 1, height: 1 };
    const a = unitCenter(res.from, fp), b = unitCenter(res.to, fp);
    await sandbox.guideTo([a, b]);
    view.lockMotion(id, true);
    view.setFlag(id, 't-unit-jumping', true);
    view.setDisplayFacing(id, facingOf(a, b));
    const H = Math.min(96, 28 + res.distance * 11), T = Math.min(920, 340 + res.distance * 75);
    const heavyDust = fp.width > 1 || fp.height > 1 || !!deps.getUnitStyle?.(id)?.shake, dustK = Math.max(fp.width, fp.height);
    feedback(id, 'jump-crouch', a);
    let ok = await tween(150, t => view.setHop(id, 0, 1 - 0.24 * Math.sin(t * Math.PI / 2)));
    if (ok) {
      feedback(id, 'jump-takeoff', a);
      playJumpDust(makeFx('C'), { x: a.x, y: a.y + 0.28 * dustK }, { phase: 'takeoff', heavy: heavyDust, scale: dustK });
      ok = await tween(T, t => {
        const x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t;
        view.setDisplayPos(id, x, y);
        view.setHop(id, 4 * H * t * (1 - t), t < 0.5 ? 1.14 - 0.14 * t * 2 : 1 + 0.07 * (t - 0.5) * 2);
        sandbox.followWorld(x, y);
        feedback(id, 'frame', { x, y });
      });
    }
    view.setDisplayPos(id, b.x, b.y);
    if (ok) {
      feedback(id, 'jump-land', b);
      playJumpDust(makeFx('C'), { x: b.x, y: b.y + 0.28 * dustK }, { phase: 'land', heavy: heavyDust, scale: dustK });
      playBreaks(res.breaks);
      ok = await tween(230, t => view.setHop(id, 0, t < 0.3 ? 1 - 0.28 * (t / 0.3) : 0.72 + 0.28 * ((t - 0.3) / 0.7)));
    }
    view.setHop(id, 0, 1);
    view.setFlag(id, 't-unit-jumping', false);
    view.lockMotion(id, false);
    view.setDisplayFacing(id, null);
    view.updateUnit(id, { placement: vd.placementsById[id] });
    const actionScope = scope();
    for (const move of res.displacements || []) {
      if (!actionScope?.isLive || actionScope !== scope()) return false;
      if (ok) ok = await playDisplacement(move, vd.footprintsById[move.unitId]);
      if (!actionScope.isLive || actionScope !== scope()) return false;
      view.lockMotion(move.unitId, false);
      view.updateUnit(move.unitId, { placement: vd.placementsById[move.unitId] });
      if (ok) playBreaks(move.collision?.broken);
      if (ok && move.collision) onReveal?.({ ...move.collision, targetId: move.unitId, hit: true, down: move.collision.hpAfter <= 0 });
    }
    return ok;
  }

  // ---------- 推动：后撤蓄力 → 前冲接触 → 目标沿规则路径减速滑移（撞墙震屏）/ 抵抗晃动；推动者回位 ----------
  async function playShove(pusherId, res) {
    const vd = getViewData(), view = sandbox.getUnitView();
    const tid = res.targetId;
    const pfp = vd.footprintsById[pusherId] || { width: 1, height: 1 }, tfp = vd.footprintsById[tid] || { width: 1, height: 1 };
    const pa = unitCenter(vd.placementsById[pusherId], pfp);
    const ta = res.from ? unitCenter(res.from, tfp) : unitCenter(vd.placementsById[tid], tfp);
    const len = Math.hypot(ta.x - pa.x, ta.y - pa.y) || 1, dx = (ta.x - pa.x) / len, dy = (ta.y - pa.y) / len;
    const at = k => view.setDisplayPos(pusherId, pa.x + dx * k, pa.y + dy * k);
    await sandbox.guideTo([pa, res.to ? unitCenter(res.to, tfp) : ta]);
    view.lockMotion(pusherId, true); view.lockMotion(tid, true);
    view.setDisplayFacing(pusherId, facingOf(pa, ta));
    let ok = await tween(130, t => at(-0.16 * Math.sin(t * Math.PI / 2)));
    if (ok) ok = await tween(90, t => at(-0.16 + 0.5 * t));
    feedback(pusherId, 'shove', ta);
    if (ok && res.success && res.path && res.path.length > 1) {
      const segs = pathSegments(res.path, tfp), total = segs.reduce((s, g) => s + g.len, 0);
      ok = await tween(Math.min(900, 220 + total * 130), t => {
        const e = 1 - Math.pow(1 - t, 3);
        const p = pointAtDistance(segs, total * e);
        view.setDisplayPos(tid, p.x, p.y);
        view.setHop(tid, Math.sin(Math.min(1, t * 3) * Math.PI) * 5, 1);
        at(0.34 * (1 - Math.min(1, t * 2.2)));
        sandbox.followWorld(p.x, p.y);
      });
      if (res.collision) { feedback(tid, 'impact', unitCenter(res.to, tfp)); playBreaks(res.collision.broken); }
    } else if (ok) {
      view.setFlag(tid, 't-unit-resist', true);
      ok = await tween(300, t => at(0.34 * (1 - t)));
      view.setFlag(tid, 't-unit-resist', false);
    }
    at(0);
    view.setHop(tid, 0, 1);
    view.setDisplayFacing(pusherId, null);
    view.lockMotion(pusherId, false); view.lockMotion(tid, false);
    view.updateUnit(pusherId, { placement: vd.placementsById[pusherId] });
    view.updateUnit(tid, { placement: vd.placementsById[tid] });
    return ok;
  }

  // ---------- 背起 / 放下：被背者沿弧线在地面与背负者肩上之间转移 ----------
  async function playTransfer(id, from, to, { lift } = {}) {
    const view = sandbox.getUnitView();
    if (!from || !to) return true;
    view.lockMotion(id, true);
    if (!lift) view.setFlag(id, 't-unit-carried', false);
    feedback(id, lift ? 'lift' : 'set-down', from);
    const ok = await tween(lift ? 420 : 380, t => {
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      view.setDisplayPos(id, from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
      view.setHop(id, Math.sin(t * Math.PI) * 26, 1);
    });
    view.setHop(id, 0, 1);
    view.setDisplayPos(id, to.x, to.y);
    if (lift) view.setFlag(id, 't-unit-carried', true);
    else feedback(id, 'jump-land', to);
    return ok;
  }

  // ---------- 移动：消费真实 cell.path ----------
  async function playMove(moveResult) {
    if (!moveResult || !moveResult.ok) return false;
    const moveScope = scope(), view = sandbox.getUnitView();
    if (!moveScope || !moveScope.isLive) return false;
    const isCurrent = () => moveScope === scope() && moveScope.isLive;
    const vd = getViewData();
    const id = moveResult.unitId;
    const fp = vd.footprintsById[id];
    const path = moveResult.cell.path;
    const start = centerOf(id) && path.length ? { x: path[0].col + fp.width / 2, y: path[0].row + fp.height / 2 } : null;
    const end = centerOf(id);
    if (start && end) await sandbox.guideTo([start, end]);
    if (!isCurrent()) return false;
    const ok = await playPathMotion(view, moveScope, {
      unitId: id, path, footprint: fp, gait: getUnitStyle && getUnitStyle(id) ? getUnitStyle(id).gait : null,
      onFrame: (x, y) => { if (isCurrent()) sandbox.followWorld(x, y); },
      onFeedback: (kind, seg, p) => { if (isCurrent() && onMoveFeedback) onMoveFeedback(id, kind, p); },
    });
    if (!ok || !isCurrent()) return false;
    // 显示位置交还权威落点（placement 已由规则命令更新；插值从不回写）
    view.lockMotion(id, false);
    view.updateUnit(id, { placement: vd.placementsById[id] });
    return ok;
  }

  // ---------- 敌方前摇（复用 playEnemyWindup 八类之一） ----------
  async function playWindup(unitId, skill) {
    avHost.syncRoster();
    const kind = resolveWindupKind(skill);
    if (!kind) return { kind, ok: true, handle: null };
    const pan = panOf(unitId);
    avHost.setPanHint?.(pan);
    const handle = av.playEnemyWindup(avHost.entity(unitId), kind);
    if (!handle) return { kind, ok: false };
    if (av.audioUrls?.ot_enemy_omen && (kind.endsWith('-wide') || kind === 'violet-single' || kind === 'gloom-foe')) {
      av.playSound('ot_enemy_omen', 0.34, 1, { track: 'skill', category: 'E', pan });
    }
    const ok = await wait(WINDUP_BEAT_MS);
    return { kind, ok, handle };
  }

  // ---------- 演出世界层（每个 scope 一组：地面层在单位层之下、顶层在最上；均挂世界根，随相机变换） ----------
  let layersFor = null, fxUid = 0;
  function fxLayers() {
    const s = scope(), dom = sandbox.getDom();
    if (layersFor && layersFor.scope === s) return layersFor;
    const mk = name => {
      const d = document.createElement('div');
      d.setAttribute('data-tactics-fx', 'world-' + name);
      d.style.cssText = 'position:absolute; left:0; top:0; width:100%; height:100%; z-index:' + (name === 'top' ? 4 : 1) + '; pointer-events:none; overflow:visible;';
      s.addNode(d);
      return d;
    };
    const ground = mk('ground'), top = mk('top');
    dom.world.insertBefore(ground, dom.unitLayer);
    dom.world.appendChild(top);
    const vd = () => getViewData();
    const hostDeps = { getPlacement: id => vd().placementsById[id], getFootprint: id => vd().footprintsById[id], getFacing: id => vd().placementsById[id].facing, scope: s, metersPerArtPx: 1 / 50 };
    layersFor = { scope: s, dom, top: createVfxHost({ anchorLayer: top, domLayer: top, canvasHolder: null }, hostDeps), ground: createVfxHost({ anchorLayer: ground, domLayer: ground, canvasHolder: null }, hostDeps) };
    return layersFor;
  }
  const SHAKE = { light: [180, 3], medium: [250, 5], heavy: [320, 7], quake: [500, 10] };
  function makeFx(category, audioContext) {
    const L = fxLayers();
    return {
      uid: () => ++fxUid,
      top: (html, ms) => L.top.layer(html, ms),
      ground: (html, ms) => L.ground.layer(html, ms),
      // 视口层：只放与位置无关的闪屏（屏幕坐标只在这一层）
      screen: (html, ms) => {
        const d = document.createElement('div');
        d.style.cssText = 'position:absolute; inset:0; pointer-events:none;';
        d.innerHTML = html;
        L.dom.viewport.appendChild(d);
        L.scope.addNode(d);
        L.scope.after(ms, () => L.scope.removeNode(d));
        return d;
      },
      shake: level => {
        const [ms, amp] = SHAKE[level];
        const frames = [];
        for (let i = 0; i <= 8; i++) { const k = amp * (1 - i / 8); frames.push({ transform: i === 8 ? 'translate3d(0,0,0)' : 'translate3d(' + ((i % 2 ? 1 : -1) * k).toFixed(1) + 'px,' + ((i % 3 - 1) * k * 0.6).toFixed(1) + 'px,0)' }); }
        L.dom.shake.animate(frames, { duration: ms });
      },
      sfx: (key, vol, opts = {}) => {
        const rate = opts && Number.isFinite(opts.rate) ? opts.rate : 1;
        return av.playSound(key, vol, rate, Object.assign({ track: 'skill', category, audioContext, pan: audioContext?.pan }, opts));
      },
      // 蓄力期循环层：支持低通扫频、倍率递增、淡入淡出与 scope 销毁即时停音
      loop: (key, vol = 0.38, opts = {}) => {
        const s = L.scope, mixer = av.CombatAudioMixer;
        const url = (av.audioUrls && av.audioUrls[key]) || (EXTRA_AUDIO[key] && av.ASSET_BASE ? av.ASSET_BASE + '/' + EXTRA_AUDIO[key] : null);
        if (!s || !s.isLive || !url || !mixer?.context || !mixer?.output) return { stop() {} };
        let stopped = false, src = null, g = null, lp = null, panNode = null, disposeCancel = null;
        const releaseNodes = () => { try { src?.disconnect(); lp?.disconnect(); panNode?.disconnect(); g?.disconnect(); } catch (_) {} };
        const stop = (fadeOutMs = opts.fadeOutMs ?? 120) => {
          if (stopped) return; stopped = true;
          if (disposeCancel) { disposeCancel(); disposeCancel = null; }
          const audioCtx = mixer.context?.();
          if (g && audioCtx && fadeOutMs > 0) {
            try {
              const t = audioCtx.currentTime;
              g.gain.cancelScheduledValues(t);
              g.gain.setValueAtTime(Math.max(0.0001, g.gain.value), t);
              g.gain.exponentialRampToValueAtTime(0.0001, t + fadeOutMs / 1000);
              src?.stop(t + fadeOutMs / 1000 + 0.02);
            } catch (_) { try { src?.stop(); } catch (__) {} }
          } else {
            try { src?.stop(); } catch (_) {}
          }
          setTimeout(releaseNodes, Math.max(40, fadeOutMs + 40));
        };
        disposeCancel = s.settleOnDispose(() => stop(0));
        const startWithBuffer = buf => {
          const audioCtx = mixer.context?.();
          if (stopped || !s.isLive || !buf || !audioCtx) return;
          if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
          const t = audioCtx.currentTime, durSec = opts.durationMs ? opts.durationMs / 1000 : 0;
          src = audioCtx.createBufferSource(); src.buffer = buf; src.loop = true;
          const r0 = opts.rate ?? 1, r1 = opts.rateEnd ?? r0;
          src.playbackRate.setValueAtTime(r0, t);
          if (r1 !== r0 && durSec > 0.05) src.playbackRate.linearRampToValueAtTime(r1, t + durSec);
          g = audioCtx.createGain();
          const fadeIn = Math.max(0.015, (opts.fadeInMs ?? 120) / 1000);
          g.gain.setValueAtTime(0.0001, t);
          g.gain.exponentialRampToValueAtTime(Math.max(0.001, vol), t + fadeIn);
          let head = src;
          if ((opts.lpStart || opts.lpEnd) && audioCtx.createBiquadFilter) {
            lp = audioCtx.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = opts.lpQ ?? 1.2;
            const l0 = opts.lpStart ?? 420, l1 = opts.lpEnd ?? 3600;
            lp.frequency.setValueAtTime(l0, t);
            if (l1 !== l0 && durSec > 0.05) lp.frequency.exponentialRampToValueAtTime(Math.max(40, l1), t + durSec);
            head.connect(lp); head = lp;
          }
          head.connect(g);
          const pVal = opts.pan ?? audioContext?.pan;
          const dest = mixer.output('skill', opts.category || category, audioContext?.combat);
          if (pVal != null && audioCtx.createStereoPanner && dest) {
            panNode = audioCtx.createStereoPanner(); panNode.pan.value = pVal;
            g.connect(panNode); panNode.connect(dest);
          } else if (dest) g.connect(dest);
          src.onended = () => { if (disposeCancel) { disposeCancel(); disposeCancel = null; } stopped = true; releaseNodes(); };
          src.start(t);
          if (durSec > 0.05) {
            const fo = Math.min(durSec * 0.4, (opts.fadeOutMs ?? 120) / 1000);
            g.gain.setValueAtTime(Math.max(0.001, vol), t + durSec - fo);
            g.gain.exponentialRampToValueAtTime(0.0001, t + durSec);
            src.stop(t + durSec + 0.02);
          }
        };
        const cached = mixer.buffers?.get(url);
        if (cached) startWithBuffer(cached);
        else mixer.prepare?.(url)?.then(startWithBuffer).catch(() => {});
        return { stop };
      },
      // 合成上冲/吸气声底：消除单次采样末尾的空洞断层
      riser: ({ f0 = 140, f1 = 880, ms = 1000, gain = 0.08, type = 'sine', noiseGain = 0, noiseF0 = 360, noiseF1 = 2600 } = {}) => {
        const s = L.scope, mixer = av.CombatAudioMixer;
        const audioCtx = mixer?.context?.();
        const dest = audioCtx && mixer.output?.('skill', category, audioContext?.combat);
        if (!s || !s.isLive || !audioCtx || !dest) return null;
        if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
        const t = audioCtx.currentTime, dur = Math.max(0.08, ms / 1000);
        const osc = audioCtx.createOscillator(), og = audioCtx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(Math.max(24, f0), t);
        osc.frequency.exponentialRampToValueAtTime(Math.max(24, f1), t + dur);
        og.gain.setValueAtTime(0.0001, t);
        og.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), t + dur * 0.85);
        og.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        osc.connect(og); og.connect(dest);
        let nSrc = null, nBp = null, nG = null;
        if (noiseGain > 0 && audioCtx.createBuffer && audioCtx.createBufferSource) {
          const len = Math.max(1, Math.floor(audioCtx.sampleRate * dur));
          const buf = audioCtx.createBuffer(1, len, audioCtx.sampleRate), ch = buf.getChannelData(0);
          for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
          nSrc = audioCtx.createBufferSource(); nSrc.buffer = buf;
          nG = audioCtx.createGain();
          nG.gain.setValueAtTime(0.0001, t);
          nG.gain.exponentialRampToValueAtTime(noiseGain, t + dur * 0.88);
          nG.gain.exponentialRampToValueAtTime(0.0001, t + dur);
          if (audioCtx.createBiquadFilter) {
            nBp = audioCtx.createBiquadFilter(); nBp.type = 'bandpass'; nBp.Q.value = 1.4;
            nBp.frequency.setValueAtTime(Math.max(60, noiseF0), t);
            nBp.frequency.exponentialRampToValueAtTime(Math.max(60, noiseF1), t + dur);
            nSrc.connect(nBp); nBp.connect(nG);
          } else nSrc.connect(nG);
          nG.connect(dest);
          nSrc.start(t); nSrc.stop(t + dur + 0.02);
        }
        osc.start(t); osc.stop(t + dur + 0.02);
        const disposeCancel = s.settleOnDispose(() => {
          try { osc.stop(); nSrc?.stop(); osc.disconnect(); og.disconnect(); nSrc?.disconnect(); nBp?.disconnect(); nG?.disconnect(); } catch (_) {}
        });
        osc.onended = () => { disposeCancel?.(); try { osc.disconnect(); og.disconnect(); nSrc?.disconnect(); nBp?.disconnect(); nG?.disconnect(); } catch (_) {} };
        return { stop() { try { osc.stop(); nSrc?.stop(); } catch (_) {} } };
      },
    };
  }
  function prepareAudio(keys) {
    if (!keys.length || !av.audioUrls) return Promise.resolve(true);
    // 演出库扩展采样：首次用到时补登未登记键（同一资源基址），不改视听底座
    for (const k of keys) if (EXTRA_AUDIO[k] && !av.audioUrls[k]) av.audioUrls[k] = av.ASSET_BASE + '/' + EXTRA_AUDIO[k];
    const urls = keys.map(k => av.audioUrls[k]).filter(Boolean);
    if (!urls.length) return Promise.resolve(true);
    // 采样通常已在预载中：即时完成；资源服务未响应时最多等一拍，之后照常演出
    return Promise.race([Promise.all(urls.map(u => av.CombatAudioMixer.prepare(u))), wait(600)]).then(async () => {
      const ctx = av.CombatAudioMixer.context(); if (ctx && ctx.state === 'suspended') await ctx.resume();
      return !!(scope() && scope().isLive);
    });
  }

  // ---------- 声像与局部顿帧 ----------
  // 声像：发声单位在视口中的横向位置 → [-0.6, 0.6]（只作用于战斗音效轨，界面/语音不偏）
  function panOf(id) {
    if (!avHost.setPanHint) return null;
    const c = centerOf(id);
    if (!c) return null;
    const vp = sandbox.getDom().viewport.getBoundingClientRect(), s = sandbox.worldToScreenClient(c.x, c.y);
    if (!s || !vp.width) return null;
    return Math.max(-0.6, Math.min(0.6, ((s.x - vp.left) / vp.width * 2 - 1) * 0.6));
  }
  let cineSeen = { scope: null, keys: new Set() };
  // ---------- 战斗留痕（C3）与法术照亮（C4） ----------
  const marks = createBattleMarks();
  const GLOW_ELEMENTS = new Set(['fire', 'frost', 'thunder', 'poison', 'holy', 'water', 'void', 'curse', 'arcane', 'blast']);
  const clockNow = () => battleOf()?.battleState?.combatState?.clock?.now || 0;
  function addMark(x, y, element, size, seedKey) {
    const s = scope();
    if (!s || !s.isLive) return;
    marks.mark(s, sandbox.getDom(), { x, y, element, size, seed: seedOf(seedKey), now: clockNow() });
  }
  function flash(p, element, tier, peak) {
    const s = scope();
    if (!s || !s.isLive || !p) return;
    marks.light(s, sandbox.getDom(), { x: p.x, y: p.y, color: ELEMENT_COLORS[element] || ELEMENT_COLORS.arcane, radius: tier.radius, ms: tier.ms, peak });
  }
  function ageMarks(now) { marks.age(now); }

  const MAGIC_HIT_AUDIO = { holy: 'ot_dmg_light', thunder: 'ot_dmg_thunder', fire: 'ot_dmg_fire', frost: 'ot_dmg_ice', void: 'ot_dmg_dark', curse: 'ot_dmg_dark' };
  const PREPARE_OMEN_AUDIO = { holy: 'ot_holy_omen', thunder: 'ot_thunder_omen', fire: 'ot_fire_omen', frost: 'ot_ice_omen', void: 'ot_dark_omen', curse: 'ot_dark_omen' };

  // ---------- 攻击：注册表分发演出 + 接触拍点逐段揭示 ----------
  async function playAttack(result) {
    try { return await playAttackBody(result); } finally { avHost.setPanHint?.(null); }
  }
  async function playAttackBody(result) {
    if (!result || !result.ok) return false;
    const actionScope = scope();
    if (!actionScope || !actionScope.isLive) return false;
    const isCurrent = () => actionScope === scope() && actionScope.isLive;
    const boostLeadStart = (result.skill?.boostTier || 0) >= 2 && !result.preparing ? fxDateNow() : 0;
    if (deps.onCast) deps.onCast(result);
    if (result.kanpo) {
      const ev = (result.events || []).find(e => e.type === 'kanpo-resolved') || result.kanpo;
      if (ev.eventId && consumedKanpoEvents.has(ev.eventId)) return true;
      if (ev.eventId) consumedKanpoEvents.add(ev.eventId);
      const responderId = ev.responderId;
      const reaction = { kanpo: true, responderId, fxTag: ev.fxTag || null, drained: ev.drained || 0, incoming: result.skill?.name || result.item?.name || null };
      const ok = await playReaction({ targetId: responderId || result.casterId, attackerId: result.casterId, reaction });
      if (!ok || !isCurrent()) return false;
      return true;
    }
    avHost.syncRoster();
    const vd = getViewData();
    const skill = result.skill || battleOf().itemSkill(result.item);
    if (result.teleport) {
      const fp = vd.footprintsById[result.casterId];
      await sandbox.guideTo([unitCenter(result.teleport.from, fp), unitCenter(result.teleport.to, fp)]);
      if (!isCurrent()) return false;
      return playReaction({ targetId: result.casterId, reaction: { fxTag: skill.fxTag, shift: result.teleport } });
    }
    const casterUnit = vd.units.find(u => u.id === result.casterId);
    const identity = resolveAttackIdentity(skill);
    const casterEnt = avHost.entity(result.casterId);
    const hits = result.hits || [];
    const byId = new Map(hits.map(h => [h.targetId, h]));
    const moveEvs = (result.events || []).filter(ev => ev.type === 'unit-charged' || ev.type === 'unit-displaced');
    const charge = moveEvs.find(ev => ev.type === 'unit-charged' && !ev.meleeLunge);
    const lunges = new Map(moveEvs.filter(ev => ev.meleeLunge).map(ev => [ev.shotIndex, ev]));
    let chargeStep = 0;
    const audioContext = { category: av.CombatAudioMixer.classify(skill), combat: skillSlots(skill).some(s => s.attack), pan: panOf(result.casterId) };
    const actionId = av.CombatAudioDirector.beginAction();
    const waveTargets = new Map();
    hits.forEach(h => (h.segments || [h]).forEach((seg, i) => {
      const key = seg.shotIndex ?? i;
      if (!waveTargets.has(key)) waveTargets.set(key, new Set());
      waveTargets.get(key).add(h.targetId);
    }));
    const waves = new Map([...waveTargets].map(([key, targets]) => [key, targets.size > 1 ? av.CombatAudioDirector.beginWave([...targets], actionId) : null]));
    const hitWaves = [];
    const incoming = (skill.power || 0) > 0 ? skill.power : (casterUnit.ref.atk || 0);
    const input = actionInput({ ...result, skill });
    const entry = registry.resolve(input);
    const kill = planKillBeat({ ...result, skill }, casterUnit, vd.units);
    const impactWaves = planHitStopWaves(result, vd.units, kill.lethal);
    const selfDestructs = (result.events || []).filter(ev => ev.type === 'self-destruct' || ev.type === 'self-destruct-pending');
    const destructByTarget = new Map(selfDestructs.map(ev => [ev.unitId, ev]));
    const damageType = seg => seg.damageType || result.incomingType || skill.damageType || '近战';
    const rangedKillWaves = new Set([...impactWaves].filter(([, w]) => w.lethal.some(({ segment }) => damageType(segment) === '远程')).map(([key]) => key));
    const killFx = makeFx(audioContext.category, audioContext);
    const launched = new Set();
    function launchKillShot(shot = result.shots?.[0]?.shotIndex ?? 0) {
      if (!rangedKillWaves.has(shot) || launched.has(shot)) return;
      launched.add(shot);
      killFx.sfx('shot', 0.8);
    }
    function killSound(seg) {
      const key = KILL_IMPACT[damageType(seg)];
      // 同拍破防已经播金属音；近战击杀只补重落点。
      if (key === 'parry_heavy' && (seg.guardBroken || (seg.shieldDmg > 0 && seg.shieldAfter === 0))) return 'hitDown';
      return key;
    }
    function playKillImpact(seg, pan) {
      const key = killSound(seg);
      const opts = { track: 'skill', category: 'F', pan };
      av.playSound(key, 0.86, 1, opts);
      if (key === 'parry_heavy') fxTimeout(() => { if (isCurrent()) av.playSound('hitDown', 0.60, 1, opts); }, 80);
      if (damageType(seg) === '远程') playRangedKillBass({ av, audioContext });
    }
    const impactRuns = [];
    let deferredBurstRun = Promise.resolve(true);

    sandbox.getUnitView().setDisplayFacing(result.casterId, null);
    sandbox.getUnitView().updateUnit(result.casterId, { placement: vd.placementsById[result.casterId] });
    const targetIds = new Set([result.casterId, ...hits.map(h => h.targetId), ...(result.effects || []).map(e => e.targetId)]);
    const pts = [...targetIds].map(centerOf).filter(Boolean);
    const guardEvents = (result.events || []).filter(ev => ev.type === 'guard-committed');
    guardEvents.forEach(ev => pts.push(ev.startPosition));
    (result.events || []).forEach(ev => { if (ev.type === 'barrier-created') barrierNames.set(ev.barrier.id, skill.name); });
    if (charge) pts.push(unitCenter(charge.from, vd.footprintsById[charge.unitId]));
    for (const ev of lunges.values()) pts.push(unitCenter(ev.from, vd.footprintsById[ev.unitId]));
    if (result.query && result.query.blastCenter) pts.push(result.query.blastCenter);
    if (!hits.length && result.aim) pts.push({ x: result.aim.x, y: result.aim.y });
    await sandbox.guideTo(pts);
    avHost.setPanHint?.(panOf(result.casterId));
    const ruleKeys = [...(guardEvents.length && !deps.presentGuard ? GUARD_AUDIO_KEYS : []), ...((result.events || []).some(ev => ev.type.startsWith('barrier-')) ? BARRIER_AUDIO_KEYS : [])];
    if ((result.events || []).some(ev => ev.type === 'reaction-damage')) {
      ruleKeys.push('ot_counter_trigger');
      if ((result.events || []).some(ev => ev.type === 'reaction-damage' && ev.reason !== 'power-counter')) ruleKeys.push('parry_2');
    }
    const allSegs = hits.flatMap(h => h.segments || [h]);
    if (allSegs.some(s => s.isCrit || s.crit)) ruleKeys.push('ot_crit_sweetener');
    if (allSegs.some(s => s.guardBroken || (s.shieldDmg > 0 && s.shieldAfter === 0))) ruleKeys.push('ot_shield_break');
    if (allSegs.some(s => s.heal) || (result.effects || []).some(e => e.kind === 'heal')) ruleKeys.push('ot_heal_light', 'ot_heal_major');
    const preEl = skillElement(skill);
    if (MAGIC_HIT_AUDIO[preEl]) ruleKeys.push(MAGIC_HIT_AUDIO[preEl]);
    ruleKeys.push(...new Set([...kill.lethal].map(killSound).filter(Boolean)));
    if (kill.lethal.size) ruleKeys.push('hitDown');
    if (kill.focus || charge || lunges.size) ruleKeys.push('tackle_start');
    if (rangedKillWaves.size) ruleKeys.push('shot');
    if (!isCurrent() || !(await prepareAudio([...(entry.prepareKeys ? entry.prepareKeys({ identity }) : []), ...ruleKeys])) || !isCurrent()) return false;

    // L3/L4 屏幕氛围层（视口宿主）：与条目同风格的边缘围压；首个真实揭示即降低遮挡，条目结束即外撤
    const grade = entry.grade;
    const element = skillElement(skill), tier = lightTier(grade);
    const glowing = GLOW_ELEMENTS.has(element);
    if (glowing) flash(centerOf(result.casterId), element, { radius: Math.max(1.5, tier.radius * 0.4), ms: Math.max(300, entry.timeline?.chargeMs || 400) }, 0.45);
    const lit = new Set();
    const blastCenter = result.query && result.query.blastCenter;
    let blastMarked = false;
    const shape = result.query && result.query.shape;
    const atmos = (grade === 'L3' || grade === 'L4') ? startAtmos(makeFx(audioContext.category), {
      style: atmosStyleOf(entry, skill), grade, chargeMs: entry.timeline?.chargeMs || 600, totalMs: entry.timeline?.totalMs || 2000,
      skillName: skill.name, casterName: casterUnit?.name || '',
      shape: shape && shape.radius > 0 ? { center: shape.center || result.aim, radius: shape.radius } : null,
      after: (ms, fn) => scope().after(ms, fn), entryId: entry.id,
      focus: (() => { const p = hits[0] ? centerOf(hits[0].targetId) : result.aim; const vp = sandbox.getDom().viewport.getBoundingClientRect(), s = p && sandbox.worldToScreenClient(p.x, p.y); return s ? { x: s.x - vp.left, y: s.y - vp.top } : null; })(),
    }) : null;
    // 高阶运镜：与氛围层同生命周期；条目 cine:false 自行编排。爆发拍时停、首次命中顿帧、收尾回位
    // 精简运镜：同一出手者的同一技能本场再次施放时，只保留氛围层与爆发，不再遮幅/推近/拉远
    if (cineSeen.scope !== actionScope) cineSeen = { scope: actionScope, keys: new Set() };
    const cineKey = result.casterId + '|' + (skill.name || entry.id);
    const liteCine = !!deps.liteRepeatCine?.() && cineSeen.keys.has(cineKey);
    cineSeen.keys.add(cineKey);
    const useKillCamera = kill.focus && entry.cine !== 'lock';
    const lockTiming = hits.some(h => killTimingFor(vd.units.find(u => u.id === h.targetId)) === KILL_TIMING.C) ? KILL_TIMING.C : KILL_TIMING.B;
    const cine = atmos && entry.cine !== false && !liteCine && !useKillCamera ? startCine({
      sandbox, fx: makeFx(audioContext.category), hold, after: (ms, fn) => scope().after(ms, fn), style: entry.cine, freeze: entry.cineHold, grade, result, hits, centerOf, lockTiming,
      shape: shape && shape.radius > 0 ? { center: shape.center || result.aim, radius: shape.radius } : null,
      regions: (result.events || []).filter(ev => ev.type === 'region-created'), chargeMs: entry.timeline?.chargeMs || 600, totalMs: entry.timeline?.totalMs || 2000,
    }) : null;
    if (cine) { const burst = atmos.burst; atmos.burst = () => { burst(); cine.burst(); }; }

    // 有独立发射拍点的技能在释放时拉回双方构图；其余技能在进条目前先走完前摇。
    const killFrom = useKillCamera && centerOf(result.casterId), killTo = useKillCamera && centerOf(kill.focus.targetId);
    const focusTiming = useKillCamera && kill.focus.timing;
    let pullKill = killFrom && killTo && !sandbox.cameraTouched?.() ? startKillCamera(sandbox, killFrom, killTo, killFx, focusTiming) : null;
    const finisherWindupMs = focusTiming ? focusTiming.rush + focusTiming.cast : 0;
    if (focusTiming) actionScope.after(focusTiming.rush, () => {
      if (!isCurrent()) return;
      killFx.sfx('tackle_start', 1.4);
      playKillCharge(killFx, sandbox, result.casterId, focusTiming.cast);
    });
    function releaseFinisher() {
      if (!pullKill || !isCurrent()) return;
      pullKill();
      pullKill = null;
    }
    if (!entry.finisherCue && finisherWindupMs) {
      if (!(await wait(finisherWindupMs)) || !isCurrent()) return false;
      releaseFinisher();
    }

    function scheduleImpactWave(waveIndex, seg) {
      const wave = impactWaves.get(waveIndex);
      if (!wave?.segments.delete(seg) || wave.segments.size) return;
      const { anchorId, ms, timing, lethal } = wave;
      avHost.particleStop?.(ms);
      impactRuns.push(hold(ms, () => {
        const at = centerOf(anchorId);
        if (isCurrent() && at) timeStop(sandbox, killFx, ms, at, { filter: timing.filter, lines: lethal.length ? 36 : 26 });
      }).then(ok => {
        if (!ok || !isCurrent()) return false;
        if (!lethal.length) return true;
        // tail 自致死拍起算，解冻后只等剩余时间。自爆预演可以与这段并行。
        const killTail = wait(timing.tail - ms);
        const from = centerOf(result.casterId);
        for (const { targetId } of lethal) {
          const sd = destructByTarget.get(targetId);
          if (sd?.type === 'self-destruct-pending') {
            deferredBurstRun = deferredBurstRun.then(ready => ready && isCurrent() && playSelfDestruct(sd, killTail));
          } else if (!sd) {
            const to = centerOf(targetId), dx = to && from ? to.x - from.x : 1, dy = to && from ? to.y - from.y : 0;
            const distance = Math.hypot(dx, dy) || 1;
            playUnitShatter(killFx, sandbox, targetId, dx / distance, dy / distance,
              killTimingFor(vd.units.find(u => u.id === targetId)) === KILL_TIMING.C);
          }
        }
        playScreenBlood(killFx, timing === KILL_TIMING.C);
        killFx.shake(timing === KILL_TIMING.C ? 'quake' : 'heavy');
        return killTail;
      }));
    }

    const revealed = new Map();      // targetId → 已揭示段序号集合
    // 攻击段拆墙：首个真实揭示拍点碎裂（无人受击时在条目结束后补播）；背袭标记每个目标一次
    const attackBreaks = (result.events || []).filter(ev => ev.type === 'obstacle-destroyed' && ev.cause === 'attack');
    let breaksShown = !attackBreaks.length;
    const showAttackBreaks = () => { if (breaksShown) return; breaksShown = true; attackBreaks.forEach(ev => playBreaks(ev.cells)); };
    const backstabShown = new Set();
    const reactionRuns = [];
    const shiftRuns = new Map();
    function queueReaction(targetId, reaction) {
      if (!reaction.shift) return playReaction({ targetId, reaction, attackerId: result.casterId });
      const id = reaction.responderId || targetId;
      const run = (shiftRuns.get(id) || Promise.resolve(true)).then(ok => ok !== false && isCurrent()
        && playReaction({ targetId: id, reaction, attackerId: result.casterId }));
      shiftRuns.set(id, run);
      return run;
    }
    const counterEvs = (result.events || []).filter(ev => ev.type === 'reaction-damage');
    const countersStarted = new Set();
    let counterRun = Promise.resolve(true);
    function queueCounters(segmentId, reactionReady = Promise.resolve(true)) {
      for (const cev of counterEvs) {
        if (segmentId && cev.segmentId !== segmentId) continue;
        if (countersStarted.has(cev)) continue;
        countersStarted.add(cev);
        counterRun = counterRun.then(async ok => {
          if (ok === false || !(await untilScope(reactionReady)) || !isCurrent()) return false;
          const cFrom = avHost.entity(cev.casterId), cTo = avHost.entity(cev.targetId);
          const power = cev.reason === 'power-counter';
          const counterActionId = av.CombatAudioDirector.beginAction();
          const impact = () => {
            if (!isCurrent()) return;
            const r = { ...cev, sourceId: cev.casterId, source: 'counter', damageType: '近战',
              outcome: 'hit', actionId: counterActionId, isHero: cTo.side === 'hero' };
            av.playHitFeedback(r, { suppressShake: true });
            av.CombatAudioDirector.publish(r);
            const p = centerOf(cev.targetId);
            if (p) {
              const wp = worldPx(p);
              const label = cev.hpDmg > 0 ? '-' + cev.hpDmg : (cev.shieldDmg > 0 ? '破盾 ' + cev.shieldDmg : '格挡');
              floatText(makeFx(power ? 'C' : 'E'), wp.x, wp.y - 30, '⚔️ ' + (power ? '强力反击 ' : '反击 ') + label,
                power ? '#ff6060' : '#fef08a', power ? '#991b1b' : '#92400e', { ms: 850, size: 14 });
            }
            deps.onRuleReveal?.(cev, { kind: 'reaction-damage', result });
          };
          if (power) {
            av.playSound?.('ot_counter_trigger', 0.62, 1, { track: 'result', combat: true, pan: panOf(cev.casterId), category: 'G' });
            const dom = sandbox.getUnitView().nodes.get(cev.casterId)?.sprite;
            return untilScope(av.playPowerCounterEffect(cFrom, cTo, dom, impact));
          }
          av.playSound?.('ot_counter_trigger', 0.56, 1, { track: 'result', combat: true, pan: panOf(cev.casterId), category: 'G' });
          av.playSound?.('parry_2', 0.85, 1, { track: 'result', combat: true, pan: panOf(cev.casterId), category: 'G' });
          if (!(await wait(300)) || !isCurrent()) return false;
          return untilScope(av.playCounterAttackL1(cFrom, cTo, impact).done);
        });
        reactionRuns.push(counterRun);
      }
    }
    const guardRuns = new Map();
    const ruleRevealed = new Set();
    function revealRule(value, kind) {
      const id = value.eventId || value.segmentId || value.effectId;
      const key = kind + ':' + id + ':' + (value.targetId || value.unitId || value.barrierId || value.guardianId || '');
      if (ruleRevealed.has(key)) return;
      ruleRevealed.add(key);
      playRuleFx(value, kind, result);
      deps.onRuleReveal?.(value, { kind, result });
    }
    // 舍身冲刺：与攻击条目并行起跑（原版决意/突进先于来袭落点），受击揭示拍点等其到位后才格挡结算
    async function revealGuard(guard) {
      const key = guard.segmentId + ':' + guard.guardianId;
      if (!guardRuns.has(key)) guardRuns.set(key, (async () => {
        const view = sandbox.getUnitView();
        const shift = guard.targetShift;
        if (shift) {
          if (!(await playDisplacement(shift, vd.footprintsById[shift.unitId])) || !isCurrent()) return false;
          view.lockMotion(shift.unitId, false);
        }
        const present = deps.presentGuard || (g => g.pathDistance === 0 || playGuardDash({ fx: makeFx('B'), view, tween, wait, footprint: vd.footprintsById[g.guardianId] }, g));
        {
          const s = scope();
          const ok = await new Promise(resolve => {
            const stop = s.settleOnDispose(() => resolve(false));
            Promise.resolve(present(guard, { result, sandbox, av, wait })).then(value => {
              if (stop) stop();
              resolve(value);
            });
          });
          if (ok === false) return false;
        }
        if (!isCurrent()) return false;
        view.setDisplayPos(guard.guardianId, guard.contactPoint.x, guard.contactPoint.y);
        view.lockMotion(guard.guardianId, false);
        return true;
      })());
      return guardRuns.get(key);
    }
    let lastMagicHitAt = 0;
    let lastCritSfxAt = 0;
    let lastBreakSfxAt = 0;
    function revealSegment(targetId, i, meta = {}) {
      if (!isCurrent()) return;
      const h = byId.get(targetId);
      if (!h) return;
      const segs = h.segments || [h];
      const seg = segs[i];
      if (!seg || (charge && seg.chargeStep > chargeStep)) return;
      const guard = seg.reaction?.guard;
      if (guard && !meta.guardReady) {
        reactionRuns.push(revealGuard(guard).then(ok => { if (ok) revealSegment(targetId, i, { ...meta, guardReady: true }); }));
        return;
      }
      const done = revealed.get(targetId) || new Set();
      if (done.has(i)) return;
      done.add(i); revealed.set(targetId, done);
      if (atmos) atmos.lower();
      showAttackBreaks();
      if (cine && !seg.heal) cine.firstHit(targetId);
      if (guard) revealRule(guard, 'guard');
      const segmentReactions = [];
      const reaction = seg.reaction;
      if (reaction && !reaction.guard) segmentReactions.push(queueReaction(targetId, reaction));
      const guardianReaction = seg.guardianReaction || reaction?.guardianReaction;
      if (guardianReaction) segmentReactions.push(queueReaction(guardianReaction.responderId || targetId, guardianReaction));
      reactionRuns.push(...segmentReactions);
      // 回复槽段：规则真实标记（seg.heal）优先，回退生命提升推断（events 真实回复结果形态待规则 result 落地后接）
      const healed = seg.heal != null ? !!seg.heal : (!seg.hit && seg.hpAfter > seg.hpBefore);
      const waveIndex = seg.shotIndex ?? i, wave = waves.get(waveIndex);
      const segEvents = (result.events || []).filter(ev => ev.type === 'variant-trigger' && ev.segmentId && ev.segmentId === seg.segmentId
        && (ev.unitId === targetId || ev.sourceId === targetId || ev.targetId === targetId));
      const reviveEv = segEvents.find(ev => ev.trigger === 'revive' && ev.unitId === targetId && ev.hpBeforeDeath === 0);
      const moltEv = segEvents.find(ev => ev.trigger === 'molt' && ev.unitId === targetId && Number.isFinite(ev.hpBefore));
      const hitSnap = reviveEv ? { ...seg, hpAfter: 0, shieldAfter: 0 } : moltEv ? { ...seg, hpAfter: moltEv.hpBefore } : seg;
      const pan = panOf(targetId);
      const finisher = kill.lethal.has(seg);
      if (finisher) releaseFinisher();
      const r = { ...buildHitFeedback({ ...result, skill }, h, hitSnap, incoming), actionId, pan, waveId: wave ? wave.id : null,
        finisher };
      avHost.setPanHint?.(pan);
      if (seg.resistance?.layers?.length) revealRule({ ...seg.resistance, segmentId: seg.segmentId, targetId }, 'resistance');
      if (seg.barrierHitId) {
        const event = (result.events || []).find(ev => ev.eventId === seg.barrierHitId);
        if (event) revealRule(event, 'barrier-damage');
      }
      const variantHandles = avHost.consumeVisualEvents?.(segEvents) || [];
      for (const vh of variantHandles) {
        if (vh?.handle && (vh.trigger === 'revive' || vh.trigger === 'molt')) reactionRuns.push(awaitHandle(vh.handle, vh.trigger === 'revive' ? 1500 : 1000));
      }
      const fatalReason = seg.fatalResult && seg.fatalResult.reason;
      if (healed) playHealPulse(targetId, { major: !!(seg.crit || (seg.hpAfter - seg.hpBefore) >= 40) });
      else if (fatalReason === 'avoid-fatal' && !seg.barrierHitId) {
        if (seg.shieldDmg > 0) {
          const sr = { ...r, hpDmg: 0, hpAfter: seg.hpBefore };
          av.playHitFeedback(sr, { suppressShake: true, suppressRecoil: true });
        }
        const ent = avHost.entity(targetId);
        const rescue = ent && av.playRescueAvoidFatal ? av.playRescueAvoidFatal(ent) : null;
        if (rescue?.handle) reactionRuns.push(awaitHandle(rescue.handle, 950));
        const c = centerOf(targetId);
        if (c) { const p = worldPx(c); floatText(makeFx('B'), p.x, p.y - 34, '⚡ 致命回避!', '#a5b4fc', '#312e81', { ms: 900, size: 14 }); }
      } else if (!seg.barrierHitId) av.playHitFeedback(r, {
        wave: hitWaves[waveIndex] || (hitWaves[waveIndex] = { shook: false, hitStopped: false, classified: [] }),
        suppressDodgeFx: !!reaction?.shift || !!guardianReaction?.shift,
      });
      if (!healed && !seg.barrierHitId && seg.hit && (seg.hpDmg > 0 || seg.shieldDmg > 0)) {
        const now = fxDateNow();
        if ((seg.isCrit || seg.crit) && av.audioUrls?.ot_crit_sweetener && now - lastCritSfxAt >= 50) {
          lastCritSfxAt = now;
          av.playSound?.('ot_crit_sweetener', 0.44, 1, { track: 'result', category: 'G', pan });
        }
        if (((seg.shieldDmg > 0 && seg.shieldAfter === 0) || seg.guardBroken) && av.audioUrls?.ot_shield_break && now - lastBreakSfxAt >= 50) {
          lastBreakSfxAt = now;
          av.playSound?.('ot_shield_break', finisher ? 0.42 : 0.56, 1, { track: 'result', category: 'G', pan });
        }
        const mKey = MAGIC_HIT_AUDIO[element];
        if (mKey && av.audioUrls?.[mKey] && now - lastMagicHitAt >= 55) {
          lastMagicHitAt = now;
          av.playSound?.(mKey, 0.42, 1, { track: 'result', category: 'G', pan });
        }
      }
      if (finisher) playKillImpact(seg, pan);
      scheduleImpactWave(waveIndex, seg);
      if (!healed && !seg.barrierHitId) {
        const c = centerOf(targetId);
        if (element === 'gun') flash(centerOf(result.casterId), 'gun', { radius: 1, ms: 160 }, 0.7);
        if (c && (glowing || element === 'gun') && !lit.has(targetId)) { lit.add(targetId); flash(c, element, element === 'gun' ? { radius: 1.2, ms: 220 } : tier, 0.85); }
        if (c && seg.hit && seg.hpDmg > 0) addMark(c.x + (seedOf(targetId + i) % 7 - 3) * 0.05, c.y + 0.25, element || 'physical', element === 'gun' ? 0.7 : 1.1, (seg.segmentId || result.casterId + ':' + targetId) + ':' + i);
        if (blastCenter && !blastMarked) { blastMarked = true; addMark(blastCenter.x, blastCenter.y, element === 'fire' || !element ? 'blast' : element, 2.4, 'blast:' + (seg.segmentId || targetId)); }
      }
      if (seg.backstab && !healed && !backstabShown.has(targetId)) {
        backstabShown.add(targetId);
        const c = centerOf(targetId), fp = vd.footprintsById[targetId] || { width: 1, height: 1 };
        if (c) playBackstabMark(makeFx('E'), worldPx(c), vd.placementsById[targetId]?.facing || 0, { size: Math.max(fp.width, fp.height) > 1 ? 1.5 : 1, hit: !!seg.hit });
      }
      if (!healed && !seg.barrierHitId && fatalReason === 'grit') {
        const ent = avHost.entity(targetId);
        const rescue = ent && av.playRescueGrit ? av.playRescueGrit(ent) : null;
        if (rescue?.handle) reactionRuns.push(awaitHandle(rescue.handle, 1360));
        const c = centerOf(targetId);
        if (c) { const p = worldPx(c); floatText(makeFx('B'), p.x, p.y - 36, '🩸 毅力 · 1HP!', '#fca5a5', '#7f1d1d', { ms: 1000, size: 14 }); }
      }
      if (!healed && !seg.barrierHitId && (fatalReason !== 'avoid-fatal' || seg.shieldDmg > 0 || seg.guardBroken)) av.CombatAudioDirector.publish(r);
      if (wave) av.CombatAudioDirector.completeTarget(wave, targetId);
      if (onReveal) onReveal({ ...h, ...hitSnap, targetId, heal: healed, segmentIndex: i, segmentCount: segs.length }, Object.assign({ result, identity, entryId: entry.id, finisher }, meta));
      if (seg.segmentId) queueCounters(seg.segmentId, Promise.all(segmentReactions).then(values => values.every(value => value !== false)));
    }
    function reveal(targetId, meta) {
      const h = byId.get(targetId);
      if (h) (h.segments || [h]).forEach((_, i) => revealSegment(targetId, i, meta));
    }
    // 非伤害效果（即时回复等，规则 result.effects）：条目在接触拍点揭示；quiet=条目已自带视觉，不再叠通用光效
    const effects = result.effects || [];
    const effectsShown = new Set();
    // 效果飘字：每个真实效果条目在揭示拍点飘一条（增攻/瞄准/降防/护盾/驱散…），同目标逐条上叠
    const floatIdx = new Map();
    function floatEffect(targetId, lab) {
      const c = lab && centerOf(targetId);
      if (!c) return;
      const n = floatIdx.get(targetId) || 0, p = worldPx(c);
      floatIdx.set(targetId, n + 1);
      floatText(makeFx(audioContext.category), p.x, p.y - 30 - n * 20, lab.text, lab.color, lab.glow, { size: 14, delay: Math.min(n, 3) * 90 });
    }
    function revealEffect(e, quiet) {
      if (!isCurrent() || !e || effectsShown.has(e)) return null;
      effectsShown.add(e);
      if (atmos) atmos.lower();
      floatEffect(e.targetId, effectFloat(e));
      if (e.kind === 'heal' && e.overheal > 0) floatEffect(e.targetId, effectFloat({ kind: 'shield', value: e.overheal, crit: e.crit }));
      if (e.reason === 'burn-heal-suppressed') revealRule(e, 'heal-suppressed');
      if (e.immune) revealRule(e, 'immunity');
      if (e.kind === 'blocked') revealRule(e, 'barrier-blocked');
      if (e.kind === 'heal' && !quiet) playHealPulse(e.targetId, { major: !!(e.crit || (e.value || 0) >= 40) });
      return onEffectReveal ? onEffectReveal(e, { result }) : null;
    }
    // 本次创建的区域（浓雾）：常驻层在条目爆发拍点才出现
    const regions = (result.events || []).filter(ev => ev.type === 'region-created').map(ev => ev.region);
    regions.forEach(r => heldRegions.add(r.id));
    function revealRegion(id) { if (heldRegions.delete(id)) syncRegions(); }

    let chargeRun;
    function playCharge(onContact) {
      if (!charge) return Promise.resolve(true);
      return chargeRun ||= (async () => {
        const impacts = new Map(), knockbacks = new Map();
        for (const h of hits) (h.segments || [h]).forEach((seg, i) => {
          if (!impacts.has(seg.chargeStep)) impacts.set(seg.chargeStep, []);
          impacts.get(seg.chargeStep).push([h.targetId, i]);
        });
        const moved = moveEvs.filter(ev => ev.type === 'unit-displaced' && ev.chargeStep != null);
        const ok = await playDisplacement(charge, vd.footprintsById[charge.unitId], step => {
          if (!isCurrent()) return;
          chargeStep = step;
          if (impacts.has(step)) onContact?.(step);
          for (const [targetId, i] of impacts.get(step) || []) revealSegment(targetId, i);
          for (const ev of moved) if (ev.chargeStep === step) {
            const slide = () => {
              const fp = vd.footprintsById[ev.unitId], start = unitCenter(ev.from, fp);
              sandbox.getUnitView().setDisplayPos(ev.unitId, start.x, start.y);
              return playDisplacement(ev, fp).then(ok => {
                if (ok && isCurrent()) playBreaks(ev.collision?.broken);
                if (ok && isCurrent() && ev.collision) revealChargeCollision(ev);
                return ok;
              });
            };
            const previous = knockbacks.get(ev.unitId) || shiftRuns.get(ev.unitId);
            knockbacks.set(ev.unitId, previous ? previous.then(ok => ok && isCurrent() && slide()) : slide());
          }
        });
        return ok && (await Promise.all(knockbacks.values())).every(Boolean);
      })();
    }
    function revealChargeCollision(ev) {
      const { collision, unitId } = ev;
      if (!(collision.hpDmg || collision.shieldDmg)) return;
      const u = vd.units.find(u => u.id === unitId);
      const r = { ...collision, targetId: unitId, sourceId: result.casterId, outcome: 'hit', isHero: u?.side === 'hero' };
      av.playHitFeedback(r);
      av.CombatAudioDirector.publish(r);
      sandbox.getUnitView()?.setShield?.(unitId, collision.shieldAfter ?? 0);
      onReveal?.({ ...r, hit: true, logIndex: ev.logIndex, logEnd: ev.logEnd, down: collision.hpAfter <= 0 }, { result, identity, entryId: entry.id });
    }

    async function playLunge(shotIndex) {
      const ev = lunges.get(shotIndex);
      if (!ev) return true;
      lunges.delete(shotIndex);
      sandbox.getUnitView().setDisplayFacing(ev.unitId, ev.facing);
      av.playSound('tackle_start', 0.55, 1, { track: 'skill', category: audioContext.category, pan: panOf(ev.unitId) });
      return playDisplacement(ev, vd.footprintsById[ev.unitId]);
    }

    const ctx = {
      result, skill, hits, identity, input, casterId: result.casterId, casterEnt, av, avHost, sandbox,
      charge: charge && { ...charge, footprint: vd.footprintsById[charge.unitId] }, playCharge, playLunge, hasLunge: lunges.size > 0,
      audioContext, outcomeMap: new Map(hits.map(h => [h.targetId, h.hit ? 'hit' : 'dodge'])),
      fx: makeFx(audioContext.category, audioContext),
      wait, tween, awaitHandle, hold, releaseFinisher, finisherWindupMs, launchKillShot,
      hasKillBeat: kill.lethal.size > 0,
      isKillTarget: id => { const h = byId.get(id); return !!h && (h.segments || [h]).some(seg => kill.lethal.has(seg)); },
      finisherBreakOn: id => (byId.get(id)?.segments || [byId.get(id)]).some(seg => kill.lethal.has(seg) && damageType(seg) === '近战' && killSound(seg) === 'hitDown'),
      after: (ms, fn) => scope().after(ms, fn),
      reveal, revealSegment, revealEffect, revealGuard, revealRule, revealRegion,
      syncRegions: () => syncRegions(battleOf()?.snapshot()?.regions || lastRegions),
      awaitCounters: () => counterRun,
      awaitShotFeedback: async () => {
        await Promise.all(reactionRuns);
        return (await Promise.all([...shiftRuns.values(), counterRun])).every(ok => ok !== false);
      },
      regions, unitsInCells, ent: id => avHost.entity(id), centerOf, atmos, cine,
      anchorAt: (x, y) => makeAnchor(x, y), aimAnchor: () => aimAnchor(result.aim), lineEndAnchor: () => lineEndAnchor(result),
    };
    if (lunges.size && !entry.perShotLunge && !(await playLunge(lunges.keys().next().value))) return false;
    guardEvents.forEach(ev => revealGuard(ev));
    if (!entry.finisherShotCue) launchKillShot();
    if (casterUnit?.side === 'hero' && boostLeadStart) {
      const rest = Math.max(0, 110 - (fxDateNow() - boostLeadStart));
      if (rest > 8 && (!(await wait(rest)) || !isCurrent())) return false;
    }
    const ok = await entry.play(ctx);
    if (atmos) atmos.end();
    if (cine && isCurrent() && ok !== false) await cine.end();
    if (!isCurrent() || ok === false) return false;
    showAttackBreaks();
    if (!(await playCharge()) || !isCurrent()) return false;
    await Promise.all(reactionRuns);
    hits.forEach(h => reveal(h.targetId, { late: true }));
    await Promise.all(reactionRuns);
    if ((await Promise.all(guardRuns.values())).some(ok => ok === false) || !isCurrent()) return false;
    effects.forEach(e => revealEffect(e));
    for (const ev of result.events || []) {
      if (ev.type.startsWith('barrier-')) revealRule(ev, ev.type === 'barrier-damaged' ? 'barrier-damage' : ev.type);
    }
    avHost.consumeVisualEvents?.(result.events || []);
    avHost.syncVisualState?.();
    regions.forEach(r => revealRegion(r.id));
    playFieldFeedback(result.events || []);
    await Promise.all(reactionRuns);
    // 未携带段标识的反应事件在本次攻击收尾串行播放；已按段调度的反击不重复。
    queueCounters(null);
    if (!(await counterRun) || !isCurrent()) return false;
    // 冲锋关联的击退已在接触拍点起动，只补间其余技能位移。
    const movesByUnit = new Map();
    for (const ev of moveEvs) {
      if (ev.type === 'unit-charged' || (charge && ev.chargeStep != null)) continue;
      if (!movesByUnit.has(ev.unitId)) movesByUnit.set(ev.unitId, []);
      movesByUnit.get(ev.unitId).push(ev);
    }
    await Promise.all([...movesByUnit.values()].map(async moves => {
      for (const ev of moves) {
        if (!(await playDisplacement(ev, vd.footprintsById[ev.unitId]))) break;
        if (ev.collided) makeFx('B').shake('light');
        playBreaks(ev.collision?.broken);
        if (ev.collision) revealChargeCollision(ev);
      }
    }));
    // 召唤入场：消费规则真实生成的 summons（单位 ID 与落点），原版 playSummonEnter 在实际落点逐个显形
    const summonIds = result.summons || [];
    if (summonIds.length) {
      avHost.syncRoster();
      const ents = summonIds.map(id => avHost.entity(id)).filter(Boolean);
      const enter = ents.length ? av.playSummonEnter(casterEnt, ents, { side: ents[0].side, fxTag: skill.fxTag || null }) : null;
      if (enter && !enter.skipped && !(await awaitHandle(enter, 1400))) return false;
    }
    // 召唤物真实死亡：原版 playSummonExit 消散（复活拦截/自爆由原版函数自身旁路）
    for (const id of [...new Set(hits.map(h => h.targetId))]) {
      const eu = battleOf()?.getEffectiveUnit(id);
      if (!eu || !eu.isSummon || eu.hp > 0) continue;
      const ent = avHost.entity(id);
      const exit = ent && av.playSummonExit(ent, { exitCause: 'killed', side: ent.side });
      if (exit && !(await awaitHandle(exit, 900))) return false;
    }
    // 自爆前奏可接在解冻拍，但真实结算必须等尾拍和前奏都到位。
    async function playSelfDestruct(sd, killTail) {
      const fx = makeFx('B'), px = sd.center.x * 50, py = sd.center.y * 50, rPx = (sd.radius || 3) * 50;
      const sdEnt = avHost.entity(sd.unitId);
      const sdForm = sd.sub || '群伤';
      const wHandle = sdEnt && av.playSelfDestructWindup
        ? av.playSelfDestructWindup(sdEnt, { form: sdForm, windupMs: { unstable: 260, gather: 360, critical: 180 } })
        : null;
      if (wHandle) {
        wHandle.release?.();
        if (!(await untilScope(wHandle.burstReady || wait(820)))) return false;
      }
      if (killTail) {
        if (!(await killTail) || !isCurrent()) return false;
        sd = battleOf().resolveSelfDestruct(sd);
        if (!sd) return false;
      }
      const ring = '<i style="position:absolute;left:' + px + 'px;top:' + py + 'px;width:' + (rPx * 2) + 'px;height:' + (rPx * 2) + 'px;margin:' + (-rPx) + 'px 0 0 ' + (-rPx) + 'px;border-radius:50%;background:radial-gradient(circle,rgba(251,146,60,0.35),rgba(239,68,68,0.45) 60%,transparent 75%);mix-blend-mode:screen;"></i>';
      fx.top(ring, 560).firstChild.animate([{ transform: 'scale(0.15)', opacity: 1 }, { transform: 'scale(1.1)', opacity: 0 }], { duration: 540, fill: 'forwards' });
      const targetList = (sd.targets || []).map(t => avHost.entity(t.targetId)).filter(Boolean);
      const outcomes = Object.fromEntries((sd.targets || []).map(t => [t.targetId, t.hit ? 'hit' : 'dodge']));
      const sdHitRevealed = new Set();
      const emitSdHit = tid => {
        const tInfo = (sd.targets || []).find(x => x.targetId === tid);
        if (!tInfo || !tid || sdHitRevealed.has(tid) || !tInfo.hit || !(tInfo.hpDmg > 0 || tInfo.shieldDmg > 0)) return;
        sdHitRevealed.add(tid);
        const r = { targetId: tid, sourceId: sd.unitId, outcome: 'hit', maxHp: tInfo.maxHp, hpBefore: tInfo.hpBefore, hpAfter: tInfo.hpAfter,
          hpDmg: tInfo.hpDmg, shieldBefore: tInfo.shieldBefore || 0, shieldAfter: tInfo.shieldAfter || 0, shieldDmg: tInfo.shieldDmg || 0,
          damageType: '法术', isHero: avHost.entity(tid)?.side === 'hero' };
        av.playHitFeedback(r, { suppressShake: true });
        av.CombatAudioDirector.publish(r);
        sandbox.getUnitView()?.setShield?.(tid, tInfo.shieldAfter || 0);
      };
      const rescue = (tInfo, ent) => {
        if (tInfo?.fatalResult?.reason === 'grit') av.playRescueGrit?.(ent);
        else if (tInfo?.fatalResult?.reason === 'avoid-fatal') av.playRescueAvoidFatal?.(ent);
      };
      const bHandle = sdEnt && av.playSelfDestructBurst
        ? av.playSelfDestructBurst(sdEnt, targetList, { form: sdForm, outcomes }, (beat, meta) => {
          if (!killTail && (beat === 'target_hit' || beat === 'target_attach')) {
            const tid = meta?.target?.id;
            emitSdHit(tid);
            rescue((sd.targets || []).find(x => x.targetId === tid), meta.target);
          }
        }, wHandle?.stageCtx || null)
        : null;
      if (!bHandle) { fx.sfx('explosion_aoe_blast', 0.65); fx.shake('medium'); }
      if (killTail || !bHandle) (sd.targets || []).forEach(t => {
        emitSdHit(t.targetId);
        if (killTail) {
          rescue(t, avHost.entity(t.targetId));
          if (t.dot) floatEffect(t.targetId, effectFloat({ kind: 'dot', dot: t.dot, strength: t.strength, turns: 3, immune: !t.applied }));
        }
      });
      onSelfDestruct?.(sd, !!killTail);
      return bHandle ? awaitHandle(bHandle, 950) : wait(620);
    }
    if ((await Promise.all(impactRuns)).some(ok => !ok) || !(await deferredBurstRun) || !isCurrent()) return false;
    for (const sd of (result.events || []).filter(ev => ev.type === 'self-destruct')) {
      if (!(await playSelfDestruct(sd))) return false;
    }
    waves.forEach(wave => { if (wave) av.CombatAudioDirector.closeWave(wave); });
    dropAnchors();
    return ok;
  }

  // ---------- 原版英雄击杀特写 / 敌方满充能大招 Cut-in（iframe 屏幕宿主；按时序串行，不与世界演出互盖） ----------
  function portraitOf(id) {
    const u = getViewData().units.find(x => x.id === id);
    if (!u) return null;
    const emoji = u.emoji || (u.side === 'hero' ? '🛡️' : '☠️');
    const img = u.avatarUrl || (u.side === 'hero' ? 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="#0f172a"/><text x="50" y="66" font-size="58" text-anchor="middle">' + emoji + '</text></svg>') : null);
    return { id, name: u.name, emoji, img, side: u.side };
  }
  function untilScope(p) {
    const s = scope();
    if (!s || !s.isLive) return Promise.resolve(false);
    return new Promise(resolve => {
      const cancel = s.settleOnDispose(() => resolve(false));
      Promise.resolve(p).then(() => { if (cancel) cancel(); resolve(s.isLive); }, () => { if (cancel) cancel(); resolve(false); });
    });
  }
  let momentChain = Promise.resolve(true);
  function serialMoment(run) { const next = momentChain.then(run, run); momentChain = next.catch(() => false); return next; }
  // 满充能大招宣告（原版 playEnemyUltimateCutin：压暗/撕裂色带/头像/技能名/警告音）；之后才进入原技能前摇
  function playChargeCutin(unitId, skill) {
    const ent = portraitOf(unitId);
    if (!ent || !skill) return Promise.resolve(true);
    return serialMoment(() => {
      return untilScope(av.playEnemyUltimateCutin(ent, skill.name));
    });
  }
  // 整技能聚合真实死亡（原版 _pendingKills + caster 为英雄）：本技能命中前存活、此刻真实 HP≤0 的敌方单位；
  // 保命/复活拦截者 HP>0 自然不计；多段/群攻只收尾一次。类型按原版 skill.damageType || '近战'。
  function executionKills(result) {
    const b = battleOf(), caster = b && b.getEffectiveUnit(result.casterId);
    if (!caster || caster.side !== 'hero' || caster.isSummon) return [];
    const ids = [...new Set((result.hits || []).filter(h => (h.segments || [h]).some(s => (s.hpBefore ?? 1) > 0)).map(h => h.targetId))];
    return ids.filter(id => { const u = b.getEffectiveUnit(id); return u && u.side !== 'hero' && u.hp <= 0; });
  }
  function playExecution(result) {
    const kills = result && result.ok ? executionKills(result) : [];
    if (!kills.length) return Promise.resolve(true);
    const hero = portraitOf(result.casterId), skill = result.skill || {};
    return serialMoment(() => untilScope(av.playExecutionAnimation(hero, kills.map(portraitOf).filter(Boolean), skill.damageType || '近战')));
  }

  // ---------- 起手（蓄力/延迟开始：preparing 提交结果，未结算槽位）：注册表 kind:'prepare' 分发，无条目按元素先兆音 ----------
  async function playPrepare(result) {
    if (!result || !result.ok || !result.preparing) return false;
    const entry = registry.resolve(prepareInput(result));
    if (!entry) {
      const omen = PREPARE_OMEN_AUDIO[skillElement(result.skill)] || 'herocharge';
      await prepareAudio([omen, 'herocharge']);
      if (av.audioUrls?.[omen]) av.playSound?.(omen, 0.56, 1, { track: 'skill', category: 'K' });
      else av.playSound?.('herocharge', 0.62, 1, { track: 'skill', category: 'K' });
      return true;
    }
    avHost.syncRoster();
    const c = centerOf(result.casterId);
    if (c) await sandbox.guideTo([c], { ms: 320 });
    if (!(await prepareAudio(entry.prepareKeys ? entry.prepareKeys({}) : []))) return false;
    const ok = await entry.play({
      result, skill: result.skill, casterId: result.casterId, av, fx: makeFx(av.CombatAudioMixer.classify(result.skill)),
      wait, after: (ms, fn) => scope().after(ms, fn), centerOf,
    });
    if (ok !== false) playFieldFeedback(result.events || []);
    return ok;
  }

  // 整备演出：规则已祛除负面（battle.ready），本层只在该单位处播放
  async function playReady(unitId) {
    const c = centerOf(unitId);
    if (!c) return true;
    await sandbox.guideTo([c], { ms: 240 });
    if (!(await prepareAudio(READY_AUDIO))) return false;
    return playReadyFx({ fx: makeFx('K'), unitId, centerOf, wait });
  }

  // 救援扶起演出：规则已结算扶起（battle.rescue），本层播放 L2 暖金青白扶起演出
  async function playRescue(casterId, targetId, result = null, onLift = null) {
    const entry = registry.resolve({ kind: 'rescue', fxTag: '救援' });
    if (!entry) return true;
    const pts = [centerOf(casterId), centerOf(targetId)].filter(Boolean);
    if (pts.length) await sandbox.guideTo(pts, { ms: 260 });
    if (!(await prepareAudio(entry.prepareKeys ? entry.prepareKeys({}) : []))) return false;
    const s = scope();
    if (!s || !s.isLive) return false;
    return entry.play({
      result: result || { casterId, aim: centerOf(targetId), effects: [] },
      casterId, targetId, hits: [{ targetId }], av, avHost, sandbox,
      fx: makeFx('D'), wait, after: (ms, fn) => scope().after(ms, fn),
      centerOf, onLift,
    });
  }

  // 规则雾区格内的单位（占地任一格落入即算；只读规则站位）
  function unitsInCells(cells) {
    const vd = getViewData(), set = new Set((cells || []).map(k => k.col + ',' + k.row));
    return vd.units.filter(u => u.ref.hp > 0 && vd.placementsById[u.id]).filter(u => {
      const p = vd.placementsById[u.id], fp = vd.footprintsById[u.id] || { width: 1, height: 1 };
      for (let dx = 0; dx < fp.width; dx++) for (let dy = 0; dy < fp.height; dy++) if (set.has((p.col + dx) + ',' + (p.row + dy))) return true;
      return false;
    }).map(u => u.id);
  }

  function syncHostileFogIcons(regions) {
    const vd = getViewData(), view = sandbox.getUnitView();
    if (!vd || !view) return;
    const now = battleOf()?.snapshot()?.now || 0;
    const sideById = new Map(vd.units.map(u => [u.id, u.side]));
    const cells = new Set();
    for (const region of regions || []) {
      if (region?.type !== 'fog' || (region.endAt != null && region.endAt <= now)) continue;
      const side = region.source?.side || sideById.get(region.casterId);
      if (side !== 'enemy') continue;
      for (const cell of region.cells || []) cells.add(cellKey(cell.col, cell.row));
    }
    for (const unit of vd.units) {
      const p = vd.placementsById[unit.id];
      const fp = vd.footprintsById[unit.id] || unit.footprint || { width: 1, height: 1 };
      const veiled = !!p && occupiedCells(p, fp).some(c => cells.has(cellKey(c.col, c.row)));
      view.setFlag(unit.id, 't-unit-hostile-fog', veiled);
    }
  }

  // ---------- 常驻区域层（浓雾/火焰/中毒）：只消费规则区域快照；新建/同源重施替换/到期淡出；演出持有期间暂不显示 ----------
  const heldRegions = new Set();
  let regionNodes = new Map(), regionScope = null, lastRegions = [];
  function fadeOutRegion(rec) {
    for (const layer of [rec.ground, rec.top]) {
      const svg = layer && layer.firstChild;
      if (svg) svg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 700, fill: 'forwards' });
      if (layer) scope().after(720, () => { layer.remove(); scope().removeNode(layer); });
    }
  }
  function syncRegions(regions) {
    if (regions) lastRegions = regions;
    syncHostileFogIcons(lastRegions);
    const s = scope();
    if (!s || !s.isLive) return;
    if (regionScope !== s) { regionNodes = new Map(); regionScope = s; }
    const L = fxLayers();
    const live = new Set();
    for (const r of lastRegions) {
      if (!r || !['fog', 'fire', 'poison', 'heal'].includes(r.type)) continue;
      live.add(r.id);
      if (heldRegions.has(r.id)) continue;
      const sig = r.center.x + ',' + r.center.y + '|' + r.radius + '|' + r.endAt;
      const cur = regionNodes.get(r.id);
      const trimmed = cur && cur.sig === sig && cur.region.cells.length !== r.cells.length;
      if (cur && cur.sig === sig && !trimmed) continue;
      if (trimmed) {
        for (const layer of [cur.ground, cur.top]) { layer.remove(); s.removeNode(layer); }
      } else if (cur) fadeOutRegion(cur);
      const fog = r.type === 'fog', html = (fog ? fogFieldHtml : elementFieldHtml)(r, 'r' + (++fxUid));
      const rec = { sig, region: r, ground: L.ground.layer(html.ground), top: L.top.layer(html.top) };
      const animate = fog ? animateFogField : animateElementField;
      animate(rec.ground); animate(rec.top);
      regionNodes.set(r.id, rec);
    }
    for (const [id, rec] of regionNodes) if (!live.has(id)) { fadeOutRegion(rec); regionNodes.delete(id); }
  }

  // ---------- 场上反馈（规则事件只读）：领域周期判定脉冲 / 敌方局部警报 / 职业被动资源到账；同一事件只播一次 ----------
  const fieldSeen = new Set();
  function playStatusTick(ev, index = 0) {
    const c = centerOf(ev.unitId);
    if (!c || !scope()?.isLive) return;
    const p = worldPx(c), poison = ev.kind === 'poison';
    floatText(makeFx('B'), p.x, p.y - 34 - index * 24, (poison ? '☠️ 中毒 -' : '🔥 燃烧 -') + ev.damage,
      poison ? '#d9f99d' : '#fed7aa', poison ? '#4d7c0f' : '#c2410c', { size: 19, ms: 1100 });
  }
  function playVariantFloat(ev) {
    const lab = variantFloat(ev);
    const id = ev?.trigger === 'thorn' ? ev.targetId : ev?.unitId;
    const c = lab && id && centerOf(id);
    if (!c || !scope()?.isLive) return;
    const p = worldPx(c);
    floatText(makeFx('J'), p.x, p.y - 42, lab.text, lab.color, lab.glow, { size: 14, ms: 1000 });
  }
  function playStatusExpired(ev, index = 0) {
    const lab = expireFloat(ev);
    const c = lab && ev?.unitId && centerOf(ev.unitId);
    if (!c || !scope()?.isLive) return;
    const p = worldPx(c);
    floatText(makeFx('B'), p.x, p.y - 24 - index * 18, lab.text, lab.color, lab.glow, { size: 12, ms: 900, delay: Math.min(index, 3) * 70 });
  }
  function playStunSkip(unitId) {
    const c = unitId && centerOf(unitId);
    if (!c || !scope()?.isLive) return;
    const p = worldPx(c);
    floatText(makeFx('B'), p.x, p.y - 36, '💫 眩晕 · 跳过行动', '#fef08a', '#854d0e', { size: 15, ms: 900 });
  }

  const FIELD_EVENTS = ['region-contest', 'enemy-alarm', 'passive-gain'];
  function playFieldFeedback(events) {
    const s = scope();
    if (!s || !s.isLive) return;
    const fresh = events.filter(ev => ev && FIELD_EVENTS.includes(ev.type) && !fieldSeen.has(ev.eventId));
    if (!fresh.length) return;
    fresh.forEach(ev => fieldSeen.add(ev.eventId));
    prepareAudio([...REGION_PULSE_AUDIO, ...PASSIVE_AUDIO, ...ALARM_AUDIO]);
    const fx = makeFx('B'), view = sandbox.getUnitView();
    // 施放当拍的判定由领域条目自己揭示；这里只播周期判定（按领域分组）
    const contests = new Map();
    for (const ev of fresh) if (ev.type === 'region-contest' && !ev.attackId) {
      if (!contests.has(ev.regionId)) contests.set(ev.regionId, []);
      contests.get(ev.regionId).push(ev);
    }
    for (const [id, list] of contests) {
      const rec = regionNodes.get(id), region = rec?.region || lastRegions.find(r => r.id === id);
      if (region) playRegionPulse(fx, region, list, centerOf, rec ? [rec.ground, rec.top] : []);
    }
    for (const ev of fresh) {
      if (ev.type === 'enemy-alarm') {
        playEnemyAlarm(fx, ev, centerOf);
        (ev.recipientIds || []).forEach(id => view?.pulseAlert?.(id));
      } else if (ev.type === 'passive-gain') {
        playPassiveGain(fx, ev, centerOf(ev.unitId), avHost.host.spriteOf(ev.unitId));
        deps.onPassiveGain?.(ev);
      }
    }
  }

  // ---------- 【肃正】场地结界常驻穹顶（center/radius/visualIdentity 全取后端；本次新建先持有到揭示拍点，受击前锁定显示耐久） ----------
  let barrierNodes = new Map(), barrierScope = null, lastBarriers = [];
  const heldBarriers = new Set(), lockedBarriers = new Map(), barrierNames = new Map();
  function barrierLayers() {
    const L = fxLayers();
    return { ground: html => L.ground.layer(html), top: html => L.top.layer(html) };
  }
  function dropBarrier(rec) {
    const s = scope();
    for (const n of [rec.ground, rec.top]) { n.remove(); if (s) s.removeNode(n); }
  }
  function barrierName(b) {
    if (barrierNames.has(b.id)) return barrierNames.get(b.id);
    const caster = getViewData().units.find(u => u.id === b.casterId);
    const sk = caster && (caster.skills || []).find(x => [x.type, x.type2, x.type3].some(t => /肃正/.test(t || '')));
    return sk ? sk.name : '肃正结界';
  }
  function mountBarrier(b) {
    const rec = mountBarrierDome(barrierLayers(), b, barrierName(b));
    barrierNodes.set(b.id, rec);
    return rec;
  }
  function syncBarriers(barriers = []) {
    const s = scope();
    if (!s || !s.isLive) return;
    if (barrierScope !== s) { barrierNodes = new Map(); barrierScope = s; lockedBarriers.clear(); heldBarriers.clear(); }
    lastBarriers = barriers;
    const live = new Set();
    for (const b of barriers) {
      if (!b || heldBarriers.has(b.id)) continue;
      live.add(b.id);
      const rec = barrierNodes.get(b.id) || mountBarrier(b);
      rec.barrier = b;
      if (!lockedBarriers.has(b.id)) updateBarrierBadge(rec, b.integrity, b.maxIntegrity);
    }
    for (const [id, rec] of barrierNodes) if (!live.has(id) && !lockedBarriers.has(id) && !rec.leaving) { rec.leaving = true; barrierNodes.delete(id); fadeBarrierDome(rec, dropBarrier, (ms, fn) => s.after(ms, fn)); }
  }
  // 规则原因驱动的演出：舍身格挡 / 结界展开·受击·隔绝·破碎·移除 / 变体抗性 / 燃烧禁疗（各事件 eventId 唯一，由 revealRule 去重）
  function playRuleFx(value, kind, result = null) {
    const s = scope(), fx = makeFx('D', kind === 'guard' ? { combat: true, pan: panOf(value.guardianId) } : undefined), after = (ms, fn) => s.after(ms, fn);
    // 宿主自带 presentGuard 时由其承担整段舍身演出（冲刺→格挡）；默认实现：冲刺并行起跑，格挡在受击揭示拍点
    if (kind === 'guard') return deps.presentGuard ? undefined : playGuardBlock({ fx, view: sandbox.getUnitView(), tween }, value);
    if (kind === 'resistance') {
      const ent = avHost.entity(value.targetId);
      if (!ent || !av.playVariantResistFx) return null;
      return av.playVariantResistFx({
        entity: ent,
        layers: value.layers,
        from: result ? avHost.entity(result.casterId) : null,
        incomingType: result?.incomingType || result?.skill?.damageType,
        isAoE: !!(result?.skill?.range && result.skill.range.type !== '单体' && result.skill.range.type !== '自身'),
        meta: { delayMs: 70 },
      });
    }
    if (kind === 'heal-suppressed') {
      const ent = avHost.entity(value.targetId);
      return ent && av.playStatusTickFx ? av.playStatusTickFx({ event: 'healSuppressed', entity: ent, meta: value }) : null;
    }
    if (kind === 'barrier-created') {
      heldBarriers.delete(value.barrier.id);
      const b = lastBarriers.find(x => x.id === value.barrier.id) || value.barrier;
      if (barrierNodes.has(b.id)) return;
      const silent = result?.skill?.fxTag === '圣域帷幕';
      return playBarrierRaise(fx, mountBarrier(b), { silent });
    }
    if (kind === 'barrier-damage') {
      const left = (lockedBarriers.get(value.barrierId) || 1) - 1;
      if (left > 0) lockedBarriers.set(value.barrierId, left); else lockedBarriers.delete(value.barrierId);
      const rec = barrierNodes.get(value.barrierId);
      if (!rec) return;
      playBarrierHit(fx, rec, value);
      if (value.broken) { rec.leaving = true; barrierNodes.delete(value.barrierId); lockedBarriers.delete(value.barrierId); playBarrierShatter(fx, rec, dropBarrier, after); }
      return;
    }
    if (kind === 'barrier-blocked') {
      const rec = barrierNodes.get(value.barrierId);
      if (rec) playBarrierBlocked(fx, rec, value);
      return;
    }
    if (kind === 'barrier-removed' && value.reason !== 'broken') syncBarriers(lastBarriers.filter(b => b.id !== value.barrierId));
  }

  // ---------- 延迟/蓄力地上警戒圈（preparing 中单位） ----------
  let prepNodes = new Map(), prepScope = null;
  function syncPreparations(charges = {}) {
    const s = scope();
    if (!s || !s.isLive) return;
    if (prepScope !== s) { prepNodes = new Map(); prepScope = s; }
    const L = fxLayers(), live = new Set();
    for (const [uid, ch] of Object.entries(charges || {})) {
      const p = ch && ch.preparing;
      if (!p || !p.aim) continue;
      live.add(uid);
      const rM = p.skill?.range?.radius || (p.skill?.range?.type === '爆炸' ? 3 : 1.2);
      const sig = p.skillKey + '|' + p.aim.x + ',' + p.aim.y + '|' + p.remaining;
      const cur = prepNodes.get(uid);
      if (cur && cur.sig === sig) continue;
      if (cur) { cur.node.remove(); s.removeNode(cur.node); }
      const cx = p.aim.x * 50, cy = p.aim.y * 50, r = rM * 50;
      const html = '<div style="position:absolute;left:' + (cx - r) + 'px;top:' + (cy - r) + 'px;width:' + (r * 2) + 'px;height:' + (r * 2) + 'px;border-radius:50%;border:2px dotted rgba(248,113,113,0.8);background:rgba(239,68,68,0.09);pointer-events:none;">' +
        '<span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:1px 6px;border-radius:4px;background:rgba(127,29,29,0.88);color:#fecaca;font:700 10px/1.3 system-ui;white-space:nowrap;">' +
        '⏳ ' + (p.skill?.name || '蓄力') + (p.remaining > 0 ? ' (' + p.remaining + ')' : ' (就绪)') + '</span></div>';
      prepNodes.set(uid, { sig, node: L.ground.layer(html) });
    }
    for (const [uid, rec] of prepNodes) if (!live.has(uid)) { rec.node.remove(); s.removeNode(rec.node); prepNodes.delete(uid); }
  }

  // ---------- 攻击驱动（FX02 反应接线）：统一驱动 battle.beginAttack generator（玩家与敌方同一入口） ----------
  // generator yield {type:'reaction', responderId, casterId, skill, candidates, slotIndex} 时：
  //   hero 受击者 → await promptReaction(req)（全屏弹窗，玩家选择/放弃/收起）；AI 受击者由宿主在 promptReaction 包装里自动选择。
  // 选择（skill 对象或 null）喂回 generator.next(choice)；generator 返回 FX01 result（hits 含 segments/events）。
  // 弹窗等待期间不推进任何虚拟时间：battle 时钟只由规则命令推进，演出定时器在拿到最终 result 前不会启动。
  // scope 失活（重置/换场）或 cancelAttack() 时等待以 null 结算，旧 generator 已 return、旧弹窗已由宿主关闭。
  const consumedKanpoEvents = new Set();
  let activeRun = null;
  async function driveAttack(gen) {
    const run = { gen, cancelled: false, cancelWait: null };
    const cancelled = new Promise(resolve => { run.cancelWait = resolve; });
    activeRun = run;
    try {
      let step = gen.next();
      while (!step.done) {
        const req = step.value;
        if (run.cancelled) return null;
        let choice = null;
        if (req && (req.type === 'reaction' || req.type === 'kanpo')) {
          const s = scope();
          if (!s || !s.isLive) return null;
          choice = await Promise.race([promptReaction(req), cancelled]);
          if (run.cancelled) return null;
          const s2 = scope();
          if (!s2 || !s2.isLive) return null;
        } else if (req && req.type === 'teleport' && typeof promptTeleport === 'function') {
          const s = scope();
          if (!s || !s.isLive) return null;
          choice = await Promise.race([promptTeleport(req), cancelled]);
          if (run.cancelled) return null;
          const s2 = scope();
          if (!s2 || !s2.isLive) return null;
        } else if (req && (req.type === 'move-leg' || req.type === 'opportunity-result') && typeof onMovementRequest === 'function') {
          await onMovementRequest(req);
          if (run.cancelled) return null;
        } else if (req && req.type === 'retarget-request' && typeof promptRetarget === 'function') {
          const s = scope();
          if (!s || !s.isLive) return null;
          choice = await Promise.race([promptRetarget(req), cancelled]);
          if (run.cancelled) return null;
          const s2 = scope();
          if (!s2 || !s2.isLive) return null;
        }
        step = gen.next(choice == null ? null : choice);
      }
      return step.value;
    } finally {
      if (activeRun === run) activeRun = null;
    }
  }
  async function runAttackLive(skill, aim, options) {
    const battle = battleOf();
    if (!battle || typeof battle.beginAttack !== 'function') return { ok: false, reason: '反应接口未接线：battle.beginAttack 待规则代理落地', pending: false };
    return driveAttack(battle.beginAttack(skill, aim, { ...options, deferKillSelfDestruct: true }));
  }
  // 重置/换场：取消活动驱动（generator.return），弹窗由宿主 shell.cancelReactionPrompt() 关闭
  function cancelAttack() {
    const run = activeRun;
    if (!run) return;
    run.cancelled = true;
    run.cancelWait(null);
    activeRun = null;
    try { if (run.gen && typeof run.gen.return === 'function') run.gen.return(); } catch (_) { /* 旧链作废即可 */ }
  }

  // ---------- 治疗反馈（通用回复/恢复视觉）：绿色光粒上升 + 周身光环 + 回复脉冲音 ----------
  let lastHealPulseSfxAt = 0;
  function playHealPulse(unitId, { major = false } = {}) {
    const c = centerOf(unitId);
    if (!c) return;
    const now = performance.now();
    if (now - lastHealPulseSfxAt >= 60) {
      lastHealPulseSfxAt = now;
      const otKey = major ? 'ot_heal_major' : 'ot_heal_light';
      if (av.audioUrls?.[otKey]) av.playSound?.(otKey, major ? 0.58 : 0.50, 1, { track: 'aux', category: 'K' });
      else av.playSound('hpHeal', 0.52, 1, { track: 'aux', category: 'K' });
    }
    const x = c.x * 50, y = c.y * 50, n = 10;
    const dots = Array.from({ length: n }, (_, i) => {
      const a = i / n * Math.PI * 2, d = 10 + (i % 3) * 8;
      return '<i style="position:absolute;left:' + (x + Math.cos(a) * d) + 'px;top:' + (y + Math.sin(a) * d * 0.6) + 'px;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:50%;' +
        'background:radial-gradient(circle,#d9f99d 0%,#4ade80 45%,transparent 75%);mix-blend-mode:screen;"></i>';
    }).join('');
    const ring = '<i style="position:absolute;left:' + x + 'px;top:' + y + 'px;width:74px;height:74px;margin:-37px 0 0 -37px;border-radius:50%;' +
      'background:radial-gradient(circle,transparent 52%,rgba(74,222,128,0.7) 61%,rgba(34,197,94,0.4) 69%,transparent 78%);mix-blend-mode:screen;"></i>';
    const dotsLayer = fxLayers().top.layer(dots, 620);
    [...dotsLayer.children].forEach((el, i) => {
      el.animate([{ transform: 'translate(0,6px) scale(0.6)', opacity: 0 }, { transform: 'translate(0,-10px) scale(1)', opacity: 0.95, offset: 0.35 }, { transform: 'translate(0,-30px) scale(0.4)', opacity: 0 }], { duration: 560, delay: i * 34, easing: 'cubic-bezier(0.3,0,0.3,1)', fill: 'both' });
    });
    fxLayers().top.layer(ring, 480).firstChild.animate([{ transform: 'scale(0.5)', opacity: 0.9 }, { transform: 'scale(1.25)', opacity: 0 }], { duration: 460, fill: 'forwards' });
  }

  // ---------- 反应演出：同一单位逐段滑步，缺专用条目时仍播放通用错位 ----------
  async function playReaction(h) {
    const { reaction } = h;
    const entry = registry.resolve(reactionInput(reaction));
    if (!entry && !reaction.shift) return true;
    if (entry && !(await prepareAudio(entry.prepareKeys ? entry.prepareKeys({}) : []))) return false;
    const rctx = {
      hitTargetId: h.targetId, reaction, shift: reaction.shift, footprint: getViewData().footprintsById[h.targetId],
      view: sandbox.getUnitView(), sandbox, av, fx: makeFx('B'), wait, tween, centerOf,
      after: (ms, fn) => scope().after(ms, fn),
      ent: id => avHost.entity(id),
      responderId: reaction.responderId || h.targetId, attackerId: h.attackerId || null,
      cameraScale: () => sandbox.getPose().scale,
      placement: () => getViewData().placementsById[h.targetId],
    };
    if (entry) return entry.play(rctx);
    rctx.fx.sfx('link_dash', 0.26);
    return glide(rctx, { ghosts: false, ms: 300 });
  }
  // ---------- 空目标演出锚点（瞄准点/射界末端；只是视觉落点，不是规则目标） ----------
  const anchors = new Set();
  function makeAnchor(x, y) {
    const view = sandbox.getUnitView();
    const layer = view && [...view.nodes.values()][0] ? [...view.nodes.values()][0].root.parentNode : null;
    if (!layer) return null;
    const d = document.createElement('div');
    d.className = 't-aim-anchor';
    d.dataset.arcaneTargetId = '__aim';
    d.style.cssText = 'position:absolute; left:' + (x * 50 - 14) + 'px; top:' + (y * 50 - 14) + 'px; width:28px; height:28px; pointer-events:none;';
    layer.appendChild(d);
    scope().addNode(d);
    anchors.add(d);
    return d;
  }
  function aimAnchor(aim) { return makeAnchor(aim.x, aim.y); }
  function lineEndAnchor(result) {
    const o = centerOf(result.casterId);
    const sh = result.query && result.query.shape;
    if (!sh) return aimAnchor(result.aim);
    // 射界末端：沿方向逐 0.25m 前进到最后一个真实作用格（不穿墙）
    const cells = new Set((result.query.cells || []).map(c => c.col + ',' + c.row));
    let last = { x: o.x, y: o.y };
    for (let t = 0.25; t <= sh.length + 1e-9; t += 0.25) {
      const x = o.x + Math.cos(sh.dir) * t, y = o.y + Math.sin(sh.dir) * t;
      if (!cells.has(Math.floor(x) + ',' + Math.floor(y))) break;
      last = { x, y };
    }
    return makeAnchor(last.x, last.y);
  }
  function dropAnchors() { anchors.forEach(d => { const s = scope(); if (s) s.removeNode(d); else d.remove(); }); anchors.clear(); }

  function holdGuards(result) {
    const view = sandbox.getUnitView(), held = new Set();
    const vd = getViewData();
    const hold = (id, pos) => {
      if (held.has(id)) return;
      held.add(id);
      view.lockMotion(id, true);
      view.setDisplayPos(id, pos.x, pos.y);
    };
    for (const ev of result.events || []) {
      if (ev.type !== 'guard-committed') continue;
      hold(ev.guardianId, ev.startPosition);
      const shift = ev.targetShift;
      if (shift) hold(shift.unitId, unitCenter(shift.from, vd.footprintsById[shift.unitId]));
    }
  }

  // 提交结果刚到、演出未开始前调用：本次新建区域/结界先持有，避免刷新时抢在爆发拍点前出现；
  // 本次受击的结界锁定显示耐久（按受击事件计数），击破的结界在破碎演出前保留穹顶
  function holdRegions(result) {
    for (const ev of (result && result.events) || []) {
      if (ev.type === 'region-created') heldRegions.add(ev.region.id);
      if (ev.type === 'barrier-created') heldBarriers.add(ev.barrier.id);
      if (ev.type === 'barrier-damaged') lockedBarriers.set(ev.barrierId, (lockedBarriers.get(ev.barrierId) || 0) + 1);
    }
  }
  return { playMove, playJump, playShove, playTransfer, playWindup, playAttack, playPrepare, playReady, playRescue, syncRegions, playFieldFeedback, playStatusTick, playVariantFloat, playStatusExpired, playStunSkip, syncBarriers, syncPreparations, holdRegions, holdGuards, wait, resolveAttackIdentity, resolveWindupKind,
    runAttackLive, driveAttack, cancelAttack, playChargeCutin, playExecution, executionKills, ageMarks };
}
