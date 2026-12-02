import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createBattle } from '../../../tactics/src/battle.mjs';

const openingDoors = new WeakMap();

// 两道门可以错开，让墙边的直线最近格与下一扇门的位置不同。
function corridor(rowsAtDoors, transpose = false) {
  const width = rowsAtDoors.length * 7 + 6;
  const height = 8;
  const rect = (col, row, w, h) => transpose
    ? { col: row, row: col, width: h, height: w }
    : { col, row, width: w, height: h };
  const objects = [], seams = [];
  rowsAtDoors.forEach((row, i) => {
    const col = i * 7 + 6;
    objects.push(
      { id: 'north-' + i, kind: 'wall', bounds: rect(col, 0, 1, row) },
      { id: 'door-' + i, kind: 'door', bounds: rect(col, row, 1, 2), open: false },
      { id: 'south-' + i, kind: 'wall', bounds: rect(col, row + 2, 1, height - row - 2) },
    );
    seams.push({ seamId: 'seam-' + i, roomA: 'room-' + i, roomB: 'room-' + (i + 1),
      tier: 'indoor', doorObjectId: 'door-' + i, doorState: 'closed', fogBehindClosedDoor: true });
  });
  const regions = Array.from({ length: rowsAtDoors.length + 1 }, (_, i) => ({
    id: 'room-' + i, bounds: rect(7 * i, 0, 6, height), spawnZones: [rect(7 * i + 1, 2, 3, 3)],
  }));
  return { sceneId: 'door-regression', encounter: true,
    grid: { columns: transpose ? height : width, rows: transpose ? width : height, metersPerCell: 1 },
    ground: { material: 'stone' }, floor: [rect(0, 0, width, height)], objects, seams, regions,
    stitchMeta: { playerSpawnRoomId: regions.at(-1).id, enemyRoomIds: [regions[0].id] } };
}

function combatant(side, speed, size, movement, level) {
  const footprint = { width: size, height: size };
  const ref = { hp: 500, maxHp: 500, mp: 0, maxMp: 0, tp: 0, maxTp: 100, atk: 80, def: 0,
    spd: speed, evasion: 0, strength: 80, totalWeight: 80, moveDistance: movement, perception: 60,
    skills: [], items: [], attrTags: [], footprint };
  return { id: side, side, name: side, footprint, ref, skills: [], items: [], ...(level ? { level } : {}) };
}

function startFixture(factory, { first = 'enemy', size = 1, movement = 7, level,
  hero = [10, 3], enemy = [4, 3], doors = [3], transpose = false } = {}) {
  const point = ([col, row]) => ({ col: transpose ? row : col, row: transpose ? col : row, facing: 0 });
  const units = [combatant('hero', first === 'hero' ? 110 : 100, 1, movement),
    combatant('enemy', first === 'enemy' ? 110 : 100, size, movement, level)];
  const battle = factory({ scene: corridor(doors, transpose), units,
    placementsById: { hero: point(hero), enemy: point(enemy) }, random: () => 0.25 });
  openingDoors.set(battle, new Map(battle.ctx.scene.objects.filter(o => o.kind === 'door').map(o => [o.id, o.bounds])));
  assert.equal(battle.start().currentId, first, '测试开局的先手与设置一致');
  return battle;
}

function assertDoor(battle, id, open) {
  const scene = battle.ctx.scene;
  const seam = scene.seams.find(s => s.doorObjectId === id);
  const remains = scene.objects.find(o => o.id === id);
  assert.equal(Boolean(remains && !remains.open), !open, id + ' 的实际阻挡状态');
  assert.equal(seam.doorState === 'closed', !open, id + ' 的连接缝状态');
  const door = openingDoors.get(battle).get(id);
  for (let dy = 0; dy < door.height; dy++) for (let dx = 0; dx < door.width; dx++) {
    const cell = battle.ctx.compiled.cells[(door.row + dy) * scene.grid.columns + door.col + dx];
    assert.equal(cell.blocksMovement, !open, id + ' 的移动阻挡');
    assert.equal(cell.blocksProjectile, !open, id + ' 的弹道阻挡');
  }
}

export function runMapDoorRegression(factory = createBattle) {
  const cases = [];
  function check(name, run) {
    try { run(); cases.push({ id: name, pass: true }); }
    catch (error) { cases.push({ id: name, pass: false, detail: error.message }); }
  }

  for (const transpose of [false, true]) {
    check('玩家' + (transpose ? '横' : '竖') + '门两次提交只扣一次辅助', () => {
      const battle = startFixture(factory, { first: 'hero', hero: [7, 3], enemy: [1, 3], transpose });
      assertDoor(battle, 'door-0', false);
      assert.equal(battle.previewOpenDoor('door-0').ok, true);
      const aux = battle.snapshot().resources.aux;
      assert.equal(battle.openDoor('door-0').ok, true);
      assertDoor(battle, 'door-0', true);
      assert.equal(battle.snapshot().resources.aux, aux - 1);
      assert.equal(battle.openDoor('door-0').ok, false);
      assert.equal(battle.snapshot().resources.aux, aux - 1);
      const jamb = battle.ctx.compiled.objectsIndex.get('north-0').bounds;
      assert.equal(battle.previewMove(jamb.col, jamb.row), null);
    });
  }

  check('杂兵贴门消耗一辅且能走到另一侧', () => {
    const battle = startFixture(factory, { enemy: [5, 3] });
    assert.equal(battle.previewOpenDoor('door-0').ok, true);
    assertDoor(battle, 'door-0', false);
    const before = battle.snapshot().resources;
    assert.equal(battle.openDoor('door-0').ok, true);
    assertDoor(battle, 'door-0', true);
    const after = battle.snapshot().resources;
    assert.equal(after.aux, before.aux - 1);
    assert.equal(after.main, before.main);
    assert.equal(battle.move(7, 3).ok, true);
  });

  check('杂兵已花辅助贴门也无法破门', () => {
    const battle = startFixture(factory);
    assert.equal(battle.jump(5, 3).ok, true);
    assert.equal(battle.snapshot().resources.aux, 0);
    assert.equal(battle.previewOpenDoor('door-0').ok, false);
    assert.equal(battle.openDoor('door-0').ok, false);
    assert.equal(battle.move(7, 3).ok, false);
    assertDoor(battle, 'door-0', false);
  });

  for (const level of ['精英', '首领']) for (const size of [1, 2]) {
    check(level + ' ' + size + '×' + size + ' 靠近与预览保持门闭合，实际经门免费破门', () => {
      const battle = startFixture(factory, { size, level, enemy: [4 - size, 3] });
      // 用一次真实跳跃消耗辅助，同时落在门侧，使“免费”也覆盖无辅助点的状态。
      assert.equal(battle.jump(6 - size, 3).ok, true);
      assert.equal(battle.snapshot().resources.aux, 0);
      assertDoor(battle, 'door-0', false);
      const before = battle.snapshot().resources;
      const preview = battle.previewMove(7, 3);
      assert.ok(preview, '可预览跨门步行');
      assertDoor(battle, 'door-0', false);
      const moved = battle.move(7, 3);
      assert.equal(moved.ok, true);
      assert.equal(battle.ctx.placementsById.enemy.col, 7);
      assertDoor(battle, 'door-0', true);
      const after = battle.snapshot().resources;
      assert.equal(after.aux, before.aux);
      assert.equal(after.main, before.main);
      assert.equal(after.moveRemaining, before.moveRemaining - preview.cost);
      assert.equal(battle.previewMove(6, 2), null, '门框仍然挡路');
    });
  }

  check('近战杂兵跨回合主动通过两道错位闭门并攻击', () => {
    const battle = startFixture(factory, { doors: [1, 5], enemy: [2, 6], hero: [18, 2], movement: 3 });
    const target = battle.ctx.units.find(u => u.id === 'hero');
    let enemyTurns = 0;
    for (let n = 0; n < 30 && target.ref.hp === target.ref.maxHp; n++) {
      if (battle.snapshot().currentId === 'enemy') { battle.runEnemyTurn(); enemyTurns++; }
      else battle.endAction();
    }
    assert.ok(enemyTurns > 1, '两门间的距离要求跨自然行动');
    assertDoor(battle, 'door-0', true);
    assertDoor(battle, 'door-1', true);
    assert.ok(battle.ctx.placementsById.enemy.col > 13, '已穿过第二道门');
    assert.ok(target.ref.hp < target.ref.maxHp, '抵达合法攻击位并结算伤害');
  });
  return cases;
}

export const groups = {
  'MAP-DOORS': { run: async () => ({ cases: runMapDoorRegression() }) },
};

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const cases = runMapDoorRegression();
  for (const result of cases) console.log((result.pass ? '✓ ' : '✗ ') + result.id + (result.detail ? '\n  ' + result.detail : ''));
  console.log(cases.filter(c => c.pass).length + '/' + cases.length + ' 通过');
  if (cases.some(c => !c.pass)) process.exitCode = 1;
}
