import assert from 'node:assert/strict';
import { createBattle } from '../../../tactics/src/battle.mjs';
import { createBattleDialogue, labelDialogueUnits, buildDialogueMessages } from '../../../tactics/src/dialogue.mjs';
import { collectBattleNarration } from '../../../tactics/src/battle-narration.mjs';
import { createDialogueSettings, DIALOGUE_SETTINGS_KEY } from '../../../tactics/src/dialogue-settings.mjs';
import { runDialogueConfigTransferCases } from './dialogue-config-transfer-node-cases.mjs';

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
function dialogueInput(b, fromEvent = 0, fromReport = 0, options = {}) {
  const s = b.snapshot();
  const units = labelDialogueUnits(s.units.map(u => ({ ...u, maxHp: 100, isWise: b.ctx.units.find(t => t.id === u.id).isWise })));
  return { units, playerId: 'p', events: s.events.slice(fromEvent), reports: b.dialogueFacts(fromReport), allyAutoSpeak: true, enemyAutoSpeak: true, ...options };
}
function collectIncrement(narration, input, state) {
  const result = narration({ ...input, state });
  if (!result) return null;
  const fresh = result.facts.filter(f => !state.spoken.has(f));
  fresh.forEach(f => state.spoken.add(f));
  return fresh.length ? { ...result, facts: fresh } : null;
}

export async function runBattleNarrationCases({ Battle = createBattle, narration = collectBattleNarration, Settings = createDialogueSettings,
  Dialogue = createBattleDialogue, BuildMessages = buildDialogueMessages } = {}) {
  const cases = [];
  async function check(id, fn) {
    try { await fn(); cases.push({ id, pass: true }); }
    catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
  }
  await check('N-15 四个预设子项由各方总开关门控并按自然行动首攻/首辅配额触发', () => {
    const mkUnits = () => [unit('p', 'hero', { name: '玩家', spd: 200 }), unit('a', 'hero', { name: '队友', spd: 180 }),
      unit('e', 'enemy', { name: '智慧敌人', isWise: true, spd: 100 }), unit('f', 'enemy', { name: '普通敌人', spd: 90 })];
    const units = mkUnits().map(u => ({ ...u, label: u.name, hp: u.ref.hp, maxHp: 100, status: 'active' }));
    const cast = (casterId, actionId, actionKind, phase = '施展') => ({
      kind: 'cast', casterId, actionId, skillKey: casterId + ':' + actionKind, skillName: '测试术式', actionKind, phase,
    });
    const row = (fact, order, actionId) => ({ fact, order, actionId });
    const run = (reports, options = {}) => narration({ units, playerId: 'p', events: [], reports, allyAutoSpeak: true, enemyAutoSpeak: true,
      allyFirstAttack: true, allyFirstSupport: true, allyChargeRelease: true, enemyFirstAttack: true, ...options });
    const closedCases = [
      ['allyFirstAttack', 'allyAutoSpeak', cast('a', 'ally-main', 'main')],
      ['allyFirstSupport', 'allyAutoSpeak', cast('a', 'ally-aux', 'aux')],
      ['allyChargeRelease', 'allyAutoSpeak', cast('a', 'ally-release', 'main', '释放')],
      ['enemyFirstAttack', 'enemyAutoSpeak', cast('e', 'enemy-main', 'main')],
    ];
    for (const [sub, master, fact] of closedCases) {
      const reports = [row({ kind: 'action-start', targetId: fact.casterId }, 1, fact.actionId), row(fact, 2, fact.actionId)];
      assert.equal(run(reports, { [master]: false }), null, `${sub} 不得绕过 ${master} 总开关`);
    }
    const begin = (actionId, targetId) => row({ kind: 'action-start', targetId }, 1, actionId);
    const main = 'ally-natural-main', next = 'ally-natural-next';
    const naturalReports = [begin(main, 'a'), row(cast('a', main, 'main'), 2, main), row(cast('a', main, 'aux', '使用'), 3, main)];
    const state = { spoken: new Set() };
    const firsts = run(naturalReports, { state });
    assert.deepEqual(Array.from(firsts.facts), ['我方 队友 本回合首次攻击，使用了【测试术式】', '我方 队友 本回合首次辅助，使用了【测试术式】']);
    assert.deepEqual(Array.from(firsts.speakerIds), ['a']);
    assert.equal(run([row(cast('a', main, 'main'), 4, main), row(cast('a', main, 'aux'), 5, main)], { state }), null);
    const muted = { spoken: new Set() };
    assert.equal(run(naturalReports, { state: muted, allyAutoSpeak: false }), null);
    assert.equal(run([row(cast('a', main, 'main'), 4, main)], { state: muted }), null, '半途开启总开关不把第二次攻击算作首次');
    assert.match(run([begin(next, 'a'), row(cast('a', next, 'main'), 2, next)], { state }).facts[0], /首次攻击/);
    const defaultOff = narration({ units, playerId: 'p', events: [], reports: naturalReports, allyAutoSpeak: true, enemyAutoSpeak: true });
    assert.equal(defaultOff, null, '未设置的子项字段默认关闭');
    assert.equal(run([begin('ordinary', 'f'), row(cast('f', 'ordinary', 'main'), 2, 'ordinary')]), null, '普通敌人不触发敌方首次攻击旁白');
    const wise = run([begin('wise', 'e'), row(cast('e', 'wise', 'main'), 2, 'wise')]);
    assert.match(wise.facts[0], /智慧敌人.*首次攻击/);
    assert.deepEqual(Array.from(wise.speakerIds), ['e']);
    const player = run([begin('player', 'p'), row(cast('p', 'player', 'main'), 2, 'player')]);
    assert.match(player.facts[0], /玩家.*首次攻击/);
    assert.deepEqual(Array.from(player.speakerIds), ['a']);
    const prerelease = [begin('charge', 'a'), row(cast('a', 'charge', 'main', '准备'), 2, 'charge'),
      row(cast('a', 'charge', 'main', '反应'), 3, 'charge')];
    assert.equal(run(prerelease), null);
    const release = row(cast('a', 'charge', 'main', '释放'), 4, 'charge');
    const releaseOnly = run([...prerelease, release], { allyFirstAttack: false });
    assert.deepEqual(Array.from(releaseOnly.facts), ['我方 队友 刚才释放了蓄力技能【测试术式】']);
    assert.deepEqual(Array.from(run([...prerelease, release]).facts), [firsts.facts[0], releaseOnly.facts[0]]);
    const extra = { type: 'main-point-received', seq: 2, actionId: main, unitId: 'p', natural: false };
    assert.match(run([begin(main, 'a'), row(cast('a', main, 'main'), 3, main)], { events: [extra] }).facts[0], /队友.*首次攻击/);
  });
  await check('N-16 智慧敌人真满充能提示受预设与总开关门控且重新满可再报', () => {
    const wise = unit('e', 'enemy', { name: '智慧敌人', isWise: true });
    const units = [wise].map(u => ({ ...u, label: u.name, hp: u.ref.hp, maxHp: 100, status: 'active' }));
    const chargeEvent = (type = 'charge-gained', charge = 3, maxCharge = 3) => ({
      seq: 1, actionId: 'charge-action', type, unitId: 'e', current: charge, max: maxCharge, skillName: '末日术式', full: type === 'charge-gained' && charge === maxCharge,
    });
    const run = (events, options = {}) => narration({ units, playerId: 'p', events, reports: [], allyAutoSpeak: true,
      enemyAutoSpeak: true, enemyChargeFull: true, ...options });
    const full = run([chargeEvent()]);
    assert.deepEqual(Array.from(full.chargeReadyIds), ['e']);
    assert.match(full.facts.join('\n'), /敌方 智慧敌人 的【末日术式】已蓄势就绪/);
    assert.deepEqual(Array.from(full.speakerIds), ['e']);
    assert.equal(run([chargeEvent()], { enemyChargeFull: false }), null, '预设关闭时不提示');
    assert.equal(run([chargeEvent()], { enemyAutoSpeak: false }), null, '敌方总开关关闭时不提示');
    assert.equal(run([chargeEvent('charge-gained', 2, 3)]), null, '尚未满充能不提示');
    assert.equal(run([{ ...chargeEvent(), type: 'charge-released' }]), null, '释放事件不提示');
    assert.equal(run([chargeEvent()], { units: units.map(u => ({ ...u, isWise: false })) }), null, '普通敌人不提示');
    assert.equal(run([chargeEvent()], { units: units.map(u => ({ ...u, hp: 0, status: 'down' })) }), null, '不在场敌人不提示');
    const chargedSkill = { ...strike, name: '末日术式', charge: 1 };
    const b = make(Battle, [unit('p', 'hero'), unit('e', 'enemy', { name: '智慧敌人', isWise: true, spd: 150, skills: [chargedSkill] })],
      { p: point(2), e: point(4) });
    assert.equal(b.snapshot().currentId, 'e');
    const state = { spoken: new Set() };
    let cursor = b.snapshot().events.length;
    const take = () => {
      const events = b.snapshot().events.slice(cursor);
      cursor += events.length;
      return run(events.filter(e => e.type.startsWith('charge-')), { state });
    };
    const untilEnemy = () => { for (let i = 0; i < 4 && b.snapshot().currentId !== 'e'; i++) b.endAction(); };
    b.endAction();
    assert.match(take().facts[0], /已蓄势就绪/);
    assert.equal(take(), null, '同一事件未进入下一批');
    untilEnemy();
    assert.equal(take(), null, '等待释放时不重报');
    assert.ok(b.attack(chargedSkill, aim('p', 2)).ok);
    b.endAction();
    assert.equal(take(), null, '释放和本行动结束均不提示');
    untilEnemy();
    b.endAction();
    assert.match(take().facts[0], /已蓄势就绪/, '再次达到满充能可再次提示');
  });
  await check('N-17 首位玩家击杀时向所有合格非召唤同伴广播且制服不触发', () => {
    const units = [
      unit('p', 'hero', { name: '首位玩家' }), unit('a', 'hero', { name: '同伴甲' }),
      unit('b', 'hero', { name: '同伴乙' }), unit('down', 'hero', { name: '倒地同伴', hp: 0 }),
      unit('out', 'hero', { name: '撤离同伴', hp: 0, ref: { isEvacuated: true } }), unit('summon', 'hero', { name: '召唤同伴' }),
      unit('e', 'enemy', { name: '敌人', isWise: true }),
    ].map(u => ({ ...u, label: u.name, hp: u.ref.hp, maxHp: 100, status: u.id === 'down' ? 'down' : 'active',
      isSummon: u.id === 'summon', ...(u.id === 'out' ? { evacuated: true } : {}) }));
    const down = (type = 'unit-down') => ({ seq: 1, actionId: 'kill-action', type, unitId: 'e', sourceId: 'p' });
    const run = (events, options = {}) => narration({ units, playerId: 'p', events, reports: [], allyAutoSpeak: true,
      enemyAutoSpeak: false, ...options });
    const killed = run([down()]);
    assert.deepEqual(Array.from(killed.speakerIds).sort(), ['a', 'b']);
    assert.match(killed.facts.join('\n'), /敌方 敌人 刚刚被 我方 首位玩家 击杀/);
    assert.equal(run([down()], { allyAutoSpeak: false }), null, '我方总开关关闭时不广播');
    assert.equal(run([down('unit-subdued')]), null, '制服不视为击杀');
  });
  await check('N-18 满充能狠话、高阶反应与玩家击杀同批进入实际发言任务', () => {
    const units = [unit('p', 'hero', { name: '首位玩家' }), unit('a', 'hero', { name: '同伴甲' }), unit('b', 'hero', { name: '同伴乙' }),
      unit('e', 'enemy', { name: '智慧敌人', isWise: true }), unit('f', 'enemy', { name: '智慧同伙', isWise: true }),
      unit('gone', 'enemy', { name: '战败敌人', isWise: true, hp: 0 })]
      .map(u => ({ ...u, label: u.name, hp: u.ref.hp, maxHp: 100, status: u.id === 'gone' ? 'dead' : 'active' }));
    const request = narration({ units, playerId: 'p', allyAutoSpeak: true, enemyAutoSpeak: true, enemyChargeFull: true,
      events: [{ seq: 1, actionId: 'charge-action', type: 'charge-gained', unitId: 'e', current: 3, max: 3, skillName: '末日术式', full: true },
        { seq: 2, actionId: 'kill-action', type: 'unit-down', unitId: 'gone', sourceId: 'p' }],
      reports: [{ order: 1.5, actionId: 'kill-action', fact: { kind: 'cast', casterId: 'p', tier: '高阶', phase: '施展',
        skillKey: 'spell', skillName: '高阶术式', isAttack: true, damageType: '法术' } }] });
    assert.deepEqual(Array.from(request.chargeReadyIds), ['e']);
    assert.deepEqual(Array.from(request.speakerIds).sort(), ['a', 'b', 'e', 'f']);
    const frame = { runId: 1, units, speakers: units.filter(u => request.speakerIds.includes(u.id)), playerId: 'p', digest: '战斗继续' };
    const prompt = BuildMessages({}, frame, request).at(-1).content;
    const task = prompt.split('【本次发言任务】\n')[1];
    assert.match(prompt, /【本次可发言角色】\n同伴甲、同伴乙、智慧敌人、智慧同伙\n/);
    assert.match(task, /敌方 智慧敌人 的【末日术式】已蓄势就绪/);
    assert.match(task, /智慧敌人（蓄势就绪）：用自己的口吻对我方放一句简短狠话/);
    assert.match(task, /智慧敌人：「准备去死吧。」/);
    assert.doesNotMatch(task, /智慧敌人[^\n]*敌方最高阶位/);
    assert.match(task, /智慧同伙（敌方最高阶位/);
    assert.match(task, /我方角色（同伴甲、同伴乙）/);
  });
  await check('N-01 高阶多段输出发言人且不重复粘贴施展战报', () => {
    const b = make(Battle, [unit('a', 'hero', { spd: 120 }), unit('e', 'enemy', { isWise: true, name: '同名' }),
      unit('f', 'enemy', { name: '同名' })], { a: point(2), e: point(6), f: point(8) });
    const hit = b.attack(strike, aim('e', 6));
    assert.ok(hit.ok);
    assert.equal(hit.hits[0].segments.length, 3);
    const r = read(b, narration);
    assert.equal(r.kind, 'auto');
    assert.deepEqual([...r.speakerIds].sort(), ['a', 'e']);
    assert.equal(r.tierCasts.length, 1);
    assert.doesNotMatch(r.facts.join('\n'), /施展【带事实的三发】/);
    assert.equal(r.tasks, undefined);
    assert.equal(read(b, narration, { allyAutoSpeak: false, enemyAutoSpeak: false }), null);
  });
  await check('N-11 敌方旁白调试记录高阶首秀和击杀未发言的原因', () => {
    const trace = [];
    const b = make(Battle, [unit('a', 'hero', { spd: 120 }), unit('e', 'enemy', { hp: 1 }),
      unit('f', 'enemy', { isWise: true })], { a: point(2), e: point(6), f: point(8) });
    assert.ok(b.attack(strike, aim('e', 6)).ok);
    const input = dialogueInput(b, 0, 0, { allyAutoSpeak: false, trace: entry => trace.push(entry) });
    const state = { spoken: new Set() };
    assert.deepEqual(Array.from(narration({ ...input, state }).speakerIds), ['f']);
    assert.deepEqual(trace.map(entry => entry.decision), ['选中发言者', '死者无智慧标签']);
    assert.deepEqual(Array.from(trace[0].candidates), ['f']);
    trace.length = 0;
    assert.equal(narration({ ...input, state }), null);
    assert.equal(trace[0].decision, '本场同一术式已触发');
    trace.length = 0;
    assert.equal(narration({ ...input, enemyAutoSpeak: false }), null);
    assert.ok(trace.every(entry => entry.decision === '敌方旁白不可用'));
  });
  await check('N-12 生体流转首秀向最高阶智慧敌方发送原版完整反应指令', async () => {
    const skill = { name: '生体流转', type: '[再动]', power: 1, isHighTier: true, damageType: '法术', range: { type: '自身' } };
    for (const delay of [0, 1]) {
      const b = make(Battle, [unit('a', 'hero', { name: '索恩', spd: 150 }), unit('boss', 'enemy', { name: '伊塔库亚的眷族', isWise: true }),
        unit('f', 'enemy', { name: '深潜者A', isWise: true })], { a: point(2), boss: point(6), f: point(8) });
      assert.ok(b.sprint().ok);
      b.battleState.combatState.clock.currentAction.resources.main = 1;
      const cast = b.attack({ ...skill, delay });
      assert.ok(cast.ok, cast.reason);
      if (delay) assert.ok(cast.preparing);
      const input = dialogueInput(b, 0, 0, { allyAutoSpeak: false });
      const units = Array.from(input.units, u => ({ ...u, level: u.id === 'boss' ? '首领' : '杂兵', position: point(3) }));
      const state = { spoken: new Set() };
      const request = narration({ ...input, units, state });
      assert.deepEqual(Array.from(request.speakerIds), ['boss']);
      let sent, said;
      const host = { fetch: async (_, init) => { sent = JSON.parse(init.body).messages;
        return { ok: true, json: async () => ({ content: '伊塔库亚的眷族：「你把自己的血肉变成了祭品？」' }) }; } };
      const config = () => ({ apiUrl: 'https://unit.invalid/v1', apiKey: 'test', model: 'test' });
      const runId = b.getRunId();
      const dialogue = Dialogue({ host, config, runId: () => runId, present: (_, lines) => { said = lines[0]; }, thinking: () => {}, failure: assert.fail });
      await dialogue.send({ runId, units, speakers: units.filter(u => u.id === 'boss'), playerId: 'a', digest: b.getBattleDigest() }, request);
      const text = sent.map(row => row.content).join('\n');
      assert.match(text, delay ? /我方 索恩 正在为【生体流转】（高阶·法术）凝聚蓄势/ : /我方 索恩 刚刚动用了【生体流转】（高阶·法术/);
      assert.match(text, /伊塔库亚的眷族（敌方最高阶位 · 首领\/传奇）/);
      assert.doesNotMatch(text, /审视|亢奋|小东西|绝不可|严禁|受此一击/);
      assert.doesNotMatch(text, /深潜者A|左翼|右翼|同处|附近|远处|冲刺|\(\d+,\d+\)/);
      const orderMarkers = ['【全局扮演要求】', '【当前战场】', '【战况】', '【本次可发言角色】', '【本次发言任务】'];
      let cursor = -1;
      for (const m of orderMarkers) {
        const idx = text.indexOf(m, cursor + 1);
        assert.ok(idx > cursor, `缺少或乱序: ${m}`);
        cursor = idx;
      }
      const taskSection = text.slice(text.indexOf('【本次发言任务】'));
      assert.equal(taskSection.split('生体流转').length - 1, 1, '本次发言任务只描述一次，不重复粘贴战报');
      assert.equal(said.id, 'boss');
      if (delay) {
        const released = input.reports.filter(r => r.fact.kind === 'cast').map(r => ({ ...r, fact: { ...r.fact, phase: '释放' } }));
        assert.equal(narration({ ...input, units, events: [], reports: released, state }), null);
      }
    }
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
  await check('N-03 倒下者明确区分阵亡方与击杀方，原文可供后续摘要，重置隔离', () => {
    const b = make(Battle, [unit('e', 'enemy', { spd: 200 }), unit('p', 'hero', { hp: 1, name: '同名' }),
      unit('a', 'hero', { name: '同名' })], { e: point(2), p: point(6), a: point(7, 4) });
    assert.ok(b.attack(strike, aim('p', 6)).ok);
    const r = read(b, narration);
    assert.deepEqual([...r.speakerIds].sort(), ['a', 'p']);
    assert.match(r.facts.join('\n'), /我方 同名（1） 刚刚被 敌方 e 击倒/);
    const run = b.getRunId();
    assert.equal(b.appendBattleDialogue(run, [{ id: 'p', raw: '同名：「我还能听见。」' }]), true);
    assert.match(b.getBattleDigest(), /\[对话\] 同名（1）：「我还能听见。」/);
    b.reset();
    assert.equal(b.appendBattleDialogue(run, ['旧局内容']), false);
    assert.doesNotMatch(b.getBattleDigest(), /旧局内容|我还能听见/);
  });
  await check('N-13 敌方阵亡区分击杀方，非单体来源按死因兜底', () => {
    const lethal = { name: '必杀击', type: '[伤害]', power: 200, guaranteedHit: true, range: { type: '单体', castRange: 9 } };
    const b = make(Battle, [unit('a', 'hero', { name: '索恩', spd: 200 }), unit('e1', 'enemy', { name: '深潜者', isWise: true, hp: 1 }),
      unit('e2', 'enemy', { name: '眷族', isWise: true, hp: 100 })], { a: point(2), e1: point(6), e2: point(8) });
    const before = b.snapshot().events.length;
    assert.ok(b.attack(lethal, aim('e1', 6)).ok);
    const r = narration(dialogueInput(b, before, 0, { allyAutoSpeak: false }));
    assert.deepEqual(Array.from(r.speakerIds), ['e2']);
    assert.match(r.facts.join('\n'), /敌方 深潜者 刚刚被 我方 索恩 击杀/);
    const rHeroOnly = narration(dialogueInput(b, before, 0, { allyAutoSpeak: true, enemyAutoSpeak: false }));
    assert.deepEqual(Array.from(rHeroOnly.speakerIds), ['a']);
    const rBoth = narration(dialogueInput(b, before, 0, { allyAutoSpeak: true, enemyAutoSpeak: true }));
    assert.deepEqual(Array.from(rBoth.speakerIds), ['a', 'e2']);
    const synthetic = narration({
      units: [unit('e2', 'enemy', { name: '眷族', isWise: true, hp: 100, ref: { maxHp: 100 } })].map(u => ({ ...u, label: u.name })),
      playerId: 'p', allyAutoSpeak: false, enemyAutoSpeak: true,
      events: [{ seq: 1, actionId: 'a1', type: 'unit-down', unitId: 'h1', cause: 'dot' }],
      reports: [],
    });
    assert.equal(synthetic, null);
    const dotHero = narration({
      units: [{ id: 'h1', name: '弗兰克', label: '弗兰克', side: 'hero', hp: 0, maxHp: 100, status: 'down', isWise: false },
        { id: 'h2', name: '玛德琳', label: '玛德琳', side: 'hero', hp: 100, maxHp: 100, status: 'active', isWise: false }],
      playerId: 'p', allyAutoSpeak: true, enemyAutoSpeak: false,
      events: [{ seq: 1, actionId: 'a1', type: 'unit-down', unitId: 'h1', cause: 'dot' }],
      reports: [],
    });
    assert.match(dotHero.facts.join('\n'), /我方 弗兰克 刚才因持续毒燃伤势倒下/);
  });
  await check('N-04 实际治疗事实按目标实例且不重复战报模板', () => {
    const heal = { name: '回疗', type: '[回复]', power: 20, range: { type: '单体', castRange: 9 } };
    const b = make(Battle, [unit('a', 'hero', { spd: 120, skills: [heal] }), unit('t', 'hero', { hp: 50 }), unit('e', 'enemy')],
      { a: point(2), t: point(3), e: point(8) });
    const before = b.snapshot().events.length;
    assert.ok(b.attack(heal, aim('t', 3)).ok);
    const r = narration(dialogueInput(b, before, 0));
    assert.ok(r);
    assert.match(r.facts.join('\n'), /我方 a 刚才治疗了 t/);
    assert.doesNotMatch(r.facts.join('\n'), /施展|a 治疗 t/);
    assert.equal(r.tasks, undefined);
  });
  await check('N-05 智慧敌方在回合开始说一句，普通攻击不额外触发', () => {
    const attack = { name: '智慧敌击', type: '[伤害]', power: 10, guaranteedHit: true, range: { type: '单体', castRange: 9 } };
    const b = make(Battle, [unit('e', 'enemy', { isWise: true, spd: 200, skills: [attack] }), unit('p', 'hero')], { e: point(2), p: point(6) });
    const state = { spoken: new Set() };
    const openingCount = b.snapshot().events.length;
    const opening = collectIncrement(narration, dialogueInput(b, 0), state);
    assert.ok(opening);
    assert.deepEqual([...opening.speakerIds], ['e']);
    assert.match(opening.facts.join('\n'), /轮到敌方 e 行动（回合开始）/);
    assert.equal(opening.tasks, undefined);
    const turn = b.beginEnemyTurn();
    let step = turn.next();
    while (!step.done && step.value?.type !== 'reaction') step = turn.next(null);
    if (!step.done) step = turn.next(null);
    assert.ok(step.done);
    const afterAttack = collectIncrement(narration, dialogueInput(b, openingCount), state);
    assert.equal(afterAttack, null);
  });
  await check('N-08 我方常规队友在自然回合开始说一句，普通攻击与再动不触发，高阶仍可触发', () => {
    const b = make(Battle, [unit('a', 'hero', { spd: 120, skills: [strike] }), unit('e', 'enemy', { isWise: true })], { a: point(2), e: point(6) });
    const state = { spoken: new Set() };
    const startNarr = collectIncrement(narration, dialogueInput(b, 0), state);
    assert.ok(startNarr);
    assert.deepEqual([...startNarr.speakerIds], ['a']);
    assert.match(startNarr.facts.join('\n'), /轮到我方 a 行动（回合开始）/);
    assert.equal(collectIncrement(narration, dialogueInput(b, 0), state), null);
    const beforeAtk = b.snapshot().events.length;
    const beforeRep = b.dialogueFacts(0).length;
    assert.ok(b.attack({ name: '普通攻击', type: '[伤害]', guaranteedHit: true, range: { type: '单体', castRange: 9 } }, aim('e', 6)).ok);
    assert.equal(collectIncrement(narration, dialogueInput(b, beforeAtk, beforeRep), state), null);
    const nonNatural = narration({
      units: [{ id: 'a', name: '索恩', label: '索恩', side: 'hero', hp: 100, maxHp: 100, status: 'active' }],
      playerId: 'p', allyAutoSpeak: true, enemyAutoSpeak: true,
      events: [{ seq: 9, actionId: 'a1', type: 'main-point-received', unitId: 'a', natural: false }],
      reports: [],
    });
    assert.equal(nonNatural, null);
    b.battleState.combatState.clock.currentAction.resources.main = 1;
    const beforeHigh = b.snapshot().events.length;
    const beforeHighRep = b.dialogueFacts(0).length;
    assert.ok(b.attack(strike, aim('e', 6)).ok);
    const high = narration({ ...dialogueInput(b, beforeHigh, beforeHighRep), state });
    assert.ok(high);
    assert.deepEqual([...high.speakerIds].sort(), ['a', 'e']);
    assert.equal(high.tierCasts.length, 1);
    assert.equal(high.tierCasts[0].isAttack, true);
    const silenced = narration({
      units: [
        { id: 'p', name: '埃利奥特', label: '埃利奥特', side: 'hero', hp: 100, maxHp: 100, status: 'active', isSummon: false },
        { id: 's', name: '化尘者', label: '化尘者', side: 'hero', hp: 50, maxHp: 50, status: 'active', isSummon: true },
      ],
      playerId: 'p', allyAutoSpeak: true, enemyAutoSpeak: true,
      events: [
        { seq: 1, actionId: 'a1', type: 'main-point-received', unitId: 'p', natural: true },
        { seq: 2, actionId: 'a2', type: 'main-point-received', unitId: 's', natural: true },
      ],
      reports: [],
    });
    assert.equal(silenced, null, '玩家首位与召唤物回合开始不触发自动发言');
  });
  await check('N-14 仅凭 unitStyles.tier（无中文 level）也能正确筛选最高阶智慧敌方', () => {
    const b = make(Battle, [unit('a', 'hero', { name: '索恩', spd: 150 }), unit('boss', 'enemy', { name: '眷族', isWise: true }),
      unit('f', 'enemy', { name: '深潜者', isWise: true })], { a: point(2), boss: point(6), f: point(8) });
    const before = b.snapshot().events.length;
    const beforeRep = b.dialogueFacts(0).length;
    assert.ok(b.attack(strike, aim('boss', 6)).ok);
    const input = dialogueInput(b, before, beforeRep, { allyAutoSpeak: false });
    const units = input.units.map(u => ({ ...u, level: undefined, tier: u.id === 'boss' ? 'legend' : 'fodder' }));
    const r = narration({ ...input, units });
    assert.deepEqual(Array.from(r.speakerIds), ['boss']);
    assert.equal(r.tierCasts[0].enemyRank, 2);
  });
  await check('N-09 我方敌回合反应技可发言且不消耗主动发言配额', () => {
    const reaction = { name: '反击', type: '[伤害]', isReaction: true, reactionTarget: '近战', guaranteedHit: true,
      range: { type: '单体', castRange: 9 } };
    const b = make(Battle, [unit('p', 'hero', { skills: [reaction] }), unit('e', 'enemy', { spd: 200 })], { p: point(6), e: point(2) });
    const state = { spoken: new Set() };
    const actorFacts = b.dialogueFacts(0);
    const begin = b.beginAttack({ name: '敌击', type: '[伤害]', power: 20, damageType: '近战', guaranteedHit: true,
      range: { type: '单体', castRange: 9 } }, aim('p', 6));
    let step = begin.next();
    while (!step.done && step.value?.type !== 'reaction') step = begin.next(null);
    assert.equal(step.done, false);
    const request = step.value;
    const choose = request.candidates.find(option => option.responderId === 'p' && option.skill.name === '反击');
    assert.ok(choose, '应提供反击候选');
    step = begin.next({ responderId: choose.responderId, skill: choose.skill });
    while (!step.done && step.value?.type !== 'reaction') step = begin.next(null);
    assert.ok(step.done);
    const reports = b.dialogueFacts(actorFacts.length);
    assert.ok(reports.some(row => row.fact?.casterId === 'p' && row.fact?.phase === '反应'));
    const input = dialogueInput(b, 0, actorFacts.length);
    const response = collectIncrement(narration, { ...input, playerId: 'p' }, state);
    assert.ok(response, 'playerId 不得禁止我方敌回合反应发言');
    assert.ok(response.facts.length);
  });
  await check('N-10 实际给队友回血才生成简洁治疗动向，不重复施展战报', () => {
    const heal = { name: '队友回复', type: '[回复]', power: 20, range: { type: '单体', castRange: 9 } };
    const b = make(Battle, [unit('a', 'hero', { spd: 120, hp: 75, skills: [heal] }), unit('t', 'hero', { hp: 50 }), unit('e', 'enemy')],
      { a: point(2), t: point(3), e: point(8) });
    const before = b.snapshot().events.length;
    assert.ok(b.attack(heal, aim('t', 3)).ok);
    const input = dialogueInput(b, before, 0);
    const r = narration(input);
    assert.ok(r);
    assert.match(r.facts.join('\n'), /我方 a 刚才治疗了 t/);
    assert.doesNotMatch(r.facts.join('\n'), /施展|a 治疗 t/);
    assert.ok(b.snapshot().events.slice(before).some(ev => ev.type === 'effect-resolved' && ev.kind === 'heal' && ev.value > 0));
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
    const stored = new Map([[DIALOGUE_SETTINGS_KEY, JSON.stringify({ activePreset: 4, presets: [{ enemyFirstAttack: true, enemyChargeFull: true }, {}, {}, {},
      { model: '第五槽', allyFirstAttack: true, allyFirstSupport: true, allyChargeRelease: true }] })]]);
    const host = { localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) } };
    const first = Settings({ host });
    await first.load();
    await first.toggle('ally');
    const loaded = Settings({ host });
    await loaded.load();
    assert.equal(loaded.config().allyAutoSpeak, true);
    assert.equal(loaded.config().model, '第五槽');
    assert.equal(loaded.config().allyFirstAttack, true);
    assert.equal(loaded.config().allyFirstSupport, true);
    assert.equal(loaded.config().allyChargeRelease, true);
    assert.equal(loaded.config().enemyFirstAttack, false);
    assert.equal(loaded.config().enemyChargeFull, false);
    const saved = JSON.parse(stored.get(DIALOGUE_SETTINGS_KEY));
    stored.set(DIALOGUE_SETTINGS_KEY, JSON.stringify({ ...saved, activePreset: 0 }));
    const switched = Settings({ host });
    await switched.load();
    assert.equal(switched.config().allyAutoSpeak, true);
    assert.equal(switched.config().allyFirstAttack, false);
    assert.equal(switched.config().enemyFirstAttack, true);
    assert.equal(switched.config().enemyChargeFull, true);
  });
  cases.push(...await runDialogueConfigTransferCases({ Settings }));
  return cases;
}

export const groups = { 'BATTLE-NARRATION': { run: async () => ({ cases: await runBattleNarrationCases() }) } };
