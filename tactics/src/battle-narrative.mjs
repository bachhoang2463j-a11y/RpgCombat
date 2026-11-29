// 同名单位按出场顺序区分，不用站位作称谓。
const marker = /^(.*[\p{Script=Han}](?:\s*[-·]?\s*))([A-ZＡ-Ｚ])$/u;
const fallbackName = '一名战斗者';
const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function createNarrativeNames(units) {
  const roster = units.map(unit => {
    const match = unit.side === 'enemy' && unit.name.match(marker);
    const kind = match ? match[1].trim().replace(/[-·]\s*$/, '').trim() : unit.name;
    return { ...unit, kind, marker: match ? match[2].normalize('NFKC') : '', label: kind };
  });
  const groups = new Map();
  for (const u of roster) {
    if (!groups.has(u.kind)) groups.set(u.kind, []);
    groups.get(u.kind).push(u);
  }
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach((u, i) => { u.label = u.kind + '（' + (i + 1) + '）'; });
  }
  for (const u of roster) if (u.narrativeLabel) u.label = u.narrativeLabel;
  const byId = new Map(roster.map(u => [u.id, u]));
  const byName = new Map([...new Set(roster.map(u => u.name))].map(name => {
    const matches = roster.filter(u => u.name === name);
    return [name, matches.length === 1 ? matches[0].label : matches[0].kind];
  }));
  const keys = [...byName.keys()].filter(s => byName.get(s) !== s).sort((a, b) => b.length - a.length);
  const named = keys.length ? new RegExp(keys.map(escape).join('|'), 'g') : null;
  const replaceNames = text => named ? text.replace(named, name => byName.get(name)) : text;
  function speech(text, speakerId) {
    return replaceNames(text).replace(/(^|[\s「『“"，。！？、…：:；;])([A-ZＡ-Ｚ])(?=$|[\s」』”"，。！？、…：:；;,.!?])/gu, (raw, lead, letter) => {
      const tag = letter.normalize('NFKC');
      const speaker = byId.get(speakerId);
      const matches = roster.filter(u => u.marker === tag);
      const peers = speaker ? matches.filter(u => u.kind === speaker.kind) : [];
      if (peers.length === 1) return lead + peers[0].label;
      if (matches.length === 1) return lead + matches[0].label;
      return matches.length ? lead + '那个同伴' : raw;
    });
  }
  const nameOf = id => byId.get(id)?.label || fallbackName;
  return { roster, nameOf, replaceNames, speech };
}

const statusText = { down: '倒地', dead: '阵亡', subdued: '被制服', evacuated: '已撤离' };
export function injuryOf(hp, maxHp) {
  const ratio = hp / maxHp;
  return ratio <= 0 ? '濒危' : ratio < 0.25 ? '重创' : ratio < 0.5 ? '受创' : ratio < 0.75 ? '轻伤' : ratio < 1 ? '擦伤' : '完好';
}
export function woundOf(loss, maxHp) {
  const ratio = loss / maxHp;
  return ratio < 0.05 ? '擦伤' : ratio < 0.15 ? '轻伤' : ratio < 0.35 ? '受创' : '重创';
}
export function narrativeHealth(unit) {
  if (unit.status && unit.status !== 'active') return statusText[unit.status] || '已离场';
  return injuryOf(unit.hp, unit.maxHp);
}

const TIER_LEVEL = { '杂兵': 0, fodder: 0, '精英': 1, elite: 1, '首领': 2, legend: 2 };
export const enemyRankOf = unit => TIER_LEVEL[unit?.level] ?? TIER_LEVEL[unit?.tier] ?? 0;
