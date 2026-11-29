import { EFFECT_DEFINITIONS } from './effect-definitions.mjs';
import { ROUND_TIME } from './scheduler.mjs';

const keyKinds = new Set(['down', 'revive', 'subdued', 'evacuated', 'fatal-prevented', 'self-destruct-hit']);
const attackKinds = new Set(['cast', 'hit', 'dodge', 'counter-hit', 'heal', 'buff', 'shield', 'effect-miss', 'cast-prevented', 'cost', 'displacement']);
const start = /^t=([\d.]+) · (.+) 行动$/;
const end = /^t=([\d.]+) · (.+) 行动结束$/;

export function groupBattleHistory(lines, entries = []) {
  const rounds = [];
  let time = 0, round, card;
  lines.forEach((text, index) => {
    const meta = entries[index] || {};
    if (meta.hidden) return;
    const fact = meta.fact || {};
    const startLine = text.match(start), endLine = text.match(end);
    time = meta.at ?? (startLine || endLine ? Number((startLine || endLine)[1]) : time);
    const key = Math.max(1, Math.ceil((time - 1e-9) / ROUND_TIME));
    if (round?.key !== key) { rounds.push(round = { key, cards: [] }); card = null; }
    const dialogue = fact.kind === 'dialogue' || text.startsWith('[对话]');
    const breakShield = fact.vitals?.shieldBefore > 0 && fact.vitals.shieldAfter === 0;
    const critical = keyKinds.has(fact.kind) || breakShield || meta.event?.type === 'barrier-removed' && meta.event.reason === 'broken'
      || (!meta.fact && /倒地|阵亡|死亡|复活|自爆|被制服|撤离|结界.*破碎|破盾/.test(text));
    const field = !dialogue && !critical && (['region-created', 'region-expired', 'barrier-created', 'obstacle-destroyed'].includes(meta.event?.type)
      || (meta.event?.type === 'barrier-removed' && meta.event.reason !== 'broken')
      || (!meta.event && /^(?:地形破坏|.*(?:领域|结界)【)/.test(text)));
    const cast = fact.kind === 'cast' || !meta.fact && /施展【|释放【|使用【|反应 · /.test(text);
    const action = !!startLine || fact.kind === 'action-start';
    const ending = !!endLine || fact.kind === 'action-end';
    const combat = !dialogue && (critical || cast || attackKinds.has(fact.kind) || !!meta.attackId || /借机攻击|护盾|治疗|命中|反击|看破|结界|保护|伤害|消耗：/.test(text));
    const tone = /看破|驱散|净化/.test(text) ? 'counter' : /治疗|恢复|复活/.test(text) ? 'heal'
      : /护盾|结界|保护/.test(text) ? 'shield' : /伤害|命中|背袭|暴击|自爆|碰撞/.test(text) || fact.kind === 'hit' ? 'hit'
      : fact.kind === 'buff' ? (fact.value < 0 ? 'debuff' : 'buff')
      : fact.kind === 'cost' ? 'cost' : 'plain';
    const parsed = dialogue && text.match(/^\[对话\]\s*([^「『“"：:]+)[：:]\s*(.*)$/u);
    const row = { text, fact, event: meta.event, index, dialogue, combat, critical: !dialogue && critical, field, tone,
      speaker: parsed?.[1]?.trim(), speech: dialogue ? parsed?.[2] || text.slice(4).trim() : '' };
    const scope = meta.reactionId || meta.attackId || meta.actionId;
    if (!card || dialogue || action || cast || card.scope !== scope || meta.actionId !== card.actionId || card.rows[0].dialogue) {
      round.cards.push(card = { scope, actionId: meta.actionId, rows: [row] });
    } else card.rows.push(row);
    if (ending || dialogue) card = null;
  });
  return rounds;
}

export function filterBattleHistory(rounds, filter) {
  if (filter === 'all') return rounds;
  return rounds.map(round => ({ ...round, cards: round.cards.flatMap(card => {
    const rows = card.rows.filter(row => filter === 'dialogue' ? row.dialogue : filter === 'combat' ? row.combat : row.critical);
    return rows.length ? [{ ...card, head: card.rows[0], rows }] : [];
  }) })).filter(round => round.cards.length);
}

const NOISE_LINE_RE = /^(?:消耗：无|准备时已支付费用，本次不再扣费|没有负面状态可驱散)$|隐匿急袭已释放，攻击力加成消失|·\s*(?:行动|闪避|闪现)奖励\s*·\s*TP/;
const ACTION_COST_TOKEN_RE = /^(?:主行动|专用主行动|辅助行动|万能行动)-\d+$/;

function cleanCostLine(text, hasCastHead) {
  let body = text.replace(/^.+?\s*·\s*【[^】]+】消耗：/, '消耗：');
  if (!body.startsWith('消耗：')) return hasCastHead ? text.replace(/^.+?\s*·\s*【[^】]+】/, '') : text;
  const parts = body.slice(3).split(/\s*·\s*/).filter(p => p && !ACTION_COST_TOKEN_RE.test(p));
  return parts.length ? '消耗：' + parts.join(' · ') : '';
}

function cleanHistoryRowText(row, hasCastHead) {
  const kind = row.fact?.kind;
  if (kind === 'action-start' || kind === 'action-end' || start.test(row.text) || end.test(row.text)) return '';
  if (hasCastHead && kind === 'cast') return '';
  if (kind === 'reward' || NOISE_LINE_RE.test(row.text)) return '';
  let t = row.text.replace(/^t=[\d.]+\s*·\s*/, '');
  if (kind === 'cost' || /【[^】]+】消耗：/.test(t)) return cleanCostLine(t, hasCastHead);
  t = t.replace(/（已满，待施放【[^】]+】）/g, '（充能已满）')
    .replace(/\(可叠加\)/g, '')
    .replace(/（职业被动）/g, '');
  if (kind === 'hit' || kind === 'counter-hit' || kind === 'self-destruct-hit') {
    if (hasCastHead) t = t.replace(/^.+?\s*·\s*.+?\s*→\s*/, '命中 ');
    t = t.replace(/\s*·\s*护盾 0→0/g, '').replace(/\s*·\s*TP \d+→\d+/g, '');
  }
  return t.trim();
}

export function compactHistoryRounds(rounds) {
  return rounds.map(round => {
    const cards = round.cards.flatMap(card => {
      const head = card.head || card.rows[0];
      const hasCastHead = !!(head?.fact?.kind === 'cast' && head?.fact?.skillName);
      const out = [];
      for (const row of card.rows) {
        if (row.dialogue) { out.push(row); continue; }
        const text = cleanHistoryRowText(row, hasCastHead);
        if (!text) continue;
        const fact = row.fact;
        const prev = out.at(-1);
        if (fact?.kind === 'buff' && prev?.fact?.kind === 'buff' && prev.fact.tag === fact.tag
          && prev.fact.value === fact.value && prev.fact.turns === fact.turns) {
          const targetName = text.split(/\s+/)[0];
          if (targetName && !prev._targets.includes(targetName)) prev._targets.push(targetName);
          const sign = fact.value < 0 ? '' : '+';
          const detail = fact.tag + ' ' + sign + fact.value + '（' + fact.turns + '回）';
          const names = prev._targets;
          prev.text = (names.length > 2 ? names[0] + ' 等' + names.length + '人' : names.join('、')) + ' · ' + detail;
          prev.tooltip = names.join('、');
          continue;
        }
        const item = { ...row, text };
        if (fact?.kind === 'buff') item._targets = [text.split(/\s+/)[0]].filter(Boolean);
        out.push(item);
      }
      if (!out.length) return [];
      return [{ ...card, head, rows: out }];
    });
    return cards.length ? [{ ...round, cards }] : [];
  }).flat();
}

const ESC_HTML = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const HISTORY_TONE_ICON = { hit: '💥', heal: '💚', shield: '🛡️', counter: '✨', buff: '📈', debuff: '📉', cost: '⬇️' };
const LEADING_ICON_RE = /^((?:[\u{1F300}-\u{1FAFF}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}](?:\uFE0F)?)(?:\u200D[\u{1F300}-\u{1FAFF}\u{2300}-\u{27BF}\u{2B00}-\u{2BFF}](?:\uFE0F)?)*)\s+/u;
const HISTORY_ACTION_PREFIX_RULES = [
  { test: (t) => t.startsWith('弹药：【'), icon: '🔹', tone: 'ammo' },
  { test: (t) => t.startsWith('施展材料：'), icon: '🧪', tone: 'cost' },
  { test: (t, k) => k === 'dodge' || /闪避了|闪避成功|闪避奖励|\s闪避$/.test(t), icon: '💨', tone: 'dodge' },
  { test: (t, k) => k === 'effect-miss' || k === 'cast-prevented' || /妨害随攻击一同落空|未能施加到|免疫了|免疫眩晕|被场地结界拦截|推动 .+ 失败|目标不合法|取消准备|无法力可供抽取|已耗尽，重施不恢复|没有负面状态可驱散|未增加行动点/.test(t), icon: '🚫', tone: 'miss' },
  { test: (t) => /(?:·\s*|^\s*|\s)中毒(?:[-\s(]|$)|被淬毒|毒素侵蚀/.test(t), icon: '🧪', tone: 'debuff' },
  { test: (t) => /(?:·\s*|^\s*|\s)燃烧(?:[-\s]|$)|灼烧/.test(t), icon: '🔥', tone: 'debuff' },
  { test: (t) => /被击晕|眩晕了|麻痹第\d+层|麻痹僵直/.test(t), icon: '💫', tone: 'debuff' },
  { test: (t) => /再动\s*\+|万能行动点|加速库存/.test(t), icon: '⚡', tone: 'buff' },
  { test: (t) => /进入冷却|冷却结束|声明蓄力|驻足咏唱|蓄力−|充能/.test(t), icon: '⏳', tone: 'plain' },
  { test: (t, k) => k === 'leech' || /【吸血】/.test(t), icon: '🩸', tone: 'heal' },
  { test: (t) => /恢复\s+\d+\s+MP|抽取\s+\d+\s+MP|回防聚气/.test(t), icon: '💧', tone: 'buff' },
  { test: (t) => /恢复\s+\d+\s+TP|法力回响|闪现奖励/.test(t), icon: '⚡', tone: 'buff' },
  { test: (t) => /隐匿[-+]|隐匿值/.test(t), icon: '🌫️', tone: 'buff' },
  { test: (t) => /【暴露】|仇恨[+-]/.test(t), icon: '🎯', tone: 'debuff' },
  { test: (t) => /防卫姿态|反击架势|免伤：/.test(t), icon: '🛡️', tone: 'shield' },
  { test: (t) => /借机攻击/.test(t), icon: '⚔️', tone: 'hit' },
  { test: (t) => /召唤了/.test(t), icon: '✨', tone: 'buff' },
  { test: (t) => /整备，祛除/.test(t), icon: '✨', tone: 'heal' },
  { test: (t, k) => k === 'displacement' || /\s(?:背起|放下|推动)\s/.test(t), icon: '🔀', tone: 'plain' },
  { test: (t) => /传令集火/.test(t), icon: '🎯', tone: 'plain' },
  { test: (t) => /触发职业被动|获得【.+】特性|被施加【/.test(t), icon: '✨', tone: 'buff' },
];

export function resolveHistoryPrefix(row) {
  const text = String(row?.text || '');
  const tone = row?.tone || 'plain';
  const kind = row?.fact?.kind;
  const lead = text.match(LEADING_ICON_RE);
  if (lead) return { icon: lead[1], tone, body: text.slice(lead[0].length) };
  if (kind === 'hit' || kind === 'counter-hit' || kind === 'self-destruct-hit') return { icon: '💥', tone: 'hit', body: text };
  if (kind === 'cost') return { icon: '⬇️', tone: 'cost', body: text };
  for (const rule of HISTORY_ACTION_PREFIX_RULES) {
    if (rule.test(text, kind)) return { icon: rule.icon, tone: rule.tone, body: text };
  }
  if (HISTORY_TONE_ICON[tone]) return { icon: HISTORY_TONE_ICON[tone], tone, body: text };
  return { icon: '', tone, body: text };
}

function classifyTagTone(name) {
  if (/^(?:中毒|淬毒|毒素|被淬毒)$/.test(name)) return 'poison';
  if (/^(?:燃烧|灼烧|自爆)/.test(name)) return 'hazard';
  if (/^(?:眩晕|麻痹|被击晕)/.test(name) || name === '避') return 'stun';
  return EFFECT_DEFINITIONS[name]?.debuff || name === '仇恨' ? 'control' : 'boon';
}

const HISTORY_STAT_TAGS = Object.keys(EFFECT_DEFINITIONS).filter(tag => EFFECT_DEFINITIONS[tag].kind === 'buff').join('|');
const HISTORY_TOKEN_RE = new RegExp([
  String.raw`(【[^】]+】)(?:[ \t]*[+−-]\d+(?:\.\d+)?(?![\d.]|[ \t]*HP)|(?<=【暴露】) · 当前 \d+ 层)?`,
  String.raw`(?<![^\s·])(${HISTORY_STAT_TAGS}|仇恨|隐匿|再动|附加威力|避)[ \t]*[+−-]\d+(?:\.\d+)?(?![\d.]|[ \t]*HP)`,
  String.raw`(?<![^\s·])(中毒|燃烧|灼烧)(?:\(可叠加\))?(?:[ \t]*(-\d+[ \t]*HP)|[ \t]+\d+)?(?=[\s，。！,.-]|$)`,
  String.raw`(被淬毒|被击晕|眩晕了|麻痹第\d+层|麻痹僵直|免伤：当前整技累计额度 \d+)`,
  String.raw`(?:碰撞)?(?<![A-Za-z])-\d+\s*HP|碰撞-\d+|反弹\s+\d+\s*HP`,
].join('|'), 'g');

const historyTagHtml = (tone, html) => '<span class="t-history-ktag t-ktag-' + tone + '">' + html + '</span>';
const historyDamageHtml = text => '<span class="t-history-dmg">' + ESC_HTML(text) + '</span>';

export function formatHistoryTextHtml(text) {
  const src = String(text || '');
  let out = '';
  let last = 0;
  for (const m of src.matchAll(HISTORY_TOKEN_RE)) {
    const idx = m.index;
    if (idx > last) out += ESC_HTML(src.slice(last, idx));
    const [token, bracketed, stat, dot, dotDamage, status] = m;
    if (bracketed) {
      const inner = bracketed.slice(1, -1);
      const before = src.slice(0, idx);
      const after = src.slice(idx + token.length);
      const isAmmoOrRef = /(?:^|[\s：:])弹药：\s*$/.test(before)
        || (/的\s*$/.test(before) && /^(?:进入冷却|冷却结束)/.test(after))
        || /撤销\s*$/.test(before);
      if (isAmmoOrRef) out += '<span class="t-history-ammo">' + ESC_HTML(token) + '</span>';
      else out += historyTagHtml(classifyTagTone(inner), ESC_HTML(token));
    } else if (dotDamage) {
      out += historyTagHtml(classifyTagTone(dot), ESC_HTML(token.slice(0, -dotDamage.length)) + historyDamageHtml(dotDamage));
    } else if (stat || dot || status) {
      out += historyTagHtml(classifyTagTone(stat || dot || status), ESC_HTML(token));
    } else {
      const prefix = token.match(/^(碰撞|反弹\s+)/)?.[0] || '';
      out += ESC_HTML(prefix) + historyDamageHtml(token.slice(prefix.length));
    }
    last = idx + token.length;
  }
  if (last < src.length) out += ESC_HTML(src.slice(last));
  return out;
}

export function formatHistoryRowHtml(row) {
  const { icon, tone, body } = resolveHistoryPrefix(row);
  const tag = icon
    ? '<i class="t-history-tag t-history-tag-' + ESC_HTML(tone) + '" aria-hidden="true"><b class="t-history-tag-ico">▸</b>' + icon + '</i>'
    : '';
  return tag + '<span>' + formatHistoryTextHtml(body) + '</span>';
}
