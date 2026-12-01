// ==========================================
// P05 确定性场景生成与语义布阵（scene 是规则与美术的唯一事实源）
// ==========================================

import { cellAt, compileScene } from './scene.mjs';
import { CHAPEL_SCENE, CHAPEL_THEME_CONFIG, TAVERN_THEME_CONFIG, STREET_THEME_CONFIG, CAVE_THEME_CONFIG, WILDERNESS_THEME_CONFIG, MANOR_THEME_CONFIG } from './chapel-scene.mjs';
import { occupiedCells, cellKey, unitCenter } from './geometry.mjs';

const THEMES = {
  stone: {
    ground: ['brick', 'tile', 'marble'], floor: 'stone',
    structures: [
      { rooms: [{ col: 2, row: 2, width: 10, height: 10 }, { col: 14, row: 2, width: 10, height: 10 }, { col: 8, row: 12, width: 10, height: 10 }], links: [[11, 6, 3, 1], [13, 10, 1, 3], [12, 11, 2, 1]] },
      { rooms: [{ col: 1, row: 3, width: 8, height: 14 }, { col: 11, row: 1, width: 12, height: 8 }, { col: 11, row: 11, width: 12, height: 8 }], links: [[8, 7, 3, 1], [15, 8, 2, 3]] },
      { rooms: [{ col: 2, row: 1, width: 20, height: 7 }, { col: 2, row: 10, width: 9, height: 11 }, { col: 13, row: 10, width: 9, height: 11 }], links: [[10, 4, 3, 2], [10, 14, 3, 2]] },
    ],
    objects(seed, rooms, links) { return [
      ...(links[0] ? [{ id: 'door-n', kind: 'door', bounds: { col: links[0][0], row: links[0][1], width: links[0][2], height: links[0][3] }, open: true }] : []),
      { id: 'altar', kind: 'altar', bounds: { col: rooms[rooms.length - 1].col + 3, row: rooms[rooms.length - 1].row + 3, width: 2, height: 1 } },
      { id: 'pillar-a', kind: 'pillar', bounds: { col: rooms[0].col + 2 + seed % 2, row: rooms[0].row + 2, width: 1, height: 1 } },
      { id: 'light-a', kind: 'light', at: { col: rooms[0].col + rooms[0].width / 2, row: rooms[0].row + rooms[0].height / 2 } },
    ]; },
  },
  wild: {
    ground: ['grass', 'rock', 'sand'], floor: 'wild',
    structures: [
      { rooms: [{ col: 1, row: 1, width: 22, height: 20 }], links: [] },
      { rooms: [{ col: 1, row: 1, width: 10, height: 20 }, { col: 13, row: 1, width: 10, height: 20 }], links: [[10, 9, 4, 3]] },
      { rooms: [{ col: 2, row: 1, width: 20, height: 8 }, { col: 2, row: 12, width: 20, height: 9 }], links: [[10, 8, 3, 4]] },
    ],
    objects(seed, rooms) { return [
      { id: 'tree-a', kind: 'tree', artType: 'tree', bounds: { col: rooms[0].col + 3 + seed % 3, row: rooms[0].row + 4, width: 2, height: 2 } },
      { id: 'boulder-a', kind: 'boulder', artType: 'boulder', bounds: { col: rooms[rooms.length - 1].col + 4, row: rooms[rooms.length - 1].row + 4 + seed % 2, width: 2, height: 1 } },
      { id: 'crystal-a', kind: 'crystal', artType: 'crystal', bounds: { col: 11, row: 10, width: 1, height: 1 } },
      { id: 'campfire-a', kind: 'campfire', artType: 'campfire', at: { col: 6, row: 15 } },
    ]; },
  },
  courtyard: {
    ground: ['street', 'tile', 'grass'], floor: 'courtyard',
    structures: [
      { rooms: [{ col: 1, row: 1, width: 22, height: 7 }, { col: 1, row: 11, width: 8, height: 10 }, { col: 15, row: 11, width: 8, height: 10 }], links: [[10, 4, 4, 2], [7, 7, 3, 5], [14, 7, 3, 5]] },
      { rooms: [{ col: 2, row: 2, width: 8, height: 8 }, { col: 14, row: 2, width: 8, height: 8 }, { col: 8, row: 13, width: 8, height: 8 }], links: [[9, 5, 6, 2], [11, 9, 2, 5]] },
      { rooms: [{ col: 1, row: 2, width: 8, height: 17 }, { col: 11, row: 2, width: 12, height: 7 }, { col: 11, row: 12, width: 12, height: 7 }], links: [[8, 8, 3, 2], [15, 8, 2, 4]] },
    ],
    objects(seed, rooms, links) { return [
      ...(links[0] ? [{ id: 'door-a', kind: 'door', bounds: { col: links[0][0], row: links[0][1], width: links[0][2], height: links[0][3] }, open: seed % 2 === 0 }] : []),
      { id: 'table-a', kind: 'table', artType: 'counter', bounds: { col: rooms[rooms.length - 1].col + 3, row: rooms[rooms.length - 1].row + 4, width: 2, height: 2 } },
      { id: 'lantern-a', kind: 'light', at: { col: 5, row: 5 } },
      { id: 'shelf-a', kind: 'lowCounter', artType: 'counter', bounds: { col: 18, row: 3, width: 2, height: 1 } },
    ]; },
  },
};

function perimeterWalls(width, height) {
  return [
    { id: 'wall-n', kind: 'wall', bounds: { col: 0, row: 0, width, height: 1 } },
    { id: 'wall-s', kind: 'wall', bounds: { col: 0, row: height - 1, width, height: 1 } },
    { id: 'wall-w', kind: 'wall', bounds: { col: 0, row: 1, width: 1, height: height - 2 } },
    { id: 'wall-e', kind: 'wall', bounds: { col: width - 1, row: 1, width: 1, height: height - 2 } },
  ];
}

function makeRng(seed) {
  let s = (Number(seed) >>> 0) || 0x6d2b79f5;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function rectCells(bounds) {
  const cells = [];
  for (let row = bounds.row; row < bounds.row + bounds.height; row++)
    for (let col = bounds.col; col < bounds.col + bounds.width; col++) cells.push({ col, row });
  return cells;
}

export function generateScene({ theme, seed, sceneId = 'generated-scene' }) {
  const cfg = THEMES[theme];
  if (!cfg) throw new Error('未知地图主题: ' + theme);
  const rng = makeRng(seed);
  const structureIndex = Math.floor(rng() * cfg.structures.length);
  const structure = cfg.structures[structureIndex];
  const ground = cfg.ground[Math.floor(rng() * cfg.ground.length)];
  const floor = structure.rooms.map(r => ({ ...r }));
  for (const [col, row, width, height] of structure.links) floor.push({ col, row, width, height });
  const objects = [...perimeterWalls(24, 22), ...cfg.objects(Number(seed) >>> 0, structure.rooms, structure.links)];
  const evacuationZone = { col: 9, row: 2, width: 2, height: 2 };
  const scene = {
    sceneId, style: 'mini', theme, seed: Number(seed) >>> 0,
    grid: { columns: 24, rows: 22, metersPerCell: 1 },
    ground: { material: ground }, floor, objects,
    evacuationZone,
    regions: structure.rooms.map((bounds, i) => ({ id: 'region-' + i, bounds: { ...bounds } })),
    landmarks: objects.filter(o => o.bounds || o.at).map(o => ({ id: o.id, regionId: 'region-' + (objects.indexOf(o) % structure.rooms.length), objectId: o.id })),
  };
  const compiled = compileScene(scene);
  return { scene, compiled, report: { status: 'generated', theme, seed: scene.seed, structureIndex, roomCount: floor.length } };
}

function unitIdOf(unit) { return String(unit.id); }
function footprintOf(unit) { return unit.footprint || { width: 1, height: 1 }; }
function placementCells(p, fp) { return occupiedCells(p, fp); }
function boundsContains(bounds, cells) { return cells.every(c => c.col >= bounds.col && c.row >= bounds.row && c.col < bounds.col + bounds.width && c.row < bounds.row + bounds.height); }
function regionOf(scene, id) { return (scene.regions || []).find(r => r.id === id) || null; }
function center(p, fp) { return unitCenter(p, fp); }
function distance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
function cellsAdjacent(a, af, b, bf) {
  for (const ac of placementCells(a, af)) for (const bc of placementCells(b, bf))
    if (Math.max(Math.abs(ac.col - bc.col), Math.abs(ac.row - bc.row)) === 1) return true;
  return false;
}
function relationEntities(ref, units, placements, scene) {
  if (ref && typeof ref === 'object' && ref.regionId) return { type: 'region', value: regionOf(scene, ref.regionId) };
  if (ref && typeof ref === 'object' && Array.isArray(ref.unitIds)) {
    const values = ref.unitIds.map(id => units.find(u => unitIdOf(u) === id)).filter(Boolean);
    return values.length === ref.unitIds.length ? { type: 'units', value: values, placements } : null;
  }
  if (typeof ref === 'string') {
    const u = units.find(x => unitIdOf(x) === ref);
    if (u) return { type: 'unit', value: u, placement: placements[ref] };
    const region = regionOf(scene, ref);
    if (region) return { type: 'region', value: region };
    const landmark = (scene.landmarks || []).find(x => x.id === ref);
    if (landmark) return { type: 'landmark', value: landmark };
  }
  return null;
}
function landmarkPlacement(landmark, scene) {
  const obj = (scene.objects || []).find(x => x.id === landmark.objectId);
  if (!obj) return null;
  if (obj.at) return { col: Math.floor(obj.at.col), row: Math.floor(obj.at.row), width: 1, height: 1 };
  return obj.bounds || null;
}
function getEntityCells(entity) {
  if (entity.type === 'region') return rectCells(entity.value.bounds);
  if (entity.type === 'unit') return placementCells(entity.placement, footprintOf(entity.value));
  if (entity.type === 'units') return entity.value.flatMap(u => placementCells(entity.placements[unitIdOf(u)], footprintOf(u)));
  if (entity.type === 'landmark') return rectCells(entity.value.bounds || entity.value);
  return [];
}
function canPlace(scene, compiled, units, placements, unit, placement) {
  const fp = footprintOf(unit), cells = placementCells(placement, fp);
  if (cells.some(c => !Number.isInteger(c.col) || !Number.isInteger(c.row) || !cellAt(compiled, c.col, c.row))) return { ok: false, reason: 'out-of-bounds' };
  if (cells.some(c => compiled.cells[c.row * compiled.grid.columns + c.col].blocksMovement)) return { ok: false, reason: 'blocked-terrain' };
  if (scene.evacuationZone && cells.some(c => boundsContains(scene.evacuationZone, [c]))) return { ok: false, reason: 'evacuation-zone' };
  for (const other of units) {
    const id = unitIdOf(other), existing = placements[id];
    if (!existing || id === unitIdOf(unit)) continue;
    if (cells.some(a => placementCells(existing, footprintOf(other)).some(b => a.col === b.col && a.row === b.row))) return { ok: false, reason: 'occupied', unitId: id };
  }
  return { ok: true };
}
function candidatePlacements(bounds, fp) {
  const out = [];
  const maxCol = bounds.col + bounds.width - fp.width;
  const maxRow = bounds.row + bounds.height - fp.height;
  for (let row = bounds.row; row <= maxRow; row++) for (let col = bounds.col; col <= maxCol; col++) out.push({ col, row });
  return out;
}
function stableRank(seed, id, placement) {
  const text = seed + ':' + id + ':' + placement.col + ':' + placement.row;
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
function resolveAnchor(scene, group) {
  const placement = group.placement || {};
  if (placement.regionId) {
    const region = regionOf(scene, placement.regionId);
    return region && region.bounds;
  }
  if (placement.landmarkId) {
    const landmark = (scene.landmarks || []).find(x => x.id === placement.landmarkId);
    if (!landmark) return null;
    return landmarkPlacement(landmark, scene);
  }
  if (placement.bounds) return placement.bounds;
  if (placement.col !== undefined && placement.row !== undefined) return { col: placement.col, row: placement.row, width: placement.width || 1, height: placement.height || 1 };
  return null;
}
function relationSatisfied(relation, units, placements, scene) {
  const subject = relationEntities(relation.subject, units, placements, scene);
  const object = relationEntities(relation.object, units, placements, scene);
  if (!subject || !subject.value || (subject.type === 'unit' && !subject.placement) || !object || !object.value || (object.type === 'unit' && !object.placement)) {
    return { ok: false, reason: 'missing-reference' };
  }
  const sc = getEntityCells(subject), oc = getEntityCells(object);
  if (relation.relation === 'in-region') {
    if (object.type !== 'region') return { ok: false, reason: 'object-not-region' };
    return { ok: boundsContains(object.value.bounds, sc), reason: 'outside-region' };
  }
  if (relation.relation === 'near') {
    const d = relation.params && relation.params.distance;
    if (!Number.isFinite(d) || d < 0) return { ok: false, reason: 'invalid-distance' };
    const a = subject.type === 'unit' ? center(subject.placement, footprintOf(subject.value)) : center({ col: subject.value.bounds.col, row: subject.value.bounds.row }, { width: subject.value.bounds.width, height: subject.value.bounds.height });
    const b = object.type === 'unit' ? center(object.placement, footprintOf(object.value)) : center({ col: object.value.bounds.col, row: object.value.bounds.row }, { width: object.value.bounds.width, height: object.value.bounds.height });
    return { ok: distance(a, b) <= d, reason: 'too-far', actualDistance: distance(a, b) };
  }
  if (relation.relation === 'adjacent') {
    return { ok: sc.some(a => oc.some(b => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)) === 1)), reason: 'not-adjacent' };
  }
  if (relation.relation === 'surround') {
    if (subject.type !== 'unit') return { ok: false, reason: 'subject-not-unit' };
    const p = subject.placement, fp = footprintOf(subject.value);
    const edges = [[0, -1], [1, 0], [0, 1], [-1, 0]];
    const occupied = new Set(oc.map(c => cellKey(c.col, c.row)));
    const covered = edges.map(([dx, dy]) => {
      const cells = dx ? Array.from({ length: fp.height }, (_, i) => ({ col: p.col + (dx < 0 ? -1 : fp.width), row: p.row + i }))
        : Array.from({ length: fp.width }, (_, i) => ({ col: p.col + i, row: p.row + (dy < 0 ? -1 : fp.height) }));
      return cells.every(c => occupied.has(cellKey(c.col, c.row)));
    });
    return { ok: covered.every(Boolean), reason: 'not-surrounded', covered };
  }
  if (relation.relation === 'trapped-in') {
    if (subject.type !== 'unit' || object.type !== 'region') return { ok: false, reason: 'invalid-trapped-in-entities' };
    const inside = boundsContains(object.value.bounds, sc);
    const bounds = object.value.bounds;
    const edges = [
      ...Array.from({ length: bounds.width }, (_, i) => [cellKey(bounds.col + i, bounds.row - 1), cellKey(bounds.col + i, bounds.row + bounds.height)]).flat(),
      ...Array.from({ length: bounds.height }, (_, i) => [cellKey(bounds.col - 1, bounds.row + i), cellKey(bounds.col + bounds.width, bounds.row + i)]).flat(),
    ];
    const wallCells = new Set((scene.objects || []).filter(o => ['wall', 'door'].includes(o.kind) && (o.kind !== 'door' || !o.open)).flatMap(o => rectCells(o.bounds)).map(c => cellKey(c.col, c.row)));
    const exits = (relation.params && relation.params.exits) || [];
    const exitDoors = exits.map(id => (scene.objects || []).find(o => o.id === id && o.kind === 'door' && !o.open)).filter(Boolean);
    const exitKeys = new Set(exitDoors.flatMap(o => rectCells(o.bounds)).map(c => cellKey(c.col, c.row)));
    const hasExit = exitDoors.length > 0 && edges.some(k => exitKeys.has(k));
    const enclosed = edges.every(k => wallCells.has(k));
    return { ok: inside && enclosed && hasExit, reason: !inside ? 'outside-region' : !hasExit ? 'missing-closed-hard-exit' : 'region-not-enclosed' };
  }
  return { ok: false, reason: 'unknown-relation' };
}

function candidateFitsHardRelations(scene, units, placements, relations) {
  for (const relation of relations) {
    if (relation.strength === 'soft') continue;
    const subjectRef = relation.subject;
    const objectRef = relation.object;
    const subjectUnit = units.find(u => unitIdOf(u) === subjectRef);
    const objectUnit = units.find(u => unitIdOf(u) === objectRef);
    if ((subjectUnit && !placements[subjectRef]) || (objectUnit && !placements[objectRef])) continue;
    if (relation.relation === 'trapped-in') continue;
    if (relation.relation === 'surround' && objectRef && Array.isArray(objectRef.unitIds) && objectRef.unitIds.some(id => !placements[id])) continue;
    const result = relationSatisfied(relation, units, placements, scene);
    if (!result.ok && result.reason !== 'missing-reference') return false;
  }
  return true;
}

export function solveFormation(scene, units, formationSpec, { seed = scene.seed || 0, reserveOverrides = false } = {}) {
  const spec = formationSpec || { regions: [], landmarks: [], relations: [], groups: [], overrides: [] };
  const report = { status: 'ok', seed: Number(seed) >>> 0, placed: [], relaxed: [], conflicts: [] };
  const compiled = compileScene(scene);
  const unitMap = new Map(units.map(u => [unitIdOf(u), u]));
  const fail = (status, id, reason, extra = {}) => ({ ok: false, placementsById: {}, report: { ...report, status, conflicts: [...report.conflicts, { id, reason, ...extra }] } });
  const validRef = ref => {
    if (typeof ref === 'string') return unitMap.has(ref) || !!regionOf(scene, ref) || (scene.landmarks || []).some(l => l.id === ref);
    if (ref && typeof ref === 'object' && ref.regionId) return !!regionOf(scene, ref.regionId);
    if (ref && typeof ref === 'object' && Array.isArray(ref.unitIds)) return ref.unitIds.length > 0 && ref.unitIds.every(id => unitMap.has(id));
    return false;
  };
  for (const relation of spec.relations || []) {
    if (!['in-region', 'near', 'adjacent', 'surround', 'trapped-in'].includes(relation.relation)) return fail('invalid-spec', relation.id, 'unknown-relation', { relation: relation.relation });
    if (!validRef(relation.subject) || !validRef(relation.object)) return fail('invalid-spec', relation.id, 'missing-reference', { subject: relation.subject, object: relation.object });
    if ((relation.strength === 'hard' || !relation.strength) && relation.relation === 'near' && (!Number.isFinite(relation.params && relation.params.distance) || relation.params.distance < 0)) return fail('invalid-spec', relation.id, 'near-requires-distance');
    if (relation.relation === 'trapped-in' && (!relation.params || !Array.isArray(relation.params.exits) || !relation.params.exits.length)) return fail('invalid-spec', relation.id, 'trapped-in-requires-exits');
  }
  const placements = {};
  const overrideMap = new Map((spec.overrides || []).map(o => [o.unitId, o.placement]));
  const grouped = new Set();
  function placeOverrides() {
    for (const [id, placement] of overrideMap) {
      const unit = unitMap.get(id);
      if (!unit) return fail('invalid-spec', id, 'missing-override-unit');
      const check = canPlace(scene, compiled, units, placements, unit, placement);
      if (!check.ok) return fail('hard-conflict', 'override:' + id, check.reason, { unitId: id, placement, conflict: check.unitId || null });
      placements[id] = { ...placement };
      grouped.add(id);
    }
    return null;
  }
  if (reserveOverrides) { const conflict = placeOverrides(); if (conflict) return conflict; }
  for (const group of spec.groups || []) {
    const anchor = resolveAnchor(scene, group);
    if (!anchor) return fail('invalid-spec', group.id, 'invalid-group-placement');
    for (const id of group.unitIds || []) {
      const unit = unitMap.get(id);
      if (!unit) return fail('invalid-spec', group.id, 'missing-unit', { unitId: id });
      if (overrideMap.has(id)) continue;
      const fp = footprintOf(unit);
      const candidates = candidatePlacements(anchor, fp).filter(p => {
        if (!canPlace(scene, compiled, units, placements, unit, p).ok) return false;
        placements[id] = p;
        const fits = candidateFitsHardRelations(scene, units, placements, spec.relations || []);
        delete placements[id];
        return fits;
      }).sort((a, b) => stableRank(seed, id, a) - stableRank(seed, id, b) || a.row - b.row || a.col - b.col);
      if (!candidates.length) return fail('hard-conflict', group.id, 'no-legal-placement', { unitId: id, anchor });
      placements[id] = { ...candidates[0], facing: group.placement.facing || 0 };
      grouped.add(id);
    }
  }
  if (!reserveOverrides) { const conflict = placeOverrides(); if (conflict) return conflict; }
  const defaultBounds = scene.regions && scene.regions[0] && scene.regions[0].bounds || { col: 0, row: 0, width: scene.grid.columns, height: scene.grid.rows };
  for (const unit of units) {
    const id = unitIdOf(unit);
    if (placements[id]) continue;
    const candidates = candidatePlacements(defaultBounds, footprintOf(unit)).filter(p => canPlace(scene, compiled, units, placements, unit, p).ok)
      .sort((a, b) => stableRank(seed, id, a) - stableRank(seed, id, b) || a.row - b.row || a.col - b.col);
    if (!candidates.length) return fail('hard-conflict', 'placement:' + id, 'no-legal-placement', { unitId: id });
    placements[id] = candidates[0];
  }
  for (const relation of spec.relations || []) {
    const result = relationSatisfied(relation, units, placements, scene);
    if (result.ok) continue;
    const entry = { id: relation.id, relation: relation.relation, reason: result.reason, subject: relation.subject, object: relation.object, actualDistance: result.actualDistance };
    if (relation.strength === 'soft') report.relaxed.push(entry);
    else return { ok: false, placementsById: {}, report: { ...report, status: 'hard-conflict', conflicts: [...report.conflicts, entry] } };
  }
  report.placed = Object.keys(placements).sort();
  report.status = report.relaxed.length ? 'ok-with-relaxed-soft-constraints' : 'ok';
  return { ok: true, placementsById: placements, report };
}

const ENCOUNTER_SIZES = {
  small: [16, 14, 2],
  medium: [24, 20, 3],
  large: [32, 26, 5],
};

const OBSTACLE_DIRECTIONS = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

function obstacleCells(start, [dx, dy], length) {
  const cells = [{ ...start }];
  for (let i = 1; i < length; i++) {
    const col = start.col + dx * i, row = start.row + dy * i;
    if (dx && dy) cells.push({ col, row: row - dy });
    cells.push({ col, row });
  }
  return cells;
}

function placeEncounterObstacles(floor, reserved, count, high, rng) {
  const points = rectCells(floor);
  const inside = new Set(points.map(c => cellKey(c.col, c.row)));
  const objects = [];
  for (let i = 0; i < count; i++) {
    const orientation = Math.floor(rng() * OBSTACLE_DIRECTIONS.length);
    const offset = Math.floor(rng() * points.length);
    const grouped = high ? i === 0 : i < Math.ceil(count * 0.75);
    const lengths = grouped ? [3, 2] : [2, 1];
    let found = false;
    for (const length of lengths) {
      for (let ori = 0; ori < OBSTACLE_DIRECTIONS.length && !found; ori++) {
        const angle = (orientation + ori) % OBSTACLE_DIRECTIONS.length;
        for (let j = 0; j < points.length; j++) {
          const cells = obstacleCells(points[(j + offset) % points.length], OBSTACLE_DIRECTIONS[angle], length);
          if (cells.some(c => !inside.has(cellKey(c.col, c.row)) || reserved.has(cellKey(c.col, c.row)))) continue;
          const cols = cells.map(c => c.col), rows = cells.map(c => c.row);
          const bounds = { col: Math.min(...cols), row: Math.min(...rows),
            width: Math.max(...cols) - Math.min(...cols) + 1, height: Math.max(...rows) - Math.min(...rows) + 1 };
          objects.push({ id: (high ? 'high-' : 'low-') + i, kind: high ? 'wall' : 'lowCounter', bounds, cells, facing: angle * 45 });
          cells.forEach(c => reserved.add(cellKey(c.col, c.row)));
          found = true;
          break;
        }
      }
      if (found) break;
    }
    if (!found) return null;
  }
  return objects;
}

// ---------- 礼拜堂单房间：固定大档骨架（北圣坛 / 中殿长椅 / 侧廊列柱 / 南入口），种子只扰动长椅状态与侧廊陈设 ----------
const CHAPEL_PEW_ROWS = [9, 11, 13, 15, 17, 22, 24];
const CHAPEL_PEW_STATES = [['full', 3], ['short', 2], ['shift', 2], ['shove', 1.5], ['toppled', 1.5], ['broken', 1.5], ['missing', 1]];
const CHAPEL_SIDE_ROWS = [3, 10, 14, 22];
const CHAPEL_SIDE_KINDS = ['confessional', 'cabinet', 'statue', 'tomb', 'banner'];

function pickWeighted(rng, list) {
  let t = rng() * list.reduce((s, [, w]) => s + w, 0);
  for (const [k, w] of list) if ((t -= w) < 0) return k;
  return list[0][0];
}

function chapelLayout(columns, rows, rng) {
  const R = (col, row, width, height) => ({ col, row, width, height });
  const mirror = b => ({ ...b, col: columns - b.col - b.width });
  const aisle = columns / 2 - 1;
  const out = [];
  const pair = (id, kind, b, extra = {}) => out.push({ id: id + '-w', kind, bounds: b, side: 'w', ...extra }, { id: id + '-e', kind, bounds: mirror(b), side: 'e', ...extra });
  // 北端圣坛：抬高台面 + 后墙彩窗；祭坛居中、烛台分立，布道坛与读经台按种子左右互换
  out.push({ id: 'apse', kind: 'apse', bounds: R(aisle - 5, 0, 12, 1) },
    { id: 'dais', kind: 'dais', bounds: R(aisle - 6, 1, 14, 3) },
    { id: 'aisle-carpet', kind: 'carpet', bounds: R(aisle, 2, 2, rows - 3) },
    { id: 'altar', kind: 'altar', bounds: R(aisle - 1, 1, 4, 1) });
  pair('candelabra', 'candelabra', R(aisle - 3, 1, 1, 1));
  const pulpitWest = rng() < 0.5;
  const pulpit = R(aisle - 5, 2, 2, 2), lectern = R(aisle - 4, 3, 1, 1);
  out.push({ id: 'pulpit', kind: 'pulpit', bounds: pulpitWest ? pulpit : mirror(pulpit), side: pulpitWest ? 'w' : 'e' },
    { id: 'lectern', kind: 'lectern', bounds: pulpitWest ? mirror(lectern) : lectern, side: pulpitWest ? 'e' : 'w' });
  // 侧廊列柱（高）与墙面挂毯
  for (const row of [8, 13, 18]) pair('pillar-' + row, 'pillar', R(4, row, 2, 2));
  for (const row of [6, 18]) pair('banner-' + row, 'banner', R(1, row, 1, 2));
  // 中殿长椅：前五排 + 门厅前两排，逐条按种子取完整/缩短/外移/推向中道/倾倒/断裂/缺失（中道红毯始终两格）
  for (const row of CHAPEL_PEW_ROWS) {
    for (const side of ['w', 'e']) {
      const state = pickWeighted(rng, CHAPEL_PEW_STATES);
      const near = state === 'shove' ? 0 : state === 'shift' || state === 'missing' || (state === 'short' && rng() < 0.5) ? 2 : 1;
      const len = state === 'short' ? 4 : state === 'broken' ? 3 : state === 'missing' ? 2 : 5;
      const place = b => side === 'w' ? b : mirror(b);
      const id = 'pew-' + row + '-' + side;
      if (state !== 'missing') out.push({ id, kind: 'pew', bounds: place(R(aisle - near - len, row, len, 1)), side, variant: state });
      if (state === 'broken' || state === 'missing') out.push({ id: id + '-rubble', kind: 'rubble', bounds: place(R(aisle - 1 - 5, row, 5 - len, 1)) });
    }
  }
  // 侧廊陈设：每侧四个靠墙槽位，从告解亭/圣器柜/圣像/石棺/挂毯中不重复抽取
  for (const side of ['w', 'e']) {
    const kinds = [...CHAPEL_SIDE_KINDS];
    for (let i = kinds.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [kinds[i], kinds[j]] = [kinds[j], kinds[i]]; }
    CHAPEL_SIDE_ROWS.forEach((row, i) => {
      const kind = kinds[i];
      const b = kind === 'confessional' ? R(1, row, 2, 2) : kind === 'tomb' ? R(2, row, 1, 2) : kind === 'statue' ? R(1, row, 1, 1) : R(1, row, 1, 2);
      out.push({ id: 'side-' + row + '-' + side, kind, bounds: side === 'w' ? b : mirror(b), side });
    });
  }
  // 南端入口：墙上双开大门（装饰，规则仍为墙）、门内圣水池与靠墙长凳
  out.push({ id: 'main-door', kind: 'chapelDoor', bounds: R(aisle - 1, rows - 1, 4, 1) });
  pair('font', 'font', R(aisle - 3, rows - 3, 1, 1));
  pair('bench', 'pew', R(6, rows - 2, 3, 1), { variant: 'full' });
  for (const [col, row] of [[2.5, 5.5], [2.5, 12.5], [2.5, 20.5], [9, 2], [12, 25.5]]) {
    out.push({ id: 'light-' + col + '-' + row, kind: 'light', at: { col, row } }, { id: 'light-' + (columns - col) + '-' + row, kind: 'light', at: { col: columns - col, row } });
  }
  return out;
}

export function generateEncounter({ theme = 'stone', size, seed, sceneId = 'generated-encounter', units = [], positions = {} }) {
  const chapel = theme === 'chapel';
  const cfg = THEMES[chapel ? 'stone' : theme];
  if (!cfg || (size != null && !Object.hasOwn(ENCOUNTER_SIZES, size))) throw new Error('未知单房间主题或大小');
  const overrides = Object.entries(positions).map(([unitId, placement]) => ({ unitId, placement }));
  let last;
  // 礼拜堂固定大档骨架，忽略请求档位
  for (const key of chapel ? ['large'] : size == null ? Object.keys(ENCOUNTER_SIZES) : [size]) {
    const [width, height, highCount] = ENCOUNTER_SIZES[key];
    const columns = width + 2, rows = height + 2;
    const rng = makeRng(seed);
    const floor = { col: 1, row: 1, width, height };
    const mid = rows / 2;
    const bandHeight = Math.max(2, ...units.map(u => footprintOf(u).height));
    const bandWidth = Math.min(width, 10 + (width - 16) / 2);
    const left = 1 + Math.floor((width - bandWidth) / 2);
    // 礼拜堂北墙中央是祭坛，撤离区紧靠北墙，放在祭坛和烛台东侧。
    const evacuationZone = { col: columns / 2 - 1 + (chapel ? 6 : 0), row: 1, width: 2, height: 2 };
    // 礼拜堂：敌方列于圣坛台阶前，我方在入口门厅内侧，中间隔整段中殿
    const bands = {
      enemy: { col: left, row: chapel ? 6 : mid - 2 - bandHeight, width: bandWidth, height: bandHeight },
      hero: { col: left, row: chapel ? rows - 7 - bandHeight : mid + 2, width: bandWidth, height: bandHeight },
    };
    const scene = {
      sceneId, theme, size: key, encounter: true, seed: Number(seed) >>> 0,
      style: chapel ? 'chapel' : 'mini', grid: { columns, rows, metersPerCell: 1 },
      ground: { material: cfg.ground[Math.floor(rng() * cfg.ground.length)] },
      evacuationZone,
      floor: [floor], objects: perimeterWalls(columns, rows), regions: [{ id: 'arena', bounds: floor }], landmarks: [],
    };
    if (chapel) scene.objects.push(...chapelLayout(columns, rows, rng));
    const groups = Object.entries(bands).map(([side, bounds]) => ({ id: side,
      unitIds: units.filter(u => u.side === side).sort((a, b) => {
        const af = footprintOf(a), bf = footprintOf(b);
        return bf.width * bf.height - af.width * af.height;
      }).map(unitIdOf), placement: { bounds, facing: side === 'enemy' ? 180 : 0 },
    }));
    const formation = solveFormation(scene, units, { groups, overrides }, { seed, reserveOverrides: true });
    if (!formation.ok) { last = { ...formation, scene, compiled: compileScene(scene) }; continue; }
    if (chapel) return { ...formation, scene, compiled: compileScene(scene) };

    // 开战带和贯穿两带的中央走廊不撒障碍，完整占格的大型单位可以直接接敌。
    const reserved = new Set([...Object.values(bands).flatMap(rectCells), ...rectCells({
      col: columns / 2 - 1, row: 1, width: 2, height,
    })].map(c => cellKey(c.col, c.row)));
    for (const u of units) {
      const p = formation.placementsById[unitIdOf(u)], fp = footprintOf(u);
      const aisle = columns / 2 - 1;
      for (let col = Math.min(p.col, aisle); col < Math.max(p.col + fp.width, aisle + 2); col++) {
        for (let row = p.row; row < p.row + fp.height; row++) reserved.add(cellKey(col, row));
      }
    }
    for (const obj of scene.objects) rectCells(obj.bounds).forEach(c => reserved.add(cellKey(c.col, c.row)));
    const high = placeEncounterObstacles(floor, reserved, highCount, true, rng);
    const low = high && placeEncounterObstacles(floor, reserved, highCount * 4, false, rng);
    if (!low) {
      last = { ok: false, scene, compiled: compileScene(scene), placementsById: {}, report: { ...formation.report, status: 'hard-conflict', conflicts: [{ reason: 'no-space-for-obstacles' }] } };
      continue;
    }
    scene.objects.push(...high, ...low);
    return { ...formation, scene, compiled: compileScene(scene) };
  }
  return last;
}

// ==========================================
// S16 主题恒定房间拼接内核（M1：四向旋转 / 两档端口 / 碰撞回退 / 2×2 连通 / 出生撤离互斥）
// ==========================================

export const PORT_WIDTHS = Object.freeze({ indoor: 4, outdoor: 6 });
const CARDINAL_SIDES = ['N', 'E', 'S', 'W'];
const OPPOSITE_SIDE = { N: 'S', S: 'N', E: 'W', W: 'E' };

function hashStitchSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  const str = String(seed ?? '0');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function rotateSideOnce(side) {
  if (!side) return side;
  const upper = String(side).toUpperCase();
  const idx = CARDINAL_SIDES.indexOf(upper);
  if (idx < 0) return side;
  const next = CARDINAL_SIDES[(idx + 1) % 4];
  return side === upper ? next : next.toLowerCase();
}

function rotateRectOnce(r, height) {
  return { col: height - (r.row + r.height), row: r.col, width: r.height, height: r.width };
}

function rotatePointOnce(pt, height) {
  return { col: height - pt.row, row: pt.col };
}

function portBoundaryStrip(port, size) {
  const pw = PORT_WIDTHS[port.tier];
  if (!pw) throw new Error('未知端口档位: ' + port.tier);
  if (port.side === 'N') return { col: port.offset, row: 0, width: pw, height: 1 };
  if (port.side === 'S') return { col: port.offset, row: size.height - 1, width: pw, height: 1 };
  if (port.side === 'W') return { col: 0, row: port.offset, width: 1, height: pw };
  if (port.side === 'E') return { col: size.width - 1, row: port.offset, width: 1, height: pw };
  throw new Error('未知端口朝向: ' + port.side);
}

function rotatePortOnce(port, size) {
  const strip = rotateRectOnce(portBoundaryStrip(port, size), size.height);
  const side = rotateSideOnce(port.side);
  const offset = (side === 'N' || side === 'S') ? strip.col : strip.row;
  return { ...port, side, offset };
}

// 顺时针 90° 四向旋转（不做镜像），同步变换 floor / objects / ports / spawnZones / evacSlots
export function rotateRoomTemplate(room, turns = 0) {
  const steps = ((turns % 4) + 4) % 4;
  let cur = {
    ...room,
    size: { width: room.size.width, height: room.size.height },
    floor: (room.floor || []).map(r => ({ ...r })),
    objects: (room.objects || []).map(o => {
      const copy = { ...o };
      if (o.bounds) copy.bounds = { ...o.bounds };
      if (o.at) copy.at = { ...o.at };
      if (o.cells) copy.cells = o.cells.map(c => ({ ...c }));
      return copy;
    }),
    ports: (room.ports || []).map(p => ({ ...p })),
    spawnZones: (room.spawnZones || []).map(r => ({ ...r })),
    evacSlots: (room.evacSlots || []).map(r => ({ ...r })),
  };
  for (let s = 0; s < steps; s++) {
    const H = cur.size.height;
    const prevSize = cur.size;
    cur = {
      ...cur,
      size: { width: prevSize.height, height: prevSize.width },
      floor: cur.floor.map(r => rotateRectOnce(r, H)),
      objects: cur.objects.map(o => {
        const next = { ...o };
        if (o.bounds) next.bounds = rotateRectOnce(o.bounds, H);
        if (o.at) next.at = rotatePointOnce(o.at, H);
        if (o.cells) next.cells = o.cells.map(c => ({ col: H - 1 - c.row, row: c.col }));
        if (o.side) next.side = rotateSideOnce(o.side);
        if (typeof o.facing === 'number') next.facing = (o.facing + 90) % 360;
        return next;
      }),
      ports: cur.ports.map(p => rotatePortOnce(p, prevSize)),
      spawnZones: cur.spawnZones.map(r => rotateRectOnce(r, H)),
      evacSlots: cur.evacSlots.map(r => rotateRectOnce(r, H)),
    };
  }
  return cur;
}

function shuffleDeterministic(list, rng) {
  const arr = list.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function stitchRectsCollide(a, b, pad = 0) {
  return !(
    a.col + a.width + pad <= b.col ||
    b.col + b.width + pad <= a.col ||
    a.row + a.height + pad <= b.row ||
    b.row + b.height + pad <= a.row
  );
}

function computeAlignedRoomOrigin(prevBox, prevPort, nextRoom, nextPort, effectiveGap) {
  if (prevPort.side === 'E') return { col: prevBox.col + prevBox.width + effectiveGap, row: prevBox.row + prevPort.offset - nextPort.offset };
  if (prevPort.side === 'W') return { col: prevBox.col - effectiveGap - nextRoom.size.width, row: prevBox.row + prevPort.offset - nextPort.offset };
  if (prevPort.side === 'S') return { col: prevBox.col + prevPort.offset - nextPort.offset, row: prevBox.row + prevBox.height + effectiveGap };
  return { col: prevBox.col + prevPort.offset - nextPort.offset, row: prevBox.row - effectiveGap - nextRoom.size.height };
}

function resolveSeamDoorMode(portA, portB) {
  if (portA.tier === 'outdoor' || portB.tier === 'outdoor') return 'none';
  if (portA.door === 'none' || portB.door === 'none') return 'none';
  if (portA.door === 'open' || portB.door === 'open') return 'open';
  return 'closed';
}

function buildSeamGeometry(prevBox, prevPort, effectiveGap, doorMode, seamIndex) {
  const pw = PORT_WIDTHS[prevPort.tier];
  const vertical = prevPort.side === 'N' || prevPort.side === 'S';
  let floorRect = null;
  if (effectiveGap > 0) {
    if (prevPort.side === 'E') floorRect = { col: prevBox.col + prevBox.width, row: prevBox.row + prevPort.offset, width: effectiveGap, height: pw };
    else if (prevPort.side === 'W') floorRect = { col: prevBox.col - effectiveGap, row: prevBox.row + prevPort.offset, width: effectiveGap, height: pw };
    else if (prevPort.side === 'S') floorRect = { col: prevBox.col + prevPort.offset, row: prevBox.row + prevBox.height, width: pw, height: effectiveGap };
    else floorRect = { col: prevBox.col + prevPort.offset, row: prevBox.row - effectiveGap, width: pw, height: effectiveGap };
  }
  const objects = [];
  let doorObjectId = null;
  if (prevPort.tier === 'indoor' && doorMode !== 'none' && floorRect) {
    doorObjectId = 'seam-door-' + seamIndex;
    const open = doorMode === 'open';
    const mid = Math.floor(effectiveGap / 2);
    if (vertical) {
      const doorRow = floorRect.row + mid;
      objects.push(
        { id: 'seam-jamb-w-' + seamIndex, kind: 'wall', bounds: { col: floorRect.col, row: doorRow, width: 1, height: 1 } },
        { id: doorObjectId, kind: 'door', bounds: { col: floorRect.col + 1, row: doorRow, width: 2, height: 1 }, open },
        { id: 'seam-jamb-e-' + seamIndex, kind: 'wall', bounds: { col: floorRect.col + 3, row: doorRow, width: 1, height: 1 } },
      );
    } else {
      const doorCol = floorRect.col + mid;
      objects.push(
        { id: 'seam-jamb-n-' + seamIndex, kind: 'wall', bounds: { col: doorCol, row: floorRect.row, width: 1, height: 1 } },
        { id: doorObjectId, kind: 'door', bounds: { col: doorCol, row: floorRect.row + 1, width: 1, height: 2 }, open },
        { id: 'seam-jamb-s-' + seamIndex, kind: 'wall', bounds: { col: doorCol, row: floorRect.row + 3, width: 1, height: 1 } },
      );
    }
  }
  return { floorRect, objects, doorObjectId };
}

// 连续 2×2 BFS 连通校验（将所有门视为开启态以验证结构通路）
export function verifyTwoByTwoConnectivity(scene, placedRooms) {
  const { columns, rows } = scene.grid;
  // 与普通步行同源：仅在校验副本中开门，装饰、门框、低障碍和 void 均由编译器判定。
  const compiled = compileScene({
    ...scene,
    objects: scene.objects.map(o => o.kind === 'door' ? { ...o, open: true } : o),
  });
  const blocked = compiled.cells.map(cell => cell.blocksMovement);
  const canStand2x2 = (c, r) =>
    c >= 0 && r >= 0 && c + 1 < columns && r + 1 < rows &&
    !blocked[r * columns + c] && !blocked[r * columns + c + 1] &&
    !blocked[(r + 1) * columns + c] && !blocked[(r + 1) * columns + c + 1];

  const findSeed = (zones) => {
    for (const z of zones || []) {
      for (let r = z.row; r <= z.row + z.height - 2; r++) {
        for (let c = z.col; c <= z.col + z.width - 2; c++) {
          if (canStand2x2(c, r)) return { col: c, row: r };
        }
      }
    }
    return null;
  };

  const start = placedRooms.length > 0 ? findSeed(placedRooms[0].spawnZones) : null;
  if (!start) {
    return { ok: false, reason: 'no-start-2x2', reachableRooms: [], unreachableRooms: placedRooms.map(r => r.instanceId), evacReachable: false };
  }

  const visited = new Uint8Array(columns * rows);
  const queue = [start];
  visited[start.row * columns + start.col] = 1;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    for (const [dc, dr] of dirs) {
      const nc = cur.col + dc, nr = cur.row + dr;
      if (nc < 0 || nr < 0 || nc + 1 >= columns || nr + 1 >= rows) continue;
      const idx = nr * columns + nc;
      if (visited[idx] || !canStand2x2(nc, nr)) continue;
      visited[idx] = 1;
      queue.push({ col: nc, row: nr });
    }
  }

  const zoneReachable = (zones) => {
    for (const z of zones || []) {
      for (let r = z.row; r <= z.row + z.height - 2; r++) {
        for (let c = z.col; c <= z.col + z.width - 2; c++) {
          if (c >= 0 && r >= 0 && c < columns && r < rows && visited[r * columns + c]) return true;
        }
      }
    }
    return false;
  };

  const reachableRooms = [];
  const unreachableRooms = [];
  for (const pr of placedRooms) {
    if (zoneReachable(pr.spawnZones)) reachableRooms.push(pr.instanceId);
    else unreachableRooms.push(pr.instanceId);
  }
  const evacReachable = scene.evacuationZone ? zoneReachable([scene.evacuationZone]) : true;
  return { ok: unreachableRooms.length === 0 && evacReachable, reachableRooms, unreachableRooms, evacReachable };
}

// 主题恒定房间链式拼接器（S16 契约主入口）
export function stitchConstantRooms({
  theme = 'custom',
  roomsLibrary,
  seed = 1,
  roomCount,
  rooms: explicitRoomIds,
  seamGap = 0,
  groundMaterial = 'wood',
  enemySpread = 'opposite',
  sceneId = 'stitched-scene',
  totalFootprint = 14,
}) {
  if (!Array.isArray(roomsLibrary) || roomsLibrary.length === 0) throw new Error('恒定房间库为空');
  const numericSeed = hashStitchSeed(seed);
  const rng = makeRng(numericSeed);

  let targetCount = roomCount;
  if (Array.isArray(explicitRoomIds) && explicitRoomIds.length > 0) {
    targetCount = explicitRoomIds.length;
  } else if (targetCount == null) {
    targetCount = totalFootprint <= 10 ? 2 : totalFootprint <= 20 ? 3 : 4;
  }
  if (targetCount < 2 || targetCount > 4) throw new Error('拼房数量须在 2~4 之间: ' + targetCount);

  const byId = new Map(roomsLibrary.map(r => [r.roomId, r]));
  let sequence;
  if (Array.isArray(explicitRoomIds) && explicitRoomIds.length > 0) {
    sequence = explicitRoomIds.map(id => {
      const tpl = byId.get(id);
      if (!tpl) throw new Error('未找到指定恒定房间: ' + id);
      return tpl;
    });
  } else {
    const shuffled = shuffleDeterministic(roomsLibrary, rng);
    sequence = [];
    for (let i = 0; i < targetCount; i++) sequence.push(shuffled[i % shuffled.length]);
  }

  const placed = [];
  const seams = [];
  const portConnectivity = new Map();

  // 按候选两房与真实连接缝验证，允许短廊横移，也保留门框及两侧陈设阻挡。
  function portReachable(prev, nextRoom, box, seam, key) {
    if (portConnectivity.has(key)) return portConnectivity.get(key);
    const minCol = Math.min(prev.box.col, box.col), minRow = Math.min(prev.box.row, box.row);
    const maxCol = Math.max(prev.box.col + prev.box.width, box.col + box.width);
    const maxRow = Math.max(prev.box.row + prev.box.height, box.row + box.height);
    const shift = (r, origin = { col: 0, row: 0 }) => ({ ...r, col: r.col + origin.col - minCol, row: r.row + origin.row - minRow });
    const shiftObject = (o, origin) => ({ ...o,
      ...(o.bounds ? { bounds: shift(o.bounds, origin) } : {}),
      ...(o.at ? { at: shift(o.at, origin) } : {}),
      ...(o.cells ? { cells: o.cells.map(c => shift(c, origin)) } : {}),
    });
    const pair = [{ room: prev.room, origin: prev.box }, { room: nextRoom, origin: box }];
    const result = verifyTwoByTwoConnectivity({
      grid: { columns: maxCol - minCol, rows: maxRow - minRow, metersPerCell: 1 },
      floor: [...pair.flatMap(p => p.room.floor.map(r => shift(r, p.origin))), ...(seam.floorRect ? [shift(seam.floorRect)] : [])],
      objects: [...pair.flatMap(p => p.room.objects.map(o => shiftObject(o, p.origin))), ...seam.objects.map(o => shiftObject(o))],
    }, pair.map((p, i) => ({ instanceId: String(i), spawnZones: p.room.spawnZones.map(r => shift(r, p.origin)) }))).ok;
    portConnectivity.set(key, result);
    return result;
  }

  function backtrack(step) {
    if (step === sequence.length) return true;
    const tpl = sequence[step];
    if (step === 0) {
      const rotOrder = shuffleDeterministic([0, 1, 2, 3], rng);
      for (const turns of rotOrder) {
        const rot = rotateRoomTemplate(tpl, turns);
        placed.push({
          instanceId: 'room-0', roomId: tpl.roomId, name: tpl.name || tpl.roomId, turns,
          origin: { col: 0, row: 0 },
          box: { col: 0, row: 0, width: rot.size.width, height: rot.size.height },
          usedPortIds: new Set(),
          room: rot,
        });
        if (backtrack(1)) return true;
        placed.pop();
      }
      return false;
    }

    const prev = placed[step - 1];
    const availPrevPorts = shuffleDeterministic(prev.room.ports.filter(p => !prev.usedPortIds.has(p.id)), rng);
    const rotOrder = shuffleDeterministic([0, 1, 2, 3], rng);
    for (const prevPort of availPrevPorts) {
      const neededSide = OPPOSITE_SIDE[prevPort.side];
      for (const turns of rotOrder) {
        const rot = rotateRoomTemplate(tpl, turns);
        const matchingNextPorts = shuffleDeterministic(
          rot.ports.filter(p => p.side === neededSide && p.tier === prevPort.tier),
          rng,
        );
        for (const nextPort of matchingNextPorts) {
          const doorMode = resolveSeamDoorMode(prevPort, nextPort);
          const effectiveGap = (seamGap === 0 && prevPort.tier === 'indoor' && doorMode !== 'none') ? 1 : seamGap;
          const origin = computeAlignedRoomOrigin(prev.box, prevPort, rot, nextPort, effectiveGap);
          const box = { col: origin.col, row: origin.row, width: rot.size.width, height: rot.size.height };
          const seamGeom = buildSeamGeometry(prev.box, prevPort, effectiveGap, doorMode, step - 1);

          let collision = false;
          for (let i = 0; i < placed.length; i++) {
            const pad = (i === step - 1 && effectiveGap === 0) ? 0 : 1;
            if (stitchRectsCollide(box, placed[i].box, pad)) { collision = true; break; }
            if (seamGeom.floorRect && i < step - 1 && stitchRectsCollide(seamGeom.floorRect, placed[i].box, 1)) {
              collision = true; break;
            }
          }
          if (collision) continue;
          const portKey = [prev.roomId, prev.turns, prevPort.id, tpl.roomId, turns, nextPort.id, doorMode, effectiveGap].join(':');
          if (!portReachable(prev, rot, box, seamGeom, portKey)) continue;

          prev.usedPortIds.add(prevPort.id);
          placed.push({
            instanceId: 'room-' + step, roomId: tpl.roomId, name: tpl.name || tpl.roomId, turns,
            origin, box, usedPortIds: new Set([nextPort.id]), room: rot,
          });
          seams.push({
            seamId: 'seam-' + (step - 1),
            roomA: prev.instanceId, roomB: 'room-' + step,
            portA: prevPort.id, portB: nextPort.id,
            tier: prevPort.tier, effectiveGap, doorMode,
            doorObjectId: seamGeom.doorObjectId,
            doorState: doorMode,
            fogBehindClosedDoor: prevPort.tier === 'indoor' && doorMode === 'closed',
            floorRect: seamGeom.floorRect,
            objects: seamGeom.objects,
          });

          if (backtrack(step + 1)) return true;

          seams.pop();
          placed.pop();
          prev.usedPortIds.delete(prevPort.id);
        }
      }
    }
    return false;
  }

  if (!backtrack(0)) throw new Error('无法在不重叠前提下完成恒定房间拼接');

  let minCol = Infinity, minRow = Infinity, maxCol = -Infinity, maxRow = -Infinity;
  for (const p of placed) {
    minCol = Math.min(minCol, p.box.col);
    minRow = Math.min(minRow, p.box.row);
    maxCol = Math.max(maxCol, p.box.col + p.box.width);
    maxRow = Math.max(maxRow, p.box.row + p.box.height);
  }
  const shiftCol = 1 - minCol, shiftRow = 1 - minRow;
  const columns = (maxCol - minCol) + 2;
  const rows = (maxRow - minRow) + 2;
  const shiftRect = (r, ox = 0, oy = 0) => ({ col: r.col + ox + shiftCol, row: r.row + oy + shiftRow, width: r.width, height: r.height });

  const floor = [];
  const objects = [];
  const regions = [];
  const normalizedPlaced = [];

  for (const p of placed) {
    const ox = p.origin.col, oy = p.origin.row;
    const worldBox = shiftRect({ col: 0, row: 0, width: p.box.width, height: p.box.height }, ox, oy);
    for (const f of p.room.floor) floor.push(shiftRect(f, ox, oy));
    for (const o of p.room.objects) {
      const next = { ...o, id: p.instanceId + '-' + o.id };
      if (o.bounds) next.bounds = shiftRect(o.bounds, ox, oy);
      if (o.at) next.at = { col: o.at.col + ox + shiftCol, row: o.at.row + oy + shiftRow };
      if (o.cells) next.cells = o.cells.map(c => ({ col: c.col + ox + shiftCol, row: c.row + oy + shiftRow }));
      objects.push(next);
    }
    const spawnZones = p.room.spawnZones.map(z => shiftRect(z, ox, oy));
    const evacSlots = p.room.evacSlots.map(z => shiftRect(z, ox, oy));
    regions.push({ id: p.instanceId, roomId: p.roomId, name: p.name, bounds: worldBox, spawnZones, evacSlots });
    normalizedPlaced.push({ ...p, bounds: worldBox, spawnZones, evacSlots });
  }

  const normalizedSeams = seams.map(s => {
    if (s.floorRect) floor.push(shiftRect(s.floorRect));
    for (const o of s.objects) objects.push({ ...o, bounds: shiftRect(o.bounds) });
    return {
      seamId: s.seamId, roomA: s.roomA, roomB: s.roomB,
      portA: s.portA, portB: s.portB, tier: s.tier,
      doorObjectId: s.doorObjectId, doorState: s.doorState,
      fogBehindClosedDoor: s.fogBehindClosedDoor,
    };
  });

  const k = normalizedPlaced.length;
  const playerIdx = Math.floor(rng() * k);
  const evacCandidates = [];
  for (let i = 0; i < k; i++) if (i !== playerIdx) evacCandidates.push(i);
  const evacIdx = evacCandidates[Math.floor(rng() * evacCandidates.length)];
  const evacRoom = normalizedPlaced[evacIdx];
  const evacuationZone = evacRoom.evacSlots[Math.floor(rng() * evacRoom.evacSlots.length)];

  let enemyRoomIndices;
  if (enemySpread === 'same-room') {
    enemyRoomIndices = [playerIdx, ...evacCandidates];
  } else if (enemySpread === 'multi-room') {
    enemyRoomIndices = evacCandidates.slice().sort((a, b) => Math.abs(b - playerIdx) - Math.abs(a - playerIdx));
  } else {
    const farthest = evacCandidates.slice().sort((a, b) => Math.abs(b - playerIdx) - Math.abs(a - playerIdx))[0];
    enemyRoomIndices = [farthest];
  }

  const scene = {
    sceneId, style: theme, theme, seed: numericSeed,
    grid: { columns, rows, metersPerCell: 1 },
    ground: { material: groundMaterial },
    evacuationZone,
    floor, objects, regions, seams: normalizedSeams,
    stitchMeta: {
      roomIds: normalizedPlaced.map(p => p.roomId),
      turns: normalizedPlaced.map(p => p.turns),
      playerSpawnRoomId: normalizedPlaced[playerIdx].instanceId,
      evacRoomId: evacRoom.instanceId,
      enemyRoomIds: enemyRoomIndices.map(i => normalizedPlaced[i].instanceId),
      enemySpread,
    },
  };

  const connectivity = verifyTwoByTwoConnectivity(scene, normalizedPlaced);
  if (!connectivity.ok) throw new Error('拼接地图未通过 2×2 连通校验: ' + JSON.stringify(connectivity));
  const compiled = compileScene(scene);
  return { scene, compiled, connectivity, placedRooms: normalizedPlaced };
}

export const CONSTANT_THEMES = {
  chapel: CHAPEL_THEME_CONFIG,
  tavern: TAVERN_THEME_CONFIG,
  street: STREET_THEME_CONFIG,
  cave: CAVE_THEME_CONFIG,
  wilderness: WILDERNESS_THEME_CONFIG,
  manor: MANOR_THEME_CONFIG,
};

export function registerConstantTheme(config) {
  if (!config || !config.theme || !Array.isArray(config.rooms)) throw new Error('无效的主题房间库配置');
  CONSTANT_THEMES[config.theme] = config;
  return config;
}

// 按主题拼接恒定房间并按 enemySpread（opposite / multi-room / same-room）完成真实单位布阵
export function generateStitchedEncounter({
  theme = 'chapel',
  seed = 1,
  roomCount,
  rooms,
  enemySpread,
  sceneId,
  units = [],
  positions = {},
} = {}) {
  if (theme === 'chapel-demo') {
    const compiled = compileScene(CHAPEL_SCENE);
    return {
      ok: true,
      preset: 'chapel-demo',
      scene: CHAPEL_SCENE,
      compiled,
      placementsById: { ...positions },
      connectivity: { ok: true, preset: 'chapel-demo' },
      report: { status: 'preset', theme: 'chapel-demo' },
    };
  }

  const themeCfg = CONSTANT_THEMES[theme];
  if (!themeCfg) throw new Error('未知恒定房间主题: ' + theme);

  const totalFootprint = units.reduce((acc, u) => {
    const fp = footprintOf(u);
    return acc + fp.width * fp.height;
  }, 0) || 14;

  const spread = enemySpread || themeCfg.defaultEnemySpread || 'opposite';
  const stitched = stitchConstantRooms({
    theme,
    roomsLibrary: themeCfg.rooms,
    seed,
    roomCount,
    rooms,
    seamGap: themeCfg.seamGap ?? 0,
    groundMaterial: themeCfg.groundMaterial || 'stone',
    enemySpread: spread,
    sceneId: sceneId || ('sc-' + theme + '-' + hashStitchSeed(seed)),
    totalFootprint,
  });

  if (!units.length) {
    return {
      ok: true,
      scene: stitched.scene,
      compiled: stitched.compiled,
      placementsById: {},
      connectivity: stitched.connectivity,
      report: { status: 'stitched', theme, seed: stitched.scene.seed, enemySpread: spread },
    };
  }

  const sortLargeFirst = list => list.slice().sort((a, b) => {
    const af = footprintOf(a), bf = footprintOf(b);
    return bf.width * bf.height - af.width * af.height;
  });

  const heroes = sortLargeFirst(units.filter(u => u.side === 'hero' || u.side === 'ally'));
  const enemies = sortLargeFirst(units.filter(u => u.side === 'enemy'));
  const meta = stitched.scene.stitchMeta;
  const regionById = new Map(stitched.scene.regions.map(r => [r.id, r]));

  const buildGroups = useFullBounds => {
    const groups = [];
    if (heroes.length) {
      const hr = regionById.get(meta.playerSpawnRoomId);
      groups.push({
        id: 'heroes',
        unitIds: heroes.map(unitIdOf),
        placement: useFullBounds ? { regionId: hr.id, facing: 0 } : { bounds: hr.spawnZones[0], facing: 0 },
      });
    }
    if (enemies.length) {
      const eRoomIds = meta.enemyRoomIds.length ? meta.enemyRoomIds : [meta.evacRoomId];
      const buckets = eRoomIds.map(id => ({ id, units: [] }));
      enemies.forEach((e, idx) => buckets[idx % buckets.length].units.push(e));
      buckets.forEach((b, idx) => {
        if (!b.units.length) return;
        const er = regionById.get(b.id);
        const zone = (b.id === meta.playerSpawnRoomId && er.spawnZones.length > 1) ? er.spawnZones[1] : er.spawnZones[0];
        groups.push({
          id: 'enemies-' + idx,
          unitIds: b.units.map(unitIdOf),
          placement: useFullBounds ? { regionId: er.id, facing: 180 } : { bounds: zone, facing: 180 },
        });
      });
    }
    return groups;
  };

  const overrides = Object.entries(positions).map(([unitId, placement]) => ({ unitId, placement }));
  let formation = solveFormation(stitched.scene, units, { groups: buildGroups(false), overrides }, { seed: stitched.scene.seed, reserveOverrides: true });
  if (!formation.ok) {
    formation = solveFormation(stitched.scene, units, { groups: buildGroups(true), overrides }, { seed: stitched.scene.seed, reserveOverrides: true });
  }

  return {
    ...formation,
    scene: stitched.scene,
    compiled: stitched.compiled,
    connectivity: stitched.connectivity,
    report: { ...formation.report, theme, seed: stitched.scene.seed, enemySpread: spread },
  };
}

export function generateTacticalScene(options) {
  const generated = generateScene(options);
  const formation = solveFormation(generated.scene, options.units || [], options.formationSpec, { seed: options.seed });
  if (!formation.ok) return { ...formation, scene: generated.scene, compiled: generated.compiled, report: { ...generated.report, ...formation.report } };
  return { ok: true, scene: generated.scene, compiled: generated.compiled, placementsById: formation.placementsById,
    report: { ...generated.report, ...formation.report } };
}
