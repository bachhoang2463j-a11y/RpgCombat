'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

async function main() {
  const html = fs.readFileSync(path.join(__dirname, '../mvp-standalone.html'), 'utf8');
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.equal((html.match(/<\/script>/g) || []).length, 1);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
  assert.doesNotMatch(scripts[0][1], /\bimport\s*(?:\(|[{*'"\w])/);
  assert.ok(!html.includes('\u0060\u0060\u0060'), '单文件内不可有裸围栏');
  const context = { console, structuredClone, URL, AbortController, setTimeout, clearTimeout };
  context.window = context;
  vm.createContext(context);
  assert.throws(() => new vm.Script(scripts[0][1]).runInContext(context), /document is not defined/);
  const { createBattle: Battle, dialogue, collectBattleNarration: narration, createDialogueSettings: Settings } = context.__TACTICS_BACKEND__;
  assert.equal(typeof Battle, 'function');
  assert.equal(typeof dialogue.createBattleDialogue, 'function');
  assert.equal(typeof narration, 'function');
  assert.equal(typeof Settings, 'function');
  const fixtures = name => pathToFileURL(path.join(__dirname, '../../integration-test/fixtures/tactics', name + '-node-cases.mjs')).href;
  const { runBattleDialogueCases } = await import(fixtures('battle-dialogue'));
  const { runBattleNarrationCases } = await import(fixtures('battle-narration'));
  const cases = [...await runBattleDialogueCases({ dialogue }), ...await runBattleNarrationCases({ Battle, narration, Settings,
    Dialogue: dialogue.createBattleDialogue, BuildMessages: dialogue.buildDialogueMessages })];
  assert.ok(cases.length > 0);
  const failed = cases.filter(c => !c.pass);
  for (const { id, detail } of failed) console.error('✗ ' + id + '\n' + detail);
  assert.equal(failed.length, 0);
  console.log('[battle-dialogue-artifact] 结构门禁通过，单文件对话与旁白 ' + cases.length + '/' + cases.length);
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
