export const DIALOGUE_SETTINGS_KEY = 'rpg_tactics_llm_settings';

const DEFAULT_PRESET = Object.freeze({
  apiUrl: '', apiKey: '', model: 'gpt-4o', systemPrompt: '', characterPrompts: [],
  sendContext: false, contextLimit: 0, historyLimit: 50, digestBattle: true,
  maxTokens: 4096, disableThinking: false, endInjectionEnabled: false, endInjection: '',
});
const copy = value => JSON.parse(JSON.stringify(value));
const defaults = () => ({
  activePreset: 0,
  presets: Array.from({ length: 5 }, () => copy(DEFAULT_PRESET)),
  allyAutoSpeak: false,
  enemyAutoSpeak: false,
});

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
    const make = (tag, text, parent = root) => {
      const el = doc.createElement(tag);
      if (text != null) el.textContent = text;
      parent.appendChild(el);
      return el;
    };
    const field = (label, key, type = 'text', multiline = false) => {
      const wrap = make('label');
      wrap.appendChild(doc.createTextNode(label));
      const input = doc.createElement(multiline ? 'textarea' : 'input');
      if (!multiline) input.type = type;
      input.dataset.key = key;
      wrap.appendChild(input);
      return input;
    };

    const presets = make('nav');
    const presetButtons = [];
    const controls = {};
    const presetData = () => draft.presets[active];
    const collect = () => {
      const p = presetData();
      for (const [key, el] of Object.entries(controls)) p[key] = el.type === 'checkbox' ? el.checked : el.value;
      p.apiUrl = p.apiUrl.trim().replace(/\/+$/, '');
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
    const addSetting = (label, key, type = 'text', multiline = false) => { controls[key] = field(label, key, type, multiline); };
    addSetting('Base URL', 'apiUrl');
    addSetting('API Key', 'apiKey', 'password');
    addSetting('模型名称', 'model');
    addSetting('最大输出 tokens', 'maxTokens', 'number');
    addSetting('关闭思考', 'disableThinking', 'checkbox');
    addSetting('启用末尾注入', 'endInjectionEnabled', 'checkbox');
    addSetting('末尾注入内容', 'endInjection', 'text', true);
    addSetting('全局扮演要求', 'systemPrompt', 'text', true);
    const details = make('details');
    make('summary', '角色补充人设', details);
    const list = make('div', null, details);
    const addCharacter = make('button', '＋ 添加角色', details);
    addCharacter.type = 'button';
    const renderCharacters = () => {
      list.replaceChildren();
      presetData().characterPrompts.forEach(item => addCharacterRow(item));
    };
    const addCharacterRow = (item = { name: '', prompt: '' }) => {
      const row = make('div', null, list);
      if (item.id) { row.dataset.unitId = item.id; row.dataset.unitName = item.name; }
      const name = doc.createElement('input'); name.dataset.name = ''; name.value = item.name;
      name.setAttribute('list', 'tactics-dialogue-name-suggestions');
      const prompt = doc.createElement('textarea'); prompt.dataset.prompt = ''; prompt.value = item.prompt;
      const remove = doc.createElement('button'); remove.type = 'button'; remove.textContent = '删除';
      remove.addEventListener('click', () => { collect(); row.remove(); });
      row.append(name, prompt, remove);
    };
    addCharacter.addEventListener('click', () => { collect(); addCharacterRow(); });
    const suggestions = make('datalist'); suggestions.id = 'tactics-dialogue-name-suggestions';
    names.forEach(name => { const option = doc.createElement('option'); option.value = String(name); suggestions.appendChild(option); });
    root.appendChild(suggestions);
    addSetting('传入聊天上下文', 'sendContext', 'checkbox');
    addSetting('上下文楼层数（0 为战局楼层）', 'contextLimit', 'number');
    addSetting('合并战况条目', 'digestBattle', 'checkbox');
    addSetting('不合并时的战况条数（0 为全部）', 'historyLimit', 'number');

    function showPreset(index, saveCurrent = true) {
      if (saveCurrent) collect();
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
      const button = make('button', String(i + 1), presets); button.type = 'button';
      button.addEventListener('click', () => showPreset(i));
      presetButtons.push(button);
    }
    const footer = make('footer');
    const save = make('button', '保存', footer); save.type = 'button';
    const cancel = make('button', '取消', footer); cancel.type = 'button';
    const error = make('div', '', root); error.setAttribute('role', 'alert');
    const discard = () => { root.remove(); close(); };
    cancel.addEventListener('click', discard);
    save.addEventListener('click', async () => {
      collect(); draft.activePreset = active;
      draft.allyAutoSpeak = state.allyAutoSpeak; draft.enemyAutoSpeak = state.enemyAutoSpeak;
      save.disabled = true;
      try {
        await persist(draft);
        state = copy(draft);
        if (root.isConnected) { root.remove(); close(); }
        onChange(config());
      } catch (_) {
        error.textContent = '保存失败，请检查存储后重试。';
        save.disabled = false;
      }
    });
    container.appendChild(root);
    showPreset(active, false);
    return root;
  }

  return { load: ensureLoaded, config, toggle, mount };
}
