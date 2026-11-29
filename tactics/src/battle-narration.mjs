// 对同一结算批次收集旁白，不凭日志文案判断状态或选招。
const TASK = {
  ally: '友方行动：请让行动者就刚完成的行动说一句话。',
  down: '倒下：请让本次倒下的角色在力竭的一刻说一句话，并让指定的在场队友回应。',
  fatal: '保命：请让刚躲过致命伤的角色就死里逃生说一句话。',
  heal: '治疗：请让指定的施治者和实际受到治疗的角色就这次治疗说话。',
  kanpo: '看破：请让指定的看破者和被看破者就这次术式被化解说话。',
  enemy: '敌方自然行动：请让进入行动的智慧敌方角色表达此刻的态度或意图。',
  tier: '高阶或传奇术式：请让指定的施术者与智慧敌方角色对这次术式作出符合各自立场的反应。',
  charge: '蓄势或释放：请让指定角色就这次蓄势、就绪或释放说一句话。',
  enemyLife: '敌方濒危或阵亡：请让指定的智慧敌方角色对已发生的伤势或阵亡作出反应。',
};
const tierRank = { '精英': 1, '首领': 2 };

export function collectBattleNarration({ units, playerId, events, reports, allyAutoSpeak, enemyAutoSpeak }) {
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const alive = units.filter(u => u.hp > 0);
  const friends = alive.filter(u => u.side === 'hero' && !u.isSummon);
  const wise = alive.filter(u => u.side === 'enemy' && u.isWise);
  const strongest = Math.max(0, ...wise.map(u => tierRank[u.level] || 0));
  const adverse = enemyAutoSpeak ? wise.filter(u => (tierRank[u.level] || 0) === strongest) : [];
  const speakerIds = new Set(), tasks = new Set(), facts = new Set();
  const name = id => byId.get(id)?.label || id;
  const enabled = u => u && (u.side === 'hero' ? allyAutoSpeak : enemyAutoSpeak && u.isWise);
  const regularAlly = u => allyAutoSpeak && u?.side === 'hero' && u.id !== playerId && u.hp > 0;
  function add(task, text, candidates) {
    const speakers = candidates.filter(Boolean);
    if (!speakers.length) return;
    for (const u of speakers) speakerIds.add(u.id);
    tasks.add(TASK[task]);
    facts.add(text);
  }
  const entries = [...events.map(ev => ({ order: ev.seq, ev })), ...reports].sort((a, b) => a.order - b.order);
  const healedAttacks = new Set(events.filter(e => e.type === 'effect-resolved' && e.kind === 'heal' && (e.value > 0 || e.overheal > 0)).map(e => e.attackId));
  for (const { ev, fact, text, attackId } of entries) {
    if (ev) {
      const unit = byId.get(ev.unitId);
      if (ev.type === 'main-point-received' && ev.natural && unit?.side === 'enemy' && enabled(unit) && unit.hp > 0) {
        add('enemy', '进入自然行动：' + unit.label, [unit]);
      } else if (ev.type === 'unit-down' && unit?.side === 'hero' && allyAutoSpeak && !unit.isSummon) {
        add('down', unit.label + ' 倒下', [unit, ...friends.filter(u => u.id !== unit.id)]);
      } else if (ev.type === 'unit-down' && unit?.side === 'enemy' && unit.isWise && enemyAutoSpeak) {
        add('enemyLife', unit.label + ' 阵亡', wise.filter(u => u.id !== unit.id));
      } else if (ev.type === 'fatal-prevented' && unit?.side === 'hero' && allyAutoSpeak) {
        add('fatal', unit.label + ' 触发【' + (ev.reason === 'grit' ? '毅力留存' : '回避致命') + '】躲过致命伤', [unit]);
      } else if (ev.type === 'effect-resolved' && ev.kind === 'heal' && (ev.value > 0 || ev.overheal > 0) && allyAutoSpeak) {
        const healer = byId.get(ev.casterId), target = byId.get(ev.targetId);
        if (healer && target?.side === 'hero') add('heal', healer.label + ' 治疗 ' + target.label + ' · HP+' + ev.value
          + (ev.overheal ? ' · 护盾+' + ev.overheal : ''), [regularAlly(healer) ? healer : null, target]);
      } else if (ev.type === 'kanpo-resolved') {
        const caster = byId.get(ev.casterId), responder = byId.get(ev.responderId);
        if (caster && responder) add('kanpo', responder.label + ' 看破了 ' + caster.label + ' 的术式', [enabled(responder) ? responder : null, enabled(caster) ? caster : null]);
      } else if (ev.type === 'charge-gained' && (ev.current === 1 || ev.full) && enabled(unit)) {
        add('charge', unit.label + ' 的【' + ev.skillName + '】充能 ' + ev.current + '/' + ev.max + (ev.full ? '，就绪' : ''), [unit]);
      }
      continue;
    }
    if (fact.kind === 'cast') {
      const caster = byId.get(fact.casterId);
      if (!caster) continue;
      if (fact.phase === '准备' || fact.phase === '释放') {
        add('charge', text, [enabled(caster) && (caster.side !== 'hero' || caster.id !== playerId) ? caster : null,
          ...(fact.tier && caster.side === 'hero' ? adverse : [])]);
      }
      if (fact.phase !== '准备' && fact.tier) {
        add('tier', text, [regularAlly(caster) || (caster.side === 'enemy' && enabled(caster)) ? caster : null,
          ...(caster.side === 'hero' ? adverse : [])]);
      } else if (fact.phase === '施展' || fact.phase === '使用') {
        if (!healedAttacks.has(attackId) && regularAlly(caster)) add('ally', text, [caster]);
      }
    } else if (fact.kind === 'fatal-prevented') {
      const unit = byId.get(fact.targetId);
      if (unit?.side === 'hero' && allyAutoSpeak) add('fatal', text, [unit]);
    } else if (fact.kind === 'preparation-ready') {
      const unit = byId.get(fact.targetId);
      if (enabled(unit) && (unit.side !== 'hero' || unit.id !== playerId)) add('charge', text, [unit]);
    }
    const v = fact.vitals, unit = byId.get(fact.targetId);
    if (v && unit?.side === 'enemy' && enabled(unit) && unit.hp > 0 && v.maxHp > 0 && v.hpAfter > 0
      && v.hpAfter * 10 < v.maxHp * 3 && v.hpBefore * 10 >= v.maxHp * 3) {
      add('enemyLife', name(unit.id) + ' 的生命降为 ' + v.hpAfter + '/' + v.maxHp, [unit]);
    }
  }
  return speakerIds.size ? { kind: 'auto', speakerIds: [...speakerIds], tasks: [...tasks], facts: [...facts] } : null;
}
