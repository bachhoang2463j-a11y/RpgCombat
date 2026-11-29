import assert from 'node:assert/strict';
import { buildDialogueMessages, createBattleDialogue, parseDialogueReply, postBattleDialogue, readDialogueContext } from '../../../tactics/src/dialogue.mjs';

function result(cases, id, fn) {
  try { fn(); cases.push({ id, pass: true }); }
  catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
}
async function asyncResult(cases, id, fn) {
  try { await fn(); cases.push({ id, pass: true }); }
  catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
}
const speaker = (id, name, side = 'hero') => ({ id, name, side, label: name });
const frame = (runId, speakers = [speaker('hero-1', '甲')]) => ({ runId, speakers, playerId: speakers[0]?.id,
  units: speakers.map(s => ({ id: s.id, name: s.name, label: s.label, side: s.side, hp: 8, maxHp: 10, status: 'active', position: { col: 2, row: 3 }, buffs: [] })),
  digest: '压缩战况摘要', log: ['不可发送的原始战况行', '不应传给消息构造器的原文'] });
const request = { kind: 'auto', facts: ['已发生的行动'], tasks: ['旧格式写作任务不应读取'] };
const settings = extra => ({ apiUrl: 'https://unit.invalid/v1', apiKey: 'secret', model: 'dialogue-test', digestBattle: true,
  characterPrompts: [], sendContext: false, ...extra });

export async function runBattleDialogueCases({ dialogue = { buildDialogueMessages, createBattleDialogue, parseDialogueReply, postBattleDialogue, readDialogueContext } } = {}) {
  const cases = [];
  const { buildDialogueMessages: build, createBattleDialogue: create, parseDialogueReply: parse,
    postBattleDialogue: post, readDialogueContext: read } = dialogue;
  result(cases, 'BDLG-01 仅发送定性快照与事实，用户设置原样传入且不注入写作要求', () => {
    const f = frame(1), config = settings({ systemPrompt: '用户自定义完整要求  保持原样', endInjectionEnabled: true, endInjection: '用户末尾设置原样',
      characterPrompts: [{ id: 'hero-1', name: '甲', prompt: '用户角色设定原样。' }] });
    const facts = ['甲完成行动'];
    const messages = build(config, f, { kind: 'auto', facts }, [{ role: 'assistant', content: '既有上下文' }]);
    const content = messages.map(message => message.content).join('\n');
    assert.match(messages[0].content, /用户自定义完整要求  保持原样/);
    assert.doesNotMatch(content, /不可发送的原始战况行|不应传给消息构造器的原文/);
    assert.doesNotMatch(content, /SYSTEM_START|SYSTEM_END|台词任务|写作要求|HP 8\/10|\(2,3\)/);
    assert.match(content, /当前战场/);
    assert.match(content, /甲 · 我方 · 擦伤 · 同处/);
    assert.match(content, /本次可发言角色/);
    assert.match(content, /甲完成行动/);
    assert.match(content, /既有上下文/);
    assert.match(content, /用户角色设定原样。/);
    assert.equal(messages.at(-1).content, '用户末尾设置原样');
  });
  await asyncResult(cases, 'BDLG-02 原生聊天、当前楼和 Combat_block 清理', async () => {
    const host = { getCurrentMessageId: () => 2, SillyTavern: { getContext: () => ({ chat: [
      { role: 'user', name: '玩家', message: '普通原文\n<Combat_block>战斗数据</Combat_block>' },
      { role: 'system', message: '隐藏系统消息' }, { role: 'assistant', mes: '当前生成楼内容 <Combat_block>内嵌状态</Combat_block>' },
      { role: 'user', message_id: 3, message: '未来楼' },
    ] }) }, getChatMessages: () => { throw new Error('原生聊天存在时不应读取助手桥'); } };
    const context = await read(host, 3);
    const recent = await read(host, 0);
    assert.equal(recent.length, 1);
    assert.match(recent[0].content, /当前生成楼内容/);
    assert.equal(context.length, 2); assert.deepEqual(Array.from(context, x => x.role), ['user', 'assistant']);
    assert.match(context[0].content, /普通原文/); assert.doesNotMatch(context[0].content, /Combat_block|战斗数据/);
    assert.match(context[1].content, /当前生成楼内容/); assert.doesNotMatch(context[1].content, /未来楼|Combat_block|内嵌状态/);
  });
  await asyncResult(cases, 'BDLG-03 助手桥聊天及缺失当前生成楼', async () => {
    const host = { getCurrentMessageId: () => 4, getChatMessages: async () => [{ role: 'user', content: '旧楼' }, { role: 'assistant', content: '中间楼' }],
      getCurrentMessage: async () => ({ name: '助手', mes: '当前楼' }) }; host.parent = host;
    const context = await read(host, 0);
    assert.equal(context.length, 3); assert.equal(context.at(-1).role, 'assistant'); assert.match(context.at(-1).content, /【助手】\n当前楼/);
  });
  result(cases, 'BDLG-04 实例匹配、未知文本原样保留、思考不认作台词', () => {
    const speakers = [speaker('h:1', '同名（h:1）'), speaker('h:2', '同名（h:2）')];
    const lines = parse('同名（h:1）：「实例一原文」\n未识别发言：保留这句\n思考过程但不是台词\n同名（h:2）：「实例二」', speakers);
    assert.equal(lines.length, 4); assert.equal(lines[0].id, 'h:1'); assert.equal(lines[0].text, '实例一原文');
    assert.deepEqual({ ...lines[1] }, { id: null, raw: '未识别发言：保留这句' });
    assert.deepEqual({ ...lines[2] }, { id: null, raw: '思考过程但不是台词' }); assert.equal(lines[3].id, 'h:2');
  });
  await asyncResult(cases, 'BDLG-05 post 请求字段与响应解析', async () => {
    let captured; const config = settings({ maxTokens: 321, disableThinking: true }), messages = [{ role: 'user', content: '台词任务' }];
    const got = await post(async (url, init) => { captured = { url, init }; return { ok: true,
      json: async () => ({ choices: [{ message: { content: '甲：「收到。」' }, finish_reason: 'stop' }], usage: { total_tokens: 12 } }) }; }, config, messages, 'abort-signal');
    assert.equal(captured.url, 'https://unit.invalid/v1/chat/completions'); assert.equal(captured.init.method, 'POST');
    assert.equal(captured.init.headers.Authorization, 'Bearer secret'); assert.equal(captured.init.signal, 'abort-signal');
    assert.deepEqual(JSON.parse(captured.init.body), { model: 'dialogue-test', messages, max_tokens: 321, temperature: 0.85, stream: false, thinking: false });
    assert.equal(got.raw, '甲：「收到。」'); assert.deepEqual(got.usage, { total_tokens: 12 }); assert.equal(got.finishReason, 'stop');
  });
  await asyncResult(cases, 'BDLG-06 createBattleDialogue 使用 host.fetch，不触发真实网络', async () => {
    const observed = []; const host = { fetch: async (...args) => { observed.push(args); return { ok: true,
      json: async () => ({ choices: [{ message: { content: '甲：「回应。」' } }] }) }; } };
    const engine = create({ host, config: () => settings(), runId: () => 7, present: (id, lines) => observed.push(['present', id, lines]),
      thinking: () => {}, failure: message => observed.push(['failure', message]) });
    const got = await engine.send(frame(7), request); assert.equal(got.raw, '甲：「回应。」');
    assert.equal(observed.filter(x => x[0] === 'present').length, 1); assert.equal(observed.filter(x => x[0] === 'failure').length, 0);
    assert.equal(observed[0][0], 'https://unit.invalid/v1/chat/completions'); assert.notEqual(globalThis.fetch, host.fetch);
    const sent = JSON.parse(observed[0][1].body).messages.map(message => message.content).join('\n');
    assert.doesNotMatch(sent, /不可发送的原始战况行|不应传给消息构造器的原文/);
    assert.match(sent, /甲 · 我方 · 擦伤/);
    assert.doesNotMatch(sent, /HP 8\/10|\[object Object\]/);
  });
  await asyncResult(cases, 'BDLG-07 错误回报并释放当前请求', async () => {
    const calls = [], host = { fetch: async () => { throw new Error('network unavailable'); } };
    const engine = create({ host, config: () => settings(), runId: () => 8, present: () => calls.push('present'),
      thinking: value => calls.push(value === null ? 'idle' : 'thinking'), failure: value => calls.push(value) });
    assert.equal(await engine.send(frame(8), request), null); assert.ok(calls.includes('对话请求失败，请检查 API 配置与网络。'));
    assert.ok(calls.includes('idle')); assert.equal(await engine.send(frame(8), request), null);
  });
  await asyncResult(cases, 'BDLG-08 换代隔离旧回包并允许新请求释放', async () => {
    let activeRun = 9, resolveOld, oldSignal, posts = 0; const seen = [];
    const host = { fetch: (url, init) => { if (posts++ === 0) { oldSignal = init.signal; return new Promise(resolve => { resolveOld = resolve; }); }
      return Promise.resolve({ ok: true, json: async () => ({ choices: [{ message: { content: '甲：「新一代。」' } }] }) }); } };
    const engine = create({ host, config: () => settings(), runId: () => activeRun,
      present: (id, lines) => seen.push(['present', id, lines]), thinking: () => {}, failure: message => seen.push(['failure', message]) });
    const oldDone = engine.send(frame(9), request); await Promise.resolve(); await Promise.resolve();
    assert.equal(typeof resolveOld, 'function'); activeRun = 10; engine.reset(); assert.equal(oldSignal.aborted, true);
    const newDone = engine.send(frame(10), request);
    resolveOld({ ok: true, json: async () => ({ choices: [{ message: { content: '甲：「旧一代。」' } }] }) });
    assert.equal(await oldDone, null); assert.equal((await newDone).raw, '甲：「新一代。」');
    assert.equal(seen.filter(x => x[0] === 'present').length, 1); assert.equal(seen.find(x => x[0] === 'present')[1], 10);
    assert.equal((await engine.send(frame(10), request)).raw, '甲：「新一代。」');
  });
  await asyncResult(cases, 'BDLG-10 DeepSeek 关闭思考使用供应商实际支持的结构', async () => {
    let body;
    await post(async (_, init) => { body = JSON.parse(init.body); return { ok: true, json: async () => ({}) }; },
      settings({ model: 'deepseek-v4.1-flash-1017', maxTokens: 4096, disableThinking: true }), [], undefined);
    assert.deepEqual(body.thinking, { type: 'disabled' });
  });
  await asyncResult(cases, 'BDLG-09 独立思考内容不按台词发布', async () => {
    const got = await post(async () => ({ ok: true, json: async () => ({ choices: [{ message: { reasoning_content: '仅思考' } }] }) }),
      settings(), [], undefined);
    assert.equal(got.raw, undefined);
  });
  return cases;
}
export const groups = { 'BATTLE-DIALOGUE': { run: async () => ({ cases: await runBattleDialogueCases() }) } };
