// 只编排台词；请求及其返回不参与战斗规则。
import { createNarrativeNames, narrativeHealth, relativePosition } from './battle-narrative.mjs';
import { narrativeStatusName } from './battle-digest.mjs';
const COMBAT_OPEN = /<Combat_block>/i;
const COMBAT_BLOCK = /<Combat_block>[\s\S]*?(?:<\/Combat_block>|$)/gi;

const floorText = floor => floor.raw_content || floor.content || floor.message || floor.mes || '';
const floorId = floor => floor?.message_id ?? floor?.id;

export async function readDialogueContext(host, limit) {
  let floors = [], native = false;
  const current = host.getCurrentMessageId?.();
  const hasCurrent = Number.isInteger(current) && current >= 0;
  for (let win = host; win;) {
    try {
      const chat = win.SillyTavern?.getContext?.().chat;
      if (Array.isArray(chat) && chat.length) { floors = chat.slice(); native = true; break; }
    } catch { break; }
    const parent = win.parent;
    win = parent === win ? null : parent;
  }
  if (!floors.length && host.getChatMessages) {
    floors = await host.getChatMessages('0-' + (hasCurrent ? current : '{{lastMessageId}}'), { hide_state: 'all' });
  }
  if (hasCurrent) {
    const idAt = (floor, i) => Number(floorId(floor) ?? (native ? i : NaN));
    floors = floors.filter((floor, i) => !(idAt(floor, i) > current));
    if (!floors.some((floor, i) => idAt(floor, i) === current)) {
      const message = await (host.getCurrentMessage?.() ?? host.getChatMessages?.(current, { hide_state: 'all' }));
      const floor = Array.isArray(message) ? message[0] : message;
      if (floor && typeof floor === 'object') floors.push({ role: 'assistant', ...floor, message_id: current });
      else if (typeof floor === 'string' && floor) floors.push({ role: 'assistant', message: floor, message_id: current });
    }
  }
  const start = limit > 0 ? -limit : Math.max(0, floors.findLastIndex(floor => COMBAT_OPEN.test(floorText(floor))) - 1);
  return floors.slice(start).flatMap(floor => {
    const text = floorText(floor).replace(COMBAT_BLOCK, '').trim();
    if (!text || floor.role === 'system' || floor.is_system) return [];
    const role = floor.role === 'user' || floor.is_user ? 'user' : 'assistant';
    return [{ role, content: (floor.name ? '【' + floor.name + '】\n' : '') + text }];
  });
}

export function labelDialogueUnits(units) {
  return createNarrativeNames(units).roster;
}

export function buildDialogueMessages(config, frame, request, context = []) {
  const { units, speakers } = frame;
  const origin = units.find(u => u.id === frame.playerId)?.position;
  const field = units.map(u => {
    const position = u.status === 'active' || u.status === 'down' ? relativePosition(origin, u.position) : '';
    const buffs = [...new Set((u.buffs || []).map(narrativeStatusName).filter(Boolean))];
    return [u.label, u.side === 'hero' ? '我方' : '敌方', narrativeHealth(u), position, u.shield > 0 ? '有护盾' : '', ...buffs].filter(Boolean).join(' · ');
  });
  const personas = units.flatMap(unit => (config.characterPrompts || [])
    .filter(p => p.prompt.trim() && ((p.id && p.id === unit.id) || (!p.id && (p.name === unit.name || p.name === unit.label || p.name === unit.name + '（' + unit.id + '）'))))
    .map(p => unit.label + '：' + p.prompt));
  const system = ['【当前战场】\n' + field.join('\n'), '【本次可发言角色】\n' + [...new Set(speakers.map(u => u.label))].join('、'),
    config.systemPrompt?.trim() && '【全局扮演要求】\n' + config.systemPrompt,
    personas.length && '【出战角色补充人设】\n' + personas.join('\n')].filter(Boolean).join('\n\n');
  const last = request.kind === 'player' ? '【玩家发言】\n' + request.speaker.label + '：「' + request.text + '」'
    : '【本次已发生的事件】\n' + request.facts.join('\n');
  const messages = [{ role: 'system', content: system }, ...context, { role: 'user', content: '【战况】\n' + (frame.digest || '') + '\n\n' + last }];
  if (config.endInjectionEnabled && config.endInjection?.trim()) messages.push({ role: 'user', content: config.endInjection });
  return messages;
}

const speakerKey = label => label.normalize('NFKC').trim().replace(/^【(.*)】$/, '$1');
export function parseDialogueReply(raw, speakers) {
  const byName = new Map(speakers.map(s => [speakerKey(s.label), s]));
  return raw.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const clean = line.trim().replace(/^\s*[-*>]\s*/, '').replace(/\*\*/g, '');
    let speaker, speech = '';
    for (const sep of clean.matchAll(/[:：]/g)) {
      speaker = byName.get(speakerKey(clean.slice(0, sep.index)));
      if (speaker) { speech = clean.slice(sep.index + 1).trim(); break; }
    }
    const text = speech.replace(/^[「『“"]|[」』”"]$/g, '');
    return text ? { id: speaker.id, label: speaker.label, side: speaker.side, text, raw: line }
      : { id: null, raw: line };
  });
}

export async function postBattleDialogue(fetch, config, messages, signal) {
  const endpoint = config.apiUrl.replace(/\/+$/, '') + '/chat/completions';
  const resp = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey },
    body: JSON.stringify({ model: config.model, messages, max_tokens: config.maxTokens, temperature: 0.85, stream: false,
      ...(config.disableThinking ? { thinking: /(^|\/)deepseek(?:-|$)/i.test(config.model) ? { type: 'disabled' } : false } : {}) }), signal });
  if (!resp.ok) throw new Error('对话请求失败（HTTP ' + resp.status + '）');
  const data = await resp.json();
  const choice = data.choices?.[0];
  const options = [choice?.message?.content, choice?.text, data.content, data.output, data.response, data.result];
  const raw = options.map(content => Array.isArray(content) ? content.map(part => part.type === 'text' ? part.text : '').join('') : content)
    .find(value => typeof value === 'string' && value.trim());
  return { raw, usage: data.usage, finishReason: choice?.finish_reason };
}

export async function fetchDialogueModels(fetch, config, signal) {
  const endpoint = config.apiUrl.replace(/\/+$/, '') + '/models';
  const resp = await fetch(endpoint, { method: 'GET', headers: { Authorization: 'Bearer ' + config.apiKey }, signal });
  if (!resp.ok) throw new Error('拉取模型失败（HTTP ' + resp.status + '）');
  const { data } = await resp.json();
  if (!Array.isArray(data)) throw new Error('API 未返回模型列表。');
  return [...new Set(data.map(model => model?.id).filter(id => typeof id === 'string' && id.trim()))].sort();
}

export async function testDialogueConnection(fetch, config, signal) {
  const { raw } = await postBattleDialogue(fetch, { ...config, maxTokens: 128 }, [{ role: 'user', content: '请只回复 OK。' }], signal);
  if (!raw) throw new Error('模型已响应，但没有返回文本。');
}

export function createBattleDialogue({ host = globalThis, config, runId, present, thinking, failure }) {
  function debugEnabled() {
    try { return host.localStorage?.getItem('rpg_llm_debug') === '1'; } catch { return false; }
  }
  let epoch = { queue: [], controller: null };
  const configured = settings => settings.apiUrl && settings.apiKey && settings.model;
  const current = (owner, frame) => owner === epoch && frame.runId === runId();

  async function pump(owner) {
    if (owner.controller || owner !== epoch) return;
    while (owner.queue.length && owner === epoch) {
      const job = owner.queue.shift();
      const { frame, request, settings, done } = job;
      if (!current(owner, frame)) { done(null); continue; }
      const controller = owner.controller = new AbortController();
      thinking(frame.speakers[0] || null);
      try {
        let context = [];
        if (settings.sendContext) {
          try { context = await readDialogueContext(host, settings.contextLimit); } catch { /* 独立页面没有酒馆上下文 */ }
        }
        if (!current(owner, frame)) { done(null); continue; }
        const messages = buildDialogueMessages(settings, frame, request, context);
        const debug = debugEnabled();
        if (debug) {
          host.console.log('[LLM Chat Debug] Starting request. Speakers:', frame.speakers.map(u => u.label));
          host.console.log('[LLM Chat Debug] Final Messages List sent to LLM:\n', JSON.stringify(messages, null, 2));
        }
        const result = await postBattleDialogue((...args) => host.fetch(...args), settings, messages, controller.signal);
        if (!current(owner, frame)) { done(null); continue; }
        thinking(null);
        if (result.raw) {
          const lines = parseDialogueReply(result.raw, frame.speakers);
          if (debug) {
            host.console.log('[LLM Chat Debug] Raw response received:\n', result.raw);
            host.console.log('[LLM Chat Debug] Parsed response lines:', lines.map(line => line.label || null));
          }
          present(frame.runId, lines);
        } else {
          if (debug) host.console.log('[LLM Chat Debug] Empty response.', { finishReason: result.finishReason });
          failure('对话接口没有返回台词。');
        }
        done(result);
      } catch (error) {
        if (current(owner, frame)) {
          const httpFailure = /^对话请求失败（HTTP \d+）$/.test(error.message);
          if (debugEnabled()) host.console.log('[LLM Chat Debug] Request failed:', httpFailure ? error.message : error.name);
          failure(httpFailure ? error.message : '对话请求失败，请检查 API 配置与网络。');
        }
        done(null);
      } finally {
        if (current(owner, frame)) thinking(null);
        owner.controller = null;
      }
    }
  }

  function send(frame, request, settings = config()) {
    if (!configured(settings)) {
      if (request.kind === 'player') failure('请先在「对话」中配置 API。');
      return Promise.resolve(null);
    }
    if (!frame.speakers.length) return Promise.resolve(null);
    return new Promise(done => {
      const job = { frame, request, settings, done };
      const firstAuto = request.kind === 'player' ? epoch.queue.findIndex(item => item.request.kind !== 'player') : -1;
      if (firstAuto >= 0) epoch.queue.splice(firstAuto, 0, job); else epoch.queue.push(job);
      void pump(epoch);
    });
  }

  function reset() {
    const old = epoch;
    epoch = { queue: [], controller: null };
    old.controller?.abort();
    for (const job of old.queue.splice(0)) job.done(null);
    thinking(null);
  }
  return { send, reset, debugEnabled };
}
