// ==========================================
// 战棋 P01 全体/单角色配置包与草稿事务（P01-CONTRACT 第 7 节）
// 白名单生成，严格排除实时资源；导入同名完整替换草稿、新人追加、取消不生效、保存才持久化。
// ==========================================

import {
  CONFIG_PACKAGE_FORMAT, CONFIG_PACKAGE_VERSION, CONFIG_PACKAGE_HERO_KEYS,
  CONFIG_PACKAGE_CONFIG_KEYS, CONFIG_PACKAGE_PERSIST_KEYS,
} from './protocol.mjs';
import { parseSkillEntry, parseItemEntry } from './parser.mjs';

function hasOwn(obj, key) {
  return obj != null && Object.prototype.hasOwnProperty.call(obj, key);
}

function pickWhitelist(src, keys) {
  const out = {};
  keys.forEach(k => { if (hasOwn(src, k)) out[k] = src[k]; });
  return out;
}

const CONFIG_OBJECT_KEYS = { footprint: ['width', 'height'] };
const SKILL_OBJECT_KEYS = {
  range: ['type', 'castRange', 'length', 'width', 'radius', 'angle'],
  actionCost: ['main', 'aux'], evadeShift: ['mode', 'distance'],
  regionEffect: ['type'], displacements: ['type', 'distance', 'direction'],
};
function pickScalars(src, keys) {
  return Object.fromEntries(Object.entries(pickWhitelist(src, keys)).filter(([, v]) =>
    v == null || ['string', 'number', 'boolean'].includes(typeof v)));
}
function packConfig(cfg) {
  const out = pickScalars(cfg, CONFIG_PACKAGE_CONFIG_KEYS);
  for (const [key, keys] of Object.entries(CONFIG_OBJECT_KEYS)) {
    if (cfg[key] && typeof cfg[key] === 'object') out[key] = pickScalars(cfg[key], keys);
  }
  return out;
}
function packAction(row, keys) {
  const out = pickScalars(row, keys);
  for (const [key, fields] of Object.entries(SKILL_OBJECT_KEYS)) {
    if (!keys.includes(key) || !row[key] || typeof row[key] !== 'object') continue;
    out[key] = key === 'displacements' && Array.isArray(row[key])
      ? row[key].map(x => pickScalars(x, fields)) : pickScalars(row[key], fields);
  }
  if (Array.isArray(row.slotTargets)) out.slotTargets = row.slotTargets.map(v => v === 'self' ? 'self' : 'default');
  return out;
}

// ---------- 技能/物品白名单序列化（不含运行态；结构键外层附加） ----------

// 技能白名单字段（配置与结构分离；不含 usesRemaining/_inGroup/parentName 引用结构）
const SKILL_PACK_KEYS = [
  'name', 'cost', 'hpCost', 'tpCost', 'charge', 'delay', 'haste', 'maxUses', 'cooldownTurns',
  'hit', 'turns', 'slotTurns', 'slotTurns2', 'slotTurns3', 'slotTargets',
  'type', 'power', 'type2', 'power2', 'type3', 'power3',
  'isReaction', 'reactionTarget', 'kanpoTarget', 'sheshenTarget',
  'damageType', 'isOthers', 'guaranteedHit', 'switchTarget', 'ignoreRow',
  'critRate', 'fxTag', 'barrierSub', 'barrierArmor', 'isHighTier', 'isLegendary',
  'summonTarget', 'summonNoLimit', 'range', 'actionCost', 'evadeShift',
  'isPierce', 'affectsAll', 'deathTag', 'displacements', 'regionEffect', 'reactionSource', 'isDeathTrigger', 'parentItemName',
];

const ITEM_PACK_KEYS = [
  'name', 'category', 'maxUses',
  'bindings',
  'cost', 'hpCost', 'tpCost', 'delay', 'haste', 'cooldownTurns',
  'hit', 'turns', 'slotTurns', 'slotTurns2', 'slotTurns3', 'slotTargets',
  'type', 'power', 'type2', 'power2', 'type3', 'power3',
  'isOthers', 'guaranteedHit', 'switchTarget', 'ignoreRow', 'critRate',
  'isHighTier', 'isLegendary', 'fxTag', 'damageType', 'barrierSub', 'barrierArmor',
  'summonTarget', 'summonNoLimit', 'range', 'actionCost',
  'isPierce', 'affectsAll', 'displacements', 'regionEffect', 'reactionSource',
  'children',
];

function packSkill(s) {
  const out = packAction(s, SKILL_PACK_KEYS);
  if (s.isGroup) {
    out.isGroup = true;
    if (s.groupOnly) out.groupOnly = true;
    out.children = (Array.isArray(s.children) ? s.children : []).map(packSkill);
  }
  return out;
}

function packItem(it) {
  const out = packAction(it, ITEM_PACK_KEYS);
  // bindings 逐条白名单（skillName/cost）
  out.bindings = (Array.isArray(it.bindings) ? it.bindings : []).map(b => ({ skillName: b.skillName, cost: b.cost }));
  // 变体用法 children 与技能同构：逐条走 packSkill 白名单（原版 _serializeSkillForRoster 口径），防运行态键泄漏
  out.children = (Array.isArray(it.children) ? it.children : []).map(packSkill);
  return out;
}

// ---------- 序列化 ----------

// heroEntry：parseHeroEntry 输出（或等价配置形态）。导出全体/单角色统一结构。
// scope: 'all' | 'hero'
export function buildConfigPackage(heroes, scope = 'all') {
  const list = Array.isArray(heroes) ? heroes : [heroes];
  const packed = list.map(h => {
    const entry = { name: h.name };
    if (h.displayName != null) entry.displayName = h.displayName;
    entry.config = packConfig(h.config || h);
    if (h.persist) entry.persist = pickScalars(h.persist, CONFIG_PACKAGE_PERSIST_KEYS);
    // 技能：平铺子行（_inGroup）随组父 children 走（原版口径，防组结构丢失）
    entry.skills = (Array.isArray(h.skills) ? h.skills : []).filter(s => !s._inGroup).map(packSkill);
    entry.items = (Array.isArray(h.items) ? h.items : []).map(packItem);
    return pickWhitelist(entry, CONFIG_PACKAGE_HERO_KEYS);
  });
  if (scope === 'hero' && packed.length !== 1) throw new Error('单角色配置包必须恰好一项');
  return { format: CONFIG_PACKAGE_FORMAT, version: CONFIG_PACKAGE_VERSION, scope, heroes: packed };
}

const ACTION_NUMBER_KEYS = ['cost', 'hpCost', 'tpCost', 'charge', 'delay', 'haste', 'maxUses', 'cooldownTurns', 'hit', 'turns',
  'slotTurns', 'slotTurns2', 'slotTurns3', 'power', 'power2', 'power3', 'critRate', 'barrierArmor'];
const ACTION_TEXT_KEYS = ['type', 'type2', 'type3'];

// 导入前校验：结构与白名单（未知键不带回禁项）
export function validateConfigPackage(pkg) {
  if (!pkg || typeof pkg !== 'object') throw new Error('配置包不是对象');
  if (pkg.format !== CONFIG_PACKAGE_FORMAT) throw new Error('format 不符: ' + pkg.format);
  if (pkg.version !== CONFIG_PACKAGE_VERSION) throw new Error('version 不符');
  if (pkg.scope !== 'all' && pkg.scope !== 'hero') throw new Error('scope 不符');
  if (!Array.isArray(pkg.heroes)) throw new Error('heroes 不是数组');
  if (pkg.scope === 'hero' && pkg.heroes.length !== 1) throw new Error('单角色包必须恰好一项');
  finalizeImportDraft(pkg.heroes);
  const isRecord = v => v != null && typeof v === 'object' && !Array.isArray(v);
  const actions = (rows, label) => {
    if (!Array.isArray(rows)) throw new Error(label + ' 必须为数组');
    for (const row of rows) {
      if (!isRecord(row) || typeof row.name !== 'string' || !row.name.trim()) throw new Error(label + '含无效条目');
      if (ACTION_NUMBER_KEYS.some(k => row[k] != null && !Number.isFinite(row[k])) ||
        ACTION_TEXT_KEYS.some(k => row[k] != null && (typeof row[k] !== 'string' || /[<>]/.test(row[k])))) {
        throw new Error(label + '「' + row.name + '」含无效数值或标签');
      }
      for (const [key, fields] of [['range', ['castRange', 'length', 'width', 'radius', 'angle']], ['actionCost', ['main', 'aux']]]) {
        const value = row[key];
        if (value != null && (!isRecord(value) || fields.some(k => value[k] != null && !Number.isFinite(value[k])))) {
          throw new Error(label + '「' + row.name + '」含无效 ' + key);
        }
      }
      if (hasOwn(row, 'children')) actions(row.children, label);
      if (hasOwn(row, 'bindings') && (!Array.isArray(row.bindings) || row.bindings.some(b => !isRecord(b) || typeof b.skillName !== 'string' || !Number.isFinite(b.cost)))) {
        throw new Error(label + '含无效绑定');
      }
    }
  };
  pkg.heroes.forEach(h => {
    if (h.displayName != null && typeof h.displayName !== 'string') throw new Error(h.name + ' · 显示名不合法');
    if (hasOwn(h, 'config')) {
      if (!isRecord(h.config)) throw new Error(h.name + ' · config 不合法');
      for (const k of CONFIG_PACKAGE_CONFIG_KEYS) {
        const v = h.config[k];
        if (v == null) continue;
        const valid = k === 'footprint' ? isRecord(v) && Number.isFinite(v.width) && Number.isFinite(v.height) && v.width >= 1 && v.height >= 1
          : k === 'isWise' ? typeof v === 'boolean'
          : ['img', 'classType', 'prototype'].includes(k) ? typeof v === 'string' : Number.isFinite(v);
        if (!valid) throw new Error(h.name + ' · 属性 ' + k + ' 不合法');
      }
    }
    if (hasOwn(h, 'persist') && !isRecord(h.persist)) throw new Error(h.name + ' · persist 不合法');
    if (hasOwn(h, 'skills')) actions(h.skills, h.name + ' · 技能');
    if (hasOwn(h, 'items')) actions(h.items, h.name + ' · 物品');
  });
  return true;
}

// 导入文件 → 草稿角色形态（白名单投影；不引入未知扩展键）
function unpackHero(h) {
  const entry = { name: h.name };
  if (hasOwn(h, 'displayName')) entry.displayName = h.displayName;
  if (hasOwn(h, 'config')) entry.config = packConfig(h.config);
  if (hasOwn(h, 'persist')) entry.persist = pickScalars(h.persist, CONFIG_PACKAGE_PERSIST_KEYS);
  if (hasOwn(h, 'skills')) entry.skills = h.skills.map(packSkill);
  if (hasOwn(h, 'items')) entry.items = h.items.map(packItem);
  return entry;
}

// ---------- 草稿事务 ----------

// 创建导入草稿：同名完整替换；新角色追加；文件外已有角色保留。
// currentHeroes：当前配置角色列表（{name, config, persist, skills, items} 形态）
// pkg：校验过的配置包
// 返回 { draft, added:[names], replaced:[names], kept:[names] }（纯数据，不写变量）
export function createImportDraft(currentHeroes, pkg) {
  validateConfigPackage(pkg);
  const incoming = pkg.heroes.map(unpackHero);
  const draft = (Array.isArray(currentHeroes) ? currentHeroes : []).map(h => JSON.parse(JSON.stringify(h)));
  const added = [], replaced = [], kept = [];
  const byName = new Map(draft.map((h, i) => [h.name, i]));
  incoming.forEach(imp => {
    if (byName.has(imp.name)) {
      draft[byName.get(imp.name)] = JSON.parse(JSON.stringify(imp)); // 完整替换，不局部深合并
      replaced.push(imp.name);
    } else {
      byName.set(imp.name, draft.length);
      draft.push(JSON.parse(JSON.stringify(imp)));
      added.push(imp.name);
    }
  });
  draft.forEach(h => { if (!added.includes(h.name) && !replaced.includes(h.name)) kept.push(h.name); });
  return { draft, added, replaced, kept };
}

// 保存：仅保存动作才写独立档（storage.mjs 写 rpg_tactics_roster）；取消时草稿直接丢弃、零写入。
// 本函数只做保存前最后校验（不接触变量 API）。
export function finalizeImportDraft(draft) {
  if (!Array.isArray(draft)) throw new Error('草稿不是数组');
  const names = new Set();
  draft.forEach(h => {
    if (!h || typeof h.name !== 'string' || !h.name.trim()) throw new Error('草稿角色缺 name');
    if (names.has(h.name)) throw new Error('草稿角色重名: ' + h.name);
    names.add(h.name);
  });
  return JSON.parse(JSON.stringify(draft));
}

// 当前我方草稿覆盖同名存档；未上场的配置也可以单独导出。
export function collectEditorHeroes(d) {
  const current = buildConfigPackage(d.units.filter(u => u.side === 'hero')).heroes;
  const byName = new Map(d.existingHeroes.map(h => [h.name, h]));
  current.forEach(h => byName.set(h.name, h));
  return [...byName.values()];
}

export function stageEditorConfig(d, pkg) {
  const { draft, ...packageSummary } = createImportDraft(collectEditorHeroes(d), pkg);
  const replaced = new Set(packageSummary.replaced);
  const byName = new Map(draft.map(h => [h.name, h]));
  const units = d.units.map(row => {
    if (row.side !== 'hero' || !replaced.has(row.name)) return row;
    const h = byName.get(row.name), config = structuredClone(h.config || {});
    const counts = new Map(row.items.map(it => [it.name, it.count]));
    return { ...row, config, displayName: h.displayName || h.name, badge: config.classType || '无职业',
      persist: structuredClone(h.persist || {}),
      skills: (h.skills || []).map(s => ({ ...parseSkillEntry(s), ...structuredClone(s) })),
      items: (h.items || []).map(it => ({ ...parseItemEntry(it), ...structuredClone(it), count: counts.get(it.name) ?? 0 })) };
  });
  return { ...d, units, existingHeroes: draft, packageSummary };
}
