// 从原始事实战报生成只读摘要。原文索引决定时序，事件和实例 ID 决定归属。
import { createNarrativeNames, injuryOf, relativePosition, woundOf } from './battle-narrative.mjs';

const shieldTier = ratio => ratio <= 0 ? '破碎' : ratio < 0.25 ? '告急' : ratio < 0.4 ? '削薄' : ratio < 0.75 ? '有磨损' : '完好';
const ending = { victory: '胜利', defeat: '失败', retreat: '撤离', ended: '战斗结束', destroyed: '已清场',
  annihilated: '胜利：敌方全灭', subdued: '胜利：敌方全被制服', defeated: '胜利：敌方已被击败', evacuated: '撤离成功' };
const fieldNames = { fog: '浓雾领域', fire: '火焰领域', poison: '中毒领域' };
const fieldEnd = { expired: '消散', replaced: '被替换', dismissed: '撤销', broken: '破碎' };
const statusNames = { atk: '攻击变化', def: '防御变化', spd: '速度变化', hit: '命中变化', eva: '闪避变化',
  taunt: '警戒变化', damageGuard: '免伤', defend: '防御姿态', exposure: '暴露', counter: '反击架势',
  flying: '飞行', burn: '燃烧', poison: '中毒', paralyze: '麻痹', concealAtk: '隐匿急袭', variant: '特性' };
export const narrativeStatusName = buff => buff.variant || statusNames[buff.type];
const statusEnd = { expired: '消退', replaced: '被替换', dispelled: '被驱散', consumed: '已耗去' };
const signature = values => JSON.stringify([...new Set(values)].sort());
const skill = name => name ? '【' + name + '】' : '';

export function describeCast(fact, nameOf) {
  const { casterId, phase, skillName, targetIds = [], tier, boostTier, aimKey } = fact;
  const target = targetIds.map(nameOf).join('、');
  return nameOf(casterId) + ' ' + phase + skill(skillName) + (tier ? ' · ' + tier : '')
    + (boostTier > 0 ? ' · 强化施放' : '') + (target ? ' → ' + target : aimKey ? ' · 指向场上' : '');
}

export function describeHealing(nameOf, casterId, targetId, healed, shielded) {
  const target = nameOf(targetId);
  return [healed && (nameOf(casterId) + ' 治疗 ' + target), shielded && (target + ' 获得护盾')].filter(Boolean).join('；');
}

function describeEvent(event, nameOf) {
  const { barrier, region } = event;
  const ward = '结界' + skill(barrier?.skillName);
  switch (event.type) {
    case 'region-created': return nameOf(region.casterId) + ' 展开' + fieldNames[region.type] + skill(region.skillName);
    case 'region-expired': return nameOf(region.casterId) + ' 的' + fieldNames[region.type] + skill(region.skillName) + (fieldEnd[event.reason] || '结束');
    case 'barrier-created': return nameOf(barrier.casterId) + ' 展开' + ward;
    case 'barrier-removed': return ward + (fieldEnd[event.reason] || '结束');
    case 'barrier-damaged': return nameOf(event.casterId) + ' 攻击' + ward + (event.actualLoss > 0 ? ' · 结界承伤' : ' · 被结界挡下')
      + (event.integrityAfter > 0 && barrier?.maxIntegrity > 0 && shieldTier(event.integrityBefore / barrier.maxIntegrity) !== shieldTier(event.integrityAfter / barrier.maxIntegrity)
        ? ' · 结界' + shieldTier(event.integrityAfter / barrier.maxIntegrity) : '');
    case 'barrier-blocked': return ward + ' 为 ' + nameOf(event.targetId) + ' 拦截' + (event.blockedTag === 'fog' ? '浓雾' : '来袭效果');
    case 'status-removed': return nameOf(event.unitId) + ' 的' + skill(event.variant || statusNames[event.kind]) + (statusEnd[event.reason] || '结束');
    case 'guard-committed': return nameOf(event.guardianId) + ' 舍身保护 ' + nameOf(event.originalTargetId);
    case 'unit-charged': return nameOf(event.unitId) + ' 冲锋';
    case 'obstacle-destroyed': return '地形遭' + ({ attack: '攻击', landing: '落地冲击', collision: '碰撞' }[event.cause] || '冲击') + '破坏';
    default: return '';
  }
}

// 尚未带边车的旧模板只提取已知语义；不以原文作为兜底。
const actionBoundary = /^t=[\d.]+ · (.+?) (行动(?:结束)?)$/;
const routineMovement = /^.+? (?:(?:免费)?跳跃 [\d.]+m|移动 [\d.]+m|冲刺，移动额度)/;
const legacyRules = [
  [actionBoundary, '$1 $2'],
  [/^(.+?) (?:免费)?跳跃 [\d.]+m/, '$1 跳跃'], [/^(.+?) 移动 [\d.]+m/, '$1 移动'], [/^(.+?) 冲刺，/, '$1 冲刺'],
  [/^(.+?) · (.+?) 闪现 [\d.]+m/, '$1 以【$2】闪现'], [/^(.+?) 对 (.+?) 施加【([^】]+)】 · 位移/, '$1 对 $2 施加【$3】'],
  [/^(.+?) (传令集火|背起|放下|扶起|召唤了|推动) (.+?)(?= · |$)/, '$1 $2 $3'],
  [/^(.+?) 对 (.+?) 发动借机攻击$/, '$1 对 $2 发动借机攻击'], [/^(.+?) · 借机攻击截停 (.+?) 的步行$/, '$1 截停 $2 的移动'],
  [/^(.+?) · 借机打断原移动$/, '$1 移动被打断'],
  [/^☠️ (.+?) 触发【(自爆[^】]*)】/, '$1 触发【$2】'], [/^(.+?) 闪避了自爆$/, '$1 闪避自爆'],
  [/^(.+?) 被【(自爆[^】]*)】(灼烧|毒素侵蚀)/, '$1 受【$2】波及：$3'],
  [/^(.+?) 自爆敏捷对抗：.+ · (自爆被阻止|未能阻止自爆)$/, '$1 · $2'],
  [/^(.+?) 受领域【([^】]+)】影响/, '$1 受到【$2】领域覆盖'],
  [/^(.+?) 的圣职者光环保护 (.+?) · 免疫(.+)$/, '$1 以光环保护 $2 免受$3'],
  [/^(.+?) (免疫了?(?:眩晕|中毒|灼烧)|被击晕|被淬毒|被暗袭命中弱点，眩晕了)/, '$1 $2'],
  [/^(.+?) (中毒)(?:\(可叠加\))? \d/, '$1 中毒'], [/^(.+?) 燃烧 \d/, '$1 被灼烧'], [/^(.+?) 麻痹第\d+层/, '$1 陷入麻痹'],
  [/^(.+?) 获得【([^】]+)】特性/, '$1 获得【$2】'], [/^(.+?) 反击架势 ·/, '$1 摆出反击架势'],
  [/^(.+?) 净化 \d+ 个负面状态$/, '$1 净化妨害'], [/^(.+?) · Boost MAX 驱散/, '$1 驱散增益'],
  [/^(.+?) 撤销【([^】]+)】$/, '$1 撤销【$2】'], [/^(.+?) 取消准备 (.+?)（已付资源不退）$/, '$1 取消【$2】的蓄势'],
  [/^(.+?) 声明蓄力 (.+?) · 剩余 (?:[1-9]\d*)$/, '$1 开始为【$2】蓄势'],
  [/^(.+?) 的【([^】]+)】冷却结束$/, '$1 的【$2】可再用'], [/^(.+?) (?:濒死 · 剩余 \d.* 时间可救援)$/, '$1 濒危，可以救援'],
  [/^(?:💫 )?(.+?) (?:处于【眩晕】|麻痹僵直)，跳过本次行动/, '$1 因失能错过行动'],
  [/^💥 (.+?) 触发暴击（/, '$1 打出重击'], [/^🛡️ (.+?) 的【免伤】抵消 /, '$1 抵消来袭伤害'],
  [/^💥 \[(.+?)\] 触发【绝境爆发】/, '$1 触发【绝境爆发】恢复伤势'], [/^⚡ \[(.+?)\] 濒死求生本能/, '$1 激发【濒死求生】'],
  [/^⚡ (.+?) .+，触发【再动】！$/, '$1 获得再动'], [/^(.+?) 再动 \+\d/, '$1 获得再动'],
  [/^🎯 (.+?) 隐匿值突破 /, '$1 伺机发动隐匿急袭'], [/^🎯 (.+?) 的隐匿急袭已释放/, '$1 发动隐匿急袭'],
  [/^🌟 (.+?) 的法力产生共鸣/, '$1 的法力共鸣，引发多重施法'], [/^(.+?) 法力回响 ·/, '$1 触发【法力回响】'],
  [/^(.+?) · 【棱镜中继】击杀 (.+?) · TP/, '$1 击倒 $2 后触发【棱镜中继】'],
  [/^🔥 转火：后续攻击转向 (.+)$/, '转火：后续攻击转向 $1'], [/^⚠️ (.+?) 释放致命一击！【([^】]+)】$/, '$1 以【$2】释放致命一击'],
  [/^(.+?) 采取防卫姿态，/, '$1 采取防御姿态'], [/^(.+?) 整备，祛除一项负面状态$/, '$1 整备并驱散妨害'],
  [/^(.+?) 触发职业被动【([^】]+)】躲过了(?:自爆致命伤|死亡)！$/, '$1 以【$2】躲过致命伤'],
  [/^弹药：【([^】]+)】.+，剩0发$/, '弹药【$1】耗尽'], [/^僵持：无人可继续行动。$/, '战斗陷入僵局'],
];

function describeReport(text, fact, event, names) {
  const { nameOf, replaceNames } = names;
  if (event) return describeEvent(event, nameOf);
  const from = fact?.casterId && nameOf(fact.casterId);
  const to = fact?.targetId && nameOf(fact.targetId);
  const v = fact?.vitals;
  switch (fact?.kind) {
    case 'cast': return describeCast(fact, nameOf);
    case 'action-start': return to + ' 行动';
    case 'action-end': return to + ' 行动结束';
    case 'materials': return [...text.matchAll(/(?:^施展材料：|、)([^（]+)（(道具|消耗品|弹药)·[^，]+，剩0(?:发|个)?）/g)]
      .map(([, name, type]) => skill(name) + (type === '道具' ? '本场用尽' : '耗尽')).join('；');
    case 'cost': return (fact.exhausted || []).map(({ name, limited }) => (from ? from + ' · ' : '') + skill(name) + (limited ? '本场用尽' : '耗尽')).join('；');
    case 'reward': return '';
    case 'charge': return describeCharge(fact, nameOf);
    case 'preparation-ready': return to + ' 的' + (skill(fact.skillName) || '术式') + '蓄势就绪';
    case 'fatal-prevented': return to + ' 躲过致命伤';
    case 'cast-prevented': return fact.tag === '被闪避' ? from + ' 反应闪避 ' + to + ' 的攻击' : from + ' 看破 ' + to + ' 的术式' + skill(fact.skillName);
    case 'down': return to + (fact.status === 'down' || / 倒地$/.test(text) ? ' 倒地' : ' 阵亡');
    case 'revive': return from ? from + ' 救起 ' + to : to + ' 复活';
    case 'subdued': return to + ' 被制服';
    case 'evacuated': return to + ' 已撤离';
    case 'buff': return to + ' 受到' + skill(fact.tag) + '影响';
    case 'effect-miss': return to + ' 未受' + skill(fact.tag) + '影响';
    case 'shield': return to + ' 获得护盾';
    case 'heal': return describeHealing(nameOf, fact.casterId, fact.targetId, v.hpAfter > v.hpBefore, v.shieldAfter > v.shieldBefore);
    case 'regen': return to + ' 恢复伤势';
    case 'leech': return to + ' 以【吸血】恢复伤势';
    case 'dodge': return to + ' 闪避' + (from ? '了 ' + from + ' 的攻击' : '');
    case 'move': return to + ' ' + fact.verb + (fact.from && fact.to ? ' · 转向' + relativePosition(fact.from, fact.to) : '');
    case 'hit': case 'counter-hit': case 'status-damage': case 'self-destruct-hit': case 'thorn': case 'displacement': {
      const loss = v ? v.hpBefore - v.hpAfter : 0;
      const shieldHit = (v?.shieldBefore || 0) > (v?.shieldAfter || 0);
      const prefix = fact.kind === 'hit' ? (from ? from + ' 命中 ' : '命中 ') + to
        : fact.kind === 'counter-hit' ? from + ' 反击命中 ' + to
        : fact.kind === 'self-destruct-hit' ? '自爆命中 ' + to
        : fact.kind === 'displacement' ? from + ' 对 ' + to + ' 施加' + skill(fact.tag) + (v ? ' · 发生碰撞' : '')
        : fact.kind === 'thorn' ? to + ' 受到【荆棘】反伤'
        : to + (/ · 中毒/.test(text) ? ' 毒伤发作' : ' 灼伤发作');
      return [prefix, fact.backstab || / · 背袭/.test(text) ? '背袭' : '', fact.lowCover || / · 低墙掩护/.test(text) ? '低墙掩护' : '',
        shieldHit ? (v.shieldAfter ? '护盾承伤' : '破盾') : '', loss > 0 ? '造成' + woundOf(loss, v.maxHp) : fact.kind === 'displacement' && !v ? '' : '未伤及本体'].filter(Boolean).join(' · ');
    }
  }
  for (const [pattern, output] of legacyRules) {
    const match = text.match(pattern);
    if (match) return replaceNames(match[0].replace(pattern, output));
  }
  return '';
}

export function describeCharge(fact, nameOf) {
  const { unitId, skillName, full } = fact;
  return nameOf(unitId) + ' 的' + skill(skillName) + (full ? '充能就绪' : '正在充能');
}

function castKey(fact) {
  return JSON.stringify([fact.casterId, fact.skillKey, fact.phase, fact.tier, fact.boostTier, signature(fact.targetIds || []), fact.aimKey]);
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
      text = fact.kind === 'buff' ? coverage + ' · 共同受到【' + fact.tag + '】影响'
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
      if (fact.kind === 'hit' || (fact.kind === 'counter-hit' && reactionId)) {
        const v = fact.vitals;
        const loss = v.hpBefore - v.hpAfter;
        label = loss > 0 ? '命中造成【' + woundOf(loss, v.maxHp) + '】'
          : v.shieldBefore > v.shieldAfter ? (v.shieldAfter ? '护盾承伤' : '破盾') : '命中但未伤及本体';
      } else if (fact.kind === 'dodge') label = '被闪避';
      else if (fact.kind === 'down' && (fact.cause === 'attack' || fact.cause === 'collision' || (fact.cause === 'counter' && reactionId))) label = '击倒／击杀';
    }
    if (label) count(result, label);
  }
  return [...skills.values()].map(({ cast, count, outcomes }) => nameOf(cast.casterId) + ' · 【' + cast.skillName + '】' + cast.tier
    + ' · 施放 ×' + count + [...outcomes].map(([label, n]) => ' · ' + label + ' ×' + n).join(''));
}

export function buildBattleDigest({ log, refs = [], events = [], units = [], terminal = null, openingShields = [] }, { final = false, compact = true, limit = 0 } = {}) {
  const names = createNarrativeNames(units);
  const { nameOf, speech, replaceNames } = names;
  const grouped = [];
  const shieldMax = new Map(openingShields);
  let block;
  for (let i = 0; i < log.length; i++) {
    const ref = refs[i];
    const event = events[ref?.eventIndex];
    const fact = ref?.fact;
    const raw = log[i];
    if (final && (fact?.kind === 'action-start' || fact?.kind === 'action-end'
      || (!fact && !event && (actionBoundary.test(raw) || routineMovement.test(raw))))) continue;
    const isDialogue = raw.startsWith('[对话]');
    const { at, actionId } = ref || {};
    const scope = ref?.reactionId || ref?.attackId || actionId;
    let text;
    if (isDialogue) {
      if (final) continue;
      const prefix = raw.match(/^\[对话\]\s*([^「『"“：:]+)[：:]\s*/u);
      const speakerId = fact?.speakerId || (prefix && units.find(u => u.name === prefix[1].trim())?.id);
      text = prefix ? '[对话] ' + (speakerId ? nameOf(speakerId) : replaceNames(prefix[1].trim())) + '：'
        + (fact?.authored ? raw.slice(prefix[0].length) : speech(raw.slice(prefix[0].length), speakerId))
        : '[对话] ' + speech(raw.slice(4).trim(), speakerId);
    } else text = describeReport(raw, fact, event, names);
    if (!text) continue;
    const notes = [];
    const v = fact?.vitals;
    if (v?.maxHp > 0 && v.hpAfter > 0 && injuryOf(v.hpBefore, v.maxHp) !== injuryOf(v.hpAfter, v.maxHp)) {
      notes.push(nameOf(fact.targetId) + ' · 当前伤势：' + injuryOf(v.hpAfter, v.maxHp));
    }
    if (v?.shieldAfter > v?.shieldBefore) shieldMax.set(fact.targetId, v.shieldAfter);
    else if (v?.shieldAfter < v?.shieldBefore) {
      const base = shieldMax.get(fact.targetId) || v.shieldBefore;
      if (v.shieldAfter > 0 && shieldTier(v.shieldAfter / base) !== shieldTier(v.shieldBefore / base)) {
        notes.push(nameOf(fact.targetId) + ' · 护盾' + shieldTier(v.shieldAfter / base));
      }
      if (v.shieldAfter === 0) shieldMax.delete(fact.targetId);
    }
    if (fact?.kind === 'cast') {
      block = { cast: fact, scope, at, actionId, text, rows: [], safe: fact.phase !== '准备' && fact.phase !== '反应' };
      grouped.push(block);
      continue;
    }
    const boundary = isDialogue || !fact || fact.kind === 'down' || fact.kind === 'revive' || fact.kind === 'subdued';
    const row = { text, fact: boundary ? null : fact, scope, notes };
    if (!boundary && block && block.at === at && block.scope === scope) block.rows.push(row);
    else {
      if (block?.cast && (boundary || block.scope !== scope || block.at !== at)) block.safe = false;
      grouped.push(block = { at, scope, rows: [row] });
      if (boundary) block = null;
    }
  }

  const lines = [];
  for (let i = 0; i < grouped.length; i++) {
    const group = grouped[i];
    const render = g => compact ? renderTokens(g.rows, nameOf) : g.rows.flatMap(row => [row.text, ...row.notes]);
    if (!group.cast) { lines.push(...render(group)); continue; }
    const key = castKey(group.cast), keys = signature(group.rows.map(tokenKey));
    const repeats = [render(group)];
    while (compact && group.safe && grouped[i + 1]?.safe) {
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
    if (terminal) lines.push('【结局】' + (ending[terminal.outcome] || ending[terminal.type] || '战斗结束'));
  }
  return (limit > 0 ? lines.slice(-limit) : lines).join('\n');
}
