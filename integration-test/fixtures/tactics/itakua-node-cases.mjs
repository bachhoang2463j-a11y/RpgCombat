import { DEFAULT_FX_ENTRIES, EXTRA_AUDIO, playWebmFx } from '../../../tactics/src/fx-library.mjs';
import { checkBudget, createFxRegistry, actionInput } from '../../../tactics/src/fx-registry.mjs';
import { readFileSync } from 'node:fs';
import { parseYamlText } from '../../../tactics/src/parser.mjs';
import { createScenarioData } from '../../../tactics/src/scenario-data.mjs';
import { createBattle } from '../../../tactics/src/battle.mjs';

const names = ['凛风破阵冲', '霜爪裂风斩', '寒渊冰棘刺'];
const record = (id, pass, detail) => ({ id, pass: !!pass, detail: JSON.stringify(detail ?? '') });

// 最小演出宿主：跑真实条目与媒体函数；时间由 wait/after 推进，不运行规则替身。
function fxHost(hostGlobal) {
  const saved = hostGlobal.document, created = [], layers = [], sounds = [], shown = [], queued = [];
  let time = 0, canceled = false, charges = 0, moved = 0;
  const element = tag => ({
    tag, style: { getPropertyValue: () => '0deg' }, children: [], isConnected: true,
    setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; },
    appendChild(child) { this.children.push(child); return child; },
    remove() { this.isConnected = false; }, animate() {},
    querySelector() { return element('path'); },
  });
  hostGlobal.document = { createElement(tag) {
    const el = element(tag); created.push(el);
    if (tag === 'video') Object.assign(el, { paused: false, ended: false,
      play: () => Promise.resolve(), pause() { this.paused = true; }, load() {}, requestVideoFrameCallback() {},
    });
    if (tag === 'canvas') el.getContext = () => ({});
    return el;
  } };
  const layer = (where, html) => {
    const el = element('div'); el.html = html; el.where = where;
    el.children = Array.from(html.matchAll(/<(?:i|svg|div)(?:\s|>)/g), () => element('i'));
    el.firstChild = el.children[0];
    if (el.firstChild) el.firstChild.firstChild = element('i');
    layers.push(el); return el;
  };
  const centers = { caster: { x: 3, y: 4 }, one: { x: 6, y: 4 }, two: { x: 6, y: 5 } };
  const ctx = {
    casterId: 'caster', hits: [{ targetId: 'one', hit: true }, { targetId: 'two', hit: false }],
    result: { aim: { x: 8, y: 4 }, query: { shape: { type: '扇形', radius: 4, angle: 120 } } },
    centerOf: id => centers[id],
    sandbox: { getUnitView: () => ({ setDisplayFacing() {}, setDisplayPos() { moved++; } }) },
    av: { ASSET_BASE: 'https://assets.example' },
    fx: { uid: () => 'itakua', top: html => layer('top', html), ground: html => layer('ground', html),
      shake() {}, sfx: (key, volume, opts) => sounds.push({ key, volume, opts }),
    },
    after(ms, fn) { queued.push({ at: time + ms, fn }); },
    async wait(ms) {
      if (canceled) return false;
      const until = time + ms;
      queued.sort((a, b) => a.at - b.at);
      while (queued.length && queued[0].at <= until) { const event = queued.shift(); time = event.at; event.fn(); }
      time = until; return true;
    },
    reveal: id => shown.push(id),
    charge: { from: { col: 2, row: 3 }, path: [{ col: 2, row: 3 }, { col: 3, row: 3 }, { col: 4, row: 3 }], footprint: { width: 2, height: 2 } },
    async playCharge(onContact) { charges++; onContact(1); shown.push('one', 'two'); return true; },
  };
  return { ctx, created, layers, sounds, shown, counts: () => ({ charges, moved }),
    cancel: () => { canceled = true; },
    restore() { if (saved === undefined) delete hostGlobal.document; else hostGlobal.document = saved; },
  };
}

export async function runItakuaFxCases(api = { DEFAULT_FX_ENTRIES, EXTRA_AUDIO, playWebmFx }, hostGlobal = globalThis) {
  const cases = [], registry = createFxRegistry();
  api.DEFAULT_FX_ENTRIES.forEach(entry => registry.register(entry));
  for (const name of names) {
    const entry = registry.resolve(actionInput({ skill: { fxTag: name } }));
    cases.push(record(name + ' 显式标签命中独立L2条目且预算/预载清单完整',
      entry?.id.startsWith('itakua-') && checkBudget(entry).ok &&
      entry.prepareKeys().every(key => api.EXTRA_AUDIO[key]?.startsWith('itakua_'))));
    const h = fxHost(hostGlobal);
    try {
      if (name === '寒渊冰棘刺') h.ctx.result.query.shape = { type: '爆炸', center: { x: 7, y: 4 }, radius: 3 };
      const result = await entry.play(h.ctx);
      const videos = h.created.filter(el => el.tag === 'video');
      const counts = h.counts();
      cases.push(record(name + ' 真实条目完成；命中与闪避均揭示一次，不伪造单位位移',
        result && h.shown.join(',') === 'one,two' && counts.moved === 0 &&
        counts.charges === (name === '凛风破阵冲' ? 1 : 0), { result, shown: h.shown, counts }));
      cases.push(record(name + ' 媒体走资源基址，音效走混音器且所有已播放采样先登记',
        videos.length > 0 && videos.every(v => v.src.startsWith('https://assets.example/itakua_')) &&
        h.sounds.length > 0 && h.sounds.every(s => entry.prepareKeys().includes(s.key) && s.opts.rate > 0)));
      if (name === '寒渊冰棘刺') cases.push(record('冰棘地表视频挂地面层并使用实际爆心',
        h.layers.some(l => l.where === 'ground' && l.children.some(c => c['data-webm'] === 'itakua_151.webm' &&
          c.style.cssText.includes('left:350px;top:200px;') && c.style.transform.includes('scaleY(0.72)')))));
      for (const v of videos) v.onended();
      cases.push(record(name + ' 播完释放视频源与画布', videos.every(v => v.paused && !v.src && !v.isConnected) &&
        h.created.filter(e => e.tag === 'canvas').every(e => !e.isConnected)));
    } finally { h.restore(); }
    const canceled = fxHost(hostGlobal);
    try {
      canceled.cancel();
      const result = await entry.play(canceled.ctx);
      cases.push(record(name + ' 起手取消不冲锋、不揭示伤害', result === false &&
        canceled.counts().charges === 0 && canceled.shown.length === 0));
    } finally { canceled.restore(); }
  }
  return { cases };
}

const typicalYaml = readFileSync(new URL('../../../doc/tactics/典型对局-战棋版.yaml', import.meta.url), 'utf8');

export async function runItakuaRuleCases(api = { createBattle, parseYamlText, createScenarioData, DEFAULT_FX_ENTRIES }, hostGlobal = globalThis, yaml = typicalYaml) {
  const cases = [], source = api.createScenarioData(api.parseYamlText(yaml)).units.find(u => u.name === '伊塔库亚的眷族');
  const make = (name, { objects = [], random = () => 0.5, evasion = 0, shield = 0 } = {}) => {
    const caster = structuredClone(source);
    caster.id = 'caster'; caster.side = 'hero'; caster.controller = 'player'; caster.classType = null;
    Object.assign(caster.ref, { spd: 300, mp: 100, maxMp: 100, atk: 0 });
    const target = id => ({ id, name: id, side: 'enemy', controller: 'player', footprint: { width: 1, height: 1 },
      ref: { hp: 3000, maxHp: 3000, mp: 100, maxMp: 100, atk: 0, def: 0, spd: 50, evasion,
        shield, strength: 10, totalWeight: 10, moveDistance: 6, perception: 100 }, skills: [], items: [] });
    const units = [caster, target('one'), target('two'), target('outside')];
    const placementsById = { caster: { col: 2, row: 3, facing: 90 }, one: { col: 6, row: 3 },
      two: { col: 6, row: 4 }, outside: { col: 13, row: 10 } };
    const before = structuredClone(placementsById);
    const b = api.createBattle({ units, placementsById, scene: { sceneId: 'itakua-rules',
      grid: { columns: 24, rows: 18, metersPerCell: 1 }, objects }, random });
    b.start();
    return { b, caster, before, skill: caster.skills.find(s => s.name === name) };
  };
  for (const [i, name] of names.entries()) {
    const { b, caster, before, skill } = make(name);
    cases.push(record(name + ' 使用确认后的权威YAML威力、命中、主行动与MP，零Charge',
      skill.power === [145, 130, 125][i] && skill.hit === [100, 110, 120][i] &&
      skill.cost === [3, 3, 4][i] && skill.actionCost.main === 1 && skill.actionCost.aux === 0 && skill.charge === 0, skill));
    const resources = b.snapshot().resources;
    const result = b.attack(skill, { x: 6.5, y: 4, targetId: 'one' }, { suppressReactions: true });
    cases.push(record(name + ' 真结算仅命中范围内两人、逐人一次，扣费且不耗移动',
      result.ok && result.hits.length === 2 && new Set(result.hits.map(h => h.targetId)).size === 2 &&
      result.hits.every(h => h.hit && h.hpDmg > 0 && h.targetId !== 'outside') &&
      caster.ref.mp === 100 - skill.cost && b.snapshot().resources.main === resources.main - 1 &&
      b.snapshot().resources.moveRemaining === resources.moveRemaining,
      { shape: result.query?.shape, hits: result.hits?.map(h => [h.targetId, h.hpDmg]) }));
    if (i === 0) {
      const charge = result.events.find(e => e.type === 'unit-charged');
      const pushes = result.events.filter(e => e.type === 'unit-displaced');
      cases.push(record('凛风真实冲锋6米请求与两个击退2米共用接触步，落点来自权威路径',
        charge?.requestedDistance === 6 && pushes.length === 2 && pushes.every(e => e.distance === 2 && e.to.col === e.from.col + 2 &&
          result.hits.find(h => h.targetId === e.unitId).segments[0].chargeStep === e.chargeStep) &&
        charge.path.at(-1).col === b.ctx.placementsById.caster.col, { charge, pushes }));
    } else if (i === 1) {
      cases.push(record('霜爪真实解析产出4米/120°扇面且施放者不被演出瞬移',
        result.query.shape.radius === 4 && result.query.shape.angle === 120 &&
        b.ctx.placementsById.caster.col === before.caster.col && b.ctx.placementsById.caster.row === before.caster.row));
    } else {
      const slow = result.events.filter(e => e.type === 'effect-resolved' && e.tag === '缓速');
      cases.push(record('冰棘真实半径3米爆心，范围内各减速20持续2回合，圈外不受影响',
        result.query.shape.radius === 3 && slow.length === 2 && slow.every(e => e.value === -20 && e.turns === 2) &&
        b.getEffectiveUnit('one').spd === 30 && b.getEffectiveUnit('outside').spd === 50, slow));
    }
    // 把真实结算结果送入真实演出，锁住 YAML范围字段 → query.shape → 特效的接线。
    const h = fxHost(hostGlobal);
    try {
      h.ctx.result = result; h.ctx.skill = skill; h.ctx.hits = result.hits;
      h.ctx.centerOf = id => { const p = before[id]; return { x: p.col + (id === 'caster' ? 1 : 0.5), y: p.row + (id === 'caster' ? 1 : 0.5) }; };
      const charge = result.events.find(e => e.type === 'unit-charged');
      h.ctx.charge = charge ? { ...charge, footprint: caster.footprint } : null;
      h.ctx.playCharge = async onContact => {
        const steps = new Map();
        for (const hit of result.hits) {
          const step = hit.segments[0].chargeStep;
          if (!steps.has(step)) steps.set(step, []);
          steps.get(step).push(hit.targetId);
        }
        for (const [step, ids] of steps) { onContact(step); ids.forEach(h.ctx.reveal); }
        return true;
      };
      const entry = api.DEFAULT_FX_ENTRIES.find(e => e.fxTags?.includes(name));
      const done = await entry.play(h.ctx);
      cases.push(record(name + ' 实际战斗结果驱动演出，目标逐一揭示且无NaN坐标',
        done && h.shown.length === result.hits.length && new Set(h.shown).size === result.hits.length &&
        !h.layers.some(l => /NaN|undefined/.test(l.html)) &&
        !h.created.some(el => /NaN|undefined/.test(el.style.cssText || ''))));
      h.created.filter(el => el.tag === 'video').forEach(v => v.onended());
    } finally { h.restore(); }
    const miss = make(name, { evasion: 10000, random: () => 0.5 });
    const missed = miss.b.attack(miss.skill, { x: 6.5, y: 4 }, { suppressReactions: true });
    cases.push(record(name + ' 真实闪避不扣HP、不触发击退，仍正常支付动作',
      missed.ok && missed.hits.length === 2 && missed.hits.every(h => !h.hit && !h.hpDmg) &&
      !missed.events.some(e => e.type === 'unit-displaced') && miss.b.snapshot().resources.main === 0));
    const crit = make(name, { random: () => 0 });
    const critical = crit.b.attack({ ...crit.skill, critRate: 100 }, { x: 6.5, y: 4 }, { suppressReactions: true });
    cases.push(record(name + ' 暴击夹具走真实规则段而非演练伤害常量',
      critical.ok && critical.hits.some(h => h.segments.some(s => s.isCrit)), { ok: critical.ok, hits: critical.hits?.map(h => h.segments.map(s => ({ crit: s.isCrit, hp: s.hpDmg }))) }));
  }
  const wall = make(names[0], { objects: [{ id: 'wall', kind: 'wall', bounds: { col: 5, row: 0, width: 1, height: 18 } }] });
  const stopped = wall.b.attack(wall.skill, { x: 9, y: 4 }, { suppressReactions: true });
  cases.push(record('凛风墙后无合法目标时拒绝，不穿墙也不扣费', !stopped.ok && stopped.hits.length === 0 &&
    wall.b.ctx.placementsById.caster.col === 2 && wall.caster.ref.mp === 100 && wall.b.snapshot().resources.main === 1,
    { ok: stopped.ok, reason: stopped.reason, pos: wall.b.ctx.placementsById.caster }));
  const shielded = make(names[0], { shield: 1000 });
  const absorbed = shielded.b.attack(shielded.skill, { x: 6.5, y: 4 }, { suppressReactions: true });
  cases.push(record('凛风被护盾全吸收不触发HP伤害后击退', absorbed.ok && absorbed.hits.every(h => h.hpDmg === 0 && h.segments.some(s => s.shieldDmg > 0)) &&
    !absorbed.events.some(e => e.type === 'unit-displaced'), { ok: absorbed.ok, hits: absorbed.hits?.map(h => ({ hp: h.hpDmg, shield: h.shieldDmg })), moves: absorbed.events?.filter(e => e.type === 'unit-displaced') }));
  const far = make(names[2]);
  const denied = far.b.attack(far.skill, { x: 22, y: 16 }, { suppressReactions: true });
  cases.push(record('冰棘超12米拒绝且不扣MP或主行动', !denied.ok && far.caster.ref.mp === 100 && far.b.snapshot().resources.main === 1));
  return { cases };
}

export const groups = {
  'ITAKUA-FX': { run: () => runItakuaFxCases() },
  'ITAKUA-RULES': { run: () => runItakuaRuleCases() },
};
