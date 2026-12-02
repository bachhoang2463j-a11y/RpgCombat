import assert from 'node:assert/strict';
import { createBattle } from '../../../tactics/src/battle.mjs';

const scene = { sceneId: 'summon-resume', grid: { columns: 20, rows: 12, metersPerCell: 1 }, ground: {}, objects: [] };
const summonSkill = { name: '召唤行军兽', type: '[无]', summonTarget: '行军兽', range: { type: '召唤', castRange: 8 }, actionCost: { main: 1, aux: 0 } };
const template = { name: '行军兽', hp: 120, maxHp: 120, mp: 30, maxMp: 30, spd: 80, atk: 20, def: 3, perception: 50,
  moveDistance: 4, perception: 5, footprint: { width: 1, height: 1 }, skills: [], items: [] };
const provider = () => structuredClone(template);
function makeUnits() {
  const mk = (id, side, spd, skills = []) => ({ id, name: id, side, controller: side === 'hero' ? 'player' : 'ai', skills,
    footprint: { width: 1, height: 1 }, ref: { hp: 100, maxHp: 100, mp: 20, maxMp: 20, tp: 0, maxTp: 100,
      atk: 10, def: 0, spd, evasion: 100, moveDistance: 4, perception: 5 } });
  return [mk('hero', 'hero', 200, [summonSkill]), mk('enemy', 'enemy', 60)];
}
function battle(state = undefined) {
  const units = makeUnits();
  const placementsById = { hero: { col: 2, row: 2, facing: 0 }, enemy: { col: 15, row: 8, facing: 180 } };
  return createBattle({ units, placementsById, scene, battleState: state, summonProvider: provider, random: () => 0.5 });
}
function cast(b) { return b.attack(summonSkill, { x: 3.5, y: 2.5 }); }

export const groups = {
  'SUMMON-RESUME': {
    run: async () => {
      const cases = [];
      const check = (name, fn) => {
        try { fn(); cases.push({ id: name, pass: true, detail: '' }); }
        catch (error) { cases.push({ id: name, pass: false, detail: error.message }); }
      };
      check('同 battleState JSON 往返恢复召唤身份、冻结定义、站位与clock注册', () => {
        const first = battle(); first.start();
        assert.equal(cast(first).ok, true);
        const original = first.ctx.units.find(u => u.isSummon);
        const id = original.id;
        const state = JSON.parse(JSON.stringify(first.battleState));
        const placements = JSON.parse(JSON.stringify(first.ctx.placementsById));
        const secondUnits = makeUnits();
        const resumed = createBattle({ units: secondUnits, placementsById: { hero: placements.hero, enemy: placements.enemy }, scene, battleState: state,
          summonProvider: () => { throw new Error('续载不应重新查询模板'); }, random: () => 0.5 });
        resumed.start();
        const restored = resumed.ctx.units.find(u => u.id === id);
        assert.ok(restored?.isSummon);
        assert.equal(restored.summonOwnerId, 'hero');
        assert.equal(restored.ref.hp, template.hp);
        assert.equal(restored.ref.mp, template.mp);
        assert.deepEqual(resumed.ctx.placementsById[id], placements[id]);
        assert.ok(state.combatState.clock.units[id]);
        assert.equal(state.combatState.clock.order.includes(id), true);
        assert.equal(state.combatState.summonInstances[0].id, id);
        assert.equal('hp' in state.combatState.summonInstances[0], false);
        assert.equal('mp' in state.combatState.summonInstances[0], false);
        assert.equal('tp' in state.combatState.summonInstances[0], false);
        assert.equal('items' in state.combatState.summonInstances[0], false);
      });
      check('重试移除本轮新增召唤，下一次生成ID不冲突', () => {
        const b = battle(); b.start();
        assert.equal(cast(b).ok, true);
        const previousId = b.ctx.units.find(u => u.isSummon).id;
        b.reset();
        assert.equal(b.ctx.units.some(u => u.isSummon), false);
        assert.equal(b.battleState.combatState.summonInstances.length, 0);
        assert.equal(cast(b).ok, true);
        const ids = b.ctx.units.filter(u => u.isSummon).map(u => u.id);
        assert.equal(new Set(ids).size, ids.length);
        assert.notEqual(ids.at(-1), previousId);
      });
      check('既有召唤实例成为重试开场阵容且重建不产生重复ID', () => {
        const first = battle(); first.start(); assert.equal(cast(first).ok, true);
        const state = JSON.parse(JSON.stringify(first.battleState));
        const positions = JSON.parse(JSON.stringify(first.ctx.placementsById));
        const second = createBattle({ units: makeUnits(), placementsById: positions, scene, battleState: state, summonProvider: provider, random: () => 0.5 });
        second.start();
        const savedId = second.ctx.units.find(u => u.isSummon).id;
        assert.equal(second.battleState.combatState.summonInstances.length, 1);
        second.reset();
        assert.equal(second.ctx.units.filter(u => u.isSummon).length, 1);
        assert.equal(second.ctx.units.find(u => u.isSummon).id, savedId);
        assert.equal(second.battleState.combatState.summonInstances.length, 1);
      });
      return { cases };
    },
  },
};
