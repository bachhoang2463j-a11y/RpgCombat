// 战报文案：只格式化已提交的事实，原文仍由 battle 的日志数组保存。
import { ROUND_TIME } from './scheduler.mjs';

const num = value => String(Math.round(value * 100) / 100);

export function formatBattlePosition(position) {
  return '(' + num(position.col ?? position.x) + ',' + num(position.row ?? position.y) + ')';
}

export function formatBattleAction(caster, skill, targets, { phase = '施展', aim = null } = {}) {
  const tier = skill.isLegendary ? ' · 传奇' : skill.isHighTier ? ' · 高阶' : ' · 普通';
  const target = targets.length ? targets.join('、') : aim ? '落点' + formatBattlePosition(aim) : '目标待定';
  const action = phase === '反应' ? '反应 · ' + skill.name : phase + '【' + skill.name + '】';
  return caster.name + ' ' + action + tier + (skill.boostTier ? ' · Boost ' + skill.boostTier : '') + ' → ' + target;
}

export function formatBattleCosts(caster, skill, payment, costs = {}) {
  const parts = [];
  for (const [key, label] of [['mainCost', '主行动'], ['skillMainCost', '专用主行动'], ['auxCost', '辅助行动'], ['universalCost', '万能行动']]) {
    if (payment[key] > 0) parts.push(label + '-' + payment[key]);
  }
  for (const key of ['hp', 'mp', 'tp']) if (costs[key] > 0) parts.push(key.toUpperCase() + '-' + num(costs[key]));
  if (costs.uses) parts.push('限次-' + costs.uses + '（剩' + costs.usesRemaining + '）');
  if (costs.item) parts.push('物品【' + costs.item.name + '】-1（剩' + costs.item.remaining + '）');
  return caster.name + ' · 【' + skill.name + '】消耗：' + (parts.length ? parts.join(' · ') : '无');
}

export function formatBattlePreparation(caster, prep, payment) {
  const parts = [];
  if (payment.inventory) parts.push('加速-' + payment.inventory);
  for (const [key, label] of [['main', '主行动'], ['skillMain', '专用主行动'], ['aux', '辅助行动'], ['universal', '万能行动']]) {
    if (payment[key] > 0) parts.push(label + '-' + payment[key]);
  }
  return caster.name + ' 准备 ' + prep.skill.name + ' · 剩余 ' + prep.remaining + ' · 投入：' + parts.join(' · ');
}

export function formatBattleField(field, casterName, action, now) {
  const barrier = field.integrity !== undefined;
  const type = barrier ? '结界' : { fog: '浓雾领域', fire: '火焰领域', poison: '中毒领域' }[field.type];
  let text = casterName + ' 的' + type + '【' + field.skillName + '】' + action;
  if (action === '创建') {
    text += ' · 中心' + formatBattlePosition(field.center) + ' · 半径' + num(field.radius) + 'm';
    if (barrier) text += ' · 完整度' + field.integrity + '/' + field.maxIntegrity + ' · 护甲' + field.armor;
    else text += ' · 强度' + field.strength;
    text += field.endAt == null ? ' · 永久' : ' · 持续' + num((field.endAt - now) / ROUND_TIME) + '回';
  }
  return text;
}

const STATUS_NAMES = {
  atk: '攻击变化', def: '防御变化', spd: '速度变化', hit: '命中变化', eva: '闪避变化',
  taunt: '仇恨变化', paralyze: '麻痹', damageGuard: '免伤', counter: '反击架势',
  defend: '防御姿态', concealAtk: '隐匿急袭', flying: '飞行', burn: '燃烧', poison: '中毒', exposure: '暴露',
};
export function formatBattleStatusEnd(unitName, record, reason) {
  const label = record.variant || STATUS_NAMES[record.type] || record.type;
  const action = { expired: '到期', replaced: '被替换', dispelled: '被驱散', consumed: '已消耗' }[reason] || '结束';
  const value = !record.variant && record.value != null && record.value !== 0 ? ' ' + (record.value > 0 ? '+' : '') + num(record.value) : '';
  return unitName + ' 的【' + label + value + '】' + action;
}

export function formatBattleEvent(event, nameOf) {
  switch (event.type) {
    case 'region-created':
      return formatBattleField(event.region, nameOf(event.region.casterId), '创建', event.at);
    case 'region-expired': {
      const action = { replaced: '被替换', dismissed: '撤销', expired: '到期', ended: '结束' }[event.reason];
      return formatBattleField(event.region, nameOf(event.region.casterId), action, event.at);
    }
    case 'barrier-created':
      return formatBattleField(event.barrier, nameOf(event.barrier.casterId), '创建', event.at);
    case 'barrier-removed': {
      const action = { broken: '破碎', replaced: '被替换', dismissed: '撤销', expired: '到期', reset: '重置清除', 'battle-ended': '战斗结束清除', destroyed: '清场结束' }[event.reason];
      return formatBattleField(event.barrier, nameOf(event.barrier.casterId), action, event.at);
    }
    case 'barrier-damaged':
      if (!event.barrier) return null;
      return nameOf(event.casterId) + ' 攻击结界【' + event.barrier.skillName + '】 · 完整度-' + num(event.actualLoss)
        + '（' + event.integrityBefore + '→' + event.integrityAfter + '） · 护甲抵消' + num(event.armorDamage)
        + (event.rawDamage !== event.resistedDamage ? ' · 抗性减伤' + num(event.rawDamage - event.resistedDamage) : '');
    case 'barrier-blocked':
      return '结界【' + (event.barrier?.skillName || event.barrierId) + '】拦截' + (event.blockedTag === 'fog' ? '浓雾' : event.blockedTag || '攻击')
        + (event.casterId ? '（来源 ' + nameOf(event.casterId) + '）' : '') + ' → ' + nameOf(event.targetId);
    case 'status-removed':
      return formatBattleStatusEnd(nameOf(event.unitId), { type: event.kind, variant: event.variant, value: event.value }, event.reason);
    case 'guard-committed':
      return nameOf(event.guardianId) + ' 舍身保护 ' + nameOf(event.originalTargetId) + ' · ' + formatBattlePosition(event.from) + '→' + formatBattlePosition(event.to)
        + (event.targetShift ? ' · ' + nameOf(event.targetShift.unitId) + ' 让位 ' + formatBattlePosition(event.targetShift.from) + '→' + formatBattlePosition(event.targetShift.to) : '');
    case 'unit-charged':
      return nameOf(event.unitId) + ' 冲锋 · 净位移 ' + num(event.distance) + 'm · ' + formatBattlePosition(event.from) + '→' + formatBattlePosition(event.to);
    case 'obstacle-destroyed':
      return '地形破坏 · ' + { attack: '攻击', landing: '落地', collision: '碰撞' }[event.cause] + ' · ' + event.cells.length + '格 · '
        + event.cells.map(cell => formatBattlePosition(cell)).join('、');
    default:
      return null;
  }
}
