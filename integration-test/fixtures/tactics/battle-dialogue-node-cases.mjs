import assert from 'node:assert/strict';
import { buildDialogueMessages, createBattleDialogue, fetchDialogueModels, parseDialogueReply, postBattleDialogue, readDialogueContext, testDialogueConnection } from '../../../tactics/src/dialogue.mjs';
import { createDialogueBubbles } from '../../../tactics/src/dialogue-bubbles.mjs';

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

export async function runBattleDialogueCases({ dialogue = { buildDialogueMessages, createBattleDialogue, fetchDialogueModels, parseDialogueReply,
  postBattleDialogue, readDialogueContext, testDialogueConnection } } = {}) {
  const cases = [];
  const { buildDialogueMessages: build, createBattleDialogue: create, parseDialogueReply: parse, fetchDialogueModels: models,
    postBattleDialogue: post, readDialogueContext: read, testDialogueConnection: testConnection } = dialogue;
  result(cases, 'BDLG-01 仅发送定性快照与事实，按新顺序组装且不注入否定规则', () => {
    const f = frame(1), config = settings({ systemPrompt: '用户自定义完整要求  保持原样', endInjectionEnabled: true, endInjection: '用户末尾设置原样',
      characterPrompts: [{ id: 'hero-1', name: '甲', prompt: '用户角色设定原样。' }] });
    const facts = ['甲完成行动'];
    const messages = build(config, f, { kind: 'auto', facts }, [{ role: 'assistant', content: '既有上下文' }]);
    const content = messages.map(message => message.content).join('\n');
    assert.match(messages[0].content, /用户自定义完整要求  保持原样/);
    assert.doesNotMatch(content, /不可发送的原始战况行|不应传给消息构造器的原文/);
    assert.doesNotMatch(content, /SYSTEM_START|SYSTEM_END|台词任务|写作要求|敌方阶位声线锚点|HP 8\/10|\(2,3\)/);
    assert.doesNotMatch(content, /绝不可|严禁/);
    assert.match(content, /甲 · 我方 · 擦伤\n/);
    assert.doesNotMatch(content, /同处|北侧|近身|远处/);
    const markers = ['【全局扮演要求】', '【出战角色补充人设】', '既有上下文', '【当前战场】', '【战况】', '【本次可发言角色】', '【本次发言任务】', '用户末尾设置原样'];
    let lastPos = -1;
    for (const marker of markers) {
      const pos = content.indexOf(marker, lastPos + 1);
      assert.ok(pos > lastPos, `顺序校验失败: ${marker}`);
      lastPos = pos;
    }
    assert.equal(messages[0].role, 'system');
    assert.equal(messages[1].content, '既有上下文');
    assert.equal(messages[2].role, 'user');
    assert.equal(messages.at(-1).content, '用户末尾设置原样');
  });
  result(cases, 'BDLG-14 玩家发言与混合敌方携带三档声线锚点且统一在本次发言任务中', () => {
    const hero = { id: 'h1', name: '索恩', label: '索恩', side: 'hero', hp: 10, maxHp: 10, status: 'active', buffs: [] };
    const boss = { id: 'e1', name: '眷族', label: '眷族', side: 'enemy', level: '首领', hp: 10, maxHp: 10, status: 'active', buffs: [] };
    const fodder = { id: 'e2', name: '深潜者', label: '深潜者', side: 'enemy', tier: 'fodder', hp: 10, maxHp: 10, status: 'active', buffs: [] };
    const messages = build(settings(), { runId: 2, units: [hero, boss, fodder], speakers: [hero, boss, fodder], digest: '战报片段' },
      { kind: 'player', speaker: { id: 'h0', label: '埃利奥特' }, text: '注意左侧。' });
    const text = messages.map(m => m.content).join('\n');
    assert.match(text, /眷族 · 敌方（首领） · 完好/);
    assert.match(text, /深潜者 · 敌方（杂兵） · 完好/);
    assert.match(text, /【本次发言任务】[\s\S]*埃利奥特 在战场上开口说道：「注意左侧。」[\s\S]*敌方·杂兵[\s\S]*敌方·首领/);
  });
  result(cases, 'BDLG-15 高阶攻击技、稀有物品与同批多高阶技能去重', () => {
    const ally = { id: 'h1', name: '索恩', label: '索恩', side: 'hero', hp: 10, maxHp: 10, status: 'active', buffs: [] };
    const boss = { id: 'e1', name: '眷族', label: '眷族', side: 'enemy', tier: 'legend', hp: 10, maxHp: 10, status: 'active', buffs: [] };
    const atkMsg = build(settings(), { runId: 3, units: [ally, boss], speakers: [ally, boss], digest: '战况' }, {
      kind: 'auto', facts: [],
      tierCasts: [
        { caster: '索恩', skill: '归尘礼赞', tier: '传奇', damageType: '法术', isAttack: true, isItem: false, ally: '索恩', enemies: ['眷族'], enemyRank: 2 },
        { caster: '索恩', skill: '星尘秘药', tier: '高阶', damageType: '近战', isAttack: false, isItem: true, ally: '索恩', enemies: ['眷族'], enemyRank: 2 },
      ],
    }).map(m => m.content).join('\n');
    assert.match(atkMsg, /施展了【归尘礼赞】（传奇·法术/);
    assert.match(atkMsg, /使用了【星尘秘药】（高阶级罕见物品/);
    assert.match(atkMsg, /受此一击后保持淡漠平直/);
    assert.doesNotMatch(atkMsg, /绝非/);
    assert.equal(atkMsg.split('索恩（释放者）：').length - 1, 1, '同批多高阶技能不重复输出释放者指引');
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
  await asyncResult(cases, 'BDLG-11 模型拉取使用当前 URL 和鉴权、去重并保留 HTTP 错误', async () => {
    const config = settings({ apiUrl: 'https://draft.invalid/v1///', apiKey: 'draft-key' });
    const signal = new AbortController().signal;
    const list = await models(async (url, init) => {
      assert.equal(url, 'https://draft.invalid/v1/models');
      assert.equal(init.method, 'GET'); assert.equal(init.headers.Authorization, 'Bearer draft-key'); assert.equal(init.signal, signal);
      return { ok: true, json: async () => ({ data: [{ id: 'beta' }, { id: 'alpha' }, { id: 'beta' }, {}] }) };
    }, config, signal);
    assert.deepEqual(Array.from(list), ['alpha', 'beta']);
    await assert.rejects(models(async () => ({ ok: false, status: 401 }), config), /HTTP 401/);
    await assert.rejects(models(async () => ({ ok: true, json: async () => ({ error: {} }) }), config), /未返回模型列表/);
  });
  await asyncResult(cases, 'BDLG-12 连接测试只发送诊断消息，复用所选模型和关闭思考设置', async () => {
    const config = settings({ model: 'deepseek-test', maxTokens: 4096, disableThinking: true, systemPrompt: '私有设定', endInjectionEnabled: true, endInjection: '末尾' });
    let posts = 0;
    await testConnection(async (url, init) => {
      posts++;
      assert.equal(url, 'https://unit.invalid/v1/chat/completions');
      const body = JSON.parse(init.body);
      assert.equal(body.model, 'deepseek-test'); assert.equal(body.max_tokens, 128);
      assert.deepEqual(body.thinking, { type: 'disabled' });
      assert.deepEqual(body.messages, [{ role: 'user', content: '请只回复 OK。' }]);
      return { ok: true, json: async () => ({ choices: [{ message: { content: '模型正常' } }] }) };
    }, config);
    assert.equal(posts, 1); assert.equal(config.maxTokens, 4096);
    await assert.rejects(testConnection(async () => ({ ok: true, json: async () => ({}) }), config), /没有返回文本/);
    await assert.rejects(testConnection(async () => ({ ok: false, status: 404 }), config), /HTTP 404/);
  });
  await asyncResult(cases, 'BDLG-13 运行时开启调试，完整记录请求和解析结果，不记录鉴权', async () => {
    const logs = [], bodies = [];
    let debug = null;
    const host = { localStorage: { getItem: key => key === 'rpg_llm_debug' ? debug : null },
      console: { log: (...args) => logs.push(args) }, getChatMessages: async () => [{ role: 'user', content: '聊天原文' }],
      fetch: async (_, init) => { bodies.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ content: '甲：好\n未知角色：坏' }) }; } };
    const config = () => settings({ apiKey: 'not-in-console', sendContext: true, systemPrompt: '完整设定', endInjectionEnabled: true, endInjection: '末尾注入' });
    const engine = create({ host, config, runId: () => 12, present: () => {}, thinking: () => {}, failure: assert.fail });
    await engine.send(frame(12), request);
    assert.equal(logs.length, 0);
    debug = '1';
    await engine.send(frame(12), request);
    assert.equal(logs.length, 4);
    const full = logs.find(([tag]) => tag.includes('Final Messages List'));
    assert.deepEqual(JSON.parse(full[1]), bodies[1].messages);
    assert.match(full[1], /聊天原文/); assert.equal(JSON.parse(full[1]).at(-1).content, '末尾注入');
    assert.match(logs.find(([tag]) => tag.includes('Raw response'))[1], /未知角色/);
    assert.deepEqual(Array.from(logs.find(([tag]) => tag.includes('Parsed response lines'))[1]), ['甲', null]);
    assert.doesNotMatch(JSON.stringify(logs), /not-in-console|Authorization/);
    debug = null;
    await engine.send(frame(12), request);
    assert.equal(logs.length, 4);
  });
  result(cases, 'BDLG-16 编号单位的事实文本去编号并在任务区注入编号说明', () => {
    const units = [
      { id: 'h1', name: '索恩', label: '索恩', side: 'hero', hp: 10, maxHp: 10, status: 'active', buffs: [] },
      { id: 'e1', name: '深潜者A', label: '深潜者（1）', side: 'enemy', tier: 'fodder', hp: 10, maxHp: 10, status: 'active', buffs: [] },
      { id: 'e2', name: '深潜者B', label: '深潜者（2）', side: 'enemy', tier: 'fodder', hp: 0, maxHp: 10, status: 'dead', buffs: [] },
      { id: 'e3', name: '食尸鬼A', label: '食尸鬼（1）', side: 'enemy', tier: 'fodder', hp: 10, maxHp: 10, status: 'active', buffs: [] },
      { id: 'e4', name: '食尸鬼B', label: '食尸鬼（2）', side: 'enemy', tier: 'fodder', hp: 5, maxHp: 10, status: 'active', buffs: [] },
    ];
    const speakers = [units[1], units[4]];
    const messages = build(settings(), { runId: 16, units, speakers, digest: '战报片段' },
      { kind: 'auto', facts: ['敌方 深潜者（2） 刚刚被 我方 索恩 击杀', '食尸鬼（1） 受到【停滞】影响', '轮到敌方 深潜者（1） 行动（回合开始）'] });
    const text = messages.map(m => m.content).join('\n');
    const task = text.slice(text.indexOf('【本次发言任务】'));
    assert.match(task, /敌方 另一只深潜者 刚刚被 我方 索恩 击杀/);
    assert.match(task, /另一只食尸鬼 受到【停滞】影响/);
    assert.match(task, /轮到敌方 深潜者 行动（回合开始）/);
    assert.doesNotMatch(task, /深潜者（2）|食尸鬼（1）/);
    assert.match(task, /【编号说明】[\s\S]*仅出现在行首名称里[\s\S]*示范：深潜者\(1\):「同族倒了/);
  });
  result(cases, 'BDLG-17 无编号单位时不注入编号说明', () => {
    const messages = build(settings(), frame(17), { kind: 'auto', facts: ['甲完成行动'] });
    assert.doesNotMatch(messages.map(m => m.content).join('\n'), /【编号说明】/);
  });
  result(cases, 'BDLG-18 我方多角色气泡撤回堆高并严格间隔 1.5 秒出现', () => {
    let clock = 0, nextTid = 1, rafId = 1;
    const timers = new Map(), rafs = new Map();
    const setTimer = (fn, ms) => { const id = nextTid++; timers.set(id, { fn, at: clock + Math.max(0, ms) }); return id; };
    const clearTimer = id => { timers.delete(id); };
    const advanceTo = target => {
      while (true) {
        let pick = null;
        for (const [id, entry] of timers) if (entry.at <= target && (!pick || entry.at < pick.entry.at)) pick = { id, entry };
        if (!pick) break;
        clock = pick.entry.at;
        timers.delete(pick.id);
        pick.entry.fn();
      }
      clock = target;
    };
    const mkClassList = el => ({
      _set: new Set(),
      add(...xs) { xs.forEach(x => this._set.add(x)); },
      remove(...xs) { xs.forEach(x => this._set.delete(x)); },
      contains(x) { return this._set.has(x); },
    });
    const mkEl = (tag = 'div') => {
      const el = {
        tagName: tag.toUpperCase(),
        children: [],
        style: {},
        dataset: {},
        className: '',
        offsetWidth: 160,
        offsetHeight: 50,
        parent: null,
        setAttribute() {},
        append(...nodes) {
          for (const n of nodes) {
            if (!n || typeof n === 'string') continue;
            n.parent = el;
            el.children.push(n);
          }
        },
        appendChild(n) { el.append(n); return n; },
        addEventListener() {},
        remove() {
          if (!el.parent) return;
          const idx = el.parent.children.indexOf(el);
          if (idx >= 0) el.parent.children.splice(idx, 1);
          el.parent = null;
        },
      };
      el.classList = mkClassList(el);
      return el;
    };
    const win = {
      innerWidth: 1280, innerHeight: 720,
      requestAnimationFrame: fn => { const id = rafId++; rafs.set(id, fn); return id; },
      cancelAnimationFrame: id => { rafs.delete(id); },
    };
    const doc = { defaultView: win, createElement: tag => mkEl(tag) };
    const root = mkEl('div');
    root.ownerDocument = doc;
    root.querySelector = () => null;
    const anchors = {
      h1: { getBoundingClientRect: () => ({ left: 100, right: 200, top: 600, bottom: 660, width: 100, height: 60 }) },
      h2: { getBoundingClientRect: () => ({ left: 140, right: 240, top: 600, bottom: 660, width: 100, height: 60 }) },
      h3: { getBoundingClientRect: () => ({ left: 360, right: 460, top: 600, bottom: 660, width: 100, height: 60 }) },
      e1: { getBoundingClientRect: () => ({ left: 500, right: 560, top: 240, bottom: 300, width: 60, height: 60 }) },
    };
    const mgr = createDialogueBubbles(root, id => anchors[id], {
      unitOf: id => ({ id, name: { e1: '深潜者A', e2: '深潜者B' }[id], side: id.startsWith('e') ? 'enemy' : 'hero', emoji: '👤' }),
      now: () => clock, setTimer, clearTimer,
    });
    const layer = root.children[0];
    const shownIds = () => layer.children.map(el => el.dataset.speakerId);

    mgr.show(speaker('h1', '玛德琳', 'hero'), '第一句');
    mgr.show(speaker('h2', '索恩', 'hero'), '第二句');
    mgr.show(speaker('h3', '埃利奥特', 'hero'), '第三句');
    assert.deepEqual(shownIds(), ['h1'], 't=0 仅展示首位我方气泡');

    advanceTo(1499);
    assert.deepEqual(shownIds(), ['h1'], '未满 1.5s 前第二个气泡不得提前出现');

    advanceTo(1500);
    assert.deepEqual(shownIds(), ['h1', 'h2'], '满 1.5s 后第二个气泡出现且不提前移除首个');
    for (const fn of [...rafs.values()]) { rafs.clear(); fn(); }
    const ys = layer.children.map(el => el.style.transform);
    assert.equal(ys[0].split(',')[1], ys[1].split(',')[1], '撤回高度上移后，重叠气泡保持各自原始锚点高度');

    advanceTo(3000);
    assert.deepEqual(shownIds(), ['h1', 'h2', 'h3'], '第 3 个气泡在第 2 个出现 1.5s 后出现');

    clock = 3500;
    mgr.show(speaker('h1', '玛德琳', 'hero'), '玩家发话', 'player');
    clock = 3800;
    mgr.show(speaker('h2', '索恩', 'hero'), '接话');
    assert.deepEqual(shownIds().filter(id => id === 'h2').length, 1);
    advanceTo(4999);
    assert.equal(layer.children.find(el => el.dataset.speakerId === 'h2')?.children?.[0]?.children?.[1]?.children?.[1]?.textContent, '第二句', '玩家发话后至少 1.5s 内不替换新接话');
    advanceTo(5000);
    assert.equal(layer.children.find(el => el.dataset.speakerId === 'h2')?.children?.[0]?.children?.[1]?.children?.[1]?.textContent, '接话', '距离玩家发言满 1.5s 后接话气泡出现');

    mgr.show(speaker('e1', '深潜者', 'enemy'), '敌方插话');
    assert.ok(shownIds().includes('e1'), '敌方气泡不受我方排队等待');
    assert.equal(layer.children.find(el => el.dataset.speakerId === 'e1')?.children?.[0]?.children?.[1]?.children?.[0]?.children?.[0]?.textContent, '深潜者A', '气泡标题优先显示真实单位名');

    mgr.show({ id: 'e2', label: '深潜者（1）' }, '编号名不外显');
    assert.equal(layer.children.find(el => el.dataset.speakerId === 'e2')?.children?.[0]?.children?.[1]?.children?.[0]?.children?.[0]?.textContent, '深潜者B', 'LLM 编号叙述名不得出现在气泡标题');

    mgr.show(speaker('h3', '埃利奥特', 'hero'), '待清理');
    mgr.clear();
    assert.deepEqual(shownIds(), []);
    advanceTo(20000);
    assert.deepEqual(shownIds(), [], 'clear 后不得残留定时气泡');
  });
  return cases;
}
export const groups = { 'BATTLE-DIALOGUE': { run: async () => ({ cases: await runBattleDialogueCases() }) } };
