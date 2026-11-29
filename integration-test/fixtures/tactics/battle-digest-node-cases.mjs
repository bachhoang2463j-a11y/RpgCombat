import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createBattle } from '../../../tactics/src/battle.mjs';
import { buildBattleDigest } from '../../../tactics/src/battle-digest.mjs';

const ROOM = { sceneId: 'battle-digest-node', grid: { columns: 20, rows: 12, metersPerCell: 1 }, ground: {}, objects: [], encounter: true };
const at = (col, row = 4) => ({ col, row, facing: 0 });
const hitSkill = { name: '摘要直击', type: '[伤害]', power: 10, guaranteedHit: true, hit: 100,
  range: { type: '单体', castRange: 12 } };
const point = (b, id) => {
  const p = b.ctx.placementsById[id], fp = b.ctx.footprintsById[id];
  return { x: p.col + fp.width / 2, y: p.row + fp.height / 2, targetId: id };
};
function unit(id, side, opts = {}) {
  const hp = opts.hp ?? 1000;
  return { id, name: opts.name || id, side, level: opts.level,
    controller: side === 'enemy' ? 'ai' : 'player', footprint: { width: 1, height: 1 },
    skills: opts.skills || [], items: [], attrTags: opts.attrTags || [], ref: {
      hp, maxHp: opts.maxHp ?? hp, mp: opts.mp ?? 40, maxMp: opts.maxMp ?? 40,
      tp: opts.tp ?? 100, maxTp: 100, atk: opts.atk ?? 20, def: 0, spd: opts.spd ?? (side === 'hero' ? 300 : 100),
      evasion: 0, perception: 100, moveDistance: 6, strength: 60, totalWeight: 40, ...opts.ref,
    } };
}
function make(Battle, units, positions = { h: at(2), e: at(6) }, random = () => 0) {
  const battle = Battle({ units, placementsById: structuredClone(positions), scene: ROOM, random });
  battle.start();
  return battle;
}
function act(battle, skill, targetId = null) {
  return battle.attack(skill, targetId ? point(battle, targetId) : undefined);
}
function digest(battle, final = false) {
  assert.equal(typeof battle.getBattleDigest, 'function', 'createBattle 需实现 getBattleDigest({final=false})');
  return battle.getBattleDigest({ final });
}
function result(cases, id, fn) {
  try { fn(); cases.push({ id, pass: true }); }
  catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
}

function runPureBehaviorCases(cases) {
  result(cases, 'BD-P00 buildBattleDigest 结构化输入丢弃机制数值并保留关键事实', () => {
    const log = ['甲施展【烈焰】', '乙死亡', '乙 · HP 档位 → 重创', '原始机制量 9999'];
    const refs = [
      { fact: { kind: 'cast', casterId: 'a', skillName: '烈焰', phase: '施展', targetIds: ['b'] }, at: 1, attackId: 'atk-1' },
      { fact: { kind: 'down', targetId: 'b' }, at: 2, attackId: 'atk-1' },
      { fact: { kind: 'vitals', targetId: 'b', vitals: { hpBefore: 100, hpAfter: 25, maxHp: 100, shieldBefore: 0, shieldAfter: 0 } }, at: 3, attackId: 'atk-1' },
      { fact: { kind: 'mechanic', rawDamage: 9999, shieldValue: 888, exactHp: 777 }, at: 4 },
    ];
    const input = { log, refs, events: [], units: [{ id: 'a', name: '甲' }, { id: 'b', name: '乙' }], terminal: null };
    const text = buildBattleDigest(input);
    assert.match(text, /烈焰/);
    assert.match(text, /乙 阵亡/);
    assert.doesNotMatch(text, /9999|888|777/);
    assert.equal(buildBattleDigest(input, { compact: false }), text);
  });
  result(cases, 'BD-P01 final 结局摘要不包含对白', () => {
    const input = { log: ['[对话] 甲：「最终对白不进摘要」'], refs: [], events: [], units: [], terminal: { type: 'victory', at: 12 } };
    const final = buildBattleDigest(input, { final: true });
    assert.match(final, /【结局】胜利/);
    assert.doesNotMatch(final, /最终对白|\[对话\]/);
  });
  result(cases, 'BD-P02 旧原文的移动流水不遮蔽借机截停和撤离结果', () => {
    const input = { log: ['t=2.00 · 甲 行动', '甲 移动 1.00m · (2,3)→(3,3)', '乙 · 借机攻击截停 甲 的步行', '甲 已撤离'],
      refs: [{}, {}, {}, { fact: { kind: 'evacuated', targetId: 'a' } }],
      units: [{ id: 'a', name: '甲' }], terminal: { type: 'retreat', outcome: 'evacuated' } };
    assert.equal(buildBattleDigest(input, { final: true }), '乙 截停 甲 的移动\n甲 已撤离\n【结局】撤离成功');
  });
}

export async function runBattleDigestCases({ Battle = createBattle } = {}) {
  const cases = [];

  result(cases, 'BD-01 原始 snapshot 与 digest 读取不改写原文', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    const before = b.snapshot();
    const original = before.log.slice();
    digest(b);
    assert.deepEqual(b.snapshot().log, original);
    assert.deepEqual(b.snapshot(), before);
  });

  result(cases, 'BD-02 相邻同源同目标同效果自然行动合并', () => {
    const boost = { name: '真实辅助', type: '[增攻]', power: 10, turns: 2, range: { type: '自身' } };
    const b = make(Battle, [unit('h', 'hero', { skills: [boost] }), unit('e', 'enemy')]);
    assert.ok(act(b, boost).ok);
    const state = b.battleState.combatState.clock.currentAction.resources;
    state.aux = 2;
    assert.ok(act(b, boost).ok);
    const text = digest(b);
    assert.match(text, /施展【真实辅助】.*×2/);
    assert.equal(text.split('施展【真实辅助】').length - 1, 1);
  });

  result(cases, 'BD-03 结算略过行动起止和常规移动，保留技能结果', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    assert.ok(b.sprint().ok);
    assert.ok(b.move(3, 4).ok);
    assert.ok(b.jump(4, 4).ok);
    for (let i = 0; i < 8 && b.snapshot().currentId !== 'e'; i++) b.endAction();
    assert.equal(b.snapshot().currentId, 'e');
    const attack = act(b, hitSkill, 'h');
    assert.ok(attack.ok, attack.reason);
    const regular = digest(b);
    assert.match(regular, /h 行动结束/);
    assert.match(regular, /h 跳跃/);
    assert.doesNotMatch(regular, /h 移动|t=|虚拟时间/);
    const final = digest(b, true);
    assert.doesNotMatch(final, /行动|移动|跳跃|冲刺/);
    assert.match(final, /e 施展【摘要直击】 → h\ne 命中 h/);
  });

  result(cases, 'BD-04 实际群体增益只汇总真实命中对象', () => {
    const group = { name: '全队增益', type: '[增攻]', power: 10, turns: 2, isGroup: false,
      range: { type: '圆形', castRange: 0, radius: 8 } };
    const h = unit('h', 'hero', { skills: [group] });
    const b = make(Battle, [h, unit('ally', 'hero'), unit('e', 'enemy')], { h: at(4), ally: at(5), e: at(12) });
    assert.ok(act(b, group).ok);
    const text = digest(b);
    assert.match(text, /(?:h、ally|ally、h) · 共同受到【增攻】影响/);
    assert.doesNotMatch(text, /e · 共同受到/);
  });

  result(cases, 'BD-05 同一目标的两项妨害落空归并，未伪称施加成功', () => {
    const slow = { ...hitSkill, name: '妨害落空', guaranteedHit: false, hit: 1,
      type2: '[缓速]', power2: 10, type3: '[降防]', power3: 10 };
    const b = make(Battle, [unit('h', 'hero', { skills: [slow] }), unit('e', 'enemy', { ref: { evasion: 10000 } })], undefined, () => 0.5);
    const r = act(b, slow, 'e');
    assert.ok(r.ok);
    assert.equal(r.hits[0].hit, false);
    assert.match(digest(b), /【缓速】【降防】妨害随攻击一同落空，未能施加到 e/);
    assert.equal(r.effects.length, 0);
  });

  result(cases, 'BD-06 同名单位用实例身份区分', () => {
    const strike = { ...hitSkill, name: '同名定位' };
    const b = make(Battle, [unit('h', 'hero', { skills: [strike] }), unit('e1', 'enemy', { name: '同名' }), unit('e2', 'enemy', { name: '同名' })],
      { h: at(2), e1: at(6), e2: at(8) });
    assert.ok(act(b, strike, 'e1').ok);
    const text = digest(b);
    assert.match(text, /同名定位/);
    assert.match(text, /左翼的同名/);
  });

  result(cases, 'BD-15 同伴字母不从列表和模型旧对白回流，原文逐字保留', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e1', 'enemy', { name: '深潜者A' }),
      unit('e2', 'enemy', { name: '深潜者B' }), unit('e3', 'enemy', { name: '食尸鬼B' })], { h: at(2), e1: at(5), e2: at(7), e3: at(9) });
    assert.ok(act(b, hitSkill, 'e1').ok);
    const raw = '深潜者A：「B……血的气味不对。护住食尸鬼B！」';
    b.appendBattleDialogue(b.getRunId(), [{ id: 'e1', raw }]);
    for (const compact of [true, false]) {
      const text = b.getBattleDigest({ compact });
      assert.match(text, /左翼的深潜者：「右翼的深潜者……血的气味不对。护住食尸鬼！/);
      assert.doesNotMatch(text, /深潜者[AB]|食尸鬼B|B……|\d+ HP|t=/);
    }
    assert.ok(b.snapshot().log.includes('[对话] ' + raw));
    assert.doesNotMatch(b.getBattleDigest({ final: true }), /血的气味/);
  });

  result(cases, 'BD-07 真实三段命中和嵌套反击分别归属、不重复消费', () => {
    const multi = { ...hitSkill, name: '自然三段', isHighTier: true, type2: '[伤害]', power2: 10, type3: '[伤害]', power3: 10 };
    const counter = { name: '反击探针', isLegendary: true, isReaction: true, reactionTarget: 'all', isOthers: true,
      maxUses: 1, type: '[反击]', power: 8, range: { type: '单体', castRange: 10 } };
    const b = make(Battle, [unit('h', 'hero', { skills: [multi] }), unit('e', 'enemy', { skills: [counter] })]);
    const r = b.attack(multi, point(b, 'e'), { policy: 'auto' });
    assert.ok(r.ok);
    assert.equal(r.hits.flatMap(hit => hit.segments).length, 3);
    assert.equal(r.events.filter(e => e.type === 'reaction-damage').length, 1);
    const text = digest(b, true);
    assert.equal((b.getBattleDigest({ compact: false }).match(/h 命中 e/g) || []).length, 3);
    assert.equal((text.match(/e 反击命中 h/g) || []).length, 1);
    assert.doesNotMatch(text, /HP|TP/);
    assert.match(text, /【自然三段】高阶 · 施放 ×1 · 命中造成【擦伤】 ×3/);
    assert.match(text, /【反击探针】传奇 · 施放 ×1 · 命中造成【擦伤】 ×1/);
  });

  result(cases, 'BD-08 HP 与护盾按真实值跨档', () => {
    const b = make(Battle, [unit('h', 'hero', { atk: 0 }), unit('e', 'enemy', { hp: 100, ref: { shield: 40 } })]);
    assert.ok(act(b, { ...hitSkill, power: 35 }, 'e').ok);
    assert.match(digest(b), /护盾削薄/);
    b.battleState.combatState.clock.currentAction.resources.main = 1;
    assert.ok(act(b, { ...hitSkill, power: 90 }, 'e').ok);
    assert.match(digest(b), /当前伤势：受创/);
    assert.match(digest(b), /破盾/);
  });

  result(cases, 'BD-09 复活、最终死亡与结局按规则时序出现', () => {
    const b = make(Battle, [unit('h', 'hero', { atk: 1000 }), unit('e', 'enemy', { hp: 10, maxHp: 100, attrTags: ['[复活]'], ref: { reviveCount: 1 } })]);
    const lethal = { ...hitSkill, power: 1000 };
    assert.ok(act(b, lethal, 'e').ok);
    assert.equal(b.getEffectiveUnit('e').hp, 30);
    b.battleState.combatState.clock.currentAction.resources.main = 1;
    assert.ok(act(b, lethal, 'e').ok);
    b.endAction();
    const text = digest(b, true);
    assert.match(text, /e 复活[\s\S]*e 阵亡[\s\S]*【结局】胜利/);
    assert.doesNotMatch(text, /施展【摘要直击】.*×2/);
  });

  result(cases, 'BD-10 高階與傳奇只按實際施放計入 final 關鍵術式', () => {
    const high = { ...hitSkill, name: '實際高階', isHighTier: true, power: 1000 };
    const legendary = { ...hitSkill, name: '未施放傳奇', isLegendary: true };
    const b = make(Battle, [unit('h', 'hero', { skills: [high, legendary] }), unit('e', 'enemy', { hp: 40, maxHp: 100 })]);
    assert.ok(act(b, high, 'e').ok);
    b.endAction();
    const regular = digest(b);
    const final = digest(b, true);
    assert.doesNotMatch(regular, /【关键术式】/);
    assert.match(final, /【关键术式】\nh · 【實際高階】高阶 · 施放 ×1 · 命中造成【重创】 ×1 · 击倒／击杀 ×1/);
    assert.doesNotMatch(final, /未施放傳奇/);
  });

  result(cases, 'BD-11 reset 後新局摘要隔離舊局快取', () => {
    const b = make(Battle, [unit('h', 'hero', { skills: [{ ...hitSkill, name: '舊局術式' }] }), unit('e', 'enemy')]);
    assert.ok(act(b, b.ctx.units[0].skills[0], 'e').ok);
    assert.match(digest(b), /舊局術式/);
    b.reset();
    const text = digest(b);
    assert.doesNotMatch(text, /舊局術式/);
    assert.ok(b.snapshot().log.every(line => !line.includes('舊局術式')));
  });

  result(cases, 'BD-12 换局新实实例不沿用前局事件与 refs', () => {
    const first = make(Battle, [unit('h', 'hero', { skills: [{ ...hitSkill, name: '前局' }] }), unit('e', 'enemy')]);
    assert.ok(act(first, first.ctx.units[0].skills[0], 'e').ok);
    digest(first);
    const second = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    const text = digest(second);
    assert.doesNotMatch(text, /前局/);
    assert.match(text, /h 行动/);
    assert.doesNotMatch(text, /t=/);
  });

  result(cases, 'BD-13 高阶结界档位、拦截、破碎归属实际结界实例', () => {
    const field = { name: '摘要屏障', type: '[肃正]', power: 50, barrierArmor: 0, turns: 1, isHighTier: true,
      range: { type: '圆形', castRange: 0, radius: 2 } };
    const b = make(Battle, [unit('h', 'hero', { skills: [field] }), unit('e', 'enemy', { atk: 0 })], { h: at(2), e: at(10) });
    assert.ok(act(b, field, 'h').ok);
    for (let i = 0; i < 8 && b.snapshot().currentId !== 'e'; i++) b.endAction();
    assert.equal(b.snapshot().currentId, 'e');
    assert.ok(act(b, { ...hitSkill, power: 40 }, 'h').ok);
    assert.match(digest(b), /结界【摘要屏障】 · 结界承伤 · 结界削薄/);
    b.battleState.combatState.clock.currentAction.resources.main = 1;
    assert.ok(act(b, { ...hitSkill, power: 80 }, 'h').ok);
    assert.match(digest(b, true), /结界【摘要屏障】破碎[\s\S]*【摘要屏障】高阶 · 施放 ×1 · 拦截攻击 ×2 · 结界破碎 ×1/);
    assert.equal(b.getEffectiveUnit('h').hp, 1000);
  });

  result(cases, 'BD-14 清场不复用进行时终局摘要，随后重置不继承历史', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    assert.ok(act(b, hitSkill, 'e').ok);
    const before = b.snapshot();
    assert.doesNotMatch(digest(b, true), /【结局】/);
    b.destroy();
    assert.notEqual(b.snapshot().runId, before.runId);
    assert.match(digest(b, true), /【结局】已清场/);
    assert.deepEqual(b.snapshot().log, before.log);
    assert.doesNotMatch(digest(b), /【结局】/);
    b.reset();
    assert.doesNotMatch(digest(b, true), /摘要直击|【结局】/);
  });

  if (Battle === createBattle) runPureBehaviorCases(cases);
  return cases;
}

export const groups = {
  'BATTLE-DIGEST': { run: async () => ({ cases: await runBattleDigestCases() }) },
};
