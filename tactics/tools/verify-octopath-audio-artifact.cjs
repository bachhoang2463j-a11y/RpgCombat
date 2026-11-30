'use strict';
// 八方音效升级与 TP 激活语音产物专项校验
const assert = require('node:assert/strict');
const { readFileSync, statSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const MY_ASSETS = path.resolve(ROOT, '..', 'my_assets');
const html = readFileSync(path.join(ROOT, 'tactics', 'mvp-standalone.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.equal(scripts.length, 1);
assert.equal((html.match(/<\/script>/gi) || []).length, 1);
assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+stylesheet/i);
assert.doesNotMatch(scripts[0][1], /\bimport\s*(?:\(|[{*'"\w])/);

const OT_FILES = [
  'ot_boost_countup.mp3', 'ot_boost_countfull.mp3', 'ot_boost_gauge.mp3', 'ot_boost_max_burst.mp3', 'ot_boost_kill_refund.mp3',
  'ot_holy_omen.mp3', 'ot_holy_chant_loop.ogg', 'ot_holy_converge.mp3', 'ot_holy_burst.mp3',
  'ot_thunder_omen.mp3', 'ot_thunder_spark.mp3', 'ot_thunder_build.mp3', 'ot_thunder_strike.mp3',
  'ot_fire_omen.mp3', 'ot_ice_omen.mp3', 'ot_dark_omen.mp3', 'ot_focus_kobu.mp3', 'ot_enemy_omen.mp3',
  'ot_break.mp3', 'ot_shield_break.mp3', 'ot_shield_down.mp3', 'ot_crit_sweetener.mp3',
  'ot_heal_light.mp3', 'ot_heal_major.mp3', 'ot_counter_trigger.mp3',
  'ot_dmg_light.mp3', 'ot_dmg_thunder.mp3', 'ot_dmg_fire.mp3', 'ot_dmg_ice.mp3', 'ot_dmg_dark.mp3',
];
const BOOST_VOICES = ['索恩', '埃利奥特', '玛德琳', '弗兰克'].flatMap(n => [1, 2, 3].map(i => `${n}/${n}_增幅${i}.mp3`));

for (const rel of [...OT_FILES, ...BOOST_VOICES]) {
  const st = statSync(path.join(MY_ASSETS, rel));
  assert.ok(st.size > 1000, '外部音频资源缺失或过小: ' + rel);
}

const esc = s => [...s].map(c => c.codePointAt(0) > 0xffff ? '\\u{' + c.codePointAt(0).toString(16).toUpperCase() + '}' : c.charCodeAt(0) > 127 ? '\\u' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') : c).join('');
const has = s => [s, s.replace(/ /g, ''), esc(s)].some(x => html.includes(x));

const requiredSymbols = [
  'OCTOPATH_AUDIO_FILES', 'HERO_BOOST_VOICE_LINES', 'playBoostVoice', 'stopVoice',
  'ot_holy_omen', 'ot_holy_chant_loop', 'ot_holy_converge', 'ot_holy_burst',
  'ot_thunder_omen', 'ot_thunder_spark', 'ot_thunder_build', 'ot_thunder_strike',
  'ot_boost_countup', 'ot_boost_countfull', 'ot_boost_gauge', 'ot_boost_max_burst', 'ot_boost_kill_refund',
  'ot_crit_sweetener', 'ot_shield_break', 'ot_counter_trigger', 'ot_heal_light', 'ot_heal_major',
  '埃利奥特_增幅3.mp3', '玛德琳_增幅3.mp3', '弗兰克_增幅3.mp3', '索恩_增幅3.mp3',
  'playAdvanceChargeSfx', 'cancelBoostVoice', 'playHealPulse',
];
for (const sym of requiredSymbols) assert.ok(has(sym), '产物缺少关键符号/键值: ' + sym);

// 铁律校验：不得将任何新音频或语音内联进单文件产物或 vendor 之外的 data URI
const base64Audios = html.match(/data:audio\/(?:mpeg|mp3|ogg|wav);base64,/g) || [];
assert.equal(base64Audios.length, 9, '产物内联音频数量异常（应仅保留既有 8 个 Boost + 1 个 tackle_start.wav），实际=' + base64Audios.length);

// 检查 ui-sfx 中 boost_cast 使用 M 类（防压低）
assert.ok(/key===?["']boost_cast["']\?["']M["']:["']K["']/.test(scripts[0][1]) || /boostPlay\(["']boost_cast["'],\.84,\{category:["']M["']/.test(scripts[0][1]),
  '产物中 boost_cast 未走防压低 M 通道');

console.log(`[octopath audio artifact] 30 个八方音效与 12 条激活语音均存于 my_assets，${requiredSymbols.length} 项符号入包，内联音频保持 ${base64Audios.length} 条零膨胀`);
