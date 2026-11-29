// 只编排台词；请求及其返回不参与战斗规则。
import { createNarrativeNames, enemyRankOf, narrativeHealth } from './battle-narrative.mjs';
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

const DEFAULT_SYSTEM_PROMPT = '按各角色身份与当下局势自然开口，每人说1~2句贴合处境的口语短话。';
const TIER_LABELS = ['杂兵', '精英', '首领'];
const TIER_FULL_LABELS = ['杂兵/炮灰', '精英', '首领/传奇'];
const TIER_ANCHORS = [
  '只顾眼前痛感与自身安危的被动应激反应，句式短促零碎；有神智者显露急躁、推诿、找退路或慌乱呼喝，低智或异类存在吐出感官碎词与本能嘶鸣。',
  '重局部战术交换的冷静判断，紧盯掩体死角、喘气间隙、伤势代价与配合走位；人型老手直接报出对策与压迫点，非人异类流露掠食者式的冰冷观测。',
  '极简、冷漠、抽离的绝对主场感，把眼前的拼死反抗当成既定损耗或环境杂音；人型高位者像在淡漠确认进度或下达清场指令，非人或神魔存在则只对温度、声响、血肉与消亡本身吐出极短的客观陈述。',
];
const REGULAR_ENEMY_EXAMPLES = [
  '例：「后面那个也倒了？！往后缩、快让开——！」',
  '例：「……伤口比预想深。换一侧兜住，压住它的空档。」',
  '例：「……血流出去了。这具壳比料想的脆一点。」',
];
const HIGH_TIER_GUIDANCE = {
  prep: [
    '感受到这等压迫立刻惊慌失措，发出催促打断、慌乱呼救或本能畏缩的破碎短句。例：「……那是什么东西？！快打断它——！」',
    '一眼识破这手蓄势的凶险，立刻发出规避、抢攻打断或变阵的紧绷指令。例：「这种蓄势吃不得——全部压过去打断！」',
    '面对这等蓄势保持绝对抽离与冷漠，只用一两句极简陈述点出对方押上的代价或既定处置。例：「把全部力气都押在这一手上了——然后呢？」',
  ],
  attack: [
    '正面撞上这等威势后立刻溃乱，喊出保命、逃窜或刺痛本能的短促反应。例：「拦不住了……散开、快退！」',
    '正面承压后神色凝重但稳住阵脚，直白点出这一击的危险并紧跟下一步战术应对。例：「硬吃这一下太亏了——换方向绕，留心对面下一手。」',
    '受此一击后保持淡漠平直与掌控感，只对伤损、代价或眼前结果做极简、平直的客观陈述。例：「……连骨头都在响。原来这具壳还能痛到这种程度。」',
  ],
  support: [
    '见对面动用这等非常手段后心慌发毛，发出惊疑、催促或本能退缩的破碎短句。例：「……那又是什么鬼名堂？！快退开点！」',
    '见对面动用这等手段后神色凝重，立刻看清局面变动并给出战术应对。例：「把压箱底的东西都亮出来了——盯紧它下一步动作。」',
    '面对对面动用此等非常手段，保持淡漠平直与掌控感，只对对方付出的代价或场上异动做极简、平直的客观陈述。例：「拿这种代价换一次喘息——倒也算干脆。」',
  ],
};
const HIGH_TIER_SAMPLES = {
  prep: ['……那是什么东西？！快打断它——！', '这种蓄势吃不得——全部压过去打断！', '把全部力气都押在这一手上了——然后呢？'],
  attack: ['拦不住了……散开、快退！', '硬吃这一下太亏了——换方向绕，留心对面下一手。', '……连骨头都在响。原来这具壳还能痛到这种程度。'],
  support: ['……那又是什么鬼名堂？！快退开点！', '把压箱底的东西都亮出来了——盯紧它下一步动作。', '拿这种代价换一次喘息——倒也算干脆。'],
};

function enemyCueLines(enemiesByRank, withExample) {
  return [0, 1, 2].filter(rank => enemiesByRank[rank].length).map(rank => {
    const names = enemiesByRank[rank].join('、');
    const tail = withExample ? ' ' + REGULAR_ENEMY_EXAMPLES[rank] : '';
    return `- 敌方·${TIER_LABELS[rank]}（${names}）：${TIER_ANCHORS[rank]}${tail}`;
  });
}

function highTierSummary({ caster, skill, tier, damageType = '近战', preparing, isAttack, isItem }) {
  if (preparing) return `我方 ${caster} 正在为【${skill}】（${tier}·${damageType}）凝聚蓄势，场上异动已经显现。`;
  const rarity = isItem ? `${tier}级罕见物品` : `${tier}·${damageType}`;
  const rarityDesc = isItem
    ? (tier === '传奇' ? '世间罕有的奇物重器，来历与威能均远超寻常器械' : '来头极大的稀有器物，远胜普通制式装备')
    : (tier === '传奇' ? '世所罕见的压箱底秘术或神迹级别力量，在场众人一眼便能觉察其异常分量' : '足以拉开凡俗与精锐差距的高阶手段，一出手便改变局部威胁尺度');
  const dmgDesc = { 法术: '异象显化、咒文律动或超常能量倾泻', 远程: '远程弹道、火器射击或高速投射压制' }[damageType] || '贴身短兵交锋、拳脚重击或近距扑杀';
  const actionVerb = isItem ? '使用了' : isAttack ? '施展了' : '动用了';
  return `我方 ${caster} 刚刚${actionVerb}【${skill}】（${rarity}${isItem ? '' : '，' + dmgDesc}）。${rarityDesc}。`;
}

// 编号（1）（2）只是记录标记：发言任务的事实文本换成戏内指代，数字只留在数据块与行首前缀。
const NUMBERED_LABEL = /^(.+)（\d+）$/;
const NUMBERING_NOTE = '【编号说明】（1）（2）这类括号编号只是战场记录用的标记，仅出现在行首名称里。'
  + '引号内的台词里角色互不知晓编号，指称自己的同类就说「同族」「另一只」「旁边那个」。'
  + '\n示范：深潜者(1):「同族倒了?!往冰线退——！」';

function inWorldRenameOf(units, speakers) {
  const kindByLabel = new Map();
  for (const u of units) {
    const match = typeof u.label === 'string' ? u.label.match(NUMBERED_LABEL) : null;
    if (match) kindByLabel.set(u.label, match[1]);
  }
  if (!kindByLabel.size) return null;
  const speakerLabels = new Set(speakers.map(u => u.label));
  const speakerKinds = new Set(speakers.map(u => kindByLabel.get(u.label)).filter(Boolean));
  const alias = new Map([...kindByLabel].map(([label, kind]) => [label,
    speakerLabels.has(label) ? kind : (speakerKinds.has(kind) ? '另一只' + kind : '一只' + kind)]));
  return text => [...alias.keys()].sort((a, b) => b.length - a.length)
    .reduce((result, label) => result.split(label).join(alias.get(label)), text);
}

function buildTaskSection(request, speakers, rename) {
  const uniqueNames = list => [...new Set(list)];
  const allyNames = uniqueNames(speakers.filter(u => u.side === 'hero').map(u => u.label));
  const readyIds = new Set(request.chargeReadyIds);
  const enemies = speakers.filter(u => u.side === 'enemy');
  const chargeReady = enemies.filter(u => readyIds.has(u.id));
  const chargeNames = new Set(chargeReady.map(u => u.label));
  const chargeCues = chargeReady.map(u => `- ${u.label}（蓄势就绪）：用自己的口吻对我方放一句简短狠话，像当面宣告下一击的威胁。`);
  const chargeSample = chargeReady.length ? `${chargeReady[0].label}：「准备去死吧。」` : '';
  const enemiesByRank = [0, 1, 2].map(rank => uniqueNames(enemies.filter(u => !readyIds.has(u.id) && enemyRankOf(u) === rank).map(u => u.label)));
  const formatHead = '输出格式参照（使用「本次可发言角色」中的完整名称，每人单独一行，直接输出台词本体）：';

  if (request.kind === 'player') {
    const cues = [
      allyNames.length && `- 我方角色（${allyNames.join('、')}）：按各自人设口吻自然回应队友的话，贴合当下局势与伤势处境。`,
      ...enemyCueLines(enemiesByRank, false),
    ].filter(Boolean);
    const sample = allyNames.length && enemiesByRank.some(list => list.length)
      ? '角色甲：「听见了，你盯着左边那只就行。」\n角色乙：「……动静真大。」'
      : allyNames.length ? '角色甲：「听见了，你盯着左边那只就行。」' : '角色乙：「……动静真大。」';
    return [
      `刚才发生的事：${request.speaker.label} 在战场上开口说道：「${request.text}」`,
      '请让「本次可发言角色」结合当前战况与各自立场接话回应（每人1~2句）：\n' + cues.join('\n'),
      formatHead + '\n' + sample,
    ].join('\n\n');
  }

  const facts = (request.facts || []).filter(Boolean).map(f => rename ? rename(f) : f);
  const tierCasts = request.tierCasts || [];
  if (tierCasts.length) {
    const covered = new Set(chargeNames);
    const eventLines = [...facts.map(f => '- ' + f), ...tierCasts.map(c => '- ' + highTierSummary(c))];
    const cues = [...chargeCues], guidedModes = new Set();
    for (const cast of tierCasts) {
      if (cast.ally && !covered.has(cast.ally)) {
        covered.add(cast.ally);
        const desc = cast.preparing
          ? '以自身口吻说一句蓄势待发时的简短台词，体现准备此类重手时的凝聚感、代价消耗或战场提醒'
          : '以自身口吻说一句刚出手后的真实反应，体现动用此类压箱底手段或罕见器物时的底气、代价感或紧绷直觉';
        cues.push(`- ${cast.ally}（释放者）：${desc}。`);
      }
      const activeEnemies = cast.enemies.filter(name => !chargeNames.has(name));
      if (!activeEnemies.length) continue;
      const mode = cast.preparing ? 'prep' : (cast.isAttack && !cast.isItem ? 'attack' : 'support');
      const modeKey = `${mode}:${cast.enemyRank}`;
      const freshEnemies = activeEnemies.filter(name => !covered.has(name));
      freshEnemies.forEach(name => covered.add(name));
      if (freshEnemies.length || !guidedModes.has(modeKey)) {
        const group = freshEnemies.length ? freshEnemies : activeEnemies;
        if (!guidedModes.has(modeKey)) {
          guidedModes.add(modeKey);
          cues.push(`- ${group.join('、')}（敌方最高阶位 · ${TIER_FULL_LABELS[cast.enemyRank]}）：${TIER_ANCHORS[cast.enemyRank]} ${HIGH_TIER_GUIDANCE[mode][cast.enemyRank]}`);
        }
      }
    }
    const extraAllies = allyNames.filter(name => !covered.has(name));
    if (extraAllies.length) cues.push(`- 我方角色（${extraAllies.join('、')}）：按各自人设口吻基于此刻局势直接作出临场反应。`);
    const extraEnemies = enemiesByRank.map(list => list.filter(name => !covered.has(name)));
    cues.push(...enemyCueLines(extraEnemies, true));
    const first = tierCasts[0];
    const spokenTier = chargeSample ? tierCasts.find(cast => cast.enemies.some(name => !chargeNames.has(name))) : first;
    const mode = spokenTier?.preparing ? 'prep' : (spokenTier?.isAttack && !spokenTier.isItem ? 'attack' : 'support');
    const enemySample = spokenTier ? `角色乙：「${HIGH_TIER_SAMPLES[mode][spokenTier.enemyRank]}」` : '';
    const allySample = first.ally ? (first.preparing ? '角色甲：「护住前面，给我两息时间。」' : '角色甲：「底匣子清空了。换你补上去。」') : '';
    return [
      '刚才发生的事：\n' + eventLines.join('\n'),
      '请让「本次可发言角色」各自说一句贴合当前处境的简短台词（每人1~2句）：\n' + cues.join('\n'),
      [formatHead, allySample, enemySample, chargeSample].filter(Boolean).join('\n'),
    ].join('\n\n');
  }

  const eventLines = facts.length ? facts.map(f => '- ' + f).join('\n') : '- 战局继续推进。';
  const cues = [
    allyNames.length && `- 我方角色（${allyNames.join('、')}）：按各自人设口吻自然开口（回合开启时自然表露当下的判断或状态，突发事件时直接作出临场反应）。`,
    ...chargeCues, ...enemyCueLines(enemiesByRank, true),
  ].filter(Boolean);
  const firstEnemyRank = enemiesByRank.findIndex(l => l.length);
  const enemySample = firstEnemyRank >= 0 ? `角色乙：「${REGULAR_ENEMY_EXAMPLES[firstEnemyRank].replace(/^例：「|」$/g, '')}」` : '';
  const sample = [allyNames.length && '角色甲：「喘口气，我还能站住。」', enemySample, chargeSample].filter(Boolean).join('\n') || '角色甲：「……」';
  const lengthHint = chargeReady.length === speakers.length && chargeSample ? '' : '（每人1~2句）';
  return [
    '刚才发生的事：\n' + eventLines,
    '请让「本次可发言角色」基于此刻局势与身份各自说一句贴合当下处境的台词' + lengthHint + '：\n' + cues.join('\n'),
    formatHead + '\n' + sample,
  ].join('\n\n');
}

export function buildDialogueMessages(config, frame, request, context = []) {
  const { units, speakers } = frame;
  const field = units.map(u => {
    const buffs = [...new Set((u.buffs || []).map(narrativeStatusName).filter(Boolean))];
    const side = u.side === 'hero' ? '我方' : '敌方（' + TIER_LABELS[enemyRankOf(u)] + '）';
    return [u.label, side, narrativeHealth(u), u.shield > 0 ? '有护盾' : '', ...buffs].filter(Boolean).join(' · ');
  });
  const personas = units.flatMap(unit => (config.characterPrompts || [])
    .filter(p => p?.prompt?.trim() && ((p.id && p.id === unit.id) || (!p.id && (p.name === unit.name || p.name === unit.label || p.name === unit.name + '（' + unit.id + '）'))))
    .map(p => unit.label + '：' + p.prompt.trim()));
  const system = [
    '【全局扮演要求】\n' + (config.systemPrompt?.trim() || DEFAULT_SYSTEM_PROMPT),
    personas.length && '【出战角色补充人设】\n' + personas.join('\n'),
  ].filter(Boolean).join('\n\n');
  const speakerList = [...new Set(speakers.map(u => u.label))].join('、');
  const rename = inWorldRenameOf(units, speakers);
  const user = [
    '【当前战场】\n' + field.join('\n'),
    '【战况】\n' + ((frame.digest || '').trim() || '刚进入交战。'),
    '【本次可发言角色】\n' + speakerList,
    '【本次发言任务】\n' + buildTaskSection(request, speakers, rename) + (rename ? '\n\n' + NUMBERING_NOTE : ''),
  ].join('\n\n');
  const messages = [{ role: 'system', content: system }, ...context, { role: 'user', content: user }];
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
