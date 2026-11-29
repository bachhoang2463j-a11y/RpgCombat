import assert from 'node:assert/strict';
import { createBattle, BASIC_ATTACK } from '../../../tactics/src/battle.mjs';
import { generateEncounter } from '../../../tactics/src/generation.mjs';
import { CHAPEL_SCENE } from '../../../tactics/src/chapel-scene.mjs';

const sceneBase = {
  sceneId: 'rescue-evacuation-cases',
  grid: { columns: 16, rows: 10, metersPerCell: 1 },
  floor: [{ col: 0, row: 0, width: 16, height: 10 }],
  objects: [],
};
const at = (col, row) => ({ col, row, facing: 0 });
function unit(id, side, opts = {}) {
  const hp = opts.hp ?? 100;
  return {
    id, name: id, side, controller: opts.controller || (side === 'enemy' ? 'ai' : 'player'),
    footprint: { width: 1, height: 1 }, skills: [], items: [], attrTags: opts.attrTags || [],
    ...(opts.isTemporaryAlly ? { isTemporaryAlly: true, ...(opts.rescueTime === undefined ? {} : { rescueTime: opts.rescueTime }) } : {}),
    ref: { hp, maxHp: opts.maxHp ?? 100, mp: 20, maxMp: 20, tp: 0, maxTp: 100,
      atk: opts.atk ?? 20, def: 0, spd: opts.spd ?? (side === 'hero' ? 200 : 100),
      evasion: 0, perception: 100, strength: 50, totalWeight: opts.totalWeight ?? 40,
      moveDistance: 6, shield: 0 },
  };
}
function makeBattle(factory, units, positions, opts = {}) {
  const b = factory({
    units, placementsById: positions, scene: opts.scene || sceneBase,
    random: opts.random || (() => 0.5),
    ...(opts.battleSettings ? { battleSettings: opts.battleSettings } : {}),
  });
  b.start();
  return b;
}
const point = (col, row) => ({ x: col + 0.5, y: row + 0.5, targetId: 'target' });

export function runRescueEvacuationCases({ createBattle: factory = createBattle, BASIC_ATTACK: basic = BASIC_ATTACK, artifact = false } = {}) {
  const make = (units, positions, opts) => makeBattle(factory, units, positions, opts);
  const cases = [];
  const check = (id, fn) => {
    try { fn(); cases.push({ id, pass: true, detail: '' }); }
    catch (err) { cases.push({ id, pass: false, detail: err.stack }); }
  };

  check('非致命默认关闭且可临场开启', () => {
    const create = (settings) => make([unit('h', 'hero'), unit('e', 'enemy')], { h: at(2, 2), e: at(4, 2) },
      settings === undefined ? {} : { battleSettings: settings });
    assert.equal(create().snapshot().nonLethalEnabled, false);
    const disabled = create({ nonLethalEnabled: false });
    disabled.setNonLethal(false);
    assert.equal(disabled.snapshot().nonLethalEnabled, false);
    disabled.setNonLethal(true);
    assert.equal(disabled.snapshot().nonLethalEnabled, true);
  });

  check('非致命攻勢留 1 HP、撤出戰軸且不觸發擊殺獎勵', () => {
    const hero = unit('h', 'hero', { atk: 200 });
    const foe = unit('target', 'enemy', { hp: 30, attrTags: ['[复活]'] });
    const b = make([hero, foe], { h: at(2, 2), target: at(4, 2) }, { battleSettings: { nonLethalEnabled: true, basicAttackTp: 0 } });
    const before = hero.ref.tp;
    const hit = b.attack(basic, point(4, 2));
    assert.equal(hit.ok, true);
    assert.equal(foe.ref.hp, 1);
    assert.equal(b.snapshot().units.find(u => u.id === 'target').status, 'subdued');
    assert.equal(b.snapshot().terminal, null);
    assert.equal(hero.ref.tp, before);
    assert.equal(b.endAction().terminal?.outcome, 'subdued');
  });

  check('复活优先，次数耗尽后才制服；制服单位不挡移动', () => {
    const hero = unit('h', 'hero', { atk: 200 });
    const target = unit('target', 'enemy', { hp: 30, spd: 1, attrTags: ['[复活]'] });
    target.ref.reviveCount = 1;
    const b = make([hero, target], { h: at(2, 2), target: at(3, 2) }, { battleSettings: { nonLethalEnabled: true } });
    assert.ok(b.attack(basic, point(3, 2)).ok);
    assert.equal(target.ref.reviveCount, 0);
    assert.equal(b.snapshot().units[1].status, 'active');
    assert.equal(b.endAction().currentId, 'h');
    assert.ok(b.attack(basic, point(3, 2)).ok);
    assert.equal(b.snapshot().units[1].status, 'subdued');
    assert.equal(b.move(3, 2).ok, true);
  });

  check('阻止自爆才制服；失败则击杀并引爆，混合战果单列', () => {
    const boom = (id, spd) => unit(id, 'enemy', { hp: 6, maxHp: 6, spd, attrTags: ['[自爆:群伤;power:1]'] });
    const hero = unit('h', 'hero', { atk: 40, hp: 400, maxHp: 400, spd: 200 });
    const stopped = boom('target', 1), killed = boom('other', 300);
    const b = make([hero, stopped, killed], { h: at(4, 4), target: at(3, 4), other: at(5, 4) }, { battleSettings: { nonLethalEnabled: true } });
    if (b.snapshot().currentId !== 'h') b.endAction();
    assert.ok(b.attack(basic, point(3, 4)).ok);
    assert.equal(b.snapshot().units[1].status, 'subdued');
    while (b.endAction().currentId !== 'h') assert.equal(b.snapshot().terminal, null);
    assert.ok(b.attack(basic, { ...point(5, 4), targetId: 'other' }).ok);
    assert.equal(b.snapshot().units[2].status, 'dead');
    assert.equal(b.snapshot().events.filter(e => e.type === 'self-destruct-contest' && e.stopped).length, 1);
    assert.equal(b.endAction().terminal?.outcome, 'defeated');
  });

  check('倒地友方救援優先於制服且復起 1 HP', () => {
    const hero = unit('h', 'hero'), down = unit('ally', 'hero', { hp: 0 }), foe = unit('e', 'enemy', { hp: 30, atk: 200 });
    const b = make([hero, down, foe], { h: at(2, 2), ally: at(3, 2), e: at(8, 2) });
    const result = b.rescue('ally');
    assert.equal(result.ok, true);
    assert.equal(down.ref.hp, 1);
    assert.equal(b.snapshot().units.find(u => u.id === 'ally').status, 'active');
  });

  check('救援可用主點或万能支付，且远处目标不合法', () => {
    const hero = unit('h', 'hero'), fallen = unit('ally', 'hero', { hp: 0 });
    const b = make([hero, fallen, unit('e', 'enemy')], { h: at(2, 2), ally: at(3, 2), e: at(12, 7) });
    b.battleState.combatState.clock.currentAction.resources.main = 0;
    assert.equal(b.previewRescue('ally').ok, false);
    b.battleState.combatState.clock.currentAction.resources.universal = 1;
    assert.equal(b.rescue('ally').ok, true);
    assert.equal(b.snapshot().resources.universal, 0);
    const far = make([unit('h', 'hero'), unit('ally', 'hero', { hp: 0 }), unit('e', 'enemy')],
      { h: at(1, 1), ally: at(6, 6), e: at(12, 7) });
    assert.equal(far.previewRescue('ally').ok, false);
    const summoned = make([unit('h', 'hero'), { ...unit('ally', 'hero', { hp: 0 }), isSummon: true }, unit('e', 'enemy')],
      { h: at(2, 2), ally: at(3, 2), e: at(12, 7) });
    assert.equal(summoned.previewRescue('ally').ok, false);
  });

  check('临时友军默认救援时限 300，指定时限到期后状态为 dead', () => {
    const friend = unit('guest', 'hero', { hp: 0, isTemporaryAlly: true });
    const b = make([unit('h', 'hero'), friend, unit('e', 'enemy')], { h: at(2, 2), guest: at(3, 2), e: at(12, 7) });
    assert.equal(b.battleState.combatState.clock.rescues.guest.deadline, 300);
    const timed = make([unit('h', 'hero'), unit('timed', 'hero', { hp: 0, isTemporaryAlly: true, rescueTime: 140 }), unit('e', 'enemy')],
      { h: at(2, 2), timed: at(3, 2), e: at(12, 7) });
    assert.equal(timed.battleState.combatState.clock.rescues.timed.deadline, 140);
    while (timed.snapshot().now < 140) timed.endAction();
    assert.equal(timed.snapshot().units.find(u => u.id === 'timed').status, 'dead');
  });

  check('倒地临时友军被背负时救援时钟仍继续', () => {
    const carrier = unit('h', 'hero', { strength: 100, totalWeight: 20 });
    const guest = unit('guest', 'hero', { hp: 0, isTemporaryAlly: true, rescueTime: 120, totalWeight: 10 });
    const b = make([carrier, guest, unit('e', 'enemy')], { h: at(2, 2), guest: at(3, 2), e: at(12, 7) });
    assert.equal(b.carry('guest').ok, true);
    while (b.snapshot().now < 120) b.endAction();
    assert.equal(b.snapshot().units.find(u => u.id === 'guest').status, 'dead');
  });

  check('撤离需当前角色在区内且点击提交，携带倒地友方一同撤出', () => {
    const evac = { col: 1, row: 1, width: 3, height: 3 };
    const carrier = unit('h', 'hero', { strength: 100, totalWeight: 20 });
    const guest = unit('guest', 'hero', { hp: 0, totalWeight: 10 });
    const b = make([carrier, guest, unit('e', 'enemy')], { h: at(2, 2), guest: at(3, 2), e: at(12, 7) },
      { scene: { ...sceneBase, evacuationZone: evac } });
    assert.equal(b.previewRetreat().ok, true);
    assert.equal(b.snapshot().terminal, null);
    assert.equal(b.carry('guest').ok, true);
    assert.equal(b.retreat().ok, true);
    const snap = b.snapshot();
    assert.equal(snap.units.find(u => u.id === 'h').status, 'evacuated');
    assert.equal(snap.units.find(u => u.id === 'guest').status, 'evacuated');
    assert.equal(snap.terminal?.type, 'retreat');
    assert.equal(snap.terminal?.outcome, 'evacuated');
  });

  check('远处角色不能代替当前角色撤离；仅全员撤离后成功', () => {
    const evac = { col: 1, row: 1, width: 3, height: 3 };
    const h = unit('h', 'hero'), other = unit('other', 'hero');
    const b = make([h, other, unit('e', 'enemy')], { h: at(2, 2), other: at(8, 6), e: at(12, 7) },
      { scene: { ...sceneBase, evacuationZone: evac } });
    assert.equal(b.previewRetreat().ok, true);
    assert.equal(b.retreat().ok, true);
    assert.equal(b.snapshot().terminal, null);
    assert.equal(b.endAction().currentId, 'other');
    assert.equal(b.previewRetreat().ok, false);
    assert.equal(b.retreat().ok, false);
    b.ctx.placementsById.other = at(2, 2);
    assert.equal(b.retreat().ok, true);
    assert.equal(b.snapshot().terminal?.outcome, 'evacuated');
  });

  if (!artifact) check('生成遭遇提供撤离区；固定礼拜堂撤离区在最北端且可站立', () => {
    const generated = generateEncounter({ theme: 'chapel', seed: 17, units: [unit('h', 'hero'), unit('e', 'enemy')] });
    const zone = generated.scene.evacuationZone;
    assert.ok(zone && zone.width > 0 && zone.height > 0);
    assert.equal(zone.row, Math.min(...generated.scene.floor.map(r => r.row)));
    for (const pos of Object.values(generated.placementsById)) assert.ok(pos.col < zone.col || pos.col >= zone.col + zone.width || pos.row < zone.row || pos.row >= zone.row + zone.height);
    const standable = (x, y) => generated.scene.floor.some(r => x >= r.col && y >= r.row && x < r.col + r.width && y < r.row + r.height)
      && !generated.scene.objects.some(o => o.kind === 'wall' && x >= o.bounds.col && y >= o.bounds.row
        && x < o.bounds.col + o.bounds.width && y < o.bounds.row + o.bounds.height);
    for (let row = zone.row; row < zone.row + zone.height; row++) for (let col = zone.col; col < zone.col + zone.width; col++) {
      assert.equal(standable(col, row), true);
    }
    const fixed = CHAPEL_SCENE.evacuationZone;
    assert.ok(fixed && fixed.row === Math.min(...CHAPEL_SCENE.floor.map(r => r.row)));
    for (let row = fixed.row; row < fixed.row + fixed.height; row++) for (let col = fixed.col; col < fixed.col + fixed.width; col++) {
      const inFloor = CHAPEL_SCENE.floor.some(r => col >= r.col && row >= r.row && col < r.col + r.width && row < r.row + r.height);
      assert.equal(inFloor, true);
    }
  });

  return { cases };
}

export const groups = { 'RESCUE-EVACUATION': { run: () => runRescueEvacuationCases() } };
