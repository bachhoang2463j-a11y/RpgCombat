import { groupBattleHistory, filterBattleHistory, compactHistoryRounds, resolveHistoryPrefix, formatHistoryTextHtml, formatHistoryRowHtml } from '../../../tactics/src/battle-history.mjs';
import assert from 'node:assert/strict';
import { createBattle } from '../../../tactics/src/battle.mjs';

const ROOM = { sceneId: 'battle-report', grid: { columns: 16, rows: 10, metersPerCell: 1 }, ground: {}, objects: [], encounter: true };
const at = (col, row = 3) => ({ col, row, facing: 0 });
const strike = { name: '直击', type: '[伤害]', power: 10, guaranteedHit: true, hit: 100, range: { type: '单体', castRange: 12 } };
function unit(id, side, opts = {}) {
  const hp = opts.hp ?? 1000;
  return { id, name: opts.name || id, side, level: opts.level, classType: opts.classType,
    controller: opts.controller || (side === 'enemy' ? 'ai' : 'player'), footprint: { width: 1, height: 1 },
    skills: opts.skills || [], items: opts.items || [], attrTags: opts.attrTags || [], ref: {
      hp, maxHp: opts.maxHp ?? hp, mp: opts.mp ?? 40, maxMp: opts.maxMp ?? 40, tp: opts.tp ?? 20, maxTp: 100,
      atk: 20, def: 0, spd: opts.spd ?? (side === 'hero' ? 200 : 100), evasion: 0,
      perception: 100, moveDistance: 6, strength: 60, totalWeight: 40, ...opts.ref,
    } };
}
const aim = (b, id) => {
  const p = b.ctx.placementsById[id], fp = b.ctx.footprintsById[id];
  return { x: p.col + fp.width / 2, y: p.row + fp.height / 2, targetId: id };
};
const text = b => b.snapshot().log.join('\n');
const feeLines = b => Array.from(b.snapshot().log).filter(line => line.includes('消耗：'));
function make(Battle, units, positions = { h: at(2), e: at(5) }, scene = ROOM, random = () => 0.5) {
  const b = Battle({ units, placementsById: structuredClone(positions), scene, random });
  b.start(); return b;
}
function takeTurn(b, id) {
  for (let i = 0; i < 12 && b.snapshot().currentId !== id && !b.snapshot().terminal; i++) b.endAction();
  assert.equal(b.snapshot().currentId, id);
}
function drain(gen) {
  let step = gen.next();
  while (!step.done) step = gen.next(null);
  return step.value;
}

export async function runBattleReportCases({ Battle = createBattle } = {}) {
  const cases = [];
  const check = (id, fn) => {
    try { fn(); cases.push({ id, pass: true }); }
    catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
  };

  check('BR-01 重复读取与预览不写战报，无效操作不扣费，重置隔离旧局', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    const initial = b.snapshot(), resources = JSON.stringify(initial.resources);
    b.snapshot(); b.snapshot(); b.previewAttack(strike, aim(b, 'e')); b.previewMove(3, 3);
    assert.equal(b.attack(strike, { x: 15.5, y: 9.5 }).ok, false);
    assert.equal(b.move(-1, 3).ok, false);
    assert.deepEqual(b.snapshot().log, initial.log);
    assert.equal(JSON.stringify(b.snapshot().resources), resources);
    assert.ok(b.attack(strike, aim(b, 'e')).ok);
    assert.match(text(b), /施展【直击】/);
    const oldRun = b.snapshot().runId;
    b.reset();
    assert.notEqual(b.snapshot().runId, oldRun);
    assert.doesNotMatch(text(b), /直击|消耗：/);
  });

  check('BR-02 原施放费用与 TP 奖励分开记账，限次和目标真实', () => {
    const skill = { ...strike, name: '测定斩', cost: 3, hpCost: 2, tpCost: 4, maxUses: 2 };
    const h = unit('h', 'hero', { skills: [skill] });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    const r = b.attack(skill, aim(b, 'e'));
    assert.ok(r.ok);
    assert.deepEqual([r.costSummary.hp, r.costSummary.mp, r.costSummary.tp], [2, 3, 4]);
    assert.deepEqual([h.ref.hp, h.ref.mp, h.ref.tp], [998, 37, 21]);
    assert.match(text(b), /h 施展【测定斩】.*→ e/);
    const fees = feeLines(b);
    assert.equal(fees.length, 1);
    for (const part of ['主行动-1', 'HP-2', 'MP-3', 'TP-4', '限次-1（剩1）']) assert.ok(fees[0].includes(part), part);
    assert.match(text(b), /【测定斩】行动奖励 · TP 16→21/);
  });

  check('BR-03 高阶与传奇使用真实标志，不靠技能名推断', () => {
    for (const [flag, label] of [['isHighTier', '高阶'], ['isLegendary', '传奇']]) {
      const skill = { ...strike, name: '无等级名字', [flag]: true };
      const b = make(Battle, [unit('h', 'hero', { skills: [skill] }), unit('e', 'enemy')]);
      assert.ok(b.attack(skill, aim(b, 'e')).ok);
      assert.match(text(b), new RegExp('施展【无等级名字】 · ' + label));
    }
  });

  check('BR-04 辅助行动与上限治疗记录实际值', () => {
    const heal = { name: '有限治疗', type: '[回复]', power: 20, range: { type: '自身' } };
    const h = unit('h', 'hero', { hp: 95, maxHp: 100, skills: [heal] });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    const r = b.attack(heal);
    assert.ok(r.ok);
    assert.equal(h.ref.hp, 100);
    assert.equal(r.effects.find(e => e.kind === 'heal').value, 5);
    assert.match(text(b), /治疗 h \+5 HP/);
    assert.match(feeLines(b)[0], /辅助行动-1/);
    assert.equal(b.snapshot().resources.main, 1);
    assert.equal(b.snapshot().resources.aux, 0);
  });

  check('BR-05 万能点与专用主点不误报为普通主点', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    const resources = b.battleState.combatState.clock.currentAction.resources;
    resources.main = 0; resources.universal = 1;
    assert.ok(b.attack(strike, aim(b, 'e')).ok);
    assert.match(feeLines(b)[0], /万能行动-1/);
    assert.doesNotMatch(feeLines(b)[0], /主行动-1/);
    const elite = make(Battle, [unit('h', 'hero'), unit('e', 'enemy', { level: '精英', spd: 300, skills: [strike] })]);
    assert.equal(elite.snapshot().currentId, 'e');
    assert.ok(elite.attack(strike, aim(elite, 'h')).ok);
    assert.match(feeLines(elite)[0], /专用主行动-1/);
    assert.equal(elite.snapshot().resources.main, 1);
    assert.equal(elite.snapshot().resources.skillMain, 0);
  });

  check('BR-06 准备和释放分别记录，释放不重扣启动费', () => {
    const skill = { ...strike, name: '延迟技', delay: 2, cost: 3, tpCost: 2, maxUses: 2, isLegendary: true };
    const h = unit('h', 'hero', { skills: [skill] });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    assert.ok(b.startPreparation(skill).ok);
    for (let i = 0; i < 8 && !b.snapshot().preparation?.ready; i++) {
      if (b.endAction().currentId === 'h') assert.ok(b.advancePreparation().ok);
    }
    assert.equal(b.snapshot().preparation?.ready, true);
    const before = [h.ref.mp, h.ref.tp];
    const r = b.attack(skill, aim(b, 'e'));
    assert.ok(r.ok);
    assert.equal(h.ref.mp, before[0]);
    assert.equal(r.costSummary.tp, 0);
    assert.equal(feeLines(b).length, 1);
    assert.match(text(b), /准备【延迟技】 · 传奇/);
    assert.match(text(b), /准备 延迟技.*投入：主行动-1/);
    assert.match(text(b), /释放【延迟技】/);
    assert.match(text(b), /准备时已支付费用，本次不再扣费/);
    assert.equal(h.ref.mp, 37);
  });

  check('BR-07 满资源防御与满 TP 法力回响不虚报到账', () => {
    const h = unit('h', 'hero', { tp: 100 });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    assert.ok(b.defend().ok);
    assert.deepEqual([h.ref.mp, h.ref.tp], [40, 100]);
    assert.match(text(b), /MP\+0 TP\+0/);
    assert.doesNotMatch(text(b), /MP\+8|TP\+25/);
    const mage = unit('h', 'hero', { classType: '施法者', tp: 100 });
    const magic = make(Battle, [mage, unit('e', 'enemy')], undefined, ROOM, () => 0);
    assert.ok(magic.attack({ ...strike, cost: 1 }, aim(magic, 'e')).ok);
    assert.equal(mage.ref.tp, 100);
    assert.match(text(magic), /法力回响.*TP\+0/);
    assert.match(text(magic), /行动奖励 · TP 100→100/);
  });

  check('BR-08 吸血只记录实际上限内的恢复', () => {
    const h = unit('h', 'hero', { hp: 99, maxHp: 100, attrTags: ['[吸血]'] });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    assert.ok(b.attack({ ...strike, power: 100 }, aim(b, 'e')).ok);
    assert.equal(h.ref.hp, 100);
    assert.match(text(b), /【吸血】回复 1 HP/);
  });

  check('BR-09 中毒致死和直接致死都只记录实际损失', () => {
    const poison = { name: '持续毒', type: '[中毒]', power: 10, turns: 1, guaranteedHit: true, range: strike.range };
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy', { hp: 5, maxHp: 100 })]);
    assert.ok(b.attack(poison, aim(b, 'e')).ok);
    for (let i = 0; i < 8 && !b.snapshot().terminal; i++) b.endAction();
    assert.match(text(b), /中毒 -5 HP/);
    assert.equal(b.snapshot().terminal?.type, 'victory');
    const direct = make(Battle, [unit('h', 'hero'), unit('e', 'enemy', { hp: 5, maxHp: 100 })]);
    assert.ok(direct.attack({ ...strike, power: 100 }, aim(direct, 'e')).ok);
    direct.endAction();
    assert.match(text(direct), /→ e -5 HP.*HP 5\/100→0\/100/);
    assert.match(text(direct), /e 死亡/);
    assert.match(text(direct), /胜利：/);
  });

  check('BR-10 走格、冲刺与跳跃照常结算但不写记录', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')], { h: at(2), e: at(12) });
    const before = text(b);
    const move = b.move(3, 3);
    assert.ok(move.ok);
    assert.equal(move.cell.col, 3);
    assert.equal(move.moveAfter, 5);
    assert.equal(text(b), before);
    assert.ok(b.jump(4, 3).ok);
    b.endAction();
    assert.doesNotMatch(text(b), /跳跃|冲刺|移动|\(\d+,\d+\)/);
    assert.match(text(b), /t=.*h 行动结束/);
    assert.doesNotMatch(text(b), /=== 第\d+回合/);
  });

  check('BR-11 推动碰撞分别保留实际 HP 与护盾损失', () => {
    const scene = { ...ROOM, objects: [{ id: 'counter', kind: 'lowCounter', bounds: { col: 5, row: 3, width: 1, height: 1 } }] };
    const h = unit('h', 'hero', { ref: { strength: 100 } });
    const e = unit('e', 'enemy', { hp: 7, maxHp: 100, ref: { strength: 1, shield: 3 } });
    const b = make(Battle, [h, e], { h: at(2), e: at(3) }, scene);
    const r = b.push('e');
    assert.ok(r.ok);
    assert.equal(r.collision.hpDmg, 7);
    assert.equal(r.collision.shieldDmg, 3);
    assert.match(text(b), /推动.*碰撞-7 HP · 破盾3/);
    assert.match(text(b), /地形破坏.*碰撞/);
    assert.match(text(b), /【推动】消耗：辅助行动-1/);
  });

  check('BR-12 三槽连发逐发弹药，整次费用和逐段日志索引不重复', () => {
    const skill = { ...strike, name: '三发', power: 5, type2: '[伤害]', power2: 5, type3: '[伤害]', power3: 5, cost: 3, maxUses: 2 };
    const ammo = { isItem: true, name: '测试子弹', category: '弹药', count: 12, bindings: [{ skillName: skill.name, cost: 5 }], type: '[无]', power: 0 };
    const h = unit('h', 'hero', { skills: [skill], items: [ammo] });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    const r = b.attack(skill, aim(b, 'e'));
    assert.ok(r.ok);
    assert.equal(ammo.count, 7);
    assert.equal(h.ref.mp, 37);
    assert.deepEqual(Array.from(r.ammoEvents, event => event.quota), [2, 2, 1]);
    assert.equal(feeLines(b).length, 1);
    assert.equal(Array.from(b.snapshot().log).filter(line => line.startsWith('弹药：')).length, 3);
    const log = b.snapshot().log;
    const segments = r.hits.flatMap(hit => hit.segments || [hit]);
    assert.equal(segments.length, 3);
    for (const segment of segments) {
      assert.ok(segment.logIndex >= r.logFrom && segment.logEnd <= r.logTo);
      assert.match(log.slice(segment.logIndex, segment.logEnd).join('\n'), /三发 → e -/);
    }
    assert.equal(r.logTo, log.length);
    assert.match(text(b), /HP .*护盾 .*TP .*第3段/);
  });

  check('BR-13 领域创建、替换、撤销和自然到期都是实际事件', () => {
    const skill = { name: '火域', type: '[燃烧]', power: 5, turns: 1, guaranteedHit: true,
      regionEffect: { type: 'fire' }, range: { type: '爆炸', castRange: 12, radius: 2 } };
    const b = make(Battle, [unit('h', 'hero', { skills: [skill] }), unit('e', 'enemy')]);
    assert.ok(b.attack(skill, aim(b, 'e')).ok);
    assert.match(text(b), /火焰领域【火域】创建.*持续1回/);
    b.endAction(); takeTurn(b, 'h');
    const other = { ...skill, name: '新火域' };
    assert.ok(b.attack(other, aim(b, 'e')).ok);
    assert.match(text(b), /火焰领域【火域】被替换/);
    assert.ok(b.dismissField(other));
    assert.equal(b.ctx.regions.length, 0);
    assert.match(text(b), /撤销【新火域】/);
    const expiry = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    assert.ok(expiry.attack(skill, aim(expiry, 'e')).ok);
    for (let i = 0; i < 8 && expiry.ctx.regions.length; i++) expiry.endAction();
    assert.equal(expiry.ctx.regions.length, 0);
    assert.match(text(expiry), /火焰领域【火域】到期/);
  });

  check('BR-14 永久结界替换、实际完整度承伤与破碎', () => {
    const barrier = { name: '屏障', type: '[肃正]', power: 15, barrierArmor: 0, turns: 1, range: { type: '圆形', castRange: 0, radius: 2 } };
    const h = unit('h', 'hero', { skills: [barrier] });
    const b = make(Battle, [h, unit('e', 'enemy')], { h: at(2), e: at(10) });
    assert.ok(b.attack(barrier, aim(b, 'h')).ok);
    assert.match(text(b), /结界【屏障】创建.*永久/);
    b.endAction(); takeTurn(b, 'h');
    assert.ok(b.attack({ ...barrier, name: '第二屏障' }, aim(b, 'h')).ok);
    assert.match(text(b), /结界【屏障】被替换/);
    takeTurn(b, 'e');
    const hpBefore = h.ref.hp;
    assert.ok(b.attack({ ...strike, power: 100 }, aim(b, 'h')).ok);
    assert.equal(h.ref.hp, hpBefore);
    assert.match(text(b), /攻击结界【第二屏障】 · 完整度-15（15→0）/);
    assert.match(text(b), /结界【第二屏障】破碎/);
  });

  check('BR-15 真实攻击拆除低柜，状态与冷却自然到期', () => {
    const scene = { ...ROOM, objects: [{ id: 'cover', kind: 'lowCounter', bounds: { col: 4, row: 3, width: 1, height: 1 } }] };
    const b = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')], undefined, scene);
    const blast = { ...strike, name: '破坏', power: 200, range: { type: '爆炸', castRange: 12, radius: 2 } };
    assert.ok(b.attack(blast, aim(b, 'e')).ok);
    assert.equal(b.ctx.scene.objects.length, 0);
    assert.match(text(b), /地形破坏 · 攻击/);
    assert.doesNotMatch(text(b), /\(4,3\)/);
    const buff = { name: '短增攻', type: '[增攻]', power: 10, turns: 1, cooldownTurns: 1, range: { type: '自身' } };
    const status = make(Battle, [unit('h', 'hero'), unit('e', 'enemy')]);
    assert.ok(status.attack(buff).ok);
    for (let i = 0; i < 8 && status.snapshot().now < 150; i++) status.endAction();
    assert.match(text(status), /攻击变化.*到期/);
    assert.match(text(status), /【短增攻】冷却结束/);
  });

  check('BR-16 看破确实取消来袭，双方费用与原施放索引保全', () => {
    const kanpo = { name: '看破测试', type: '[无]', range: { type: '自身' }, kanpoTarget: 'all', cost: 2, maxUses: 1 };
    const incoming = { ...strike, name: '来袭', power: 101, cost: 5, hpCost: 1, tpCost: 2 };
    const h = unit('h', 'hero', { skills: [kanpo] });
    const e = unit('e', 'enemy', { spd: 300, skills: [incoming] });
    const b = make(Battle, [h, e]);
    b.battleState.combatState.exposure = { e: { stacks: 1 } };
    const r = drain(b.beginAttack(incoming, aim(b, 'h'), { autoAnswer: request => request.type === 'kanpo' ? request.candidates[0] : null }));
    assert.ok(r.ok && r.canceled && r.kanpo);
    assert.equal(r.hits.length, 0);
    assert.deepEqual([e.ref.mp, e.ref.hp, e.ref.tp, h.ref.mp], [35, 999, 18, 38]);
    assert.equal(feeLines(b).length, 2);
    assert.match(text(b), /反应 · 看破测试.*→ e/);
    assert.match(text(b), /【来袭】被彻底无效化/);
    assert.equal(r.logTo, b.snapshot().log.length);
  });

  check('BR-17 舍身移动、让位、费用与免伤整技收尾仍在原窗口', () => {
    const guard = { name: '守护测试', type: '[无]', isReaction: true, sheshenTarget: 'all', cost: 2, maxUses: 1, range: { type: '自身' } };
    const h = unit('h', 'hero'), g = unit('g', 'hero', { skills: [guard], spd: 100 });
    const e = unit('e', 'enemy', { spd: 300 });
    const b = make(Battle, [h, g, e], { e: at(2), h: at(3), g: at(4) });
    const r = drain(b.beginAttack(strike, aim(b, 'h'), { autoAnswer: request => request.candidates?.find(candidate => candidate.guardian) || null }));
    assert.ok(r.ok);
    assert.equal(h.ref.hp, 1000);
    assert.equal(g.ref.mp, 38);
    assert.match(text(b), /g 舍身保护 h/);
    const shield = { name: '免伤反应', type: '[免伤]', power: 100, cost: 1, isReaction: true, reactionTarget: 'all', range: { type: '自身' } };
    const protectedUnit = unit('h', 'hero', { skills: [shield] });
    const guarded = make(Battle, [protectedUnit, unit('e', 'enemy', { spd: 300 })]);
    const hit = drain(guarded.beginAttack(strike, aim(guarded, 'h'), { autoAnswer: request => request.candidates[0] }));
    assert.ok(hit.ok);
    assert.equal(hit.logTo, guarded.snapshot().log.length);
    assert.match(guarded.snapshot().log.slice(hit.logFrom, hit.logTo).join('\n'), /免伤.*结束/);
  });

  check('BR-18 抽魔分别记录敌方损失与自身实际上限回复，反伤不过报', () => {
    const drainSkill = { name: '抽魔', type: '[吸蓝]', power: 10, guaranteedHit: true, range: strike.range };
    const h = unit('h', 'hero'), e = unit('e', 'enemy');
    const b = make(Battle, [h, e]);
    assert.ok(b.attack(drainSkill, aim(b, 'e')).ok);
    assert.deepEqual([h.ref.mp, e.ref.mp], [40, 30]);
    assert.match(text(b), /从 e 抽取 10 MP · 自身实际回复0 MP/);
    const weak = unit('h', 'hero', { hp: 5, maxHp: 100 });
    const thorns = make(Battle, [weak, unit('e', 'enemy', { attrTags: ['[荆棘]'] })]);
    assert.ok(thorns.attack({ ...strike, power: 100 }, aim(thorns, 'e')).ok);
    assert.equal(weak.ref.hp, 0);
    assert.match(text(thorns), /【荆棘】反弹 5 HP → h/);
  });

  check('BR-19 普通与强力反击低血截断，保留名义值并记录实际破盾', () => {
    for (const [roll, reason] of [[0.5, 'counter'], [0.05, 'power-counter']]) {
      const h = unit('h', 'hero', { hp: 5, maxHp: 100, ref: { shield: 3 } });
      const e = unit('e', 'enemy', { classType: '防守者', ref: { evasion: 10000 } });
      const b = make(Battle, [h, e], undefined, ROOM, () => roll);
      const r = b.attack({ ...strike, guaranteedHit: false, hit: 1 }, aim(b, 'e'));
      assert.ok(r.ok);
      const event = r.events.find(event => event.type === 'reaction-damage');
      assert.equal(event.reason, reason);
      assert.deepEqual([event.hpBefore, event.hpAfter, event.hpDmg, event.shieldDmg], [5, 0, 5, 3]);
      assert.ok(event.nominalHpDmg > event.hpDmg);
      assert.equal(h.ref.hp, 0);
      assert.match(text(b), /反击.*h -5 HP（破盾3）/);
    }
  });

  check('BR-20 再动只记录实际授予的万能点，重复来源不虚报', () => {
    const extra = { name: '再动测试', type: '[再动]', power: 1, range: { type: '自身' } };
    const b = make(Battle, [unit('h', 'hero', { skills: [extra] }), unit('e', 'enemy')]);
    const first = b.attack(extra);
    assert.ok(first.ok);
    assert.equal(first.effects.find(effect => effect.kind === 'mainPoint').points, 1);
    assert.equal(b.snapshot().resources.universal, 1);
    assert.match(text(b), /再动 \+1 万能行动点/);
    const before = b.snapshot().resources.universal;
    const second = b.attack(extra);
    assert.ok(second.ok);
    const actual = b.snapshot().resources.universal - (before - second.costSummary.universal);
    assert.equal(second.effects.find(effect => effect.kind === 'mainPoint').points, actual);
    if (actual === 0) assert.match(text(b), /再动未增加行动点/);
  });

  check('BR-21 物品和绑定材料按真实库存与次数记录', () => {
    const item = { name: '药瓶', isItem: true, category: '消耗品', count: 2, type: '[回复]', power: 5, range: { type: '自身' } };
    const h = unit('h', 'hero', { hp: 90, maxHp: 100, items: [item] });
    const b = make(Battle, [h, unit('e', 'enemy')]);
    assert.ok(b.useItem(item).ok);
    assert.equal(item.count, 1);
    assert.match(text(b), /使用【药瓶】/);
    assert.match(text(b), /物品【药瓶】-1（剩1）/);
    const skill = { ...strike, name: '耗材技' };
    const material = { name: '法粉', isItem: true, category: '道具', maxUses: 2, usesRemaining: 2, type: '[无]',
      bindings: [{ skillName: skill.name, cost: 1 }] };
    const bound = make(Battle, [unit('h', 'hero', { skills: [skill], items: [material] }), unit('e', 'enemy')]);
    assert.ok(bound.attack(skill, aim(bound, 'e')).ok);
    assert.equal(material.usesRemaining, 1);
    assert.match(text(bound), /施展材料：法粉（道具·使用1次，剩1）/);
  });

  check('BR-22 背负步行照扣额度，放下只记救援动作', () => {
    const b = make(Battle, [unit('h', 'hero'), unit('c', 'hero', { hp: 0, maxHp: 100 }), unit('e', 'enemy')],
      { h: at(2), c: at(2, 4), e: at(12) });
    assert.ok(b.carry('c').ok);
    const before = text(b);
    assert.ok(b.move(3, 3).ok);
    assert.equal(b.snapshot().resources.moveRemaining, 4);
    assert.equal(text(b), before);
    assert.match(text(b), /【背起】消耗：主行动-1/);
    const dropped = b.drop();
    assert.ok(dropped.ok);
    assert.match(text(b), /放下 c/);
    assert.doesNotMatch(text(b), /位置|\(\d+,\d+\)/);
  });

  check('BR-23 虚拟轮次含同刻两次行动，关键筛选与原文互不影响', () => {
    const lines = ['t=100.00 · 甲 行动', '甲 施展【火球】 → 乙', '乙 破盾', 't=100.00 · 乙 行动', '未揭示原文',
      't=125.00 · 甲 行动', '[对话] 甲：「站稳。」'];
    const entries = [{ at: 100, actionId: 'first' }, { at: 100, actionId: 'first', attackId: 'cast', fact: { kind: 'cast' } },
      { at: 100, actionId: 'first', attackId: 'cast', fact: { kind: 'hit', vitals: { shieldBefore: 5, shieldAfter: 0 } } },
      { at: 100, actionId: 'second' }, { at: 100, actionId: 'second', hidden: true }, { at: 125, actionId: 'third' }, { at: 125, actionId: 'third' }];
    const original = lines.slice();
    const rounds = groupBattleHistory(lines, entries);
    assert.deepEqual(rounds.map(round => round.key), [1, 2]);
    assert.deepEqual(rounds[0].cards.map(card => card.actionId), ['first', 'first', 'second']);
    assert.deepEqual(filterBattleHistory(rounds, 'key').flatMap(r => r.cards.flatMap(c => c.rows.map(row => row.text))), ['乙 破盾']);
    assert.equal(filterBattleHistory(rounds, 'dialogue')[0].cards[0].rows[0].speaker, '甲');
    assert.deepEqual(lines, original);
  });

  check('BR-24 compactHistoryRounds 展示层去冗与同技多目标聚合', () => {
    const lines = [
      't=125.00 · 玛德琳 行动',
      't=125.00 · 玛德琳 行动结束',
      '玛德琳 施展【寂静指令】 · 普通 → 埃利奥特、弗兰克、玛德琳',
      '玛德琳 · 【寂静指令】消耗：辅助行动-1 · MP-2',
      '埃利奥特 增攻 +10 · 3回',
      '弗兰克 增攻 +10 · 3回',
      '玛德琳 增攻 +10 · 3回',
      '玛德琳 · 射击 → 敌兵 -120 HP · HP 200/200→80/200 · 护盾 0→0 · TP 0→10',
      '玛德琳 · 【寂静指令】行动奖励 · TP 10→20',
    ];
    const entries = [
      { at: 125, actionId: 'a0', fact: { kind: 'action-start' } },
      { at: 125, actionId: 'a0', fact: { kind: 'action-end' } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'cast', skillName: '寂静指令' } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'cost' } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'buff', tag: '增攻', value: 10, turns: 3 } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'buff', tag: '增攻', value: 10, turns: 3 } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'buff', tag: '增攻', value: 10, turns: 3 } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'hit' } },
      { at: 125, actionId: 'a1', attackId: 'c1', fact: { kind: 'reward' } },
    ];
    const compacted = compactHistoryRounds(groupBattleHistory(lines, entries));
    assert.equal(compacted.length, 1);
    assert.equal(compacted[0].cards.length, 1);
    const texts = compacted[0].cards[0].rows.map(r => r.text);
    assert.deepEqual(texts, [
      '消耗：MP-2',
      '埃利奥特 等3人 · 增攻 +10（3回）',
      '命中 敌兵 -120 HP · HP 200/200→80/200',
    ]);
  });

  check('BR-25 记录前置符号补全去重、关键标签微动效与伤害红字排误伤', () => {
    assert.equal(resolveHistoryPrefix({ text: '弹药：【.45子弹】第1发 · 消耗1发，剩29发', tone: 'plain' }).icon, '🔹');
    assert.equal(resolveHistoryPrefix({ text: '索恩 · 砷弹射击 → 深潜者B 闪避', tone: 'plain', fact: { kind: 'dodge' } }).icon, '💨');
    assert.equal(resolveHistoryPrefix({ text: '【停滞】妨害随攻击一同落空，未能施加到 深潜者B', tone: 'plain', fact: { kind: 'effect-miss' } }).icon, '🚫');
    assert.equal(resolveHistoryPrefix({ text: '索恩 再动 +1 万能行动点', tone: 'plain' }).icon, '⚡');
    assert.equal(resolveHistoryPrefix({ text: '玛德琳 隐匿-30 · 2回', tone: 'plain' }).icon, '🌫️');
    assert.equal(resolveHistoryPrefix({ text: '深潜者B · 中毒 -12 HP', tone: 'plain' }).icon, '🧪');
    assert.equal(resolveHistoryPrefix({ text: '深潜者B · 燃烧 -15 HP', tone: 'plain' }).icon, '🔥');
    assert.equal(resolveHistoryPrefix({ text: '食尸鬼B 被击晕，将跳过下一次行动！', tone: 'plain' }).icon, '💫');
    assert.equal(resolveHistoryPrefix({ text: '索恩 的【生体流转】进入冷却 2回', tone: 'plain' }).icon, '⏳');

    const charge = resolveHistoryPrefix({ text: '⏳ 犹格索托斯之子 充能 1/2', tone: 'plain' });
    assert.equal(charge.icon, '⏳');
    assert.equal(charge.body, '犹格索托斯之子 充能 1/2');
    const regen = resolveHistoryPrefix({ text: '🌿 守卫 【再生】回复 40 HP', tone: 'heal' });
    assert.equal(regen.icon, '🌿');
    assert.equal(regen.body, '守卫 【再生】回复 40 HP');

    const hitHtml = formatHistoryRowHtml({ text: '命中 深潜者B -49 HP · HP 140/140→91/140 · 抗性减伤50', tone: 'hit', fact: { kind: 'hit' } });
    assert.match(hitHtml, /<i class="t-history-tag t-history-tag-hit"[^>]*><b class="t-history-tag-ico">▸<\/b>💥<\/i>/);
    assert.match(hitHtml, /<span class="t-history-dmg">-49 HP<\/span>/);
    assert.equal((hitHtml.match(/t-history-dmg/g) || []).length, 1);

    const missTagHtml = formatHistoryTextHtml('【停滞】妨害随攻击一同落空');
    assert.match(missTagHtml, /<span class="t-history-ktag t-ktag-control">【停滞】<\/span>/);
    const dotHtml = formatHistoryTextHtml('深潜者B · 中毒 -12 HP');
    assert.match(dotHtml, /<span class="t-history-ktag t-ktag-poison">中毒 <span class="t-history-dmg">-12 HP<\/span><\/span>/);
    const boonHtml = formatHistoryTextHtml('玛德琳 隐匿值突破 90，触发【再动】！');
    assert.match(boonHtml, /<span class="t-history-ktag t-ktag-boon">【再动】<\/span>/);

    const ammoHtml = formatHistoryTextHtml('弹药：【.45子弹】第1发 · 消耗1发，剩29发');
    assert.match(ammoHtml, /<span class="t-history-ammo">【\.45子弹】<\/span>/);
    assert.doesNotMatch(ammoHtml, /t-history-ktag/);

    const thornHtml = formatHistoryTextHtml('守卫 的【荆棘】反弹 18 HP → 索恩');
    assert.match(thornHtml, /<span class="t-history-dmg">18 HP<\/span>/);
    const costHtml = formatHistoryTextHtml('消耗：HP-30 · 限次-1（剩1）');
    assert.doesNotMatch(costHtml, /t-history-dmg/);
    const healHtml = formatHistoryTextHtml('玛德琳 【吸血】回复 20 HP');
    assert.doesNotMatch(healHtml, /t-history-dmg/);
    assert.doesNotMatch(formatHistoryTextHtml('<script>alert(1)</script>'), /<script>/);

    // 串联真实 groupBattleHistory + compactHistoryRounds 验证 tone 优先级不劫持细粒度图标
    const pipeLines = [
      '玛德琳 施展【测试技】 · 普通 → 索恩',
      '玛德琳 恢复 15 MP',
      '玛德琳 恢复 10 TP',
      '玛德琳 【吸血】回复 20 HP',
      '索恩 本场的【复活】机会已耗尽，重施不恢复次数',
      '索恩 没有负面状态可驱散',
      '玛德琳 隐匿-30 · 2回',
      '玛德琳 治疗 索恩 +30 HP',
      '深潜者B 燃烧-15 HP',
    ];
    const pipeEntries = [
      { at: 10, actionId: 'p1', attackId: 'c1', fact: { kind: 'cast', skillName: '测试技' } },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: {} },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: {} },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: { kind: 'leech' } },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: {} },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: {} },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: { kind: 'buff', tag: '隐匿', value: -30, turns: 2 } },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: { kind: 'heal' } },
      { at: 10, actionId: 'p1', attackId: 'c1', fact: {} },
    ];
    const pipeRows = compactHistoryRounds(groupBattleHistory(pipeLines, pipeEntries))[0].cards[0].rows;
    assert.deepEqual(pipeRows.map(r => resolveHistoryPrefix(r).icon), ['💧', '⚡', '🩸', '🚫', '🚫', '🌫️', '💚', '🔥']);
  });

  check('BR-26 正式效果名和数值同一标签，回合数留在标签外', () => {
    for (const [text, tone, label] of [
      ['埃利奥特 等4人 · 增攻 +10（3回）', 'boon', '增攻 +10'],
      ['埃利奥特 等4人 · 瞄准 +20（3回）', 'boon', '瞄准 +20'],
      ['深潜者B、食尸鬼B · 缓速 -10（2回）', 'control', '缓速 -10'],
      ['深潜者B 停滞 -20 · 2回', 'control', '停滞 -20'],
      ['食尸鬼B 自弱 -12.5 · 1回', 'control', '自弱 -12.5'],
      ['玛德琳 单避 +30 · 1回', 'boon', '单避 +30'],
      ['深潜者B 中毒 12 · 2回', 'poison', '中毒 12'],
      ['食尸鬼B 燃烧 15 · 2回', 'hazard', '燃烧 15'],
      ['索恩 再动 +1 万能行动点', 'boon', '再动 +1'],
      ['深潜者B 被施加【暴露】 · 当前 2 层', 'control', '【暴露】 · 当前 2 层'],
      ['深潜者B 【停滞】 -20 · 2回', 'control', '【停滞】 -20'],
      ['玛德琳 免伤：当前整技累计额度 32', 'boon', '免伤：当前整技累计额度 32'],
    ]) {
      const html = formatHistoryTextHtml(text);
      assert.ok(html.includes('<span class="t-history-ktag t-ktag-' + tone + '">' + label + '</span>'), html);
      assert.equal(html.replace(/<\/?span[^>]*>/g, ''), text);
      assert.doesNotMatch(html, /t-history-dmg/);
    }
    assert.equal(resolveHistoryPrefix({ text: '玛德琳 免伤：当前整技累计额度 32' }).icon, '🛡️');
    assert.equal(resolveHistoryPrefix({ text: '施法中断', fact: { kind: 'cast-prevented' } }).icon, '🚫');
  });

  return { cases };
}

export const groups = { 'BATTLE-REPORT': { run: () => runBattleReportCases() } };
