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
