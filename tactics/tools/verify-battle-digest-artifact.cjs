'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

async function main() {
  const html = fs.readFileSync(path.join(__dirname, '../mvp-standalone.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
  const script = scripts[0][1];
  assert.doesNotMatch(script, /\bimport\s*(?:\(|[{*'"\w])/);
  assert.match(script, /function buildBattleDigest\b/);
  assert.match(script, /function getBattleDigest\b/);
  const context = { console, structuredClone, URL, setTimeout, clearTimeout };
  context.window = context;
  vm.createContext(context);
  assert.throws(() => new vm.Script(script).runInContext(context), /document is not defined/);
  const Battle = context.__TACTICS_BACKEND__?.createBattle;
  assert.equal(typeof Battle, 'function');
  const fixture = path.join(__dirname, '../../integration-test/fixtures/tactics/battle-digest-node-cases.mjs');
  const { runBattleDigestCases } = await import(pathToFileURL(fixture).href);
  const cases = await runBattleDigestCases({ Battle });
  assert.ok(cases.length > 0);
  const failures = cases.filter(c => !c.pass);
  for (const { id, detail } of failures) console.error('✗ ' + id + '\n' + detail);
  assert.equal(failures.length, 0);
  console.log('[battle-digest-artifact] 结构门禁通过，单文件真实规则与摘要 ' + cases.length + '/' + cases.length);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
