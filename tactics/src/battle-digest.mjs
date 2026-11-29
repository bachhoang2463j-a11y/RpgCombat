// 从原始事实战报生成只读摘要。原文索引决定时序，事件和实例 ID 决定归属。
const hpTier = ratio => ratio >= 0.75 ? '完好' : ratio >= 0.5 ? '擦伤' : ratio >= 0.25 ? '受创' : ratio > 0 ? '重创' : '濒死';
const shieldTier = ratio => ratio <= 0 ? '破碎' : ratio < 0.25 ? '告急' : ratio < 0.4 ? '削薄' : ratio < 0.75 ? '有磨损' : '完好';
const ending = { victory: '胜利', defeat: '失败', ended: '战斗结束', destroyed: '已清场' };
const signature = values => JSON.stringify([...new Set(values)].sort());

function castKey(fact) {
  return JSON.stringify([fact.casterId, fact.skillKey, fact.phase, fact.tier, fact.boostTier, signature(fact.targetIds), fact.aimKey]);
}

function tokenKey({ fact, text }) {
  if (!fact) return text;
  return JSON.stringify([fact.kind, fact.targetId, fact.casterId, fact.tag, fact.slot]);
}

function renderTokens(rows, nameOf) {
  const tokens = [];
  for (const { text, fact, scope, notes } of rows) {
    const group = fact?.kind === 'buff' || fact?.kind === 'effect-miss';
    const key = !group && fact && JSON.stringify([tokenKey({ fact, text }), text, notes]);
    const groupKey = group && JSON.stringify([fact.kind, fact.casterId, fact.slot, fact.tag, fact.value, fact.turns]);
    const prev = tokens.at(-1);
    if (group && prev?.groupKey === groupKey && prev.scope === scope && !prev.targets.includes(fact.targetId)) {
      prev.targets.push(fact.targetId);
    } else if (key && prev?.key === key && prev.scope === scope) {
      prev.count++;
    } else {
      tokens.push({ text, notes, key, scope, count: 1, groupKey, fact, targets: group ? [fact.targetId] : [] });
    }
  }
  const batches = [];
  for (const token of tokens) {
    const prev = batches.at(-1);
    if (token.fact?.kind === 'effect-miss' && prev?.fact?.kind === 'effect-miss' && prev.scope === token.scope
      && token.fact.casterId === prev.fact.casterId && signature(token.targets) === signature(prev.targets)
      && !prev.tags.includes(token.fact.tag)) {
      prev.tags.push(token.fact.tag);
    } else batches.push({ ...token, tags: token.fact?.kind === 'effect-miss' ? [token.fact.tag] : [] });
  }
  return batches.flatMap(({ text, notes, count, targets, fact, tags }) => {
    if (targets.length > 1 || tags.length > 1) {
      const coverage = targets.map(nameOf).join('、');
      text = fact.kind === 'buff' ? coverage + ' · 共同获得【' + fact.tag + '】 ' + (fact.value >= 0 ? '+' : '') + fact.value + ' · ' + fact.turns + '回'
        : tags.map(tag => '【' + tag + '】').join('') + '妨害随攻击一同落空，未能施加到 ' + coverage;
    }
    return [text + (count > 1 ? ' ×' + count : ''), ...notes];
  });
}

function collectKeySkills(refs, events, nameOf) {
  const skills = new Map(), casts = new Map(), barriers = new Map();
  const count = (skill, label) => {
    if (skill) skill.outcomes.set(label, (skill.outcomes.get(label) || 0) + 1);
  };
  for (const { fact, attackId, reactionId, eventIndex } of refs) {
    const scope = reactionId || attackId;
    if (fact?.kind === 'cast') {
      casts.delete(scope);
      if (!fact.tier || fact.phase === '准备') continue;
      const key = JSON.stringify([fact.casterId, fact.skillKey, fact.tier]);
      let skill = skills.get(key);
      if (!skill) skills.set(key, skill = { cast: fact, count: 0, outcomes: new Map() });
      skill.count++;
      if (scope) casts.set(scope, skill);
      continue;
    }
    const event = events[eventIndex];
    const result = fact?.kind === 'cast-prevented' ? casts.get(attackId) : casts.get(scope);
    if (event?.type === 'barrier-created' && result?.cast.casterId === event.barrier.casterId) {
      barriers.set(event.barrierId, result);
    } else if (event?.type === 'barrier-damaged' && event.barrier) {
      count(barriers.get(event.barrierId), event.protectedTargetIds.length ? '拦截攻击' : '承受攻击');
    } else if (event?.type === 'barrier-blocked') count(barriers.get(event.barrierId), '拦截' + (event.blockedTag === 'fog' ? '浓雾' : '效果'));
    else if (event?.type === 'barrier-removed') {
      if (event.reason === 'broken') count(barriers.get(event.barrierId), '结界破碎');
      barriers.delete(event.barrierId);
    }
    if (!result) continue;
    const { cast } = result;
    let label;
    if (fact?.kind === 'cast-prevented') label = fact.tag;
    else if (event?.casterId === cast.casterId && event.type === 'barrier-damaged') label = '触及结界';
    else if (fact?.casterId === cast.casterId) {
      if (fact.kind === 'hit' || (fact.kind === 'counter-hit' && reactionId)) label = '命中';
      else if (fact.kind === 'dodge') label = '被闪避';
      else if (fact.kind === 'down' && (fact.cause === 'attack' || fact.cause === 'collision' || (fact.cause === 'counter' && reactionId))) label = '击倒／击杀';
    }
    if (label) count(result, label);
  }
  return [...skills.values()].map(({ cast, count, outcomes }) => nameOf(cast.casterId) + ' · 【' + cast.skillName + '】' + cast.tier
    + ' · 施放 ×' + count + [...outcomes].map(([label, n]) => ' · ' + label + ' ×' + n).join(''));
}

export function buildBattleDigest({ log, refs = [], events = [], units = [], terminal = null, openingShields = [] }, { final = false } = {}) {
  const byId = new Map(units.map(u => [u.id, u]));
  const names = new Map();
  for (const { name } of units) names.set(name, (names.get(name) || 0) + 1);
  const nameOf = id => {
    const name = byId.get(id)?.name ?? id;
    return names.get(name) > 1 ? name + '（' + id + '）' : name;
  };
  const grouped = [];
  const shieldMax = new Map(openingShields.filter(([, shield]) => shield > 0));
  const ambiguous = id => names.get(byId.get(id)?.name) > 1;
  let block;
  for (let i = 0; i < log.length; i++) {
    const ref = refs[i];
    const event = events[ref?.eventIndex];
    const fact = event ? { ...ref.fact, tag: event.type, targetId: event.targetId || event.unitId, casterId: event.casterId } : ref?.fact;
    const at = ref?.at;
    const scope = ref?.reactionId || ref?.attackId || ref?.actionId;
    const notes = [];
    if (fact?.vitals) {
      const { hpBefore, hpAfter, maxHp, shieldBefore, shieldAfter } = fact.vitals;
      const name = nameOf(fact.targetId);
      if (maxHp > 0 && hpAfter > 0 && hpTier(hpBefore / maxHp) !== hpTier(hpAfter / maxHp)) {
        notes.push(name + ' · HP 档位 → ' + hpTier(hpAfter / maxHp));
      }
      const base = shieldMax.get(fact.targetId);
      if (shieldAfter > shieldBefore) shieldMax.set(fact.targetId, shieldAfter);
      else if (base > 0 && shieldAfter < shieldBefore && shieldTier(shieldAfter / base) !== shieldTier(shieldBefore / base)) {
        notes.push(name + ' · 护盾档位 → ' + shieldTier(shieldAfter / base));
      }
      if (shieldAfter === 0) shieldMax.delete(fact.targetId);
    }
    if (event?.type === 'barrier-damaged' && event.barrier?.maxIntegrity > 0) {
      const before = shieldTier(event.integrityBefore / event.barrier.maxIntegrity);
      const after = shieldTier(event.integrityAfter / event.barrier.maxIntegrity);
      if (after !== before && !event.broken) notes.push('结界【' + event.barrier.skillName + '】 · 档位 → ' + after);
    }

    let text = log[i];
    if (fact?.kind === 'cast') {
      const identities = [ambiguous(fact.casterId) ? '施术者 ' + nameOf(fact.casterId) : '',
        fact.targetIds.some(ambiguous) ? '目标 ' + fact.targetIds.map(nameOf).join('、') : ''].filter(Boolean);
      if (identities.length) text += ' · ' + identities.join('／');
      block = { cast: fact, scope, at, actionId: ref.actionId, text, rows: [], safe: fact.phase !== '准备' && fact.phase !== '反应' };
      grouped.push(block);
      continue;
    }
    const ids = [...new Set([fact?.casterId, fact?.targetId].filter(ambiguous))];
    if (ids.length) text += ' · 实例：' + ids.map(nameOf).join('、');
    const boundary = !fact || fact.kind === 'down' || fact.kind === 'revive' || /^\s*\[对话\]/.test(text);
    const row = { text, fact: boundary ? null : fact, scope, notes };
    if (!boundary && block && block.at === at && block.scope === scope) {
      block.rows.push(row);
    } else {
      if (block?.cast && (boundary || block.scope !== scope || block.at !== at)) block.safe = false;
      grouped.push(block = { at, scope, rows: [row] });
      if (boundary) block = null;
    }
  }

  const lines = [];
  let at;
  for (let i = 0; i < grouped.length; i++) {
    const group = grouped[i];
    if (group.at != null && group.at !== at) {
      at = group.at;
      lines.push('【虚拟时间 ' + at + '】');
    }
    const render = g => renderTokens(g.rows, nameOf);
    if (!group.cast) { lines.push(...render(group)); continue; }
    const key = castKey(group.cast), keys = signature(group.rows.map(tokenKey));
    const repeats = [render(group)];
    while (group.safe && grouped[i + 1]?.safe) {
      const next = grouped[i + 1];
      if (group.at !== next.at || group.actionId !== next.actionId || group.text !== next.text
        || key !== castKey(next.cast) || keys !== signature(next.rows.map(tokenKey))) break;
      repeats.push(render(next)); i++;
    }
    lines.push(group.text + (repeats.length > 1 ? ' ×' + repeats.length : ''));
    const same = repeats.every(rows => JSON.stringify(rows) === JSON.stringify(repeats[0]));
    if (same) lines.push(...repeats[0]);
    else for (const [n, rows] of repeats.entries()) lines.push('  第 ' + (n + 1) + ' 次：' + rows.join('；'));
  }
  if (final) {
    const skills = collectKeySkills(refs, events, nameOf);
    if (skills.length) lines.push('【关键术式】', ...skills);
    if (terminal) lines.push('【结局】' + (ending[terminal.type] || terminal.type) + ' · 虚拟时间 ' + terminal.at);
  }
  return lines.join('\n');
}
