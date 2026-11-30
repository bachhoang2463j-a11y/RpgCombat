import { fetchDialogueModels, testDialogueConnection } from './dialogue.mjs';

export const DIALOGUE_SETTINGS_KEY = 'rpg_tactics_llm_settings';

const DEFAULT_PRESET = Object.freeze({
  apiUrl: '', apiKey: '', model: 'gpt-4o', systemPrompt: '', characterPrompts: [],
  sendContext: false, contextLimit: 0, historyLimit: 50, digestBattle: true,
  maxTokens: 4096, disableThinking: false, endInjectionEnabled: false, endInjection: '',
  allyFirstAttack: false, allyFirstSupport: false, allyChargeRelease: false, enemyFirstAttack: false, enemyChargeFull: false,
});
const BACKUP_FORMAT = 'rpg-tactics-dialogue-config';
const BACKUP_FIELDS = Object.keys(DEFAULT_PRESET).filter(key => key !== 'apiKey' && key !== 'characterPrompts');
const cleanApiUrl = url => url.trim().replace(/\/+$/, '');
const copy = value => JSON.parse(JSON.stringify(value));
const defaults = () => ({
  activePreset: 0,
  presets: Array.from({ length: 5 }, () => copy(DEFAULT_PRESET)),
  allyAutoSpeak: false,
  enemyAutoSpeak: false,
});

function backupPreset(preset, includeKey) {
  return {
    ...Object.fromEntries(BACKUP_FIELDS.map(key => [key, preset[key]])),
    characterPrompts: preset.characterPrompts.map(({ name, prompt, id }) => ({ name, prompt, id })),
    ...(includeKey ? { apiKey: preset.apiKey } : {}),
  };
}

function readBackup(text, count) {
  const backup = JSON.parse(text);
  if (backup?.format !== BACKUP_FORMAT || backup.version !== 1 || !Array.isArray(backup.presets) || backup.presets.length !== count
    || !Number.isInteger(backup.activePreset) || backup.activePreset < 0 || backup.activePreset >= count
    || backup.presets.some(p => !p || BACKUP_FIELDS.some(key => typeof p[key] !== typeof DEFAULT_PRESET[key])
      || (p.apiKey !== undefined && typeof p.apiKey !== 'string') || !Array.isArray(p.characterPrompts)
      || p.characterPrompts.some(row => !row || typeof row.name !== 'string' || typeof row.prompt !== 'string'
        || (row.id !== undefined && typeof row.id !== 'string')))) {
    throw new Error('战棋对话配置格式不正确');
  }
  return backup;
}

export function createDialogueSettings({ host = globalThis, onChange = () => {} } = {}) {
  let state = defaults();
  let loaded = false;
  let loading = null;

  const readVariables = async () => {
    if (typeof host.getVariables !== 'function') throw new Error('酒馆角色变量读取 API 不可用');
    return (await host.getVariables({ type: 'character' })) || {};
  };
  const normalize = saved => {
    const next = defaults();
    if (saved && typeof saved === 'object') {
      next.activePreset = Number.isInteger(saved.activePreset) ? Math.max(0, Math.min(4, saved.activePreset)) : 0;
      next.allyAutoSpeak = saved.allyAutoSpeak === true;
      next.enemyAutoSpeak = saved.enemyAutoSpeak === true;
      if (Array.isArray(saved.presets)) {
        next.presets = Array.from({ length: 5 }, (_, i) => ({
          ...copy(DEFAULT_PRESET),
          ...(saved.presets[i] && typeof saved.presets[i] === 'object' ? saved.presets[i] : {}),
        }));
        next.presets.forEach(p => {
          if (!Array.isArray(p.characterPrompts)) p.characterPrompts = [];
          else p.characterPrompts = p.characterPrompts.filter(x => x && typeof x.name === 'string' && typeof x.prompt === 'string');
          if (typeof p.digestBattle !== 'boolean') p.digestBattle = true;
          if (typeof p.endInjectionEnabled !== 'boolean') p.endInjectionEnabled = false;
          if (typeof p.endInjection !== 'string') p.endInjection = '';
        });
      } else {
        const legacy = { ...saved };
        delete legacy.allyAutoSpeak;
        delete legacy.enemyAutoSpeak;
        next.presets[0] = { ...next.presets[0], ...legacy };
      }
    }
    return next;
  };
  let writes = Promise.resolve();
  const persist = payload => {
    const saved = copy(payload);
    const write = writes.then(async () => {
      try {
        if (typeof host.insertOrAssignVariables === 'function') {
          await host.insertOrAssignVariables({ [DIALOGUE_SETTINGS_KEY]: saved }, { type: 'character' });
          return;
        }
        if (typeof host.replaceVariables === 'function') {
          const vars = await readVariables();
          await host.replaceVariables({ ...vars, [DIALOGUE_SETTINGS_KEY]: saved }, { type: 'character' });
          return;
        }
      } catch { /* 角色变量不可用时降级 */ }
      host.localStorage.setItem(DIALOGUE_SETTINGS_KEY, JSON.stringify(saved));
    });
    writes = write.catch(() => {});
    return write;
  };
  const ensureLoaded = () => {
    if (loaded) return Promise.resolve();
    if (!loading) loading = (async () => {
      let saved;
      try { saved = (await readVariables())[DIALOGUE_SETTINGS_KEY]; } catch { /* 独立页 */ }
      if (!saved) {
        try { saved = JSON.parse(host.localStorage.getItem(DIALOGUE_SETTINGS_KEY)); } catch { /* 首次配置 */ }
      }
      state = normalize(saved);
      loaded = true;
      onChange(config());
    })().finally(() => { loading = null; });
    return loading;
  };
  const config = () => ({
    ...copy(state.presets[state.activePreset]),
    allyAutoSpeak: state.allyAutoSpeak,
    enemyAutoSpeak: state.enemyAutoSpeak,
  });
  const toggle = async kind => {
    if (kind !== 'ally' && kind !== 'enemy') throw new Error('kind 必须为 ally 或 enemy');
    await ensureLoaded();
    const key = kind === 'ally' ? 'allyAutoSpeak' : 'enemyAutoSpeak';
    state[key] = !state[key];
    try { await persist(state); } catch (error) {
      state[key] = !state[key];
      throw error;
    }
    onChange(config());
    return state[key];
  };

  function mount(container, { names = [], close = () => {} } = {}) {
    const doc = container.ownerDocument || host.document;
    let draft = copy(state);
    let active = draft.activePreset;
    container.replaceChildren();
    const root = doc.createElement('section');
    root.className = 'tactics-dialogue-settings';
    const make = (tag, text, parent = root, cls = '') => {
      const el = doc.createElement(tag);
      if (cls) el.className = cls;
      if (text != null) el.textContent = text;
      parent.appendChild(el);
      return el;
    };
    const field = (parent, label, key, type = 'text', multiline = false, placeholder = '') => {
      const wrap = make('label', null, parent, type === 'checkbox' ? 't-dlg-toggle t-mix-toggle' : 't-dlg-field');
      const span = make('span', label, wrap);
      const input = doc.createElement(multiline ? 'textarea' : 'input');
      if (!multiline) input.type = type;
      if (placeholder) input.placeholder = placeholder;
      input.dataset.key = key;
      if (type === 'checkbox') wrap.appendChild(input);
      else wrap.appendChild(input);
      void span;
      return input;
    };

    const presetBar = make('div', null, root, 't-dlg-preset-bar');
    make('span', '配置预设', presetBar, 't-dlg-preset-title');
    const presets = make('nav', null, presetBar, 't-dlg-presets');
    const presetButtons = [];
    const controls = {};
    const presetData = () => draft.presets[active];
    const collect = () => {
      const p = presetData();
      for (const [key, el] of Object.entries(controls)) p[key] = el.type === 'checkbox' ? el.checked : el.value;
      p.apiUrl = cleanApiUrl(p.apiUrl);
      p.apiKey = p.apiKey.trim();
      p.model = p.model.trim() || 'gpt-4o';
      p.maxTokens = Number(p.maxTokens) || 4096;
      p.contextLimit = Number(p.contextLimit) || 0;
      p.historyLimit = Number(p.historyLimit) || 0;
      p.characterPrompts = [...list.children].map(row => ({
        name: row.querySelector('[data-name]').value.trim(),
        prompt: row.querySelector('[data-prompt]').value,
        ...(row.dataset.unitId && row.querySelector('[data-name]').value.trim() === row.dataset.unitName ? { id: row.dataset.unitId } : {}),
      }));
    };
    const grid = make('div', null, root, 't-dlg-grid');
    const secApi = make('section', null, grid, 't-dlg-card');
    make('h4', 'API 连接与模型', secApi);
    const apiPair = make('div', null, secApi, 't-dlg-pair');
    const addSetting = (parent, label, key, type = 'text', multiline = false, placeholder = '') => {
      controls[key] = field(parent, label, key, type, multiline, placeholder);
    };
    addSetting(secApi, 'Base URL', 'apiUrl', 'text', false, 'https://api.openai.com/v1');
    addSetting(apiPair, 'API Key', 'apiKey', 'password', false, 'sk-...');
    addSetting(apiPair, '模型名称', 'model', 'text', false, 'gpt-4o');
    const apiActions = make('div', null, secApi, 't-dlg-api-actions');
    const pull = make('button', '拉取模型', apiActions, 't-dlg-btn-cancel'); pull.type = 'button';
    const test = make('button', '测试连接', apiActions, 't-dlg-btn-cancel'); test.type = 'button';
    const models = make('select', null, secApi, 't-dlg-models');
    models.setAttribute('aria-label', '已拉取的模型');
    models.hidden = true;
    const status = make('div', '', secApi, 't-dlg-api-status'); status.setAttribute('role', 'status');
    const modelRow = make('div', null, secApi, 't-dlg-pair t-dlg-pair-center');
    addSetting(modelRow, '最大输出 tokens', 'maxTokens', 'number', false, '4096');
    addSetting(modelRow, '关闭思考', 'disableThinking', 'checkbox');

    let apiRequest = null;
    const showStatus = (text, failed = false) => {
      status.textContent = text;
      status.toggleAttribute('data-error', failed);
    };
    const resetApiRequest = (clearModels = false) => {
      apiRequest?.abort(); apiRequest = null;
      pull.disabled = test.disabled = false;
      showStatus('');
      if (clearModels) { models.replaceChildren(); models.hidden = true; }
    };
    const fetchApi = (...args) => doc.defaultView.fetch(...args);
    const runApiAction = async pulling => {
      collect();
      const p = presetData();
      if (!p.apiUrl || !p.apiKey) {
        showStatus('请先填写 Base URL 和 API Key。', true);
        return;
      }
      const controller = apiRequest = new AbortController();
      pull.disabled = test.disabled = true;
      showStatus(pulling ? '正在拉取模型…' : '正在测试连接…');
      try {
        if (pulling) {
          const ids = await fetchDialogueModels(fetchApi, p, controller.signal);
          if (apiRequest !== controller || !root.isConnected) return;
          models.replaceChildren();
          models.hidden = !ids.length;
          if (ids.length) {
            make('option', '选择已拉取的模型', models).value = '';
            for (const id of ids) make('option', id, models).value = id;
            models.value = ids.includes(p.model) ? p.model : '';
          }
          showStatus(ids.length ? '已拉取 ' + ids.length + ' 个模型。' : '接口未列出模型，可手动填写模型名称。');
        } else {
          await testDialogueConnection(fetchApi, p, controller.signal);
          if (apiRequest === controller && root.isConnected) showStatus('连接测试成功，模型已返回文本。');
        }
      } catch (error) {
        if (apiRequest === controller && root.isConnected) {
          showStatus(error.name === 'TypeError' ? '请求失败，请检查地址、网络与 API 跨域设置。'
            : error.name === 'SyntaxError' ? 'API 未返回有效的 JSON。' : error.message, true);
        }
      } finally {
        if (apiRequest === controller) { apiRequest = null; pull.disabled = test.disabled = false; }
      }
    };
    pull.addEventListener('click', () => runApiAction(true));
    test.addEventListener('click', () => runApiAction(false));
    models.addEventListener('change', () => {
      if (!models.value) return;
      controls.model.value = models.value;
      resetApiRequest();
    });
    for (const key of ['apiUrl', 'apiKey']) controls[key].addEventListener('input', () => resetApiRequest(true));
    controls.model.addEventListener('input', () => { models.value = ''; resetApiRequest(); });
    controls.disableThinking.addEventListener('change', () => resetApiRequest());

    const secCtx = make('section', null, grid, 't-dlg-card');
    make('h4', '战况与上下文策略', secCtx);
    addSetting(secCtx, '传入聊天上下文', 'sendContext', 'checkbox');
    addSetting(secCtx, '上下文楼层数（0 为战局楼层）', 'contextLimit', 'number', false, '0');
    addSetting(secCtx, '合并战况条目', 'digestBattle', 'checkbox');
    addSetting(secCtx, '不合并时的战况条数（0 为全部）', 'historyLimit', 'number', false, '0');

    const secTriggers = make('section', null, grid, 't-dlg-card t-dlg-span2');
    const trigHead = make('div', null, secTriggers, 't-dlg-card-head');
    make('h4', '旁白触发点', trigHead);
    make('small', '子项仅在对应阵营的旁白总开关开启时生效', trigHead);
    const trigCols = make('div', null, secTriggers, 't-dlg-pair t-dlg-trig-cols');
    const colAlly = make('div', null, trigCols, 't-dlg-subcard');
    make('h5', '我方', colAlly, 't-dlg-sub-hero');
    addSetting(colAlly, '回合首次攻击', 'allyFirstAttack', 'checkbox');
    addSetting(colAlly, '回合首次辅助', 'allyFirstSupport', 'checkbox');
    addSetting(colAlly, '蓄力技能释放', 'allyChargeRelease', 'checkbox');
    const colEnemy = make('div', null, trigCols, 't-dlg-subcard t-dlg-subcard-enemy');
    make('h5', '敌方（智慧敌人）', colEnemy, 't-dlg-sub-enemy');
    addSetting(colEnemy, '回合首次攻击', 'enemyFirstAttack', 'checkbox');
    addSetting(colEnemy, 'Charge 充满时', 'enemyChargeFull', 'checkbox');

    const secPrompt = make('section', null, grid, 't-dlg-card t-dlg-span2');
    make('h4', '提示词与注入', secPrompt);
    addSetting(secPrompt, '全局扮演要求', 'systemPrompt', 'text', true, '输入角色对话风格、世界观补充或演出指令...');
    addSetting(secPrompt, '启用末尾注入', 'endInjectionEnabled', 'checkbox');
    addSetting(secPrompt, '末尾注入内容', 'endInjection', 'text', true, '可选：追加到消息末尾的格式约束或补充提示');

    const details = make('details', null, root, 't-dlg-card t-dlg-chars');
    const summary = make('summary', '角色补充人设', details);
    const charBadge = make('span', '0 项', summary, 't-dlg-char-count');
    const list = make('div', null, details, 't-dlg-char-list');
    const addCharacter = make('button', '＋ 添加角色人设', details, 't-dlg-add-btn');
    addCharacter.type = 'button';
    const syncCharCount = () => { charBadge.textContent = list.children.length + ' 项'; };
    const renderCharacters = () => {
      list.replaceChildren();
      presetData().characterPrompts.forEach(item => addCharacterRow(item));
      syncCharCount();
    };
    const addCharacterRow = (item = { name: '', prompt: '' }) => {
      const row = make('div', null, list, 't-dlg-char-row');
      if (item.id) { row.dataset.unitId = item.id; row.dataset.unitName = item.name; }
      const name = doc.createElement('input'); name.dataset.name = ''; name.value = item.name; name.placeholder = '角色名';
      name.setAttribute('list', 'tactics-dialogue-name-suggestions');
      const prompt = doc.createElement('textarea'); prompt.dataset.prompt = ''; prompt.value = item.prompt; prompt.placeholder = '补充人设、口癖或关系说明...';
      const remove = doc.createElement('button'); remove.type = 'button'; remove.textContent = '删除'; remove.className = 't-dlg-del-btn';
      remove.addEventListener('click', () => { collect(); row.remove(); syncCharCount(); });
      row.append(name, prompt, remove);
      syncCharCount();
    };
    addCharacter.addEventListener('click', () => { collect(); addCharacterRow(); });
    const suggestions = make('datalist'); suggestions.id = 'tactics-dialogue-name-suggestions';
    names.forEach(name => { const option = doc.createElement('option'); option.value = String(name); suggestions.appendChild(option); });
    root.appendChild(suggestions);

    function showPreset(index, saveCurrent = true) {
      if (saveCurrent && index === active) return;
      if (saveCurrent) collect();
      resetApiRequest(true);
      active = index; draft.activePreset = index;
      const p = presetData();
      Object.entries(controls).forEach(([key, el]) => {
        if (el.type === 'checkbox') el.checked = !!p[key];
        else el.value = p[key] == null ? '' : String(p[key]);
      });
      renderCharacters();
      presetButtons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
    }
    for (let i = 0; i < 5; i++) {
      const button = make('button', '预设 ' + (i + 1), presets); button.type = 'button';
      button.addEventListener('click', () => showPreset(i));
      presetButtons.push(button);
    }
    const footer = make('footer', null, root, 't-dlg-footer');
    const transfer = make('div', null, footer, 't-dlg-actions t-dlg-transfer-actions');
    const loadButton = make('button', '导入配置', transfer, 't-dlg-btn-cancel'); loadButton.type = 'button';
    const exportButton = make('button', '导出配置', transfer, 't-dlg-btn-cancel'); exportButton.type = 'button';
    const input = make('input', null, transfer); input.type = 'file'; input.accept = '.json,application/json'; input.hidden = true;
    const error = make('div', '', footer, 't-dlg-error'); error.setAttribute('role', 'alert');
    const actions = make('div', null, footer, 't-dlg-actions');
    const cancel = make('button', '取消', actions, 't-dlg-btn-cancel'); cancel.type = 'button';
    const save = make('button', '保存配置', actions, 't-dlg-btn-save'); save.type = 'button';
    const showNotice = (text, ok = false) => {
      error.toggleAttribute('data-ok', ok);
      error.textContent = text;
    };
    const setBusy = busy => { loadButton.disabled = exportButton.disabled = save.disabled = busy; };
    loadButton.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const file = input.files[0]; input.value = '';
      if (!file) return;
      setBusy(true);
      try {
        const backup = readBackup(await file.text(), draft.presets.length);
        if (!root.isConnected) return;
        collect();
        draft.presets = backup.presets.map((preset, i) => {
          const prior = draft.presets[i];
          const sameApi = cleanApiUrl(prior.apiUrl) === cleanApiUrl(preset.apiUrl);
          return { ...backupPreset(preset, false), apiKey: preset.apiKey ?? (sameApi ? prior.apiKey : '') };
        });
        showPreset(backup.activePreset, false);
        showNotice('已导入五个预设，保存配置后生效。', true);
      } catch {
        if (root.isConnected) showNotice('导入失败：请选择有效的战棋对话配置 JSON。');
      } finally { setBusy(false); }
    });

    const exportDialog = make('dialog', null, root, 't-dlg-export-dialog');
    exportDialog.setAttribute('aria-label', '导出配置');
    for (const area of [transfer, exportDialog]) area.addEventListener('keydown', event => event.stopPropagation());
    const exportBody = make('div', null, exportDialog, 't-dlg-card');
    make('h4', '导出配置', exportBody);
    make('small', '备份全部五个预设', exportBody);
    const includeKey = field(exportBody, '包含 API Key', 'includeApiKey', 'checkbox');
    const exportActions = make('div', null, exportBody, 't-dlg-actions');
    const closeExport = make('button', '取消', exportActions, 't-dlg-btn-cancel'); closeExport.type = 'button';
    const download = make('button', '下载 JSON', exportActions, 't-dlg-btn-save'); download.type = 'button';
    exportButton.addEventListener('click', () => { includeKey.checked = false; exportDialog.showModal(); });
    closeExport.addEventListener('click', () => exportDialog.close());
    download.addEventListener('click', () => {
      collect();
      const backup = { format: BACKUP_FORMAT, version: 1, activePreset: active,
        presets: draft.presets.map(preset => backupPreset(preset, includeKey.checked)) };
      const view = doc.defaultView;
      const url = view.URL.createObjectURL(new view.Blob([JSON.stringify(backup, null, 2) + '\n'], { type: 'application/json' }));
      const link = make('a', null, exportDialog); link.hidden = true;
      link.href = url; link.download = '战棋-对话配置.json';
      link.click(); link.remove();
      view.setTimeout(() => view.URL.revokeObjectURL(url), 1000);
      exportDialog.close();
    });

    const discard = () => { resetApiRequest(); root.remove(); close(); };
    cancel.addEventListener('click', discard);
    save.addEventListener('click', async () => {
      resetApiRequest();
      collect(); draft.activePreset = active;
      draft.allyAutoSpeak = state.allyAutoSpeak; draft.enemyAutoSpeak = state.enemyAutoSpeak;
      setBusy(true);
      try {
        await persist(draft);
        state = copy(draft);
        if (root.isConnected) { root.remove(); close(); }
        onChange(config());
      } catch (_) {
        showNotice('保存失败，请检查存储后重试。');
        setBusy(false);
      }
    });
    container.appendChild(root);
    showPreset(active, false);
    return root;
  }

  return { load: ensureLoaded, config, toggle, mount };
}
