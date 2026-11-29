import assert from 'node:assert/strict';
import { createBattle } from '../../../tactics/src/battle.mjs';
import { labelDialogueUnits } from '../../../tactics/src/dialogue.mjs';
import { collectBattleNarration } from '../../../tactics/src/battle-narration.mjs';
import { createDialogueSettings, DIALOGUE_SETTINGS_KEY } from '../../../tactics/src/dialogue-settings.mjs';

const scene = { sceneId: 'battle-narration', grid: { columns: 12, rows: 10, metersPerCell: 1 }, ground: {}, objects: [], encounter: true };
const point = (col, row = 3) => ({ col, row, facing: 0 });
const strike = { name: '带事实的三发', type: '[伤害]', power: 10, type2: '[伤害]', power2: 10, type3: '[伤害]', power3: 10,
  isHighTier: true, guaranteedHit: true, range: { type: '单体', castRange: 9 } };
function unit(id, side, opts = {}) {
  return { id, side, name: opts.name || id, isWise: !!opts.isWise, skills: opts.skills || [], items: [],
    controller: side === 'hero' ? 'player' : 'ai', footprint: { width: 1, height: 1 }, ref: {
      hp: opts.hp ?? 100, maxHp: 100, mp: 50, maxMp: 50, tp: 0, maxTp: 100, atk: 0, def: 0, evasion: 0,
      spd: opts.spd || 100, perception: 100, moveDistance: 6, ...opts.ref,
    } };
}
function make(Battle, units, placementsById) {
  const b = Battle({ scene, units, placementsById, random: () => 0 });
  b.start(); return b;
}
const aim = (id, col, row = 3) => ({ x: col + 0.5, y: row + 0.5, targetId: id });
const safeObject = value => JSON.parse(JSON.stringify(value));
function read(b, narration, options = {}) {
  const s = b.snapshot();
  const units = labelDialogueUnits(s.units.map(u => ({ ...u, maxHp: 100, isWise: b.ctx.units.find(t => t.id === u.id).isWise })));
  return narration({ units, playerId: 'p', events: s.events, reports: b.dialogueFacts(0), allyAutoSpeak: true, enemyAutoSpeak: true, ...options });
}

export async function runBattleNarrationCases({ Battle = createBattle, narration = collectBattleNarration, Settings = createDialogueSettings } = {}) {
  const cases = [];
  async function check(id, fn) {
    try { await fn(); cases.push({ id, pass: true }); }
    catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
  }
  await check('N-01 高阶多段输出定性事实和发言人，不返回写作任务', () => {
    const b = make(Battle, [unit('a', 'hero', { spd: 120 }), unit('e', 'enemy', { isWise: true, name: '同名' }),
      unit('f', 'enemy', { name: '同名' })], { a: point(2), e: point(6), f: point(8) });
    const hit = b.attack(strike, aim('e', 6));
    assert.ok(hit.ok);
    assert.equal(hit.hits[0].segments.length, 3);
    const r = read(b, narration);
    assert.equal(r.kind, 'auto');
    assert.deepEqual([...r.speakerIds].sort(), ['a', 'e']);
    assert.ok(r.facts.length > 0);
    assert.equal(r.tasks, undefined);
    assert.equal(read(b, narration, { allyAutoSpeak: false, enemyAutoSpeak: false }), null);
  });
  await check('N-02 事实保持结构化 {fact,order,attackId}，不带 text，快照定性', () => {
    const b = make(Battle, [unit('a', 'hero', { spd: 120 }), unit('e', 'enemy', { isWise: true })], { a: point(2), e: point(6) });
    assert.ok(b.attack(strike, aim('e', 6)).ok);
    const reports = b.dialogueFacts(0);
    assert.ok(reports.length > 0);
    for (const row of reports) {
      assert.ok(!Object.hasOwn(row, 'text'));
      assert.match(row.actionId, /:action:/);
      assert.equal(typeof row.fact, 'object');
      assert.equal(typeof row.order, 'number');
      assert.ok(Object.hasOwn(row, 'attackId'));
    }
    const labeled = labelDialogueUnits([{ id: 'u', name: '单名', openingPosition: { col: 3, row: 5 }, hp: 10 }], 'legacy');
    assert.deepEqual(labeled[0].openingPosition, { col: 3, row: 5 });
    assert.equal(labeled[0].label, '单名');
  });
  await check('N-03 倒下者和队友身份分离，原文可供后续摘要，重置隔离', () => {
    const b = make(Battle, [unit('e', 'enemy', { spd: 200 }), unit('p', 'hero', { hp: 1, name: '同名' }),
      unit('a', 'hero', { name: '同名' })], { e: point(2), p: point(6), a: point(7, 4) });
    assert.ok(b.attack(strike, aim('p', 6)).ok);
    const r = read(b, narration);
    assert.deepEqual([...r.speakerIds].sort(), ['a', 'p']);
    assert.match(r.facts.join('\n'), /同名 倒下/);
    const run = b.getRunId();
    assert.equal(b.appendBattleDialogue(run, [{ id: 'p', raw: '同名：「我还能听见。」' }]), true);
    assert.match(b.getBattleDigest(), /\[对话\] (?:左翼的)?同名：「我还能听见。」/);
    b.reset();
    assert.equal(b.appendBattleDialogue(run, ['旧局内容']), false);
    assert.doesNotMatch(b.getBattleDigest(), /旧局内容|我还能听见/);
  });
  await check('N-04 实际治疗事实按目标实例且不重复旧友方行动话题', () => {
    const heal = { name: '回疗', type: '[回复]', power: 20, range: { type: '自身' } };
    const b = make(Battle, [unit('a', 'hero', { spd: 120, hp: 95, skills: [heal] }), unit('e', 'enemy')], { a: point(2), e: point(6) });
    assert.ok(b.attack(heal).ok);
    const r = read(b, narration);
    assert.deepEqual([...r.speakerIds], ['a']);
    assert.match(r.facts.join('\n'), /a 治疗 a/);
    assert.equal(r.tasks, undefined);
  });
  await check('N-05 智慧敌方自然行动生成定性事实且无写作任务', () => {
    const b = make(Battle, [unit('e', 'enemy', { isWise: true, spd: 200 }), unit('p', 'hero')], { e: point(2), p: point(6) });
    const r = read(b, narration);
    assert.deepEqual([...r.speakerIds], ['e']);
    assert.equal(r.tasks, undefined);
    assert.ok(r.facts.length > 0);
  });
  await check('N-06 character 存储优先，保留回合制键，只替换战棋配置', async () => {
    const localStorage = { getItem: () => JSON.stringify({ activePreset: 0, presets: [{ model: 'local' }] }), setItem() { throw new Error('不应写入'); } };
    const vars = { rpg_combat_llm_settings: { unrelated: true }, [DIALOGUE_SETTINGS_KEY]: { activePreset: 2, presets: [{}, {}, { model: 'character' }] } };
    const opts = [];
    const host = { localStorage, getVariables(option) { opts.push(option.type); return safeObject(vars); },
      insertOrAssignVariables(patch, option) { opts.push(option.type); assert.deepEqual(Object.keys(patch), [DIALOGUE_SETTINGS_KEY]); Object.assign(vars, safeObject(patch)); } };
    const settings = Settings({ host });
    await settings.load();
    assert.equal(settings.config().model, 'character');
    await settings.toggle('enemy');
    assert.equal(vars[DIALOGUE_SETTINGS_KEY].enemyAutoSpeak, true);
    assert.equal(vars[DIALOGUE_SETTINGS_KEY].presets.length, 5);
    assert.deepEqual(vars.rpg_combat_llm_settings, { unrelated: true });
    assert.ok(opts.every(type => type === 'character'));
  });
  await check('N-07 独立页面 localStorage 重载保留旁白和预设模型', async () => {
    const stored = new Map([[DIALOGUE_SETTINGS_KEY, JSON.stringify({ activePreset: 4, presets: [{}, {}, {}, {}, { model: '第五槽' }] })]]);
    const host = { localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) } };
    const first = Settings({ host });
    await first.load();
    await first.toggle('ally');
    const loaded = Settings({ host });
    await loaded.load();
    assert.equal(loaded.config().allyAutoSpeak, true);
    assert.equal(loaded.config().model, '第五槽');
  });
  return cases;
}

export const groups = { 'BATTLE-NARRATION': { run: async () => ({ cases: await runBattleNarrationCases() }) } };
