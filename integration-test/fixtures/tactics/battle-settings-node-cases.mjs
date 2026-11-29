import assert from 'node:assert/strict';
import { normalizeBattleSettings as normalize } from '../../../tactics/src/battle-settings.mjs';
import { createBattle as Battle, BASIC_ATTACK as basic } from '../../../tactics/src/battle.mjs';
import { applyOpeningMutations as mutate } from '../../../tactics/src/variant-rules.mjs';

const scene = { sceneId: 'battle-settings-cases', grid: { columns: 18, rows: 8, metersPerCell: 1 }, floor: [{ col: 0, row: 0, width: 18, height: 8 }], objects: [] };
const at = (col, row = 3) => ({ col, row, facing: 0 });
function unit(id, side, opts = {}) {
  const maxMp = opts.maxMp ?? 100;
  return { id, name: id, side, controller: opts.controller || (side === 'enemy' ? 'ai' : 'player'),
    footprint: { width: 1, height: 1 }, attrTags: opts.attrTags || [], skills: opts.skills || [], items: [],
    ref: { hp: 1000, maxHp: 1000, mp: opts.mp ?? maxMp, maxMp, tp: opts.tp ?? 0, maxTp: opts.maxTp ?? 100,
      atk: 20, def: 0, spd: opts.spd ?? (side === 'hero' ? 200 : 100), evasion: 0,
      perception: 100, strength: 50, totalWeight: 40, moveDistance: 6 } };
}
export function runBattleSettingsCases({ normalizeBattleSettings = normalize, createBattle = Battle, BASIC_ATTACK = basic, applyOpeningMutations = mutate } = {}) {
    const make = (units, battleSettings) => {
      const placementsById = Object.fromEntries(units.map((u, i) => [u.id, at(2 + i * 2)]));
      const b = createBattle({ units, placementsById, scene, random: () => 0.5, battleSettings });
      b.start(); return b;
    };
    const cases = [];
    const check = (id, fn) => {
      try { fn(); cases.push({ id, pass: true }); }
      catch (err) { cases.push({ id, pass: false, detail: err.stack }); }
    };
    const aim = (b, id) => {
      const { col, row } = b.ctx.placementsById[id];
      return { x: col + 0.5, y: row + 0.5, targetId: id };
    };
    check('默认值与非布尔值回退', () => {
      assert.deepEqual({ ...normalizeBattleSettings() }, { mpRecoverPct: 20, tpRecoverPct: 25, basicAttackTp: 20,
        kanpoFilterEnabled: true, kanpoFilterThreshold: 100, mutationEnabled: false, mutationPercent: 1, nonLethalEnabled: false });
      assert.equal(normalizeBattleSettings({ kanpoFilterEnabled: 0, mutationEnabled: 'true' }).kanpoFilterEnabled, true);
      assert.equal(normalizeBattleSettings({ kanpoFilterEnabled: 0, mutationEnabled: 'true' }).mutationEnabled, false);
    });

    check('零值保留且数字按上下界夹取', () => {
      const settings = normalizeBattleSettings({ mpRecoverPct: -1, tpRecoverPct: 101, basicAttackTp: 0,
        kanpoFilterThreshold: 10001, mutationPercent: -5 });
      assert.deepEqual({ ...settings }, { mpRecoverPct: 0, tpRecoverPct: 100, basicAttackTp: 0,
        kanpoFilterEnabled: true, kanpoFilterThreshold: 10000, mutationEnabled: false, mutationPercent: 0, nonLethalEnabled: false });
    });

    check('防御采用配置值并分别封顶', () => {
      for (const [before, expected] of [[10, [60, 40]], [90, [100, 100]]]) {
        const h = unit('h', 'hero', { mp: before, tp: before });
        const b = make([h, unit('e', 'enemy')], { mpRecoverPct: 50, tpRecoverPct: 30 });
        assert.equal(b.defend().ok, true);
        assert.deepEqual([h.ref.mp, h.ref.tp], expected);
      }
    });
    check('真实普攻按配置回 TP，零值保留且按上限截断', () => {
      for (const [before, gain, after] of [[10, 35, 45], [90, 35, 100], [10, 0, 10]]) {
        const h = unit('h', 'hero', { tp: before });
        const b = make([h, unit('e', 'enemy')], { basicAttackTp: gain });
        assert.equal(b.attack(BASIC_ATTACK, aim(b, 'e')).ok, true);
        assert.equal(h.ref.tp, after);
      }
    });
    check('看破检查三槽威力：等号不弹，高于阈值或关过滤可成功中断', () => {
      for (const [power3, battleSettings, allowed] of [[100, undefined, false], [101, undefined, true], [100, { kanpoFilterEnabled: false }, true]]) {
        const kanpo = { name: '看破', type: '[无]', kanpoTarget: 'all', range: { type: '自身' } };
        const h = unit('h', 'hero', { skills: [kanpo] });
        const b = make([unit('e', 'enemy', { spd: 300 }), h], battleSettings);
        b.state.combatState.exposure = { e: { stacks: 1, remaining: 3 } };
        const incoming = { name: '阈值测试', type: '[伤害]', power: 10, type2: '[单体]', power2: 20, type3: '[单体]', power3,
          range: { type: '单体', castRange: 10 }, damageType: '近战' };
        const seen = [];
        const gen = b.beginAttack(incoming, aim(b, 'h'));
        let step = gen.next();
        while (!step.done) {
          seen.push(step.value.type);
          step = gen.next(step.value.type === 'kanpo' ? step.value.candidates[0] : null);
        }
        assert.equal(step.value.ok, true);
        assert.equal(seen.includes('kanpo'), allowed);
        assert.equal(!!step.value.canceled, allowed);
      }
    });
    check('变异 0%／关闭不掷骰，已开场的空记录在续接时也不掷骰', () => {
      for (const settings of [{ mutationEnabled: true, mutationPercent: 0 }, { mutationEnabled: false, mutationPercent: 100 }]) {
        const state = {}, e = unit('e', 'enemy');
        const noRoll = () => assert.fail('不应掷骰');
        applyOpeningMutations([e], state, settings, noRoll);
        applyOpeningMutations([e], state, { mutationEnabled: true, mutationPercent: 100 }, noRoll);
        assert.equal(JSON.stringify(state.mutations), '{}');
        assert.equal(e.attrTags.length, 0);
      }
    });
    check('变异 100% 仅应用于开场敌人，已有标签及自爆不重复且不改输入标签数组', () => {
      const tags = ['[流体]', '[自爆:群毒;power:50]'];
      const e = unit('e', 'enemy', { attrTags: tags }), h = unit('h', 'hero');
      const s = { ...unit('s', 'enemy'), isSummon: true };
      const ref = e.ref;
      applyOpeningMutations([e, h, s], {}, { mutationEnabled: true, mutationPercent: 100 }, () => 0.5);
      assert.deepEqual(tags, ['[流体]', '[自爆:群毒;power:50]']);
      assert.equal(ref.reviveCount, undefined);
      assert.equal(e.attrTags.length, 15);
      assert.equal(e.attrTags.filter(t => t.startsWith('[自爆:')).join(), '[自爆:群毒;power:50]');
      assert.ok(!e.attrTags.includes('[智慧]') && !e.isWise && !e.ref.isWise);
      assert.equal(e.ref.reviveCount, 1);
      assert.equal(h.attrTags.length + s.attrTags.length, 0);
    });
    check('变异不改原生智慧，也不重写旧战局已抽到的智慧', () => {
      const settings = { mutationEnabled: true, mutationPercent: 100 };
      const native = { ...unit('native', 'enemy', { attrTags: ['[智慧]'] }), isWise: true };
      native.ref.isWise = true;
      const state = {};
      applyOpeningMutations([native], state, settings, () => 0);
      assert.equal(native.attrTags.filter(t => t === '[智慧]').length, 1);
      assert.equal(native.ref.isWise, true);
      assert.ok(!state.mutations.native.includes('[智慧]'));
      const existing = unit('existing', 'enemy');
      applyOpeningMutations([existing], { mutations: { existing: ['[智慧]'] } }, settings, () => assert.fail('续接不应重掷'));
      assert.equal(existing.ref.isWise, true);
    });
    check('逐标签判定，续接复用，重置使用新记录重新抽取', () => {
      const settings = { mutationEnabled: true, mutationPercent: 20 }, state = {};
      const e = unit('e', 'enemy');
      let i = 0;
      applyOpeningMutations([e], state, settings, () => [0, 0, 0.2, ...Array(11).fill(0.9), 0.9, 0][i++]);
      assert.equal(e.attrTags.join(), '[复活],[流体],[自爆:群火]');
      const reopening = unit('e', 'enemy');
      applyOpeningMutations([reopening], state, settings, () => assert.fail('续接不应重掷'));
      assert.equal(reopening.attrTags.join(), e.attrTags.join());
      const reset = unit('e', 'enemy');
      applyOpeningMutations([reset], {}, settings, () => 0.9);
      assert.equal(reset.attrTags.length, 0);
    });
    return cases;
}

export const groups = { 'BATTLE-SETTINGS': { run: () => ({ cases: runBattleSettingsCases() }) } };
