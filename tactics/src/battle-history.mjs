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
      : /护盾|结界|保护/.test(text) ? 'shield' : /伤害|命中|背袭|暴击|自爆|碰撞/.test(text) || fact.kind === 'hit' ? 'hit' : 'plain';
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
