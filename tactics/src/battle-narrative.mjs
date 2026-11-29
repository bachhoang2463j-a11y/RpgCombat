// 叙事称谓独立于地图标签；用出场站位辨认同类，不能辨认时只说种类。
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
    if (group.length < 2) continue;
    const xs = [...new Set(group.flatMap(u => u.openingPosition ? [u.openingPosition.col] : []))].sort((a, b) => a - b);
    const ys = [...new Set(group.flatMap(u => u.openingPosition ? [u.openingPosition.row] : []))].sort((a, b) => a - b);
    const flank = (values, value, low, high, middle) => values.length < 2 ? ''
      : value === values[0] ? low : value === values.at(-1) ? high : middle;
    const sides = new Set(group.map(u => u.side));
    const proposed = group.map(u => {
      const p = u.openingPosition;
      const x = p && flank(xs, p.col, '左翼', '右翼', '中路');
      const y = p && flank(ys, p.row, '北侧', '南侧', '中段');
      const area = x && group.filter(v => v.openingPosition?.col !== undefined && flank(xs, v.openingPosition.col, '左翼', '右翼', '中路') === x).length === 1
        ? x : [x, y].filter(Boolean).join('');
      const side = sides.size > 1 ? (u.side === 'hero' ? '我方' : '敌方') : '';
      return side + (area ? area + '的' : '') + u.kind;
    });
    group.forEach((u, i) => { if (proposed.indexOf(proposed[i]) === proposed.lastIndexOf(proposed[i])) u.label = proposed[i]; });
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

export function relativePosition(origin, position) {
  if (!origin || !position) return '';
  const x = position.col - origin.col, y = position.row - origin.row;
  const distance = Math.hypot(x, y);
  if (!distance) return '同处';
  const direction = (Math.abs(y) >= Math.abs(x) / 2 ? (y < 0 ? '北' : '南') : '')
    + (Math.abs(x) >= Math.abs(y) / 2 ? (x < 0 ? '西' : '东') : '');
  return direction + '侧' + (distance <= Math.SQRT2 ? '近身' : distance <= 6 ? '附近' : '远处');
}
