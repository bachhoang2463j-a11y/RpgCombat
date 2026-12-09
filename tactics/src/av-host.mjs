// ==========================================
// 战棋视听宿主：把回合制成熟视听底座（vendor/rpg-av，生成文件）接到战棋地图。
// 职责只限宿主适配：
//   · 特效舞台：world-root 内的绝对定位层（随相机平移缩放，不漂移），FX_SCALE 校准卡片尺寸 → 地图尺寸；
//   · 坐标：Element[rectSymbol]() 把屏幕矩形换成舞台坐标（替代旧 getBoundingClientRect 屏幕像素）；
//   · 实体：spriteOf/isHero/isActive 改查战棋单位视图；
//   · 生命周期：combatToken 与 view-scope 换代同步，clear() 停全部演出与声音；
//   · 声音：首次真实交互解锁 AudioContext，显式清单预载，资源加载结果可报告；
//   · 角色语音：沿用 HERO_VOICE_LINES/pickHeroVoice，按每名角色自己的自然行动触发。
// 不在这里做任何规则结算；特效函数也不负责扣血。
// ==========================================

import { hasVariantTag } from './variant-rules.mjs';
import { createRpgAv, rpgAssetBase, RPG_AVATAR_MAP, RPG_HERO_VOICE_LINES } from './vendor/rpg-av/rpg-av.mjs';
import { fxNow, fxDateNow, fxTimeout, fxInterval, getTimeScale } from './time-scale.mjs';

export const FX_SCALE = 0.72;            // 卡片尺寸特效 → 地图尺度（舞台整体 scale，坐标同步换算）
let STAGE_W = 1000 / FX_SCALE;            // 舞台尺寸 = 世界尺寸 / FX_SCALE（随场景网格变化）
let STAGE_H = 1000 / FX_SCALE;

// 扩展步态采样文件（需在 preload 前注入 av.audioUrls）
const MOVE_AUDIO_FILES = {
  move_hero_heavy_1: 'move_hero_heavy_1.mp3', move_hero_heavy_2: 'move_hero_heavy_2.mp3', move_hero_heavy_3: 'move_hero_heavy_3.mp3',
  move_hero_normal_1: 'move_hero_normal_1.mp3', move_hero_normal_2: 'move_hero_normal_2.mp3', move_hero_normal_3: 'move_hero_normal_3.mp3',
  move_hero_light_1: 'move_hero_light_1.mp3', move_hero_light_2: 'move_hero_light_2.mp3', move_hero_light_3: 'move_hero_light_3.mp3',
  move_enemy_boss_1: 'move_enemy_boss_1.mp3', move_enemy_boss_2: 'move_enemy_boss_2.mp3', move_enemy_boss_3: 'move_enemy_boss_3.mp3',
  move_enemy_elite_glide: 'move_enemy_elite_glide.mp3',
  move_enemy_elite_step_1: 'move_enemy_elite_step_1.mp3', move_enemy_elite_step_2: 'move_enemy_elite_step_2.mp3', move_enemy_elite_step_3: 'move_enemy_elite_step_3.mp3',
  move_enemy_fodder_1: 'move_enemy_fodder_1.mp3', move_enemy_fodder_2: 'move_enemy_fodder_2.mp3', move_enemy_fodder_3: 'move_enemy_fodder_3.mp3',
  move_flight_wind: 'move_flight_wind.mp3',
};

const JUMP_AUDIO_FILES = {
  jump_crouch_1: 'jump_crouch_1.mp3', jump_crouch_2: 'jump_crouch_2.mp3', jump_crouch_3: 'jump_crouch_3.mp3',
  jump_takeoff_light_1: 'jump_takeoff_light_1.mp3', jump_takeoff_light_2: 'jump_takeoff_light_2.mp3', jump_takeoff_light_3: 'jump_takeoff_light_3.mp3',
  jump_takeoff_heavy_1: 'jump_takeoff_heavy_1.mp3', jump_takeoff_heavy_2: 'jump_takeoff_heavy_2.mp3', jump_takeoff_heavy_3: 'jump_takeoff_heavy_3.mp3',
  jump_land_light_1: 'jump_land_light_1.mp3', jump_land_light_2: 'jump_land_light_2.mp3', jump_land_light_3: 'jump_land_light_3.mp3',
  jump_land_normal_1: 'jump_land_normal_1.mp3', jump_land_normal_2: 'jump_land_normal_2.mp3', jump_land_normal_3: 'jump_land_normal_3.mp3',
  jump_land_heavy_1: 'jump_land_heavy_1.mp3', jump_land_heavy_2: 'jump_land_heavy_2.mp3', jump_land_heavy_3: 'jump_land_heavy_3.mp3',
};

const BOOST_AUDIO_FILES_ALL = Object.fromEntries(
  [...['lv1', 'lv2', 'lv3', 'lv1s', 'lv2s', 'lv3s'].map(name => 'boost_' + name), 'boost_cancel', 'boost_cast']
    .map(key => [key, key + '.ogg'])
);

export const OCTOPATH_AUDIO_FILES = {
  ot_boost_countup: 'ot_boost_countup.mp3',
  ot_boost_countfull: 'ot_boost_countfull.mp3',
  ot_boost_gauge: 'ot_boost_gauge.mp3',
  ot_boost_max_burst: 'ot_boost_max_burst.mp3',
  ot_boost_kill_refund: 'ot_boost_kill_refund.mp3',
  ot_holy_omen: 'ot_holy_omen.mp3',
  ot_holy_chant_loop: 'ot_holy_chant_loop.ogg',
  ot_holy_converge: 'ot_holy_converge.mp3',
  ot_holy_burst: 'ot_holy_burst.mp3',
  ot_thunder_omen: 'ot_thunder_omen.mp3',
  ot_thunder_spark: 'ot_thunder_spark.mp3',
  ot_thunder_build: 'ot_thunder_build.mp3',
  ot_thunder_strike: 'ot_thunder_strike.mp3',
  ot_fire_omen: 'ot_fire_omen.mp3',
  ot_ice_omen: 'ot_ice_omen.mp3',
  ot_dark_omen: 'ot_dark_omen.mp3',
  ot_focus_kobu: 'ot_focus_kobu.mp3',
  ot_enemy_omen: 'ot_enemy_omen.mp3',
  ot_break: 'ot_break.mp3',
  ot_shield_break: 'ot_shield_break.mp3',
  ot_shield_down: 'ot_shield_down.mp3',
  ot_crit_sweetener: 'ot_crit_sweetener.mp3',
  ot_heal_light: 'ot_heal_light.mp3',
  ot_heal_major: 'ot_heal_major.mp3',
  ot_counter_trigger: 'ot_counter_trigger.mp3',
  ot_dmg_light: 'ot_dmg_light.mp3',
  ot_dmg_thunder: 'ot_dmg_thunder.mp3',
  ot_dmg_fire: 'ot_dmg_fire.mp3',
  ot_dmg_ice: 'ot_dmg_ice.mp3',
  ot_dmg_dark: 'ot_dmg_dark.mp3',
  light01: 'light01.mp3',
  thunder01: 'thunder01.mp3',
};

export const HERO_BOOST_VOICE_LINES = {
  '索恩': ['索恩/索恩_增幅1.mp3', '索恩/索恩_增幅2.mp3', '索恩/索恩_增幅3.mp3'],
  '埃利奥特': ['埃利奥特/埃利奥特_增幅1.mp3', '埃利奥特/埃利奥特_增幅2.mp3', '埃利奥特/埃利奥特_增幅3.mp3'],
  '玛德琳': ['玛德琳/玛德琳_增幅1.mp3', '玛德琳/玛德琳_增幅2.mp3', '玛德琳/玛德琳_增幅3.mp3'],
  '弗兰克': ['弗兰克/弗兰克_增幅1.mp3', '弗兰克/弗兰克_增幅2.mp3', '弗兰克/弗兰克_增幅3.mp3'],
};

export const MOVE_AUDIO_KEYS = Object.keys(MOVE_AUDIO_FILES);
export const JUMP_AUDIO_KEYS = Object.keys(JUMP_AUDIO_FILES);
const OCTOPATH_AUDIO_KEYS = Object.keys(OCTOPATH_AUDIO_FILES);

// 本 Demo 实际用到的回合制底座采样（按复用演出逐项核对；不预载整个素材库）
export const DEMO_AUDIO_KEYS = [
  'heroTurn',                                                                 // 原版我方回合开始
  'gunshot1', 'gunshot2', 'gunshot3', 'xiandan', 'gunshot_pierce',            // 枪械：玛德琳/弗兰克/索恩
  'explosion_aoe_charge', 'explosion_aoe_blast', 'fire01', 'ranshao',          // 埃利奥特：压缩爆燃（萨维奇三连发复用上行枪械）
  'herocharge', 'link_chime', 'hide', 'link_dash',                            // 埃利奥特：预备咏唱 / 折影步
  'slash_whoosh_hit_fs434873', 'claw_bloody_blade_fs323526', 'swish_3',       // 近战刀砍/爪击、箭矢
  'monsterAttack', 'enemySwingGroup', 'enemyRanged', 'enemyRangedGroup',     // 敌方/召唤前摇八档
  'enemyMagic', 'enemyMagicGroup', 'enemyBuff', 'enemyDebuff',
  'hit_1a', 'hit_1b', 'hit_1c', 'hit_2a', 'hit_2b', 'hit_2c', 'hit_3a', 'hit_3b', 'hit_3c', // 受击三档
  'dodge_1', 'dodge_2', 'dodge_3',                                            // 闪避
  'parry_1', 'parry_2', 'parry_3',                                            // 格挡与破盾
  'avatarClick', 'kill', 'combatKill', 'magicKill', 'herochargedone', 'defDown', // 轮次/界面/收束
  'atkUp', 'defUp', 'hitUp', 'hitDown', 'hpHeal', 'mpHeal', 'shieldUp', 'taunt', // 通用辅助与兜底
  'atk1', 'atk2', 'light_charge', 'light_impact', 'thunder_aoe_hit', 'kanpo', 'parry_perfect', 'avoid_dash_perfect', 'sheshen_armor_step',
  'creature_slime_01', 'thunder_charge', 'fog',                               // 异常状态发作
  'revive_gather', 'revive_bloom', 'molt_crack', 'molt_snap', 'molt_empower', // 变体转折与被动反馈
  'rage_exit', 'leech_flow', 'regen_hum', 'thorn_parry',
  'resist_fluid', 'resist_phantom', 'resist_antimagic', 'resist_vital', 'resist_fireproof', 'resist_poisonproof', 'resist_ironbody', // 变体抗性
];

export function heroAvatarUrl(name) {
  return Object.prototype.hasOwnProperty.call(RPG_AVATAR_MAP, name) ? rpgAssetBase() + '/' + RPG_AVATAR_MAP[name] : null;
}
export function heroHasVoice(name) {
  return Object.prototype.hasOwnProperty.call(RPG_HERO_VOICE_LINES, name);
}

export function createAvHost({ getUnitView, getUnits, getEffectiveUnit = () => null, onStatusTick, onStatusExpired, onVariantTrigger }) {
  const rectSymbol = Symbol('tacticsStageRect');
  let stageEl = document.createElement('div');   // 初始占位；sandbox 挂载后 attachStage 换成真实舞台
  let shakeEl = null;
  let screenEl = null;                            // iframe 内屏幕宿主：视口子层（不随相机变换），击杀特写/大招 Cut-in 用
  const resizeFns = [];
  const reports = { images: new Map(), audio: new Map(), missing: [] };

  function toStage(r) {
    const sr = stageEl.isConnected ? stageEl.getBoundingClientRect() : null;
    if (!sr || !sr.width) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    const k = STAGE_W / sr.width;
    const left = (r.left - sr.left) * k, top = (r.top - sr.top) * k;
    const width = r.width * k, height = r.height * k;
    return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
  }
  // 旧模块按元素查询屏幕矩形；战棋给它舞台坐标（DOMRect 形状）
  Object.defineProperty(Element.prototype, rectSymbol, {
    value: function () { return toStage(this.getBoundingClientRect()); }, configurable: true,
  });

  const unitById = id => (getUnits() || []).find(u => u.id === id) || null;
  const idOf = e => (e && typeof e === 'object' ? (e.nodeType === 1 ? e.dataset.arcaneTargetId : e.id) : e) || null;

  const host = {
    stage: {
      get el() { return stageEl; },
      get w() { return STAGE_W; }, get h() { return STAGE_H; },
      onResize(fn) { resizeFns.push(fn); },
      shakeEl() { return shakeEl; },
    },
    screen() {
      // 原版击杀特写/大招 Cut-in 为 body 级 fixed z-[200]，压住全部 UI：宿主挂 iframe body 最顶层（不随相机变换，不挡输入）
      if (!screenEl || !screenEl.isConnected) {
        screenEl = document.createElement('div');
        screenEl.setAttribute('data-tactics-fx', 'rpg-av-screen');
        screenEl.setAttribute('data-rpg-av-scope', '');
        screenEl.style.cssText = 'position:fixed; inset:0; z-index:2147483000; pointer-events:none; overflow:hidden;';
        document.body.appendChild(screenEl);
      }
      return screenEl;
    },
    rectSymbol,
    initialToken: {},
    spriteOf(e) {
      if (e && e.nodeType === 1) return e;
      const id = idOf(e);
      const view = getUnitView();
      const rec = id && view && view.nodes.get(id);
      return rec ? rec.sprite : null;
    },
    hitNumberScale(dom) { return dom[rectSymbol]().width / dom.offsetWidth; },
    isHero(e) { const u = unitById(idOf(e)); return u ? u.side === 'hero' : false; },
    isActive(e) { const u = unitById(idOf(e)); return !!(u && u.ref.hp > 0); },
    hasVariantTag(e, name) { const u = unitById(idOf(e)); return hasVariantTag(u, name, getEffectiveUnit(idOf(e))?.buffs || []); },
    report(kind, detail) { reports.missing.push({ kind, detail }); },
    clock: { now: fxNow, dateNow: fxDateNow, timeout: fxTimeout, interval: fxInterval, scale: getTimeScale },
  };

  const av = createRpgAv(host);
  av.audioUrls.tackle_start = typeof __TACTICS_KILL_CHARGE_URL__ === 'string' ? __TACTICS_KILL_CHARGE_URL__ : './assets/tackle_start.wav';
  for (const [k, file] of Object.entries({ ...MOVE_AUDIO_FILES, ...JUMP_AUDIO_FILES })) {
    if (!av.audioUrls[k]) av.audioUrls[k] = av.ASSET_BASE + '/' + file;
  }
  for (const [k, file] of Object.entries(BOOST_AUDIO_FILES_ALL)) {
    av.audioUrls[k] = typeof __TACTICS_BOOST_AUDIO_URLS__ === 'object' && __TACTICS_BOOST_AUDIO_URLS__
      ? __TACTICS_BOOST_AUDIO_URLS__[k] : av.ASSET_BASE + '/' + file;
  }
  for (const [k, file] of Object.entries(OCTOPATH_AUDIO_FILES)) {
    if (!av.audioUrls[k]) av.audioUrls[k] = av.ASSET_BASE + '/' + file;
  }

  // 粒子层定帧只由战棋局部顿帧（particleStop）抬高；底座自带的受击 60ms / 强力反击 80ms 抬高被忽略，引擎逐帧递减照常生效
  let particleHold = 0;
  if (av.fxEngine) Object.defineProperty(av.fxEngine, 'hitStop', { get: () => particleHold, set(v) { if (v < particleHold) particleHold = Math.max(0, v); }, configurable: true });
  function particleStop(ms) { particleHold = Math.max(particleHold, ms); }

  // ---------- 舞台挂载（sandbox 每次 buildDom 后调用） ----------
  function attachStage({ stage, shake, worldW = 1000, worldH = 1000 }) {
    stageEl = stage; shakeEl = shake;
    STAGE_W = worldW / FX_SCALE; STAGE_H = worldH / FX_SCALE;
    stage.setAttribute('data-tactics-fx', 'rpg-av-stage');
    stage.style.cssText = 'position:absolute; left:0; top:0; width:' + STAGE_W + 'px; height:' + STAGE_H + 'px; z-index:3; transform-origin:0 0; transform:scale(' + FX_SCALE + '); pointer-events:none; overflow:visible;';
    if (av.fxEngine.canvas && av.fxEngine.canvas.parentNode !== stage) { stage.appendChild(av.fxEngine.canvas); av.fxEngine.resize(); }
    resizeFns.forEach(fn => { try { fn(); } catch (e) { /* 尺寸恒定，回调仅为兼容 */ } });
  }

  // ---------- 实体视图对象（旧模块按 { id, isAlive, name } 读取） ----------
  function entity(id) {
    const u = unitById(id);
    if (!u) return null;
    const effective = getEffectiveUnit(id);
    return { id: u.id, name: u.name, isAlive: u.ref.hp > 0, isHero: u.side === 'hero', side: u.side, hp: u.ref.hp, maxHp: u.ref.maxHp,
      molted: !!u.ref.molted, hasRageNarrated: !!u.ref.hasRageNarrated,
      buffs: (effective?.buffs || []).map(b => ({ ...b, permanent: b.duration == null || !Number.isFinite(b.duration) })) };
  }
  function syncRoster() {
    const units = getUnits() || [];
    av.setRoster(units.filter(u => u.side === 'hero').map(u => entity(u.id)), units.filter(u => u.side !== 'hero').map(u => entity(u.id)));
  }

  const EXPIRE_COLORS = {
    poison: '#a855f7', burn: '#f97316', paralyze: '#facc15', stun: '#fde047',
    defend: '#6ee7b7', counter: '#fcd34d', damageGuard: '#7dd3fc',
    exposure: '#fca5a5', variant: '#67e8f9', taunt: '#fca5a5',
    atk: '#fb923c', def: '#60a5fa', hit: '#fde047', eva: '#5eead4', spd: '#67e8f9',
  };
  const consumedEvents = new Set();
  function consumeVisualEvents(events) {
    const ticksByUnit = new Map(), expiredByUnit = new Map(), handles = [];
    for (const ev of events) {
      if (consumedEvents.has(ev.seq)) continue;
      consumedEvents.add(ev.seq);
      const ent = entity(ev.unitId);
      if (!ent) continue;
      if (ev.type === 'variant-trigger') {
        let beatFired = false;
        const h = av.playVariantTriggerFx({
          trigger: ev.trigger, entity: ent,
          sourceEntity: ev.sourceId ? entity(ev.sourceId) : undefined,
          targetEntity: ev.targetId ? entity(ev.targetId) : undefined,
          meta: ev,
          onBeat: beat => { beatFired = true; onVariantTrigger?.(ev, beat); },
        });
        if (h) handles.push({ trigger: ev.trigger, handle: h });
        else if (!beatFired) onVariantTrigger?.(ev, { phase: ev.trigger, instant: true });
      } else if (ev.type === 'status-tick') {
        av.playStatusTickFx({ event: ev.kind === 'poison' ? 'poisonTick' : 'burnTick', entity: ent, meta: ev });
        const index = ticksByUnit.get(ev.unitId) || 0;
        ticksByUnit.set(ev.unitId, index + 1);
        onStatusTick?.(ev, index);
      } else if (ev.type === 'status-proc') av.playStatusTickFx({ event: 'paraProc', entity: ent, meta: ev });
      else if (ev.type === 'status-removed' && (ev.reason === 'expired' || (!ev.reason && ['burn', 'poison', 'paralyze'].includes(ev.kind)))) {
        const isNeg = Number(ev.value) < 0;
        const color = ev.kind === 'taunt' && isNeg ? '#94a3b8'
          : (isNeg && ['atk', 'def', 'hit', 'eva', 'spd'].includes(ev.kind)) ? '#c084fc'
          : (EXPIRE_COLORS[ev.kind] || '#cbd5e1');
        const typeKey = isNeg && ['atk', 'def', 'hit', 'eva', 'spd'].includes(ev.kind) ? ev.kind + '-' : ev.kind;
        av.playStatusTickFx({ event: 'expire', entity: ent, meta: { expiredType: typeKey, expiredColors: { [typeKey]: color } } });
        const expIdx = expiredByUnit.get(ev.unitId) || 0;
        expiredByUnit.set(ev.unitId, expIdx + 1);
        onStatusExpired?.(ev, expIdx);
      }
    }
    return handles;
  }
  function syncVisualState() {
    for (const u of getUnits()) {
      const ent = entity(u.id);
      av.syncStatusLayers(ent);
      av.syncVariantState(ent);
    }
  }

  // ---------- 声音：首次真实交互解锁 + 显式预载 + 加载报告 ----------
  let unlocked = false;
  let queuedVoice = null;          // 解锁前取得的自然行动语音：首次真实交互后补播（同一次行动只播一次）
  let activeVoiceCue = null;       // 语音互斥控制：任何角色语音（回合/充能）开播前先停前一条
  function stopVoice() {
    if (!activeVoiceCue) return;
    try { activeVoiceCue(); } catch (_) {}
    activeVoiceCue = null;
  }
  function playVoiceFile(file, vol = 2, { allowQueue = true } = {}) {
    if (!file) return null;
    const url = voiceUrl(file);
    if (!unlocked) {
      if (allowQueue) queuedVoice = { url, vol };
      return allowQueue ? file : null;
    }
    queuedVoice = null;
    stopVoice();
    activeVoiceCue = av.playCustomAudio(url, vol, 1, { category: 'N' }) || null;
    return file;
  }
  function unlockAudio() {
    const ctx = av.CombatAudioMixer.skillContext();
    if (!ctx) return false;
    unlocked = true;               // 真实交互内 resume；之后页面具备粘性激活，重建上下文无需再次手势
    preload();
    if (queuedVoice) {
      const q = queuedVoice;
      queuedVoice = null;
      stopVoice();
      activeVoiceCue = av.playCustomAudio(q.url, q.vol, 1, { category: 'N' }) || null;
    }
    return true;
  }
  const docUnlock = () => { unlockAudio(); };
  document.addEventListener('pointerdown', docUnlock, { capture: true });
  document.addEventListener('click', docUnlock, { capture: true });
  document.addEventListener('keydown', docUnlock, { capture: true });

  function voiceFiles() {
    const files = [];
    for (const cfg of Object.values(av.HERO_VOICE_LINES)) { files.push(cfg.first, ...cfg.turn, ...cfg.low); }
    return files;
  }
  function boostVoiceFiles() {
    const files = [];
    for (const list of Object.values(HERO_BOOST_VOICE_LINES)) files.push(...list);
    return files;
  }
  function voiceUrl(file) { return av.itemFxAssetUrl(file); }
  function trackLoad(key, url, kind) {
    if (reports.audio.has(url)) return;
    const rec = { key, url, kind, status: 'loading', error: null };
    reports.audio.set(url, rec);
    av.CombatAudioMixer.load(url).then(buf => { rec.status = buf ? 'ok' : 'empty'; }, err => { rec.status = 'error'; rec.error = String(err && err.message || err); });
  }
  let preloaded = false;
  function preload() {
    if (preloaded) return; preloaded = true;
    const decodeSet = new Set([...MOVE_AUDIO_KEYS, ...JUMP_AUDIO_KEYS, ...Object.keys(BOOST_AUDIO_FILES_ALL), ...OCTOPATH_AUDIO_KEYS]);
    for (const key of [...DEMO_AUDIO_KEYS, ...MOVE_AUDIO_KEYS, ...JUMP_AUDIO_KEYS, ...Object.keys(BOOST_AUDIO_FILES_ALL), ...OCTOPATH_AUDIO_KEYS]) {
      const url = av.audioUrls[key];
      if (!url) { reports.missing.push({ kind: 'audio-key', detail: key }); continue; }
      trackLoad(key, url, 'sfx');
      if (decodeSet.has(key)) av.CombatAudioMixer.prepare(url);
      else av.warmIdentitySample(key);
    }
    for (const f of voiceFiles()) trackLoad(f, voiceUrl(f), 'voice');
    for (const f of boostVoiceFiles()) {
      const u = voiceUrl(f);
      trackLoad(f, u, 'voice');
      av.CombatAudioMixer.prepare(u);
    }
  }

  // ---------- 角色语音（每名角色自己的自然行动；查看/悬停/预览/额外主行动不触发） ----------
  const voiceState = new Map(); // unitId → { spoken, last, serial }
  function playTurnVoice(unit, actionSerial) {
    const cfg = av.HERO_VOICE_LINES[unit.name];
    if (!cfg) return null;
    const st = voiceState.get(unit.id) || { spoken: false, last: null, serial: -1 };
    if (st.serial === actionSerial) return null;           // 同一次自然行动只播一次
    st.serial = actionSerial;
    let file;
    if (!st.spoken) file = cfg.first;
    else if (unit.ref.maxHp > 0 && unit.ref.hp / unit.ref.maxHp <= 0.5) file = av.pickHeroVoice(cfg.low, st.last);
    else file = av.pickHeroVoice(cfg.turn, st.last);
    st.spoken = true; st.last = file;
    voiceState.set(unit.id, st);
    return playVoiceFile(file, 2);
  }
  function playBoostVoice(unit, tier) {
    if (!unit || !(tier >= 1 && tier <= 3)) return null;
    const list = HERO_BOOST_VOICE_LINES[unit.name];
    const file = list && list[tier - 1];
    if (!file) return null;
    return playVoiceFile(file, 1.9, { allowQueue: false });
  }

  const consumedMainPointEvents = new Set();
  function playMainPointReceived(event, actionSerial) {
    if (!event || !event.eventId || consumedMainPointEvents.has(event.eventId)) return false;
    consumedMainPointEvents.add(event.eventId);
    const unit = unitById(event.unitId);
    if (!unit) return false;
    if (unit.side !== 'hero') return 'enemy';
    sfx('heroTurn', 1, { category: 'M' });
    playTurnVoice(unit, actionSerial + ':' + event.eventId);
    return 'hero';
  }

  function sfx(key, vol = 1, opts = {}) {
    const rate = opts && Number.isFinite(opts.rate) ? opts.rate : 1;
    return av.playSound(key, vol, rate, Object.assign({ category: 'K' }, opts));
  }

  // ---------- 换代与清场 ----------
  function setToken(token) { av.setToken(token); }
  function clear({ resetVoices = false } = {}) {
    stopVoice();
    consumedEvents.clear();
    av.clearArcaneFx();             // 原清场：演出层/粒子/定时/采样/混音器上下文一并关闭
    if (resetVoices) { voiceState.clear(); queuedVoice = null; }
    preloaded = false;              // 混音器 clear 关闭了上下文与解码缓冲；已解锁则在下一拍重建并重新预载
    reports.audio.clear();
    if (unlocked) setTimeout(() => { if (!preloaded) unlockAudio(); }, 0);
  }

  function trackImage(url, kind, name) {
    if (!url || reports.images.has(url)) return;
    const rec = { url, kind, name, status: 'loading' };
    reports.images.set(url, rec);
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => { rec.status = 'ok'; rec.size = img.naturalWidth + '×' + img.naturalHeight; };
    img.onerror = () => { rec.status = 'error'; };
    img.src = url;
  }

  function resourceReport() {
    return {
      assetBase: av.ASSET_BASE,
      unlocked, audioState: av.CombatAudioMixer.context() ? av.CombatAudioMixer.context().state : 'none',
      images: [...reports.images.values()].map(r => ({ ...r })),
      audio: [...reports.audio.values()].map(r => ({ ...r })),
      missing: reports.missing.slice(),
    };
  }

  function destroy() {
    document.removeEventListener('pointerdown', docUnlock, { capture: true });
    document.removeEventListener('click', docUnlock, { capture: true });
    document.removeEventListener('keydown', docUnlock, { capture: true });
    clear({ resetVoices: true });
    if (screenEl) { screenEl.remove(); screenEl = null; }
    delete Element.prototype[rectSymbol];
  }

  function setAtmoTheme(theme) { return av.atmoAudio ? av.atmoAudio.setTheme(theme) : 'baseline'; }
  function setAtmoSound(on) { return av.atmoAudio ? av.atmoAudio.setAmbientSound(on) : false; }
  function setBusVolume(name, v) { av.CombatAudioMixer.setBusVolume(name, v); }
  function setPanHint(p) { av.CombatAudioMixer.setPanHint(p); }

  return { av, host, attachStage, entity, syncRoster, consumeVisualEvents, syncVisualState, unlockAudio, playTurnVoice, playBoostVoice, stopVoice, playMainPointReceived, sfx, setToken, clear, trackImage, resourceReport, destroy, voiceUrl, setAtmoTheme, setAtmoSound,
    setBusVolume, setPanHint, particleStop };
}
