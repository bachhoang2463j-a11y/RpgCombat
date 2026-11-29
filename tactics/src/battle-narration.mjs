// 按结算顺序收集当前批次可发言的角色与简洁动向，主动回合开始和反应各用独立配额。
import { enemyRankOf, injuryOf } from './battle-narrative.mjs';

export function collectBattleNarration({ units, playerId, events, reports, allyAutoSpeak, enemyAutoSpeak,
  allyFirstAttack, allyFirstSupport, allyChargeRelease, enemyFirstAttack, enemyChargeFull, state = { spoken: new Set() }, trace }) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const alive = units.filter(u => u.hp > 0 && (!u.status || u.status === 'active'));
  const friends = alive.filter(u => u.side === 'hero' && !u.isSummon);
  const wise = alive.filter(u => u.side === 'enemy' && u.isWise);
  const strongest = Math.max(0, ...wise.map(enemyRankOf));
  const adverse = enemyAutoSpeak ? wise.filter(u => enemyRankOf(u) === strongest) : [];
  const speakerIds = new Set(), facts = new Set(), tierCasts = [], chargeReadyIds = new Set();
  const nameOf = id => byId.get(id)?.label || '一名战斗者';
  const sideOf = u => u?.side === 'hero' ? '我方' : '敌方';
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
  function describeDown(unit, ev) {
    const dead = ev.status === 'dead' || unit.status === 'dead' || unit.side === 'enemy';
    const killer = ev.sourceId && ev.sourceId !== unit.id ? byId.get(ev.sourceId) : null;
    const victim = sideOf(unit) + ' ' + unit.label;
    if (killer) return victim + ' 刚刚被 ' + sideOf(killer) + ' ' + killer.label + (dead ? ' 击杀' : ' 击倒');
    const reason = ev.cause === 'dot' ? '因持续毒燃伤势' : ev.cause === 'selfdestruct' ? '被自爆余波波及' : '伤重';
    return victim + ' 刚才' + reason + (dead ? '阵亡' : '倒下');
  }
  const entries = [...events.map(ev => ({ order: ev.seq, actionId: ev.actionId, ev })), ...reports].sort((a, b) => a.order - b.order);
  const kanpoByReaction = new Map(events.filter(e => e.type === 'kanpo-resolved' && e.reactionUsed)
    .map(e => [e.reactionUsed.eventId, e]));
  for (const { ev, fact, actionId, reactionId } of entries) {
    if (state.actionId !== actionId) {
      state.actionId = actionId;
      state.actorId = state.turnActorId = null;
      state.spoken.clear();
    }
    if (ev) {
      const unit = byId.get(ev.unitId);
      if (ev.type === 'main-point-received') {
        state.actorId = ev.unitId;
        if (ev.natural) {
          state.turnActorId = ev.unitId;
          if (regular(unit)) add('轮到' + sideOf(unit) + ' ' + unit.label + ' 行动（回合开始）', [unit]);
        }
      } else if (ev.type === 'charge-gained' && ev.full && enemyAutoSpeak && enemyChargeFull && wise.includes(unit)) {
        add('敌方 ' + unit.label + ' 的【' + ev.skillName + '】已蓄势就绪。', [unit]);
        chargeReadyIds.add(unit.id);
      } else if (ev.type === 'unit-down' && unit?.side === 'hero' && enabled(unit)) {
        add(describeDown(unit, ev), [unit, ...friends.filter(u => u.id !== unit.id)]);
      } else if (ev.type === 'unit-subdued' && unit?.side === 'enemy') {
        trace?.({ event: '敌方制服', target: unit.label, decision: '制服不是击杀，不触发死亡旁白' });
      } else if (ev.type === 'unit-down' && unit?.side === 'enemy') {
        const killer = ev.sourceId ? byId.get(ev.sourceId) : null;
        const heroSpeakers = killer?.side !== 'hero' ? [] : killer.id === playerId && allyAutoSpeak
          ? friends.filter(u => u.id !== playerId) : regular(killer) ? [killer] : [];
        const enemySpeakers = unit.isWise && enemyAutoSpeak ? wise.filter(u => u.id !== unit.id) : [];
        const speakers = [...heroSpeakers, ...enemySpeakers];
        trace?.({ event: '敌方击杀', target: unit.label, source: ev.sourceId ? nameOf(ev.sourceId) : null,
          targetIsWise: Boolean(unit.isWise), decision: !enemyAutoSpeak ? '敌方旁白不可用' : !unit.isWise ? '死者无智慧标签'
            : !enemySpeakers.length ? '无存活智慧队友' : '选中发言者', candidates: enemySpeakers.map(u => u.label) });
        if (speakers.length) add(describeDown(unit, ev), speakers);
      } else if (ev.type === 'fatal-prevented' && unit?.side === 'hero' && enabled(unit)) {
        add(sideOf(unit) + ' ' + unit.label + ' 刚才从致命一击中撑住了', [unit]);
      } else if (ev.type === 'effect-resolved' && ev.kind === 'heal' && ev.value > 0 && ev.casterId !== ev.targetId) {
        const healer = byId.get(ev.casterId), target = byId.get(ev.targetId);
        if (healer?.side === 'hero' && target?.side === 'hero' && enabled(target)) {
          add('我方 ' + healer.label + ' 刚才治疗了 ' + target.label + (ev.overheal > 0 ? '并附加上护盾' : ''),
            [regular(healer) ? healer : null, target]);
        }
      }
      continue;
    }
    if (fact.kind === 'action-start') {
      state.actorId = state.turnActorId = fact.targetId;
    } else if (fact.kind === 'cast') {
      const caster = byId.get(fact.casterId);
      if (!caster) continue;
      if (caster.id === state.turnActorId && (fact.phase === '施展' || fact.phase === '使用' || fact.phase === '释放')) {
        const ally = caster.side === 'hero';
        const attack = fact.actionKind === 'main' && first('attack', caster) && (ally ? allyFirstAttack : enemyFirstAttack);
        const support = ally && fact.actionKind === 'aux' && first('support', caster) && allyFirstSupport;
        const release = ally && fact.phase === '释放' && allyChargeRelease;
        if (enabled(caster) && (attack || support || release)) {
          const speakers = ally && caster.id === playerId ? friends.filter(u => u.id !== playerId) : [regular(caster) ? caster : null];
          const subject = sideOf(caster) + ' ' + caster.label;
          const skill = '【' + fact.skillName + '】';
          if (attack) add(subject + ' 本回合首次攻击，使用了' + skill, speakers);
          if (support) add(subject + ' 本回合首次辅助，使用了' + skill, speakers);
          if (release) add(subject + ' 刚才释放了蓄力技能' + skill, speakers);
        }
      }
      if (caster.side === 'hero' && fact.phase !== '反应' && trace) {
        const key = JSON.stringify([caster.id, fact.skillKey]);
        const decision = !fact.tier ? '技能没有高阶／传奇标签'
          : !enemyAutoSpeak ? '敌方旁白不可用' : !adverse.length ? '无存活智慧敌人'
            : state.highlighted?.has(key) ? '本场同一术式已触发' : '选中发言者';
        trace({ event: '我方施术', caster: caster.label, skill: fact.skillName, tier: fact.tier, phase: fact.phase,
          decision, candidates: adverse.map(u => u.label) });
      }
      if (fact.tier && fact.phase !== '反应' && caster.side === 'hero' && adverse.length) {
        const highlighted = state.highlighted ||= new Set();
        const key = JSON.stringify([caster.id, fact.skillKey]);
        if (!highlighted.has(key)) {
          highlighted.add(key);
          const ally = regular(caster) ? caster : null;
          for (const speaker of [ally, ...adverse]) if (speaker) speakerIds.add(speaker.id);
          tierCasts.push({ caster: caster.label, skill: fact.skillName, tier: fact.tier, damageType: fact.damageType,
            preparing: fact.phase === '准备', isAttack: Boolean(fact.isAttack), isItem: fact.isItem, ally: ally?.label, enemies: adverse.map(u => u.label), enemyRank: strongest });
          continue;
        }
      }
      if (fact.phase === '准备') continue;
      if (fact.phase === '反应') {
        const kanpo = kanpoByReaction.get(reactionId), attacker = byId.get(kanpo?.casterId);
        const reacts = caster.side === 'hero' && byId.get(state.actorId)?.side === 'enemy' && enabled(caster) && first('reaction', caster);
        if (kanpo && attacker) {
          add(sideOf(caster) + ' ' + caster.label + ' 用【' + fact.skillName + '】看破并化解了' + sideOf(attacker) + ' ' + attacker.label + ' 的攻势',
            [reacts ? caster : null, enabled(attacker) ? attacker : null]);
        } else if (reacts) {
          add(sideOf(caster) + ' ' + caster.label + ' 触发反应技【' + fact.skillName + '】应对来袭', [caster]);
        }
      }
    } else if (fact.kind === 'fatal-prevented') {
      const unit = byId.get(fact.targetId);
      if (unit?.side === 'hero' && enabled(unit)) add(sideOf(unit) + ' ' + unit.label + ' 刚才从致命一击中撑住了', [unit]);
    }
    const v = fact.vitals, unit = byId.get(fact.targetId);
    if (v && unit?.side === 'enemy' && enabled(unit) && unit.hp > 0 && v.maxHp > 0 && v.hpAfter > 0
      && v.hpAfter * 10 <= v.maxHp * 3 && v.hpBefore * 10 > v.maxHp * 3) {
      const warned = state.wounded ||= new Set();
      if (!warned.has(unit.id)) {
        warned.add(unit.id);
        add('敌方 ' + unit.label + ' 伤势恶化至' + injuryOf(v.hpAfter, v.maxHp), [unit]);
      }
    }
  }
  return speakerIds.size ? { kind: 'auto', speakerIds: [...speakerIds], facts: [...facts],
    ...(tierCasts.length ? { tierCasts } : {}), ...(chargeReadyIds.size ? { chargeReadyIds: [...chargeReadyIds] } : {}) } : null;
}
