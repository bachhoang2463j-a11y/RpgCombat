'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function main() {
  const html = readFileSync(path.join(__dirname, '../mvp-standalone.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
  assert.doesNotMatch(scripts[0][1], /\bimport\s*(?:\(|[{*'"\w])/);
  assert.ok(!html.includes('\u0060\u0060\u0060'));
  for (const marker of ['data-nonlethal-toggle', 'unit-subdued', 'evacuation-zone', 'unit-evacuated']) assert.ok(html.includes(marker), '缺少入包标记：' + marker);
  const context = { console, structuredClone, URL, setTimeout, clearTimeout };
  context.window = context;
  assert.throws(() => new vm.Script(scripts[0][1]).runInNewContext(context), /document is not defined/);
  const { createBattle, BASIC_ATTACK, scene } = context.__TACTICS_BACKEND__;
  assert.equal(scene.evacuationZone.row, Math.min(...scene.floor.map(r => r.row)));
  const { runRescueEvacuationCases } = await import('../../integration-test/fixtures/tactics/rescue-evacuation-node-cases.mjs');
  const { cases } = runRescueEvacuationCases({ createBattle, BASIC_ATTACK, artifact: true });
  for (const c of cases) assert.ok(c.pass, c.id + '\n' + c.detail);
  console.log('[rescue-evacuation-artifact] 单文件结构、入包与规则 ' + cases.length + '/' + cases.length + ' 通过');
}
main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
