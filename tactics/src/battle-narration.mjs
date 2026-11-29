// 对一次已结算行动收集可发言角色与事实；写作要求由对话预设提供。
import { describeCast, describeCharge, describeHealing } from './battle-digest.mjs';
import { injuryOf } from './battle-narrative.mjs';

const tierRank = { '精英': 1, '首领': 2 };

export function collectBattleNarration({ units, playerId, events, reports, allyAutoSpeak, enemyAutoSpeak }) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const alive = units.filter(u => u.hp > 0 && (!u.status || u.status === 'active'));
  const friends = alive.filter(u => u.side === 'hero' && !u.isSummon);
  const wise = alive.filter(u => u.side === 'enemy' && u.isWise);
  const strongest = Math.max(0, ...wise.map(u => tierRank[u.level] || 0));
  const adverse = enemyAutoSpeak ? wise.filter(u => (tierRank[u.level] || 0) === strongest) : [];
  const speakerIds = new Set(), facts = new Set();
  const nameOf = id => byId.get(id)?.label || '一名战斗者';
  const enabled = u => u && (u.side === 'hero' ? allyAutoSpeak : enemyAutoSpeak && u.isWise);
  const regularAlly = u => allyAutoSpeak && u?.side === 'hero' && u.id !== playerId && u.hp > 0;
  function add(text, candidates) {
    const speakers = candidates.filter(Boolean);
    if (!text || !speakers.length) return;
    for (const u of speakers) speakerIds.add(u.id);
    facts.add(text);
  }
  const entries = [...events.map(ev => ({ order: ev.seq, ev })), ...reports].sort((a, b) => a.order - b.order);
  const healedAttacks = new Set(events.filter(e => e.type === 'effect-resolved' && e.kind === 'heal' && (e.value > 0 || e.overheal > 0)).map(e => e.attackId));
  for (const { ev, fact, attackId } of entries) {
    if (ev) {
      const unit = byId.get(ev.unitId);
      if (ev.type === 'main-point-received' && ev.natural && unit?.side === 'enemy' && enabled(unit) && unit.hp > 0) {
        add(unit.label + ' 开始行动', [unit]);
      } else if (ev.type === 'unit-down' && unit?.side === 'hero' && allyAutoSpeak && !unit.isSummon) {
        add(unit.label + (ev.status === 'dead' ? ' 阵亡' : ' 倒下'), [unit, ...friends.filter(u => u.id !== unit.id)]);
      } else if (ev.type === 'unit-down' && unit?.side === 'enemy' && unit.isWise && enemyAutoSpeak) {
        add(unit.label + ' 阵亡', wise.filter(u => u.id !== unit.id));
      } else if (ev.type === 'fatal-prevented' && unit?.side === 'hero' && allyAutoSpeak) {
        add(unit.label + ' 躲过致命伤', [unit]);
      } else if (ev.type === 'effect-resolved' && ev.kind === 'heal' && (ev.value > 0 || ev.overheal > 0) && allyAutoSpeak) {
        const healer = byId.get(ev.casterId), target = byId.get(ev.targetId);
        if (healer && target?.side === 'hero') add(describeHealing(nameOf, healer.id, target.id, ev.value > 0, ev.overheal > 0),
          [regularAlly(healer) ? healer : null, target]);
      } else if (ev.type === 'kanpo-resolved') {
        const caster = byId.get(ev.casterId), responder = byId.get(ev.responderId);
        if (caster && responder) add(responder.label + ' 看破了 ' + caster.label + ' 的术式', [enabled(responder) ? responder : null, enabled(caster) ? caster : null]);
      } else if (ev.type === 'charge-gained' && (ev.current === 1 || ev.full) && enabled(unit)) {
        add(describeCharge(ev, nameOf), [unit]);
      }
      continue;
    }
    if (fact.kind === 'cast') {
      const caster = byId.get(fact.casterId);
      if (!caster) continue;
      const text = describeCast(fact, nameOf);
      if (fact.phase === '准备' || fact.phase === '释放') {
        add(text, [enabled(caster) && (caster.side !== 'hero' || caster.id !== playerId) ? caster : null,
          ...(fact.tier && caster.side === 'hero' ? adverse : [])]);
      }
      if (fact.phase !== '准备' && fact.tier) {
        add(text, [regularAlly(caster) || (caster.side === 'enemy' && enabled(caster)) ? caster : null,
          ...(caster.side === 'hero' ? adverse : [])]);
      } else if (fact.phase === '施展' || fact.phase === '使用') {
        if (!healedAttacks.has(attackId) && regularAlly(caster)) add(text, [caster]);
      }
    } else if (fact.kind === 'fatal-prevented') {
      const unit = byId.get(fact.targetId);
      if (unit?.side === 'hero' && allyAutoSpeak) add(unit.label + ' 躲过致命伤', [unit]);
    } else if (fact.kind === 'preparation-ready') {
      const unit = byId.get(fact.targetId);
      if (enabled(unit) && (unit.side !== 'hero' || unit.id !== playerId)) add(unit.label + ' 的术式蓄势就绪', [unit]);
    }
    const v = fact.vitals, unit = byId.get(fact.targetId);
    if (v && unit?.side === 'enemy' && enabled(unit) && unit.hp > 0 && v.maxHp > 0 && v.hpAfter > 0
      && v.hpAfter * 10 < v.maxHp * 3 && v.hpBefore * 10 >= v.maxHp * 3) {
      add(unit.label + ' 伤势恶化：' + injuryOf(v.hpAfter, v.maxHp), [unit]);
    }
  }
  return speakerIds.size ? { kind: 'auto', speakerIds: [...speakerIds], facts: [...facts] } : null;
}
