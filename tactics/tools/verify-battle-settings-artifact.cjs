'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

async function main() {
  const html = readFileSync(path.join(__dirname, '../mvp-standalone.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
  assert.doesNotMatch(scripts[0][1], /\bimport\s*(?:\(|[{*'"\w])/);
  assert.ok(!html.includes('\u0060\u0060\u0060'), '单文件内不可有裸围栏');
  const strings = scripts[0][1].replace(/\\u([\da-f]{4})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  for (const token of ['t-ed-global-summary', 'tactics.battleSettings.v1', '战斗全局设置', '音频资源状态', 'data-music-track', 'data-audio-pref',
    'volSkill', 'volResult', '命中与结算', '100% 为原音量']) {
    assert.ok(strings.includes(token), '缺少入包标记：' + token);
  }
  for (const selector of ['.t-ed-global-chip', '.t-panel-music', '.t-mix-volume']) assert.ok(html.includes(selector), '缺少样式：' + selector);

  const context = { console, structuredClone, URL, setTimeout, clearTimeout };
  context.window = context;
  assert.throws(() => new vm.Script(scripts[0][1]).runInNewContext(context), /document is not defined/);
  const { runBattleSettingsCases } = await import(pathToFileURL(path.join(__dirname,
    '../../integration-test/fixtures/tactics/battle-settings-node-cases.mjs')).href);
  const deps = context.__TACTICS_BACKEND__;
  for (const name of ['createBattle', 'normalizeBattleSettings', 'applyOpeningMutations']) assert.equal(typeof deps[name], 'function');
  const cases = runBattleSettingsCases(deps);
  const failed = cases.filter(c => !c.pass);
  for (const c of failed) console.error('✗ ' + c.id + '\n' + c.detail);
  assert.equal(failed.length, 0);
  console.log('[battle-settings-artifact] 结构及入包门禁通过，单文件战斗设置 ' + cases.length + '/' + cases.length);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
