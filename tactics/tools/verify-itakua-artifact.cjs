'use strict';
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
  for (const symbol of ['itakua-gale-charge', 'itakua-frost-cleave', 'itakua-abyss-spikes']) assert.ok(html.includes(symbol), symbol + ' 未入包');
  const anchor = 'window.__TACTICS_BACKEND__=';
  assert.equal(scripts[0][1].split(anchor).length, 2);
  const yamlSymbol = scripts[0][1].match(/singleRoom\?createEncounterDemo\(([\w$]+)\)/)?.[1];
  assert.ok(yamlSymbol, '典型对局内联 YAML 入口缺失');
  const source = scripts[0][1].replace(anchor,
    'window.__ITAKUA_TEST__={DEFAULT_FX_ENTRIES,EXTRA_AUDIO,playWebmFx:webm,yaml:' + yamlSymbol + '};' + anchor);
  const host = { console, structuredClone, URL, performance, setTimeout, clearTimeout };
  host.window = host;
  vm.createContext(host);
  assert.throws(() => new vm.Script(source).runInContext(host), /document is not defined/);
  for (const name of ['凛风破阵冲', '霜爪裂风斩', '寒渊冰棘刺']) {
    assert.ok(host.__ITAKUA_TEST__.yaml.includes(name), name + ' 未入内联YAML');
  }
  const { runItakuaFxCases, runItakuaRuleCases } = await import('../../integration-test/fixtures/tactics/itakua-node-cases.mjs');
  const fx = await runItakuaFxCases(host.__ITAKUA_TEST__, host);
  const rules = await runItakuaRuleCases({ ...host.__ITAKUA_TEST__, ...host.__TACTICS_BACKEND__ }, host, host.__ITAKUA_TEST__.yaml);
  const cases = [...fx.cases, ...rules.cases];
  for (const c of cases) assert.ok(c.pass, c.id + '\n' + c.detail);
  console.log('[itakua artifact] 单脚本、零外部 import、三个技能入包，真实规则与表现 ' + cases.length + '/' + cases.length + ' 通过');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
