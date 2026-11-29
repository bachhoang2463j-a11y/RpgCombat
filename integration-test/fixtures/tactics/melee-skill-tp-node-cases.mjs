import assert from 'node:assert/strict';
import { createBattle, BASIC_ATTACK } from '../../../tactics/src/battle.mjs';
import { parseSkill } from '../../../tactics/src/parser.mjs';
import { unitCenter } from '../../../tactics/src/geometry.mjs';

const scene = { sceneId: 'melee-skill-tp-node-cases', grid: { columns: 24, rows: 12, metersPerCell: 1 }, ground: {}, objects: [] };
const at = (col, row) => ({ col, row, facing: 0 });
function unit(id, side, opts = {}) {
  const hp = opts.hp ?? 100;
  return { id, name: id, side, controller: 'player', classType: opts.classType, footprint: opts.footprint || { width: 1, height: 1 },
    skills: opts.skills || [], items: [], attrTags: [], ref: { hp, maxHp: opts.maxHp ?? hp, mp: 20, maxMp: 20,
      tp: opts.tp ?? 0, maxTp: opts.maxTp ?? 100, atk: opts.atk ?? 10, def: 0,
      spd: opts.spd ?? 100, evasion: opts.evasion ?? 0, perception: 100, moveDistance: 6, shield: opts.shield ?? 0 } };
}
function make(units, placements, objects = [], random = () => 0.5) {
  const b = createBattle({ units, placementsById: structuredClone(placements), scene: { ...scene, objects }, random });
  b.start(); return b;
}
const aim = (b, id) => ({ ...unitCenter(b.ctx.placementsById[id], b.ctx.footprintsById[id]), targetId: id });
function drive(gen, choose = () => null) {
  let step = gen.next();
  while (!step.done) step = gen.next(choose(step.value));
  return step.value;
}
function casesFor(run) {
  return { run() {
    const cases = [];
    const check = (id, fn) => {
      try { fn(); cases.push({ id, pass: true, detail: '' }); }
      catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
    };
    run(check);
    return { cases };
  } };
}
const hitSkill = (name = '近战单体', range = 2) => parseSkill(`【${name}】[伤害;power:10][近战][范围:单体;射程:${range}]`);

export function runGroup(group) {
  if (group !== 'MELEE-SKILL-TP') throw new Error(`未知测试组: ${group}`);
  return groups[group].run();
}

export const groups = {
  'MELEE-SKILL-TP': casesFor(check => {
    for (const width of [1, 2]) check(`1 米斜贴 ${width}×${width} 可出手且不位移`, () => {
      const h = unit('h', 'hero', { spd: 200 });
      const e = unit('e', 'enemy', { spd: 1, footprint: { width, height: width } });
      const b = make([h, e], { h: at(2, 3), e: at(3, 4) });
      const skill = parseSkill('【贴脸】[伤害;power:10][必中][近战]');
      const q = b.previewAttack(skill, aim(b, 'e'));
      assert.equal(q.range, 1);
      assert.equal(q.meleeLunge, undefined);
      assert.equal(b.attack(skill, aim(b, 'e')).hits[0]?.hit, true);
      assert.equal(b.ctx.placementsById.h.col, 2);
      assert.equal(b.ctx.placementsById.h.row, 3);
    });

    check('实墙阻挡单体近战，普攻在原有两米内不位移', () => {
      const wall = { id: 'wall', kind: 'wall', bounds: { col: 3, row: 3, width: 1, height: 1 } };
      const duel = objects => make([unit('h', 'hero', { spd: 200 }), unit('e', 'enemy', { spd: 1 })],
        { h: at(2, 3), e: at(4, 3) }, objects);
      const blocked = duel([wall]);
      assert.equal(blocked.previewAttack(hitSkill(), aim(blocked, 'e')).ok, false);
      assert.equal(blocked.ctx.placementsById.h.col, 2);
      const b = duel([]);
      const r = b.attack(BASIC_ATTACK, aim(b, 'e'));
      assert.equal(r.hits[0]?.hit, true);
      assert.equal(b.ctx.placementsById.h.col, 2);
      assert.equal(r.events.some(ev => ev.meleeLunge), false);
    });

    check('近战直线无标签也按长度冲撞', () => {
      const b = make([unit('h', 'hero', { spd: 200 }), unit('e', 'enemy', { spd: 1 })], { h: at(2, 4), e: at(5, 4) });
      const skill = parseSkill('【冲撞】[伤害;power:10][必中][近战][范围:直线;长度:4;宽度:1]');
      const q = b.previewAttack(skill, aim(b, 'e'));
      const r = b.attack(skill, aim(b, 'e'));
      assert.equal(q.chargePath.distance, 4);
      assert.equal(r.hits[0]?.targetId, 'e');
      assert.equal(b.ctx.placementsById.h.col, 6);
    });

    check('转火第二段从首段落点再突进，双段都不扣移动', () => {
      const b = make([unit('h', 'hero', { spd: 200 }), unit('a', 'enemy', { spd: 1 }), unit('b', 'enemy', { spd: 1 })],
        { h: at(2, 3), a: at(5, 3), b: at(4, 6) });
      const skill = parseSkill('【连打】[伤害;power:10][伤害;power:10][必中][转火][近战][范围:单体;射程:3]');
      const move = b.snapshot().resources.moveRemaining;
      assert.equal(b.previewAttack(skill, aim(b, 'b')).ok, false);
      const gen = b.beginAttack(skill, aim(b, 'a'), { suppressReactions: true });
      assert.equal(gen.next().value.type, 'retarget-request');
      assert.equal(b.previewRetarget(skill, aim(b, 'b')).ok, true);
      const { value: r, done } = gen.next(aim(b, 'b'));
      assert.equal(done, true);
      assert.deepEqual(r.hits.map(h => h.targetId), ['a', 'b']);
      const lunges = r.events.filter(ev => ev.meleeLunge);
      assert.deepEqual(lunges.map(ev => ev.shotIndex), [1, 2]);
      assert.deepEqual(lunges[1].from, lunges[0].to);
      assert.equal(b.snapshot().resources.moveRemaining, move);
    });

    for (const [atk, options, loss, tp] of [
      [20, { shield: 30 }, 0, 5], [9, {}, 9, 5], [10, {}, 10, 10], [49, {}, 49, 10],
      [50, {}, 50, 20], [90, { hp: 5, maxHp: 100 }, 5, 5], [50, { tp: 98 }, 50, 100],
    ]) check(`敌方普攻实际扣 ${loss} HP，受击后 TP=${tp}`, () => {
      const h = unit('h', 'hero', { spd: 1, ...options });
      const b = make([h, unit('e', 'enemy', { spd: 200, atk })], { h: at(4, 3), e: at(3, 3) });
      const r = b.attack(BASIC_ATTACK, aim(b, 'h'));
      assert.equal(r.hits[0]?.hpDmg, loss);
      assert.equal(h.ref.tp, tp);
    });

    for (const classType of ['防守者', '施法者']) for (const active of [false, true]) {
      check(`${classType}${active ? '反应' : '普通'}闪避只奖励一次 TP`, () => {
        const reaction = parseSkill('【反应闪避】[单避;power:900][反应:近战][范围:自身]');
        const h = unit('h', 'hero', { spd: 1, classType, evasion: active ? 0 : 200, skills: active ? [reaction] : [] });
        const b = make([h, unit('e', 'enemy', { spd: 200 })], { h: at(4, 3), e: at(3, 3) });
        const r = drive(b.beginAttack(BASIC_ATTACK, aim(b, 'h')), req => req.type === 'reaction' ? req.candidates[0] : null);
        assert.equal(r.hits[0]?.segments[0].outcome, 'dodge');
        assert.equal(Boolean(r.hits[0]?.segments[0].reaction), active);
        assert.equal(h.ref.hp, 100);
        assert.equal(h.ref.tp, classType === '防守者' ? 10 : 5);
      });
    }
  }),
};

export default { groups, runGroup };
