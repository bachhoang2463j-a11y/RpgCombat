'use strict';
// 从实际单文件 IIFE 暴露地图函数，复用本轮专项；页面交互另行验收。
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const html = readFileSync(path.join(__dirname, '..', 'mvp-standalone.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal((html.match(/<\/script>/gi) || []).length, 1);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
  assert.doesNotMatch(scripts[0][1], /\bimport\s*(?:\(|[{*'"\w])/);
  assert.doesNotMatch(scripts[0][1], /NON_BLOCKING_STITCH_KINDS/);
  const names = ['compileScene', 'cellAt', 'verifyTwoByTwoConnectivity', 'rotateRoomTemplate',
    'stitchConstantRooms', 'generateStitchedEncounter', 'CONSTANT_THEMES'];
  for (const name of [...names, 'portReachable']) assert.ok(html.includes(name), name + ' 未入包');
  const anchor = 'window.__TACTICS_BACKEND__=';
  assert.equal(scripts[0][1].split(anchor).length, 2);
  const instrumented = scripts[0][1].replace(anchor,
    'window.__MAP_TEST__={' + names.join(',') + '};' + anchor);
  const host = { console, structuredClone, URL, setTimeout, clearTimeout };
  host.window = host;
  vm.createContext(host);
  assert.throws(() => new vm.Script(instrumented).runInContext(host), /document is not defined/);
  const api = host.__MAP_TEST__;
  const { groups } = await import('../../integration-test/fixtures/tactics/p05-node-cases.mjs');
  let passed = 0;
  for (const group of ['T05-STITCH', 'T05-M4']) {
    const result = await groups[group].run({ modules: { generation: api, scene: api } });
    for (const c of result.cases) assert.ok(c.pass, c.id + '\n' + c.detail);
    passed += result.cases.length;
    console.log('[map artifact] ' + group + ' ' + result.cases.length + '/' + result.cases.length);
  }
  const { runMapDoorRegression } = await import('../../integration-test/fixtures/tactics/map-door-regression.mjs');
  const doorCases = runMapDoorRegression(host.__TACTICS_BACKEND__.createBattle);
  for (const c of doorCases) assert.ok(c.pass, c.id + '\n' + c.detail);
  passed += doorCases.length;
  console.log('[map artifact] 门规则 ' + doorCases.length + '/' + doorCases.length);
  for (const name of ['sceneArchiveKey', 'resetLoad', 'setDoorOpen', 'planEnemyDoorRoute', 'syncHostileFogIcons', 'flushQueuedLoad']) {
    assert.ok(html.includes(name), name + ' 未入包');
  }
  assert.ok(html.includes('t-unit-hostile-fog'), '图标雾层未入包');
  console.log('[map artifact] 单脚本、零外部 import、地图关键模块与同源校验入包，行为 ' + passed + '/' + passed + ' 通过');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
