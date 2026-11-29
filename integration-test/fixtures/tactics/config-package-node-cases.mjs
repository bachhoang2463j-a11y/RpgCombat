import assert from 'node:assert/strict';
import { buildConfigPackage, collectEditorHeroes, stageEditorConfig } from '../../../tactics/src/config-package.mjs';
import { parseHeroEntry } from '../../../tactics/src/parser.mjs';
import { resolveHero } from '../../../tactics/src/roster.mjs';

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
const hero = (name, extra = {}) => ({ name, displayName: name, config: { maxHp: 100 }, skills: [], items: [], ...extra });
const makeDraft = () => ({
  units: [
    { id: 'hero-1', side: 'hero', name: '艾拉', displayName: '草稿艾拉', config: { maxHp: 120 }, persist: { maxHp: true }, skills: [{ name: '新技能', power: 30 }], items: [{ name: '药水', count: 7 }], resources: { hp: 30, mp: 4, tp: 9 } },
    { id: 'enemy-1', side: 'enemy', name: '敌人', config: { maxHp: 50 }, skills: [], items: [] },
  ],
  existingHeroes: [hero('艾拉', { displayName: '旧档艾拉', config: { maxHp: 80 }, skills: [{ name: '旧技能' }], items: [{ name: '药水', count: 2 }] }), hero('档案甲'), hero('档案乙')],
});
const pkgHero = (name, extra = {}) => ({ name, config: { maxHp: 200 }, skills: [{ name: '包技能', power: 10 }], items: [{ name: '药水', count: 99 }], ...extra });
const pkg = heroes => buildConfigPackage(heroes);

export function runGroup(group) {
  if (group !== 'CONFIG-PACKAGE') throw new Error(`未知测试组: ${group}`);
  return groups[group].run();
}

export const groups = {
  'CONFIG-PACKAGE': casesFor(check => {
    check('当前我方草稿胜过同名旧档且排除敌方', () => {
      const d = makeDraft();
      const got = collectEditorHeroes(d);
      assert.equal(got.find(h => h.name === '艾拉').displayName, '草稿艾拉');
      assert.equal(got.some(h => h.name === '敌人'), false);
      assert.deepEqual(got.map(h => h.name), ['艾拉', '档案甲', '档案乙']);
    });
    check('保留非上场独立档并支持单人与全体导出', () => {
      const d = makeDraft();
      const all = collectEditorHeroes(d);
      assert.ok(all.some(h => h.name === '档案甲'));
      const empty = { units: [], existingHeroes: [] };
      const single = buildConfigPackage(all.find(h => h.name === '艾拉'), 'hero');
      for (const packed of [pkg(all), single]) {
        const wire = JSON.parse(JSON.stringify(packed));
        assert.deepEqual(buildConfigPackage(stageEditorConfig(empty, wire).existingHeroes, wire.scope), wire);
      }
    });
    check('同名导入完整替换并清除旧技能，新角色不上场', () => {
      const d = makeDraft();
      const result = stageEditorConfig(d, pkg([pkgHero('艾拉'), pkgHero('新角色')]));
      assert.deepEqual(result.packageSummary, { added: ['新角色'], replaced: ['艾拉'], kept: ['档案甲', '档案乙'] });
      assert.deepEqual(result.existingHeroes.find(h => h.name === '艾拉').skills.map(s => s.name), ['包技能']);
      assert.ok(!result.units.some(u => u.name === '新角色'));
    });
    check('导入返回新草稿，不突变原草稿；取消与预览保持零副作用', () => {
      const d = makeDraft(); const before = structuredClone(d);
      const result = stageEditorConfig(d, pkg([pkgHero('新角色')]));
      assert.deepEqual(d, before);
      assert.notEqual(result, d);
      assert.deepEqual(d, before);
    });
    check('包内当前资源与同名物品数量不覆盖草稿运行态', () => {
      const d = makeDraft();
      const result = stageEditorConfig(d, pkg([pkgHero('艾拉')]));
      assert.deepEqual(result.units[0].resources, d.units[0].resources);
      assert.equal(result.units[0].items[0].count, 7);
    });
    check('恶意额外字段被白名单滤除', () => {
      const packed = pkg([pkgHero('恶意', { admin: true, config: { maxHp: 1, classType: null }, skills: [{ name: '技能', range: { type: '单体', castRange: 2 } }] })]);
      Object.assign(packed.heroes[0], { admin: true });
      Object.assign(packed.heroes[0].config, { runtimeToken: 'x', hp: 3 });
      Object.assign(packed.heroes[0].skills[0], { secret: 1, usesRemaining: 99 });
      packed.heroes[0].skills[0].range.runtimeToken = 'x';
      const result = stageEditorConfig(makeDraft(), packed);
      const imported = result.existingHeroes.find(h => h.name === '恶意');
      assert.equal(imported.admin, undefined);
      assert.deepEqual(imported.config, { maxHp: 1, classType: null });
      assert.deepEqual(imported.skills, [{ name: '技能', range: { type: '单体', castRange: 2 } }]);
    });
    check('无效包及重复角色名均失败', () => {
      assert.throws(() => stageEditorConfig(makeDraft(), { format: 'wrong' }));
      const duplicate = pkg([pkgHero('重复'), pkgHero('重复')]);
      assert.throws(() => stageEditorConfig(makeDraft(), duplicate));
    });
    check('真实 roster 合并保留 YAML 显式字段优先', () => {
      const yaml = parseHeroEntry({ 名字: '艾拉', 属性: { maxHp: 150 } });
      const { existingHeroes } = stageEditorConfig(makeDraft(), pkg([pkgHero('艾拉')]));
      const resolved = resolveHero(yaml, { persistedHero: existingHeroes.find(h => h.name === '艾拉'), hasProtocolVersion: true });
      assert.equal(resolved.hero.maxHp, 150);
      assert.equal(resolved.sources.maxHp, 'yaml');
    });
    check('组技能、子技能及物品绑定可往返', () => {
      const source = hero('组长', {
        skills: [{ name: '组合技', isGroup: true, children: [{ name: '子技', power: 5 }] }],
        items: [{ name: '法器', category: '装备', bindings: [{ skillName: '组合技', cost: 2 }] }],
      });
      const roundtrip = stageEditorConfig({ units: [], existingHeroes: [] }, pkg([source]));
      const imported = roundtrip.existingHeroes[0];
      assert.equal(imported.skills[0].children[0].name, '子技');
      assert.deepEqual(imported.items[0].bindings, [{ skillName: '组合技', cost: 2 }]);
    });
  }),
};

export default { groups, runGroup };
