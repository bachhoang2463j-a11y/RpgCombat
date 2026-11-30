import assert from 'node:assert/strict';
import { createDialogueSettings, DIALOGUE_SETTINGS_KEY } from '../../../tactics/src/dialogue-settings.mjs';

export async function runDialogueConfigTransferCases({ Settings = createDialogueSettings } = {}) {
  const cases = [];
  const check = async (id, fn) => {
    try { await fn(); cases.push({ id, pass: true }); }
    catch (error) { cases.push({ id, pass: false, detail: error.stack || String(error) }); }
  };
  const makeEnvironment = (initial = {}) => {
    const stored = new Map([[DIALOGUE_SETTINGS_KEY, JSON.stringify(initial)]]);
    const localStorage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) };
    const listeners = new WeakMap();
    const makeNode = tag => {
      const node = {
        tagName: tag.toUpperCase(), children: [], dataset: {}, attributes: {}, style: {}, value: '', checked: false,
        type: '', textContent: '', hidden: false, files: [], download: '', isConnected: true,
        appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
        append(...children) { children.forEach(child => this.appendChild(child)); },
        replaceChildren(...children) { this.children = []; this.append(...children); },
        remove() { this.isConnected = false; this.parentNode?.children.splice(this.parentNode.children.indexOf(this), 1); },
        setAttribute(key, value) { this.attributes[key] = String(value); },
        toggleAttribute(key, value) { if (value) this.attributes[key] = ''; else delete this.attributes[key]; },
        addEventListener(type, fn) { const map = listeners.get(this) || {}; (map[type] ||= []).push(fn); listeners.set(this, map); },
        async fire(type) { for (const fn of listeners.get(this)?.[type] || []) await fn({ target: this }); },
        click() { this.clicked = true; if (this.type === 'file') this.onFileClick?.(); else void this.fire('click'); },
        querySelector(selector) {
          const match = selector.match(/^\[data-(name|prompt)\]$/);
          if (match) return this.children.find(child => Object.hasOwn(child.dataset, match[1]));
          return find(this, el => selector === '[data-key="includeApiKey"]' ? el.dataset.key === 'includeApiKey' : false);
        },
        close() { this.closed = true; }, showModal() { this.opened = true; },
      };
      if (tag === 'a') node.click = () => { node.clicked = true; };
      return node;
    };
    const find = (root, predicate) => {
      if (predicate(root)) return root;
      for (const child of root.children) { const result = find(child, predicate); if (result) return result; }
      return null;
    };
    const doc = { createElement: makeNode, defaultView: {
      Blob: class { constructor(parts, options) { this.parts = parts; this.type = options?.type; } async text() { return this.parts.join(''); } },
      URL: { createObjectURL: blob => { doc.downloadBlob = blob; return 'blob:mock'; }, revokeObjectURL() {} },
      setTimeout: fn => { fn(); return 1; }, fetch() { throw new Error('禁止 fetch'); },
    } };
    const container = makeNode('div'); container.ownerDocument = doc;
    const host = { localStorage };
    const settings = Settings({ host });
    return { stored, host, settings, container, doc, makeNode, find };
  };
  const clickButton = async (env, text) => {
    const button = env.find(env.container, el => el.tagName === 'BUTTON' && el.textContent === text);
    assert.ok(button, `缺少按钮：${text}`); await button.fire('click'); return button;
  };
  const setup = async env => { await env.settings.load(); env.settings.mount(env.container, { close() {} }); };
  const exportPayload = async (env, includeKey = false) => {
    await clickButton(env, '导出配置');
    const dialog = env.find(env.container, el => el.tagName === 'DIALOG');
    assert.ok(dialog, '导出弹窗未打开');
    const checkbox = env.find(dialog, el => el.dataset.key === 'includeApiKey');
    assert.ok(checkbox, '缺少 includeApiKey 勾选项');
    assert.equal(checkbox.checked, false, '弹窗默认应不勾选 Key');
    checkbox.checked = includeKey;
    const download = env.find(dialog, el => el.tagName === 'BUTTON' && el.textContent === '下载 JSON');
    assert.ok(download, '缺少下载 JSON 按钮'); await download.fire('click');
    const text = await env.doc.downloadBlob.text();
    return JSON.parse(text);
  };

  await check('预设导出与 Key 默认隐去、勾选后包含且弹窗重开恢复未勾选', async () => {
    const env = makeEnvironment({ activePreset: 4, presets: Array.from({ length: 5 }, (_, i) => ({ apiUrl: 'https://api.invalid/v1', apiKey: `FAKE_KEY_${i}`, model: `虚构模型${i}`, systemPrompt: `虚构提示词${i}`, characterPrompts: [{ name: `角色${i}`, prompt: `虚构人设${i}`, id: `虚构角色ID${i}` }] })) });
    await setup(env);
    const first = await exportPayload(env);
    assert.equal(first.format, 'rpg-tactics-dialogue-config'); assert.equal(first.version, 1); assert.equal(first.activePreset, 4);
    assert.equal(first.presets.length, 5); assert.ok(first.presets[0].characterPrompts[0].id); assert.ok(first.presets[4].characterPrompts[0].id);
    assert.ok(first.presets[1].characterPrompts[0].prompt); assert.doesNotMatch(JSON.stringify(first), /FAKE_KEY/);
    const second = await exportPayload(env, true); assert.match(JSON.stringify(second), /FAKE_KEY_0/);
    const third = await exportPayload(env); assert.doesNotMatch(JSON.stringify(third), /FAKE_KEY/);
  });

  await check('无 Key 同槽同 API 保留目标 Key，切换 API 不继承 Key', async () => {
    const env = makeEnvironment({ activePreset: 0, presets: [{ apiUrl: 'https://same.invalid/v1/', apiKey: 'FAKE_TARGET_KEY' }] });
    await setup(env);
    const payload = await exportPayload(env);
    const input = env.find(env.container, el => el.tagName === 'INPUT' && el.type === 'file');
    assert.ok(input, '缺少导入文件 input');
    await clickButton(env, '导入配置');
    assert.ok(input.clicked, '导入按钮应打开文件选择');
    input.files = [{ text: async () => JSON.stringify(payload) }]; await input.fire('change');
    const key = env.find(env.container, el => el.dataset.key === 'apiKey');
    assert.equal(key.value, 'FAKE_TARGET_KEY');
    payload.presets[0].apiUrl = 'https://different.invalid/v1';
    await input.fire('change');
    assert.equal(key.value, '');
    await clickButton(env, '保存配置');
    const saved = JSON.parse(env.stored.get(DIALOGUE_SETTINGS_KEY));
    assert.equal(saved.presets[0].apiUrl, 'https://different.invalid/v1');
    assert.equal(saved.presets[0].apiKey, '');
  });

  await check('导入仅进草稿，取消不持久化，保存后可重载五个预设的人设和 Key', async () => {
    const env = makeEnvironment({ activePreset: 0, allyAutoSpeak: true, enemyAutoSpeak: false, presets: [{ apiUrl: 'https://old.invalid/v1', systemPrompt: '旧虚构提示词' }] });
    await setup(env);
    const before = env.stored.get(DIALOGUE_SETTINGS_KEY);
    const payload = await exportPayload(env, true);
    payload.activePreset = 4;
    payload.presets[0].characterPrompts = [{ name: '虚构队友', prompt: '一号人设', id: 'fixture:ally' }];
    payload.presets[4].systemPrompt = '新虚构提示词';
    payload.presets[4].apiKey = 'FAKE_IMPORTED_KEY';
    const input = env.find(env.container, el => el.tagName === 'INPUT' && el.type === 'file'); assert.ok(input, '缺少文件 input');
    input.files = [{ text: async () => JSON.stringify(payload) }]; await input.fire('change');
    assert.equal(env.find(env.container, el => el.dataset.key === 'systemPrompt').value, '新虚构提示词');
    assert.equal(env.stored.get(DIALOGUE_SETTINGS_KEY), before, '导入不应直接写存储');
    await clickButton(env, '取消'); assert.equal(env.stored.get(DIALOGUE_SETTINGS_KEY), before);
    await setup(env);
    const saveInput = env.find(env.container, el => el.tagName === 'INPUT' && el.type === 'file');
    saveInput.files = [{ text: async () => JSON.stringify(payload) }]; await saveInput.fire('change');
    await clickButton(env, '保存配置');
    const saved = JSON.parse(env.stored.get(DIALOGUE_SETTINGS_KEY));
    assert.deepEqual(saved.presets[0].characterPrompts, payload.presets[0].characterPrompts);
    assert.equal(saved.presets.length, 5);
    assert.equal(saved.activePreset, 4);
    const reloaded = Settings({ host: env.host }); await reloaded.load();
    assert.equal(reloaded.config().systemPrompt, '新虚构提示词');
    assert.equal(reloaded.config().apiKey, 'FAKE_IMPORTED_KEY');
    assert.equal(reloaded.config().allyAutoSpeak, true); assert.equal(reloaded.config().enemyAutoSpeak, false);
  });

  await check('坏 JSON/格式经真实导出数据变形后不改草稿与存储', async () => {
    const env = makeEnvironment({ presets: [{ systemPrompt: '原草稿' }] }); await setup(env);
    const before = env.stored.get(DIALOGUE_SETTINGS_KEY);
    const valid = await exportPayload(env);
    const prompt = env.find(env.container, el => el.dataset.key === 'systemPrompt');
    prompt.value = '未保存的草稿';
    const input = env.find(env.container, el => el.tagName === 'INPUT' && el.type === 'file'); assert.ok(input, '缺少文件 input');
    input.files = [{ text: async () => '{bad json' }]; await input.fire('change');
    assert.equal(env.stored.get(DIALOGUE_SETTINGS_KEY), before);
    valid.presets[0].characterPrompts = [{ name: '虚构角色', prompt: 42 }];
    input.files = [{ text: async () => JSON.stringify(valid) }]; await input.fire('change');
    assert.equal(env.stored.get(DIALOGUE_SETTINGS_KEY), before);
    assert.equal(prompt.value, '未保存的草稿');
    assert.ok(env.find(env.container, el => el.className === 't-dlg-error')?.textContent);
  });

  return cases;
}
