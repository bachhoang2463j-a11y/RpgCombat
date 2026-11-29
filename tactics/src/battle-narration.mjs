// 按结算顺序收集当前批次可发言的角色与事实，主动和反应各用独立配额。
import { describeCast, describeHealing } from './battle-digest.mjs';
import { injuryOf } from './battle-narrative.mjs';

const tierRank = { '精英': 1, '首领': 2 };

export function collectBattleNarration({ units, playerId, events, reports, allyAutoSpeak, enemyAutoSpeak, state = { spoken: new Set() } }) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const alive = units.filter(u => u.hp > 0 && (!u.status || u.status === 'active'));
  const friends = alive.filter(u => u.side === 'hero' && !u.isSummon);
  const wise = alive.filter(u => u.side === 'enemy' && u.isWise);
  const strongest = Math.max(0, ...wise.map(u => tierRank[u.level] || 0));
  const adverse = enemyAutoSpeak ? wise.filter(u => (tierRank[u.level] || 0) === strongest) : [];
  const speakerIds = new Set(), facts = new Set();
  const nameOf = id => byId.get(id)?.label || '一名战斗者';
  const enabled = u => u && (u.side === 'hero' ? allyAutoSpeak && !u.isSummon : enemyAutoSpeak && u.isWise);
  const regular = u => enabled(u) && u.hp > 0 && (u.side !== 'hero' || u.id !== playerId);
  function add(text, candidates) {
    const speakers = candidates.filter(Boolean);
    if (!text || !speakers.length) return;
    for (const u of speakers) speakerIds.add(u.id);
    facts.add(text);
  }
  function first(kind, unit) {
    const key = kind + ':' + unit.id;
    if (state.spoken.has(key)) return false;
    state.spoken.add(key);
    return true;
  }
  const entries = [...events.map(ev => ({ order: ev.seq, actionId: ev.actionId, ev })), ...reports].sort((a, b) => a.order - b.order);
  const kanpoByReaction = new Map(events.filter(e => e.type === 'kanpo-resolved' && e.reactionUsed)
    .map(e => [e.reactionUsed.eventId, e]));
  for (const { ev, fact, actionId, reactionId } of entries) {
    if (state.actionId !== actionId) {
      state.actionId = actionId;
      state.actorId = null;
      state.spoken.clear();
    }
    if (ev) {
      const unit = byId.get(ev.unitId);
      if (ev.type === 'main-point-received' && ev.natural) {
        state.actorId = ev.unitId;
      } else if (ev.type === 'unit-down' && unit?.side === 'hero' && enabled(unit)) {
        add(unit.label + (ev.status === 'dead' ? ' 阵亡' : ' 倒下'), [unit, ...friends.filter(u => u.id !== unit.id)]);
      } else if (ev.type === 'unit-down' && unit?.side === 'enemy' && unit.isWise && enemyAutoSpeak) {
        add(unit.label + ' 阵亡', wise.filter(u => u.id !== unit.id));
      } else if (ev.type === 'fatal-prevented' && unit?.side === 'hero' && enabled(unit)) {
        add(unit.label + ' 躲过致命伤', [unit]);
      } else if (ev.type === 'effect-resolved' && ev.kind === 'heal' && ev.value > 0 && ev.casterId !== ev.targetId) {
        const healer = byId.get(ev.casterId), target = byId.get(ev.targetId);
        if (healer?.side === 'hero' && target?.side === 'hero' && enabled(target)) {
          add(describeHealing(nameOf, healer.id, target.id, true, ev.overheal > 0), [regular(healer) ? healer : null, target]);
        }
      }
      continue;
    }
    if (fact.kind === 'action-start') {
      state.actorId = fact.targetId;
    } else if (fact.kind === 'cast') {
      const caster = byId.get(fact.casterId);
      if (!caster || fact.phase === '准备') continue;
      const text = describeCast(fact, nameOf);
      if (fact.phase === '反应') {
        const kanpo = kanpoByReaction.get(reactionId), attacker = byId.get(kanpo?.casterId);
        const reacts = caster.side === 'hero' && byId.get(state.actorId)?.side === 'enemy' && enabled(caster) && first('reaction', caster);
        if (reacts) add(text, [caster]);
        if (kanpo && attacker) add(caster.label + ' 看破了 ' + attacker.label + ' 的术式',
          [reacts ? caster : null, enabled(attacker) ? attacker : null]);
      } else {
        if (fact.isAttack && !fact.isItem && regular(caster) && first('attack', caster)) add(text, [caster]);
        if (fact.tier && caster.side === 'hero' && adverse.length) {
          const highlighted = state.highlighted ||= new Set();
          const key = JSON.stringify([caster.id, fact.skillKey]);
          if (!highlighted.has(key)) {
            highlighted.add(key);
            add(text, adverse);
          }
        }
      }
    } else if (fact.kind === 'fatal-prevented') {
      const unit = byId.get(fact.targetId);
      if (unit?.side === 'hero' && enabled(unit)) add(unit.label + ' 躲过致命伤', [unit]);
    }
    const v = fact.vitals, unit = byId.get(fact.targetId);
    if (v && unit?.side === 'enemy' && enabled(unit) && unit.hp > 0 && v.maxHp > 0 && v.hpAfter > 0
      && v.hpAfter * 10 <= v.maxHp * 3 && v.hpBefore * 10 > v.maxHp * 3) {
      const warned = state.wounded ||= new Set();
      if (!warned.has(unit.id)) {
        warned.add(unit.id);
        add(unit.label + ' 伤势恶化：' + injuryOf(v.hpAfter, v.maxHp), [unit]);
      }
    }
  }
  return speakerIds.size ? { kind: 'auto', speakerIds: [...speakerIds], facts: [...facts] } : null;
}
