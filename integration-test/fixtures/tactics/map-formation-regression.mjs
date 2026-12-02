import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CONSTANT_THEMES, generateStitchedEncounter, registerConstantTheme, rotateRoomTemplate } from '../../../tactics/src/generation.mjs';
import { occupiedCells } from '../../../tactics/src/geometry.mjs';
import { canPlaceAt, cellsAdjacent, findReachable } from '../../../tactics/src/movement.mjs';
import { parseYamlText } from '../../../tactics/src/parser.mjs';
import { createEncounterScenario, createScenarioData } from '../../../tactics/src/scenario-data.mjs';
import { compileScene } from '../../../tactics/src/scene.mjs';

const themeNames = ['chapel', 'tavern', 'street', 'cave', 'wilderness', 'manor'];
const spreads = ['opposite', 'multi-room', 'same-room'];
const fixture = new URL('../../../doc/tactics/典型对局-战棋版.yaml', import.meta.url);

function contains(bounds, placement, footprint) {
  return placement.col >= bounds.col && placement.row >= bounds.row
    && placement.col + footprint.width <= bounds.col + bounds.width
    && placement.row + footprint.height <= bounds.row + bounds.height;
}

// 房间对象除旋转和平移外应与该模板一致，同时核对对象类别、朝向、占格及美术锚点。
function checkRoomObjects(scene, config) {
  scene.regions.forEach((region, i) => {
    const source = config.rooms.find(room => room.roomId === region.roomId);
    const rotated = rotateRoomTemplate(source, scene.stitchMeta.turns[i]);
    const prefix = region.id + '-';
    const actual = scene.objects.filter(obj => obj.id.startsWith(prefix)).map(obj => {
      const local = point => ({ ...point, col: point.col - region.bounds.col, row: point.row - region.bounds.row });
      const copy = { ...obj, id: obj.id.slice(prefix.length) };
      if (obj.bounds) copy.bounds = local(obj.bounds);
      if (obj.at) copy.at = local(obj.at);
      if (obj.cells) copy.cells = obj.cells.map(local);
      return copy;
    });
    assert.deepEqual(actual, rotated.objects, '生成后模板陈设变化 ' + region.roomId);
  });
}

function countAdjacent(group, positions) {
  return group.filter(u => group.some(v => v !== u &&
    cellsAdjacent(positions[u.id], u.footprint, positions[v.id], v.footprint))).length;
}

function checkEncounter(encounter, units, enemySpread, stats, label) {
  assert.ok(encounter.ok, label + ' ' + JSON.stringify(encounter.report));
  const { scene, compiled, placementsById } = encounter;
  const footprintsById = Object.fromEntries(units.map(u => [u.id, u.footprint]));
  const ctx = { units, compiled, footprintsById, placementsById };
  const opened = compileScene({ ...scene, objects: scene.objects.map(o => o.kind === 'door' ? { ...o, open: true } : o) });
  const occupied = new Set();
  const enemyRooms = new Set();
  const heroRoom = scene.stitchMeta.playerSpawnRoomId;
  assert.notEqual(heroRoom, scene.stitchMeta.evacRoomId);
  assert.equal(Object.keys(placementsById).length, units.length, label);
  for (const u of units) {
    const p = placementsById[u.id];
    const detail = label + ' ' + u.id;
    const room = scene.regions.find(r => contains(r.bounds, p, u.footprint));
    assert.ok(room, '完整占格越出房间 ' + detail);
    if (u.side === 'enemy') enemyRooms.add(room.id);
    else assert.equal(room.id, heroRoom, detail);
    assert.ok(canPlaceAt(ctx, u.id, p.col, p.row).ok, '出生地形不可站立 ' + detail);
    for (const cell of occupiedCells(p, u.footprint)) {
      const key = cell.col + ',' + cell.row;
      assert.ok(!occupied.has(key), '出生重叠 ' + detail);
      assert.ok(!contains(scene.evacuationZone, cell, { width: 1, height: 1 }), '出生占用撤离区 ' + detail);
      occupied.add(key);
    }
    const reachable = findReachable(ctx, u.id, u.ref.moveDistance);
    assert.ok(reachable.cells.some(c => c.cost > 0), '完整阵容首动无落点 ' + detail);
    // 逐个从实际出生位验证房间的静态出口，动态占位和门费由实战回合专项覆盖。
    const exits = scene.regions.filter(r => r !== room);
    const terrainReach = findReachable({ ...ctx, compiled: opened, units: [u] }, u.id);
    assert.ok(terrainReach.cells.some(cell => exits.some(r => contains(r.bounds, cell, u.footprint))),
      '开门后该体型无跨房步行通路 ' + detail);
    stats.units++;
  }
  if (enemySpread === 'same-room') {
    assert.ok(enemyRooms.has(heroRoom) && enemyRooms.size > 1, '同房先头与外房敌人 ' + label);
  } else {
    assert.ok(!enemyRooms.has(heroRoom), label);
    assert.equal(enemyRooms.size, enemySpread === 'opposite' ? 1 : scene.regions.length - 1, label);
    if (enemySpread === 'opposite') {
      const indices = scene.regions.map(r => r.id);
      const start = indices.indexOf(heroRoom);
      assert.equal(Math.abs(indices.indexOf([...enemyRooms][0]) - start), Math.max(start, indices.length - 1 - start), label);
    }
  }
  const heroes = units.filter(u => u.side === 'hero');
  const heroAdjacent = countAdjacent(heroes, placementsById);
  stats.heroAdjacent += Number(heroAdjacent > 0);
  stats.allHeroesAdjacent += Number(heroAdjacent === heroes.length);
  stats.enemyAdjacent += Number(countAdjacent(units.filter(u => u.side === 'enemy'), placementsById) > 0);
  stats.scenes++;
}

function checkNarrowRoom(units) {
  const theme = 'test-constrained-formation';
  const floor = { col: 0, row: 0, width: 4, height: 2 };
  const rooms = ['north', 'south'].map(roomId => ({
    roomId, theme, size: { width: 4, height: 2 }, floor: [floor], objects: [],
    spawnZones: [floor], evacSlots: [{ col: 0, row: 0, width: 2, height: 2 }],
    ports: [{ id: 'n', side: 'N', tier: 'indoor', offset: 0 }, { id: 's', side: 'S', tier: 'indoor', offset: 0 }],
  }));
  registerConstantTheme({ theme, rooms, seamGap: 0 });
  try {
    const heroes = units.filter(u => u.side === 'hero');
    const enemies = units.filter(u => u.side === 'enemy' && u.footprint.width === 1).slice(0, 2);
    const result = generateStitchedEncounter({ theme, rooms: ['north', 'south'], seed: 4, enemySpread: 'opposite', units: [...heroes, ...enemies] });
    assert.ok(result.ok, '狭窄合法队形 ' + JSON.stringify(result.report));
    const spawn = result.scene.regions.find(r => r.id === result.scene.stitchMeta.playerSpawnRoomId);
    assert.ok(heroes.every(u => contains(spawn.bounds, result.placementsById[u.id], u.footprint)));
    assert.ok(countAdjacent(heroes, result.placementsById) > 0, '狭房允许贴邻');
    assert.equal(new Set(Object.values(result.placementsById).map(p => p.col + ',' + p.row)).size, heroes.length + enemies.length);
  } finally {
    delete CONSTANT_THEMES[theme];
  }
}

function checkWideRoom(units) {
  const theme = 'test-wide-formation';
  const floor = { col: 0, row: 0, width: 18, height: 12 };
  const rooms = ['west', 'east'].map(roomId => ({
    roomId, theme, size: { width: 18, height: 12 }, floor: [floor], objects: [],
    spawnZones: [{ col: 1, row: 1, width: 7, height: 8 }, { col: 10, row: 1, width: 7, height: 8 }],
    evacSlots: [{ col: 8, row: 9, width: 2, height: 2 }],
    ports: [{ id: 'w', side: 'W', tier: 'indoor', offset: 3 }, { id: 'e', side: 'E', tier: 'indoor', offset: 3 }],
  }));
  registerConstantTheme({ theme, rooms, seamGap: 2 });
  try {
    const options = { theme, rooms: ['west', 'east'], seed: 17, enemySpread: 'opposite', units };
    const generated = generateStitchedEncounter(options);
    assert.ok(generated.ok, JSON.stringify(generated.report));
    for (const side of ['hero', 'enemy']) {
      const group = units.filter(u => u.side === side);
      assert.equal(Object.keys(generated.placementsById).filter(id => group.some(unit => unit.id === id)).length, group.length,
        '完整阵营均有合法落点 ' + side);
    }
    const [a, b] = units;
    const pin = { ...generated.placementsById[b.id], facing: 90 };
    const explicit = generateStitchedEncounter({ ...options, positions: { [a.id]: pin } });
    assert.ok(explicit.ok, JSON.stringify(explicit.report));
    assert.deepEqual(explicit.placementsById[a.id], pin, '显式合法坐标应优先保留');
    const conflict = generateStitchedEncounter({ ...options, positions: { [a.id]: pin, [b.id]: pin } });
    assert.ok(!conflict.ok && conflict.report.conflicts.some(c => c.unitId === b.id && c.reason === 'occupied'),
      '显式重叠坐标须报告冲突');
  } finally {
    delete CONSTANT_THEMES[theme];
  }
}

function checkSceneIds() {
  for (const [sceneId, roomCount] of [['audit-A', 2], ['audit-B', 4]]) {
    const input = parseYamlText('meta:\n  场景: ' + sceneId + '\n  战斗ID: same-battle\n  theme: tavern\n  seed: audit-1\n  roomCount: ' + roomCount);
    const encounter = createEncounterScenario(input, null, {});
    assert.equal(encounter.scene.sceneId, sceneId, '剧情显式场景 ID 应进入生成场景');
    assert.equal(encounter.scene.regions.length, roomCount);
  }
}

export function runFormationRegression() {
  const block = parseYamlText(readFileSync(fixture, 'utf8'));
  const { units } = createScenarioData(block, { generatedPlacement: true, ignorePlacements: true });
  const stats = { scenes: 0, units: 0, heroAdjacent: 0, allHeroesAdjacent: 0, enemyAdjacent: 0 };
  for (const theme of themeNames) {
    for (const roomCount of [2, 3, 4]) {
      for (const enemySpread of spreads) {
        for (const seed of ['audit-1', 'audit-2', 'audit-3', 'audit-4']) {
          const options = { theme, roomCount, enemySpread, seed, units };
          const encounter = generateStitchedEncounter(options);
          checkEncounter(encounter, units, enemySpread, stats, [theme, roomCount, enemySpread, seed].join('/'));
          checkRoomObjects(encounter.scene, CONSTANT_THEMES[theme]);
          if (seed === 'audit-1') {
            const repeat = generateStitchedEncounter(options);
            assert.deepEqual(repeat.scene, encounter.scene);
            assert.deepEqual(repeat.placementsById, encounter.placementsById);
          }
        }
      }
    }
  }
  console.log('[布阵] ' + JSON.stringify(stats));
  assert.equal(stats.scenes, 216);
  assert.equal(stats.units, 2160);
  checkNarrowRoom(units);
  checkWideRoom(units);
  checkSceneIds();
  return stats;
}

export const groups = {
  'MAP-FORMATION': { run: async () => {
    const stats = runFormationRegression();
    return { cases: [{ id: '六主题216组出生合法、首动和跨房可行、剧情身份独立', pass: true, detail: JSON.stringify(stats) }] };
  } },
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runFormationRegression();
  console.log('[布阵] 房间陈设、确定性、合法首动、跨房、狭房、同房先头及场景身份通过；贴邻数据仅记录');
}
