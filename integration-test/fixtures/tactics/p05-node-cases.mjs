// ==========================================
// P05 确定性地图与语义布阵测试（真实 scene / generation 模块）
// ==========================================

function ok(id, pass, detail) { return { id, pass: !!pass, detail: detail || '' }; }
function unit(id, side, footprint = { width: 1, height: 1 }) {
  return { id, side, footprint, ref: { hp: 10, maxHp: 10 }, skills: [], items: [] };
}
function wallEnclosedRoom(sceneId = 'trap') {
  const objects = [];
  for (let col = 2; col <= 8; col++) {
    objects.push({ id: 'n' + col, kind: 'wall', bounds: { col, row: 2, width: 1, height: 1 } });
    objects.push({ id: 's' + col, kind: 'wall', bounds: { col, row: 8, width: 1, height: 1 } });
  }
  for (let row = 3; row <= 7; row++) {
    objects.push({ id: 'w' + row, kind: 'wall', bounds: { col: 2, row, width: 1, height: 1 } });
    objects.push({ id: 'e' + row, kind: 'wall', bounds: { col: 8, row, width: 1, height: 1 } });
  }
  objects.push({ id: 'exit-door', kind: 'door', bounds: { col: 5, row: 2, width: 1, height: 1 }, open: false });
  const scene = { sceneId, grid: { columns: 12, rows: 12, metersPerCell: 1 }, ground: { material: 'brick' }, objects,
    regions: [{ id: 'cell', bounds: { col: 3, row: 3, width: 5, height: 5 } }], landmarks: [] };
  return scene;
}

async function p05(m) {
  const { generation, scene: sceneModule, lifecycle } = m;
  const cases = [];
  const themes = ['stone', 'wild', 'courtyard'];
  const generated = {};
  for (const theme of themes) {
    const a = generation.generateScene({ theme, seed: 1024, sceneId: 'gen-' + theme });
    const b = generation.generateScene({ theme, seed: 1024, sceneId: 'gen-' + theme });
    const c = generation.generateScene({ theme, seed: 1025, sceneId: 'gen-' + theme });
    const structureCount = new Set([1024, 1025, 1026].map(seed => generation.generateScene({ theme, seed, sceneId: 'shape-test' }).report.structureIndex)).size;
    const compiled = sceneModule.compileScene(a.scene);
    const objectBoundsOnFloor = a.scene.objects.filter(o => o.bounds && !['wall', 'door'].includes(o.kind)).every(o =>
      [...Array(o.bounds.height).keys()].every(dy => [...Array(o.bounds.width).keys()].every(dx => !compiled.cells[(o.bounds.row + dy) * compiled.grid.columns + o.bounds.col + dx].void)));
    const doorsTouchFloor = a.scene.objects.filter(o => o.kind === 'door').every(o =>
      [...Array(o.bounds.height).keys()].some(dy => [...Array(o.bounds.width).keys()].some(dx => !compiled.cells[(o.bounds.row + dy) * compiled.grid.columns + o.bounds.col + dx].void)));
    cases.push(ok('T05-' + theme + ' 同seed完全复现、三种结构可选、双输出由同场景派生',
      JSON.stringify(a.scene) === JSON.stringify(b.scene) && JSON.stringify(a.compiled.artJson) === JSON.stringify(compiled.artJson) &&
      (JSON.stringify(a.scene) !== JSON.stringify(c.scene) || a.report.structureIndex !== c.report.structureIndex) && structureCount >= 2 &&
      a.compiled.cells.length === a.scene.grid.columns * a.scene.grid.rows && objectBoundsOnFloor && doorsTouchFloor,
      JSON.stringify({ theme, structure: a.report.structureIndex, structureCount, art: a.compiled.artJson.features.length, cells: a.compiled.cells.length, objectBoundsOnFloor, doorsTouchFloor })));
    generated[theme] = a;
  }
  const wildArt = generated.wild.compiled.artJson.features.map(f => f.type);
  cases.push(ok('T05 野外主题图元来自现有R13近景类型且逻辑障碍同源',
    ['tree', 'boulder', 'crystal', 'campfire'].every(k => wildArt.includes(k)) &&
    generated.wild.compiled.cells.some(c => c.objectIds.includes('tree-a') && c.blocksMovement), JSON.stringify(wildArt)));

  const scene = generation.generateScene({ theme: 'stone', seed: 71, sceneId: 'formation' }).scene;
  const units = [unit('h1', 'hero'), unit('h2', 'hero', { width: 2, height: 2 }), unit('e1', 'enemy'), unit('e2', 'enemy')];
  const spec = {
    regions: [], landmarks: [],
    groups: [
      { id: 'heroes', unitIds: ['h1', 'h2'], placement: { regionId: 'region-0' } },
      { id: 'enemies', unitIds: ['e1', 'e2'], placement: { regionId: 'region-2' } },
    ],
    overrides: [{ unitId: 'h1', placement: { col: 4, row: 4, facing: 90 } }],
    relations: [
      { id: 'r1', subject: 'h1', relation: 'in-region', object: 'region-0', strength: 'hard' },
      { id: 'r2', subject: 'h1', relation: 'near', object: 'h2', strength: 'soft', params: { distance: 12 } },
      { id: 'r3', subject: 'h1', relation: 'adjacent', object: 'h2', strength: 'soft' },
      { id: 'r4', subject: 'h1', relation: 'surround', object: 'e1', strength: 'soft' },
    ],
  };
  const solved = generation.solveFormation(scene, units, spec, { seed: 99 });
  const solvedAgain = generation.solveFormation(scene, units, spec, { seed: 99 });
  cases.push(ok('T05 语义组布阵支持大型footprint/个体覆盖/硬区域与软约束松弛报告',
    solved.ok && solved.placementsById.h1.col === 4 && solved.placementsById.h2 && solved.placementsById.e1 &&
    JSON.stringify(solved.placementsById) === JSON.stringify(solvedAgain.placementsById) && solved.report.relaxed.length === 2,
    JSON.stringify({ ok: solved.ok, placements: solved.placementsById, report: solved.report })));

  const conflictScene = { sceneId: 'narrow', grid: { columns: 9, rows: 7, metersPerCell: 1 }, ground: { material: 'brick' },
    objects: [{ id: 'left', kind: 'wall', bounds: { col: 4, row: 0, width: 1, height: 3 } }, { id: 'right', kind: 'wall', bounds: { col: 4, row: 4, width: 1, height: 3 } }],
    regions: [{ id: 'narrow', bounds: { col: 3, row: 3, width: 3, height: 1 } }], landmarks: [] };
  const tooLarge = generation.solveFormation(conflictScene, [unit('giant', 'enemy', { width: 2, height: 2 })], {
    regions: [], landmarks: [], groups: [{ id: 'locked', unitIds: ['giant'], placement: { regionId: 'narrow' } }], overrides: [], relations: [],
  }, { seed: 1 });
  cases.push(ok('T05 2×2无法进入窄区时返回可诊断硬冲突且不删单位',
    !tooLarge.ok && tooLarge.report.status === 'hard-conflict' && tooLarge.report.conflicts[0].unitId === 'giant' &&
    !Object.keys(tooLarge.placementsById).length, JSON.stringify(tooLarge)));

  const trappedScene = wallEnclosedRoom();
  const trapped = generation.solveFormation(trappedScene, [unit('prisoner', 'enemy')], {
    regions: [], landmarks: [], groups: [], overrides: [{ unitId: 'prisoner', placement: { col: 4, row: 4 } }],
    relations: [{ id: 'trapped', subject: 'prisoner', relation: 'trapped-in', object: 'cell', strength: 'hard', params: { exits: ['exit-door'] } }],
  }, { seed: 7 });
  const missingNear = generation.solveFormation(scene, [unit('x', 'hero')], { regions: [], landmarks: [], groups: [], overrides: [],
    relations: [{ id: 'near-required', subject: 'x', relation: 'near', object: 'region-0', strength: 'hard' }] }, { seed: 3 });
  cases.push(ok('T05 trapped-in 检查封闭边界和显式硬出口；near 缺距离拒绝',
    trapped.ok && !missingNear.ok && missingNear.report.status === 'invalid-spec' &&
    missingNear.report.conflicts[0].reason === 'near-requires-distance', JSON.stringify({ trapped, missingNear })));

  const empty = lifecycle.emptyTacticsState();
  const loaded = lifecycle.applyLoad(empty, { sceneId: scene.sceneId, battleId: 'b1' }, { layout: scene, positions: solved.placementsById });
  const changedDoorState = { doors: { 'door-n': false } };
  const newBattle = lifecycle.applyLoad(loaded.state, { sceneId: scene.sceneId, battleId: 'b2' }, changedDoorState);
  const resume = lifecycle.applyLoad(newBattle.state, { sceneId: scene.sceneId, battleId: 'b2' }, null);
  cases.push(ok('T05 生成layout/positions存入scene状态，新battle与续载保留地图和物件变化',
    loaded.sceneState.layout.seed === scene.seed && newBattle.sceneState.layout.seed === scene.seed &&
    newBattle.sceneState.doors['door-n'] === false && resume.branch === 'resume' &&
    resume.sceneState.layout.seed === scene.seed && resume.sceneState.doors['door-n'] === false,
    JSON.stringify({ first: loaded.branch, second: newBattle.branch, resume: resume.branch, seed: resume.sceneState.layout.seed, doors: resume.sceneState.doors })));

  const openPlacement = { h1: { col: 3, row: 3, facing: 90 } };
  const edited = generation.solveFormation(scene, units, {
    regions: [], landmarks: [], groups: [{ id: 'all', unitIds: ['h1', 'h2', 'e1', 'e2'], placement: { regionId: 'region-0' } }],
    overrides: [{ unitId: 'h1', placement: openPlacement.h1 }], relations: [],
  }, { seed: 402 });
  const illegal = generation.solveFormation(scene, units, {
    regions: [], landmarks: [], groups: [],
    overrides: [{ unitId: 'h1', placement: { col: 0, row: 0 } }], relations: [],
  }, { seed: 402 });
  cases.push(ok('T05-06 开场个体覆盖可落合法格，非法覆盖被拒并返回冲突',
    edited.ok && edited.placementsById.h1.col === 3 && edited.placementsById.h1.row === 3 &&
    !illegal.ok && illegal.report.status === 'hard-conflict' && illegal.report.conflicts[0].reason === 'blocked-terrain',
    JSON.stringify({ edited: edited.placementsById.h1, illegal: illegal.report })));

  const compactSpec = { regions: [], landmarks: [], relations: [],
    groups: [{ id: 'hero-group', unitIds: ['h1', 'h2'], placement: { regionId: 'region-0' } },
      { id: 'enemy-group', unitIds: ['e1', 'e2'], placement: { regionId: 'region-2' } }],
    overrides: [{ unitId: 'h1', placement: { col: 4, row: 4, facing: 90 } }] };
  const compact = generation.solveFormation(scene, units, compactSpec, { seed: 99 });
  const coordinateSpec = { regions: [], landmarks: [], relations: [], groups: [],
    overrides: units.map(u => ({ unitId: u.id, placement: compact.placementsById[u.id] })) };
  const cellByCell = generation.solveFormation(scene, units, coordinateSpec, { seed: 99 });
  const compactTokens = JSON.stringify(compactSpec).length;
  const cellTokens = JSON.stringify(coordinateSpec).length;
  cases.push(ok('T05-07 语义布阵与逐人坐标均可解并记录输入长度',
    compact.ok && cellByCell.ok && compactTokens > 0 && cellTokens > 0 &&
    units.every(u => JSON.stringify(compact.placementsById[u.id]) === JSON.stringify(cellByCell.placementsById[u.id])),
    JSON.stringify({ compactTokens, cellTokens, compact: compact.placementsById, cellByCell: cellByCell.placementsById })));

  return { cases };
}

async function p05Stitch(m) {
  const { generation, scene: sceneModule } = m;
  const movement = await import('../../../tactics/src/movement.mjs');
  const cases = [];

  const mkRoom = (roomId, w, h, ports, extraObjects = []) => ({
    roomId, theme: 'tavern', name: roomId,
    size: { width: w, height: h },
    floor: [{ col: 0, row: 0, width: w, height: h }],
    objects: [
      { id: 'tbl', kind: 'lowCounter', bounds: { col: Math.floor(w / 2) - 1, row: Math.floor(h / 2) - 1, width: 2, height: 1 }, side: 'w', facing: 90 },
      { id: 'lamp', kind: 'light', at: { col: 2.5, row: 2.5 } },
      ...extraObjects,
    ],
    ports,
    spawnZones: [{ col: 1, row: 1, width: 4, height: 3 }],
    evacSlots: [{ col: w - 3, row: h - 3, width: 2, height: 2 }],
  });

  const sample = mkRoom('rot-test', 12, 10, [
    { id: 'p-n', side: 'N', offset: 4, tier: 'indoor' },
    { id: 'p-e', side: 'E', offset: 3, tier: 'indoor' },
  ]);
  const r1 = generation.rotateRoomTemplate(sample, 1);
  const r4 = generation.rotateRoomTemplate(sample, 4);
  cases.push(ok('T05-STITCH-01 四向 90° 旋转同步变换尺寸/端口/物件朝向且 4 次还原',
    r1.size.width === 10 && r1.size.height === 12 &&
    r1.ports[0].side === 'E' && r1.ports[1].side === 'S' &&
    r1.objects[0].side === 'n' && r1.objects[0].facing === 180 &&
    JSON.stringify(r4) === JSON.stringify(sample),
    JSON.stringify({ r1Size: r1.size, r1Ports: r1.ports })));

  const indoorLib = [
    mkRoom('r-a', 14, 12, [{ id: 'n', side: 'N', offset: 5, tier: 'indoor' }, { id: 's', side: 'S', offset: 5, tier: 'indoor' }, { id: 'e', side: 'E', offset: 4, tier: 'indoor' }]),
    mkRoom('r-b', 12, 12, [{ id: 'n', side: 'N', offset: 4, tier: 'indoor' }, { id: 'e', side: 'E', offset: 4, tier: 'indoor' }, { id: 'w', side: 'W', offset: 4, tier: 'indoor' }]),
    mkRoom('r-c', 16, 12, [{ id: 'w', side: 'W', offset: 4, tier: 'indoor' }, { id: 'e', side: 'E', offset: 4, tier: 'indoor' }, { id: 's', side: 'S', offset: 6, tier: 'indoor' }]),
  ];

  const a = generation.stitchConstantRooms({ theme: 'tavern', roomsLibrary: indoorLib, seed: 2026, roomCount: 3, seamGap: 0, enemySpread: 'multi-room' });
  const b = generation.stitchConstantRooms({ theme: 'tavern', roomsLibrary: indoorLib, seed: 2026, roomCount: 3, seamGap: 0, enemySpread: 'multi-room' });
  const recompiled = sceneModule.compileScene(a.scene);
  cases.push(ok('T05-STITCH-02 同种子 100% 复现、室内默认关门与门后暗雾标记、2×2 连通与出生撤离互斥',
    JSON.stringify(a.scene) === JSON.stringify(b.scene) &&
    a.connectivity.ok && recompiled.cells.length === a.scene.grid.columns * a.scene.grid.rows &&
    a.scene.stitchMeta.playerSpawnRoomId !== a.scene.stitchMeta.evacRoomId &&
    a.scene.seams.length === 2 &&
    a.scene.seams.every(s => s.doorState === 'closed' && s.fogBehindClosedDoor === true && s.doorObjectId),
    JSON.stringify({ meta: a.scene.stitchMeta, seams: a.scene.seams })));

  const topologies = new Set();
  let allValid = true;
  for (let s = 1; s <= 24; s++) {
    const rc = (s % 3) + 2;
    const res = generation.stitchConstantRooms({
      theme: 'tavern', roomsLibrary: indoorLib, seed: 'seed-' + s, roomCount: rc,
      seamGap: s % 2 === 0 ? 2 : 0, enemySpread: s % 3 === 0 ? 'opposite' : 'multi-room',
    });
    const meta = res.scene.stitchMeta;
    if (!res.connectivity.ok || meta.playerSpawnRoomId === meta.evacRoomId) allValid = false;
    if (rc <= indoorLib.length && new Set(meta.roomIds).size !== rc) allValid = false;
    topologies.add(res.scene.grid.columns + 'x' + res.scene.grid.rows + ':' + meta.roomIds.join('/') + ':' + meta.turns.join(','));
  }
  cases.push(ok('T05-STITCH-03 24 组多尺寸种子全通过 2×2 连通、去重优先/超库复用、L/Z 回退与多样性',
    allValid && topologies.size >= 10,
    JSON.stringify({ allValid, distinctTopologies: topologies.size })));

  const outdoorLib = [
    mkRoom('st-1', 16, 14, [{ id: 'n', side: 'N', offset: 5, tier: 'outdoor' }, { id: 's', side: 'S', offset: 5, tier: 'outdoor' }, { id: 'e', side: 'E', offset: 4, tier: 'outdoor' }]),
    mkRoom('st-2', 16, 16, [{ id: 'n', side: 'N', offset: 5, tier: 'outdoor' }, { id: 's', side: 'S', offset: 5, tier: 'outdoor' }, { id: 'w', side: 'W', offset: 5, tier: 'outdoor' }]),
  ];
  const outRes = generation.stitchConstantRooms({
    theme: 'street', roomsLibrary: outdoorLib, seed: 88, rooms: ['st-1', 'st-2'], seamGap: 0, groundMaterial: 'street', enemySpread: 'opposite',
  });
  cases.push(ok('T05-STITCH-04 室外 6 格口无缝直连无门无暗雾、显式 rooms 顺序生效且 opposite 选最远房',
    outRes.connectivity.ok &&
    outRes.scene.stitchMeta.roomIds[0] === 'st-1' && outRes.scene.stitchMeta.roomIds[1] === 'st-2' &&
    outRes.scene.seams[0].doorObjectId === null && outRes.scene.seams[0].fogBehindClosedDoor === false &&
    outRes.scene.stitchMeta.enemyRoomIds.length === 1 &&
    outRes.scene.stitchMeta.enemyRoomIds[0] !== outRes.scene.stitchMeta.playerSpawnRoomId,
    JSON.stringify({ meta: outRes.scene.stitchMeta, seam: outRes.scene.seams[0] })));

  // 两格宽的唯一通路：用真实 2×2 步行寻路对照结构 BFS，避免装饰/障碍另立规则。
  const corridor = (objects = []) => ({
    sceneId: 'stitch-semantics', grid: { columns: 10, rows: 6, metersPerCell: 1 },
    floor: [{ col: 1, row: 2, width: 8, height: 2 }],
    evacuationZone: { col: 7, row: 2, width: 2, height: 2 }, objects,
  });
  const rooms = [
    { instanceId: 'start', spawnZones: [{ col: 1, row: 2, width: 2, height: 2 }] },
    { instanceId: 'end', spawnZones: [{ col: 7, row: 2, width: 2, height: 2 }] },
  ];
  const walkable = scene => {
    const walker = unit('walker', 'hero', { width: 2, height: 2 });
    return movement.findReachable({
      compiled: sceneModule.compileScene(scene), units: [walker],
      placementsById: { walker: { col: 1, row: 2 } }, footprintsById: { walker: walker.footprint },
    }, 'walker').byKey.has('7,2');
  };
  const barrierBounds = { col: 4, row: 2, width: 1, height: 2 };
  const waterScene = corridor([{ id: 'water', kind: 'water', bounds: barrierBounds }]);
  const waterCompiled = sceneModule.compileScene(waterScene);
  const waterConnectivity = generation.verifyTwoByTwoConnectivity(waterScene, rooms);
  cases.push(ok('T05-STITCH-05 装饰 water 横跨唯一通路时规则格、真实 2×2 步行与结构连通一致放行',
    !sceneModule.cellAt(waterCompiled, 4, 2).blocksMovement && walkable(waterScene) &&
    waterConnectivity.ok && waterConnectivity.evacReachable && waterConnectivity.reachableRooms.length === 2,
    JSON.stringify(waterConnectivity)));

  const blockingObjects = ['wall', 'pillar', 'statue', 'lowCounter', 'pew', 'altar', 'tomb', 'pulpit',
    'lectern', 'candelabra', 'font', 'confessional', 'cabinet', 'tree', 'boulder', 'crystal', 'table', 'shelf']
    .map(kind => ({ id: kind, kind, bounds: barrierBounds }));
  blockingObjects.push({ id: 'cell-wall', kind: 'wall', cells: [{ col: 4, row: 2 }, { col: 4, row: 3 }] });
  const blockerResults = blockingObjects.map(obj => {
    const scene = corridor([obj]);
    const connectivity = generation.verifyTwoByTwoConnectivity(scene, rooms);
    return { id: obj.id, blocked: !walkable(scene) && !connectivity.ok && !connectivity.evacReachable &&
      connectivity.unreachableRooms.includes('end') };
  });
  cases.push(ok('T05-STITCH-06 实墙、低障碍、主题实物与 cells 形状均阻断普通 2×2 通行',
    blockerResults.every(r => r.blocked), JSON.stringify(blockerResults)));

  const gate = corridor([{ id: 'gate', kind: 'door', bounds: barrierBounds, open: false }]);
  gate.floor = [{ col: 1, row: 1, width: 8, height: 4 }];
  gate.objects.push(
    { id: 'jamb-n', kind: 'wall', bounds: { col: 4, row: 1, width: 1, height: 1 } },
    { id: 'jamb-s', kind: 'wall', bounds: { col: 4, row: 4, width: 1, height: 1 } },
  );
  const gateBefore = JSON.stringify(gate);
  const gateConnectivity = generation.verifyTwoByTwoConnectivity(gate, rooms);
  const openedGate = structuredClone(gate);
  openedGate.objects[0].open = true;
  const narrowGate = structuredClone(openedGate);
  narrowGate.objects[1].bounds.height = 2;
  cases.push(ok('T05-STITCH-07 校验期仅视门为开启且不改输入；运行时关门挡路，门框保留两格宽度要求',
    gateConnectivity.ok && JSON.stringify(gate) === gateBefore && !walkable(gate) && walkable(openedGate) &&
    !generation.verifyTwoByTwoConnectivity(narrowGate, rooms).ok && !walkable(narrowGate),
    JSON.stringify({ gateConnectivity, inputUnchanged: JSON.stringify(gate) === gateBefore })));

  const voidGap = corridor([{ id: 'water', kind: 'water', bounds: barrierBounds }]);
  voidGap.floor = [{ col: 1, row: 2, width: 3, height: 2 }, { col: 5, row: 2, width: 4, height: 2 }];
  const implicitFloor = corridor();
  delete implicitFloor.floor;
  const offGridRooms = [...rooms, { instanceId: 'off-grid', spawnZones: [{ col: 9, row: 5, width: 2, height: 2 }] }];
  cases.push(ok('T05-STITCH-08 装饰不打通 void，完整 2×2 不越界，无 floor 时沿用编译器默认地面',
    !generation.verifyTwoByTwoConnectivity(voidGap, rooms).ok && !walkable(voidGap) &&
    generation.verifyTwoByTwoConnectivity(implicitFloor, rooms).ok && walkable(implicitFloor) &&
    !generation.verifyTwoByTwoConnectivity(implicitFloor, offGridRooms).ok));

  const shortHallRooms = [
    mkRoom('hall-a', 10, 10, [{ id: 's', side: 'S', offset: 3, tier: 'indoor' }]),
    mkRoom('hall-b', 10, 10, [{ id: 'n', side: 'N', offset: 3, tier: 'indoor' }]),
  ];
  shortHallRooms[0].objects = [{ id: 'inner-pillar', kind: 'pillar', bounds: { col: 4, row: 8, width: 1, height: 1 } }];
  shortHallRooms[1].objects = [];
  const hallResults = [];
  for (const seamGap of [2, 3]) for (const seed of [1, 2, 3, 4]) {
    const options = { roomsLibrary: shortHallRooms, rooms: ['hall-a', 'hall-b'], seed, seamGap };
    const result = generation.stitchConstantRooms(options);
    const repeated = generation.stitchConstantRooms(options);
    const walker = unit('walker', 'hero', { width: 2, height: 2 });
    const start = result.placedRooms[0].spawnZones[0];
    const opened = { ...result.scene, objects: result.scene.objects.map(o => o.kind === 'door' ? { ...o, open: true } : o) };
    const reachable = movement.findReachable({ compiled: sceneModule.compileScene(opened), units: [walker],
      placementsById: { walker: { col: start.col, row: start.row } }, footprintsById: { walker: walker.footprint },
    }, 'walker');
    const target = result.placedRooms[1].spawnZones[0];
    hallResults.push({ seamGap, seed, ok: result.connectivity.ok && result.connectivity.evacReachable &&
      JSON.stringify(result.scene) === JSON.stringify(repeated.scene) && reachable.cells.some(c =>
        c.col >= target.col && c.col + 2 <= target.col + target.width && c.row >= target.row && c.row + 2 <= target.row + target.height) });
  }
  cases.push(ok('T05-STITCH-09 短廊2/3格允许绕过门内侧柱子，真实2×2步行与BFS可达且旋转后同种子复现',
    hallResults.every(r => r.ok), JSON.stringify(hallResults)));

  return { cases };
}

async function p05M2(m) {
  const { generation, parser } = m;
  const cases = [];

  const demo = generation.generateStitchedEncounter({ theme: 'chapel-demo' });
  cases.push(ok('T05-M2-01 chapel-demo 预设保留固定三层礼拜堂 24×44 零改动',
    demo.ok && demo.preset === 'chapel-demo' && demo.scene.sceneId === 'sc-chapel' &&
    demo.scene.grid.columns === 24 && demo.scene.grid.rows === 44,
    JSON.stringify({ preset: demo.preset, grid: demo.scene.grid })));

  const roster = [
    unit('h1', 'hero'), unit('h2', 'hero'), unit('h3', 'hero'), unit('h4', 'hero'),
    unit('e1', 'enemy', { width: 2, height: 2 }), unit('e2', 'enemy', { width: 2, height: 2 }),
    unit('e3', 'enemy'), unit('e4', 'enemy'), unit('e5', 'enemy'), unit('e6', 'enemy'),
  ];
  let allPassed = true;
  const topologies = new Set();
  for (let s = 1; s <= 20; s++) {
    const rc = (s % 3) + 2;
    const res = generation.generateStitchedEncounter({
      theme: 'chapel', seed: 1000 + s * 31, roomCount: rc, units: roster, enemySpread: s % 2 === 0 ? 'multi-room' : 'opposite',
    });
    const meta = res.scene.stitchMeta;
    const placedCount = Object.keys(res.placementsById || {}).length;
    if (!res.ok || !res.connectivity.ok || meta.playerSpawnRoomId === meta.evacRoomId || placedCount !== roster.length) {
      allPassed = false;
      break;
    }
    topologies.add(meta.roomIds.join('/') + ':' + meta.turns.join(','));
  }
  cases.push(ok('T05-M2-02 礼拜堂主题 20 组随机种子（含 2×2 大怪全阵容）全通过拼接、2×2 连通与合法布阵',
    allPassed && topologies.size >= 10,
    JSON.stringify({ allPassed, distinctTopologies: topologies.size })));

  const multi = generation.generateStitchedEncounter({ theme: 'chapel', seed: 555, roomCount: 3, units: roster, enemySpread: 'multi-room' });
  const same = generation.generateStitchedEncounter({ theme: 'chapel', seed: 555, roomCount: 3, units: roster, enemySpread: 'same-room' });
  const roomOf = (scene, pos) => scene.regions.find(r =>
    pos.col >= r.bounds.col && pos.col < r.bounds.col + r.bounds.width &&
    pos.row >= r.bounds.row && pos.row < r.bounds.row + r.bounds.height)?.id;
  const multiEnemyRooms = new Set(roster.filter(u => u.side === 'enemy').map(u => roomOf(multi.scene, multi.placementsById[u.id])));
  const sameEnemyRooms = new Set(roster.filter(u => u.side === 'enemy').map(u => roomOf(same.scene, same.placementsById[u.id])));
  cases.push(ok('T05-M2-03 enemySpread 模式生效：multi-room 跨多房驻守，same-room 含我方同房突袭',
    multi.ok && same.ok &&
    multiEnemyRooms.size >= 2 && !multiEnemyRooms.has(multi.scene.stitchMeta.playerSpawnRoomId) &&
    sameEnemyRooms.has(same.scene.stitchMeta.playerSpawnRoomId),
    JSON.stringify({ multiEnemyRooms: [...multiEnemyRooms], sameEnemyRooms: [...sameEnemyRooms], playerRoom: same.scene.stitchMeta.playerSpawnRoomId })));

  const yamlText = `
meta:
  场景: sc-tavern-01
  theme: chapel
  seed: 7788
  roomCount: 3
  rooms:
    - chapel-entry
    - chapel-nave
    - chapel-hall
  enemySpread: multi-room
我方: []
敌方: []
`;
  const parsed = parser.parseYamlCombatBlock(parser.parseYamlText(yamlText));
  const sc = parsed && parsed.stitchConfig;
  cases.push(ok('T05-M2-04 YAML 解析完整提取 S16 五个拼接入口字段',
    !!sc && sc.theme === 'chapel' && Number(sc.seed) === 7788 && sc.roomCount === 3 &&
    Array.isArray(sc.rooms) && sc.rooms.length === 3 && sc.rooms[1] === 'chapel-nave' && sc.enemySpread === 'multi-room',
    JSON.stringify(sc)));

  return { cases };
}

async function p05M3(m) {
  const { generation, scene: sceneModule } = m;
  const mapArt = await import('../../../tactics/src/map-art.mjs');
  const chapelArt = await import('../../../tactics/src/chapel-art.mjs');
  const cases = [];

  const demo = generation.generateStitchedEncounter({ theme: 'chapel-demo' });
  const demoSvg = mapArt.renderSceneArt(demo.compiled.artJson, demo.compiled);
  const stitched = generation.generateStitchedEncounter({ theme: 'chapel', seed: 3030, roomCount: 3 });
  const fogIdsBefore = chapelArt.computeFoggedRoomIds(stitched.compiled);
  const stitchedSvg = mapArt.renderSceneArt(stitched.compiled.artJson, stitched.compiled);
  cases.push(ok('T05-M3-01 chapel-demo 零暗雾零退化，拼接礼拜堂闭合门渲染暗雾遮罩与门扇',
    demoSvg.includes('<svg') && !demoSvg.includes('stitch-room-fog') &&
    fogIdsBefore.length === 2 && stitchedSvg.includes('stitch-room-fog') && stitchedSvg.includes('stitch-door-closed'),
    JSON.stringify({ fogIdsBefore, hasDoorClosed: stitchedSvg.includes('stitch-door-closed') })));

  // 打开与我方出生房相连的一扇门，对应房间暗雾立即解除
  const playerRoom = stitched.scene.stitchMeta.playerSpawnRoomId;
  const adjSeam = stitched.scene.seams.find(s => s.roomA === playerRoom || s.roomB === playerRoom);
  const openedScene = structuredClone(stitched.scene);
  const doorObj = openedScene.objects.find(o => o.id === adjSeam.doorObjectId);
  doorObj.open = true;
  const openedCompiled = sceneModule.compileScene(openedScene);
  const fogIdsAfter = chapelArt.computeFoggedRoomIds(openedCompiled);
  const openedSvg = mapArt.renderSceneArt(openedCompiled.artJson, openedCompiled);
  cases.push(ok('T05-M3-02 推开室内连接门后，对应后方房间暗雾遮罩立即解除并渲染开门态',
    fogIdsAfter.length === fogIdsBefore.length - 1 && openedSvg.includes('stitch-door-open'),
    JSON.stringify({ fogIdsBefore, fogIdsAfter })));

  const pluginThemes = ['chapel', 'tavern', 'street', 'cave'];
  const rendered = pluginThemes.map(style => {
    const mini = {
      sceneId: 'sc-art-' + style, style,
      grid: { columns: 10, rows: 10, metersPerCell: 1 },
      ground: { material: 'stone' },
      floor: [{ col: 1, row: 1, width: 8, height: 8 }],
      objects: [
        { id: 't1', kind: 'table', bounds: { col: 2, row: 2, width: 2, height: 1 } },
        { id: 'c1', kind: 'lowCounter', bounds: { col: 5, row: 2, width: 2, height: 1 } },
        { id: 'b1', kind: 'boulder', bounds: { col: 2, row: 5, width: 1, height: 1 } },
        { id: 'cr1', kind: 'crystal', bounds: { col: 4, row: 5, width: 1, height: 1 } },
        { id: 'cf1', kind: 'campfire', at: { col: 6.5, row: 6.5 } },
      ],
    };
    const comp = sceneModule.compileScene(mini);
    return { style, svg: mapArt.renderSceneArt(comp.artJson, comp) };
  });
  const distinctSvgs = new Set(rendered.map(r => r.svg)).size;
  cases.push(ok('T05-M3-03 四大主题样式插件（chapel/tavern/street/cave）均输出独立有效底图与通用物件',
    rendered.every(r => r.svg.includes('<svg') && r.svg.includes('table-prop') && r.svg.includes('crystal-prop') && r.svg.includes('campfire-prop')) &&
    distinctSvgs === 4,
    JSON.stringify({ distinctSvgs })));

  return { cases };
}

async function p05M4(m) {
  const { generation, scene: sceneModule } = m;
  const mapArt = await import('../../../tactics/src/map-art.mjs');
  const cases = [];

  const roster = [
    unit('h1', 'hero'), unit('h2', 'hero'), unit('h3', 'hero'), unit('h4', 'hero'),
    unit('e1', 'enemy', { width: 2, height: 2 }), unit('e2', 'enemy', { width: 2, height: 2 }),
    unit('e3', 'enemy'), unit('e4', 'enemy'), unit('e5', 'enemy'), unit('e6', 'enemy'),
  ];

  for (const [theme, expectedRooms] of [['chapel', 4], ['tavern', 5], ['street', 5], ['cave', 5], ['wilderness', 5], ['manor', 5]]) {
    const cfg = generation.CONSTANT_THEMES[theme];
    let okAll = Boolean(cfg && cfg.rooms.length === expectedRooms);
    const topos = new Set();
    let sampleSvg = '';
    let failure = null;
    for (let s = 1; s <= 20 && okAll; s++) {
      const rc = (s % 3) + 2; // 2, 3, 4
      const options = { theme, seed: theme + '-' + (s * 43), roomCount: rc, units: roster };
      const res = generation.generateStitchedEncounter(options);
      const repeated = generation.generateStitchedEncounter(options);
      const meta = res.scene.stitchMeta;
      if (!res.ok || !res.connectivity.ok || !res.connectivity.evacReachable ||
          res.connectivity.reachableRooms.length !== rc || res.connectivity.unreachableRooms.length ||
          meta.playerSpawnRoomId === meta.evacRoomId || Object.keys(res.placementsById).length !== roster.length ||
          JSON.stringify(res.scene) !== JSON.stringify(repeated.scene) ||
          JSON.stringify(res.placementsById) !== JSON.stringify(repeated.placementsById) ||
          JSON.stringify(res.connectivity) !== JSON.stringify(repeated.connectivity)) {
        okAll = false;
        failure = { seed: options.seed, connectivity: res.connectivity };
        break;
      }
      if (new Set(meta.roomIds).size !== rc) { okAll = false; break; }
      topos.add(meta.roomIds.join('/') + ':' + meta.turns.join(','));
      if (s === 1) sampleSvg = mapArt.renderSceneArt(res.compiled.artJson, res.compiled);
    }
    cases.push(ok('T05-M4-' + theme + ' ' + expectedRooms + '间恒定房间 20 组种子（2~4房+2×2大怪全阵容）全房间与有效撤离点可达、同种子复现、去重、布阵与底图渲染',
      okAll && topos.size >= 12 && sampleSvg.includes('<svg'),
      JSON.stringify({ theme, roomCount: cfg?.rooms?.length, okAll, distinctTopologies: topos.size, failure })));
  }

  const invalidEvacs = [];
  for (const cfg of Object.values(generation.CONSTANT_THEMES)) {
    for (const room of cfg.rooms) {
      const scene = {
        grid: { columns: room.size.width, rows: room.size.height, metersPerCell: 1 },
        floor: room.floor, objects: room.objects,
      };
      const compiled = sceneModule.compileScene(scene);
      for (const slot of room.evacSlots) {
        const reachable = generation.verifyTwoByTwoConnectivity({ ...scene, evacuationZone: slot },
          [{ instanceId: room.roomId, spawnZones: room.spawnZones }]);
        const free = [...Array(slot.height).keys()].every(dy => [...Array(slot.width).keys()].every(dx =>
          !sceneModule.cellAt(compiled, slot.col + dx, slot.row + dy)?.blocksMovement));
        if (!free || !reachable.ok) invalidEvacs.push({ roomId: room.roomId, slot, reachable });
      }
    }
  }
  cases.push(ok('T05-M4-EVAC 全主题每个声明撤离槽都是可从出生区到达的 2×2 空地（含 cave-square 水晶回归）',
    invalidEvacs.length === 0, JSON.stringify(invalidEvacs)));

  const manor = generation.generateStitchedEncounter({ theme: 'manor', seed: 'manor-43', roomCount: 3 });
  const studyId = manor.scene.regions.find(r => r.roomId === 'manor-study')?.id;
  cases.push(ok('T05-M4-PORT manor-43 按固定顺序绕过书房被墙阻断的 p-s 端口，不挪动陈设',
    !!studyId && manor.connectivity.ok && manor.scene.seams.every(s =>
      !(s.roomA === studyId && s.portA === 'p-s') && !(s.roomB === studyId && s.portB === 'p-s')),
    JSON.stringify(manor.scene.seams)));

  return { cases };
}

export const groups = {
  'T05-01': { run: deps => p05(deps.modules) },
  'T05-STITCH': { run: deps => p05Stitch(deps.modules) },
  'T05-M2': { run: deps => p05M2(deps.modules) },
  'T05-M3': { run: deps => p05M3(deps.modules) },
  'T05-M4': { run: deps => p05M4(deps.modules) },
};
