import assert from 'node:assert/strict';
import { BGM_TRACKS, BGM_POOLS, COMEBACK_POOL, BGM_THEMES, DEFAULT_BGM_THEME } from '../../../tactics/src/bgm-library.mjs';
import { createBattleMood, createBgmDirector, createChargeThreatTracker } from '../../../tactics/src/bgm-director.mjs';

const unit = (id, side, hp, extra = {}) => ({ id, side, primary: side === 'hero', hp, maxHp: 100,
  shield: 0, isSummon: false, status: hp > 0 ? 'active' : side === 'hero' ? 'down' : 'dead', ...extra });
const hero = (hp, i) => unit('hero' + i, 'hero', hp);
const enemy = (hp, extra) => unit('enemy', 'enemy', hp, { level: '精英', ...extra });
const frame = (hp, units = [enemy(100)]) => ({ terminal: null, units: [...hp.map(hero), ...units] });
const calm = frame([100, 100, 100, 100]);
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

function audioHarness(Director, { ready = true, random = () => 0, initialTheme = null, seekHold = false, playHold = false } = {}) {
  const calls = [], decks = [], timers = new Set(), saved = new Map(), pendingSeeks = [], pendingPlays = [];
  if (initialTheme) saved.set('tactics.bgm.theme', initialTheme);
  const gain = () => ({ connect() {}, disconnect() {}, gain: {
    value: 1,
    cancelScheduledValues() {},
    setValueAtTime(v, t) { calls.push(['gset', v, t]); },
    linearRampToValueAtTime(v, t) { calls.push(['linear', v, t]); },
    exponentialRampToValueAtTime(v, t) { calls.push(['exp', v, t]); },
    setValueCurveAtTime(values, t, duration) { calls.push(['curve', values.slice(), t, duration]); },
  } });
  let ctx = {
    state: 'running', currentTime: 0, sampleRate: 48000, destination: {}, createGain: gain,
    createMediaElementSource() {
      assert.notEqual(this.state, 'closed');
      calls.push(['media-source', this]);
      return { connect() {}, disconnect() {} };
    },
    createBiquadFilter() { return {
      type: 'lowpass', Q: { value: 0.7 }, connect() {}, disconnect() {},
      frequency: {
        value: 20000,
        cancelScheduledValues() {},
        setValueAtTime(v, t) { calls.push(['fset', v, t]); },
        exponentialRampToValueAtTime(v, t) { calls.push(['framp', v, t]); },
      },
    }; },
    createOscillator() { return {
      type: 'sine', connect() {}, disconnect() {},
      frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
      start(t) { calls.push(['stinger-osc', t]); },
      stop() {},
    }; },
    createAnalyser() { return {
      fftSize: 128, smoothingTimeConstant: 0.72, frequencyBinCount: 64,
      connect() {}, disconnect() {},
      getByteFrequencyData(buf) { buf.fill(160); },
    }; },
    createBuffer(channels, length) {
      assert.equal(channels, 1);
      return { length, getChannelData: () => new Float32Array(length) };
    },
    createBufferSource() { return {
      buffer: null, connect() {}, disconnect() {},
      start(t) {
        if (this.buffer && this.buffer.length > 1) { calls.push(['stinger-noise', t]); return; }
        this.time = t; timers.add(this);
      },
      stop(t) { if (t == null) timers.delete(this); },
    }; },
  };
  class FakeAudio extends EventTarget {
    src = ''; _currentTime = 0; duration = 200; paused = true; ended = false; readyState = 0;
    get currentTime() { return this._currentTime; }
    set currentTime(value) {
      this._currentTime = value;
      this.seeking = true;
      this.dispatchEvent(new Event('seeking'));
      if (seekHold) pendingSeeks.push(this);
      else this.finishSeek();
    }
    finishSeek() { this.seeking = false; this.dispatchEvent(new Event('seeked')); }
    metadata() { this.readyState = 1; this.dispatchEvent(new Event('loadedmetadata')); }
    canPlay() { this.readyState = 3; this.dispatchEvent(new Event('canplay')); }
    timeupdate(time = this.currentTime) { this._currentTime = time; this.dispatchEvent(new Event('timeupdate')); }
    load() { this.readyState = this.src && ready ? 3 : 0; this.ended = false; this._currentTime = 0; }
    play() {
      assert.ok(this.readyState >= 3);
      calls.push(['play', this.src, this.currentTime]);
      this.paused = this.ended = false;
      return playHold ? new Promise((resolve, reject) => pendingPlays.push({ audio: this, resolve, reject })) : Promise.resolve();
    }
    pause() { this.paused = true; }
    removeAttribute() { this.src = ''; }
    releasePlay(success = true) {
      const idx = pendingPlays.findIndex(item => item.audio === this);
      if (idx < 0) return;
      const item = pendingPlays.splice(idx, 1)[0];
      if (success) item.resolve(); else item.reject(new Error('play rejected'));
    }
    releaseSeek() { const idx = pendingSeeks.indexOf(this); if (idx >= 0) pendingSeeks.splice(idx, 1); this.finishSeek(); }
    end() { this.ended = this.paused = true; this.dispatchEvent(new Event('ended')); }
  }
  const director = Director({ assetBase: 'https://assets.invalid/', context: () => ctx, random,
    createAudio: () => { const deck = new FakeAudio(); decks.push(deck); return deck; },
    storage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) } });
  async function advance(time) {
    for (;;) {
      const due = [...timers].filter(timer => timer.time <= time).sort((a, b) => a.time - b.time);
      if (!due.length) break;
      const timer = due[0];
      ctx.currentTime = timer.time;
      timers.delete(timer);
      timer.onended?.();
      await flush();
    }
    ctx.currentTime = time;
  }
  return { director, calls, decks, saved, advance, active: () => decks.find(deck => !deck.paused), pendingSeeks, pendingPlays,
    get context() { return ctx; },
    replaceContext(overrides = {}) {
      ctx.state = 'closed';
      ctx = { ...ctx, state: 'running', currentTime: 0, destination: {}, ...overrides };
      return ctx;
    },
  };
}

export async function runBgmCases({ tracks = BGM_TRACKS, pools = BGM_POOLS, comeback = COMEBACK_POOL,
  themes = BGM_THEMES, Director = createBgmDirector, Mood = createBattleMood, ChargeThreat = createChargeThreatTracker } = {}) {
  const cases = [];
  const check = async (id, fn) => {
    try { await fn(); cases.push({ id, pass: true }); }
    catch (error) { cases.push({ id, pass: false, detail: error.stack }); }
  };

  await check('BGM-01 单向烈度棘轮与三类实质升温门槛', () => {
    const mood = Mood();
    const c1 = frame([100, 100, 100, 100], [enemy(90)]);
    const c2 = frame([100, 100, 100, 100], [enemy(80)]);
    const c3 = frame([100, 100, 100, 100], [enemy(70)]);
    const critical = frame([25, 25, 25, 25]);
    mood.reset(calm);
    assert.equal(mood.settle(calm, c1).level, 'low');
    assert.equal(mood.settle(c1, c2).level, 'low');
    assert.equal(mood.settle(c2, c3).level, 'medium');
    assert.equal(mood.settle(c3, c3).level, 'medium');
    assert.equal(mood.settle(c3, calm).level, 'medium');
    assert.equal(mood.settle(calm, critical).level, 'high');
    assert.equal(mood.settle(critical, calm).level, 'high');

    mood.reset(calm);
    assert.equal(mood.settle(calm, frame([100, 100, 100, 75])).level, 'medium');
    mood.reset(calm);
    assert.equal(mood.settle(calm, frame([100, 100, 100, 100], [enemy(0)])).level, 'medium');
  });

  await check('BGM-02 单人和团队重创立即升高，召唤和护盾不冒充重创', () => {
    const mood = Mood();
    for (const hp of [[100, 100, 100, 10], [70, 70, 70, 70], [100, 100, 0, 0]]) {
      mood.reset(calm);
      const r = mood.settle(calm, frame(hp));
      assert.equal(r.level, 'high');
      assert.equal(r.comeback, false);
    }
    const summons = [unit('summon', 'hero', 1, { isSummon: true })];
    mood.reset(calm);
    const after = frame([100, 100, 100, 100], [enemy(100, { shield: 0 }), ...summons]);
    const before = frame([100, 100, 100, 100], [enemy(100, { shield: 80 }), ...summons]);
    assert.equal(mood.settle(before, after).level, 'low');
    assert.equal(mood.settle(before, after).level, 'low');
    assert.equal(mood.settle(before, after).level, 'medium');
  });

  await check('BGM-03 反击可在中/高烈度插入且单局限 1 次，重创和终局优先', () => {
    const mood = Mood(), enemy2 = hp => unit('enemy2', 'enemy', hp);
    const pressure = frame([50, 50, 50, 50], [enemy(100), enemy2(100)]);
    const killOne = frame([50, 50, 50, 50], [enemy(0), enemy2(100)]);
    const killTwo = frame([50, 50, 50, 50], [enemy(0), enemy2(0)]);
    mood.reset(pressure);
    assert.equal(mood.settle(pressure, killOne).comeback, true);
    assert.equal(mood.settle(killOne, killTwo).comeback, false);

    // 高危绝境（均血 20%）下斩杀非召唤敌方依然可触发反击曲
    const highCrisis = frame([20, 20, 20, 20], [enemy(100)]);
    const highKill = frame([20, 20, 20, 20], [enemy(0)]);
    mood.reset(highCrisis);
    const hk = mood.settle(highCrisis, highKill);
    assert.equal(hk.comeback, true);
    assert.equal(hk.level, 'high');

    // 只有精英/首领死亡取得反击资格，低档无伤也能触发。
    mood.reset(calm);
    assert.equal(mood.settle(calm, frame([100, 100, 100, 100], [enemy(0)])).comeback, true);
    for (const level of ['杂兵', undefined]) {
      const before = frame([50, 50, 50, 50], [enemy(100, { level })]);
      mood.reset(before);
      assert.equal(mood.settle(before, frame([50, 50, 50, 50], [enemy(0, { level })])).comeback, false);
    }
    const boss = frame([100, 100, 100, 100], [enemy(100, { level: '首领' })]);
    mood.reset(boss);
    assert.equal(mood.settle(boss, frame([100, 100, 100, 100], [enemy(0, { level: '首领' })])).comeback, true);

    // 单拍灭团重创、终局、召唤物击杀不触发反击
    mood.reset(pressure);
    assert.equal(mood.settle(pressure, frame([10, 10, 10, 10], [enemy(0)])).comeback, false);
    mood.reset(pressure);
    assert.equal(mood.settle(pressure, { ...killOne, terminal: { type: 'victory' } }).comeback, false);
    const summoned = frame([50, 50, 50, 50], [enemy(10, { isSummon: true })]);
    mood.reset(summoned);
    assert.equal(mood.settle(summoned, frame([50, 50, 50, 50], [enemy(0, { isSummon: true })])).comeback, false);
  });

  await check('BGM-04 刷新与重复回调不推进两次，纯走位零推进', () => {
    const { director } = audioHarness(Director);
    const c1 = frame([100, 100, 100, 100], [enemy(90)]);
    const c2 = frame([100, 100, 100, 100], [enemy(80)]);
    const c3 = frame([100, 100, 100, 100], [enemy(70)]);
    director.startBattle(calm);
    director.syncBattle(c1, 1, calm);
    director.syncBattle(c1, 1, calm);
    director.syncBattle(c2, 2, c1);
    assert.equal(director.state().level, 'low');
    director.syncBattle(c3, 3, c2);
    assert.equal(director.state().level, 'medium');
    director.destroy();
  });

  await check('BGM-05 战斗外手动选曲与下一首正常播放，且不启动自动配乐', async () => {
    const h = audioHarness(Director);
    const d = h.director;
    await d.unlock();
    d.selectTrack('ot1-for-revenge');
    await flush();
    assert.equal(d.state().mode, 'manual');
    assert.equal(d.state().track.id, 'ot1-for-revenge');
    assert.equal(d.state().playing, true);
    assert.equal(h.calls.filter(([kind]) => kind === 'play').length, 1);
    d.nextTrack();
    await flush();
    await h.advance(1.1);
    assert.equal(d.state().mode, 'manual');
    assert.ok(d.state().track);
    assert.equal(d.state().playing, true);
    d.togglePause();
    assert.equal(d.state().playing, false);
    d.togglePause();
    await flush();
    assert.equal(d.state().playing, true);
    d.destroy();
  });

  await check('BGM-06 默认八方旅人主题从零流式起播，最近两首不重复，手动锁跨局', async () => {
    const { director, calls, active, saved } = audioHarness(Director);
    assert.equal(DEFAULT_BGM_THEME, 'octopath');
    assert.equal(director.state().theme, 'octopath');
    director.startBattle(calm);
    await director.unlock(); await flush();
    const heard = [director.state().track.id];
    for (let i = 0; i < 3; i++) {
      active().end(); await flush(); heard.push(director.state().track.id);
    }
    assert.deepEqual(heard, [...pools.low, pools.low[0]]);
    assert.ok(calls.filter(([type]) => type === 'play').every(([, src, time]) => src.includes('/BGM_OCTOPATH/') && time === 0));
    director.togglePause();
    director.setVolume(0.42);
    assert.equal(director.state().playing, false);
    assert.deepEqual([...saved.values()], ['0.42']);
    director.startBattle(calm);
    await director.unlock(); await flush();
    assert.equal(director.state().mode, 'manual');
    assert.equal(director.state().playing, false);
    director.resumeAuto(); await flush();
    assert.equal(director.state().playing, true);
    director.destroy();
  });

  await check('BGM-06 双主题无损切换并持久化，保留原版 33 号混搭', async () => {
    const h = audioHarness(Director);
    const d = h.director;
    d.startBattle(calm);
    await d.unlock(); await flush();
    assert.ok(h.active().src.includes('/BGM_OCTOPATH/'));
    d.setTheme('e33');
    await flush();
    await h.advance(0.6);
    assert.equal(d.state().theme, 'e33');
    assert.ok(themes.e33.pools.low.includes(d.state().track.id));
    assert.ok(d.state().track.path.startsWith('BGM_33/'));
    assert.equal(h.saved.get('tactics.bgm.theme'), 'e33');
    d.destroy();

    const h2 = audioHarness(Director, { initialTheme: 'e33' });
    h2.director.startBattle(calm);
    await h2.director.unlock(); await flush();
    assert.equal(h2.director.state().theme, 'e33');
    assert.ok(h2.active().src.includes('/BGM_33/'));
    h2.director.destroy();
  });

  await check('BGM-07 拍点量化后温和远景退场（2200Hz），无合成 Stinger，新轨从 cueIn 15ms 干切满拍直入', async () => {
    const { director, calls, decks, advance } = audioHarness(Director, { random: () => 0.99 });
    director.startBattle(calm);
    await director.unlock(); await flush();
    assert.equal(calls.find(([k]) => k === 'play')[2], 0);
    assert.equal(director.sampleSpectrum(24).length, 24);

    // 设旧轨当前播放到 0.20s（bpm=107.61, anchor=0.0635, halfBar=1.115s -> 需等待至半小节拍点）
    decks[0].timeupdate(0.20);
    const medFrom = calls.length;
    director.syncBattle(frame([100, 100, 100, 70]), 1, calm);
    await flush();
    await advance(1.3);
    const medTrack = themes.octopath.tracks.find(t => t.id === pools.medium.at(-1));
    assert.equal(director.state().track.id, medTrack.id);
    assert.equal(calls.filter(([k]) => k === 'play').at(-1)[2], medTrack.cueIn);
    assert.ok(calls.slice(medFrom).some(([k, v]) => k === 'framp' && v === 2200));
    assert.ok(!calls.slice(medFrom).some(([k]) => k.startsWith('stinger-')));
    assert.ok(calls.slice(medFrom).some(([k, vals]) => k === 'curve' && vals.at(-1) === 0));
    assert.ok(calls.slice(medFrom).some(([k, v]) => k === 'linear' && Math.abs(v - medTrack.gain) < 1e-6));

    // 手动点名从 0s 起播，走 0.30s 双轨等功率余弦/正弦交叉淡化，无低通与 stinger。
    const from = calls.length;
    director.selectTrack(pools.medium[0]);
    await flush();
    const selTrack = themes.octopath.tracks.find(t => t.id === pools.medium[0]);
    assert.equal(director.state().track.id, pools.medium[0]);
    assert.equal(calls.filter(([k]) => k === 'play').at(-1)[2], 0);
    assert.ok(calls.slice(from).some(([k, vals, , dur]) => k === 'curve' && vals.at(-1) === 0 && Math.abs(dur - 0.30) < 1e-6));
    assert.ok(calls.slice(from).some(([k, vals, , dur]) => k === 'curve' && Math.abs(vals.at(-1) - selTrack.gain) < 1e-6 && Math.abs(dur - 0.30) < 1e-6));
    assert.ok(!calls.slice(from).some(([k]) => k === 'framp' || k.startsWith('stinger-')));
    await advance(1.9);
    director.togglePause();
    assert.equal(director.sampleSpectrum(24), null);
    director.destroy();
  });

  await check('BGM-08 暂停、切局和终局取消待就绪切换', async () => {
    for (const interrupt of [d => d.togglePause(), d => d.stopBattle(), d => d.syncBattle({ ...calm, terminal: { type: 'victory' } })]) {
      const { director, calls, decks } = audioHarness(Director, { ready: false });
      director.startBattle(calm);
      await director.unlock(); await flush();
      assert.ok(decks.some(deck => deck.src));
      interrupt(director);
      for (const deck of decks) { deck.readyState = 3; deck.dispatchEvent(new Event('canplay')); }
      await flush();
      assert.equal(director.state().playing, false);
      assert.equal(calls.some(([kind]) => kind === 'play'), false);
      director.destroy();
    }
  });

  await check('BGM-RESET-01 共享上下文换代后重复重置恢复配乐，保留主题与音量', async () => {
    const h = audioHarness(Director, { initialTheme: 'e33' });
    const d = h.director;
    d.startBattle(calm);
    await d.unlock(); await flush();
    d.setVolume(0.42);
    for (let i = 0; i < 2; i++) {
      const oldDecks = h.decks.slice();
      d.stopBattle();
      const nextContext = h.replaceContext();
      d.startBattle(calm);
      await flush();
      assert.equal(d.state().playing, true);
      assert.equal(d.state().mode, 'auto');
      assert.equal(d.state().theme, 'e33');
      assert.equal(d.state().volume, 0.42);
      assert.ok(h.active().src.includes('/BGM_33/'));
      assert.ok(h.calls.filter(([kind]) => kind === 'media-source').slice(-2).every(([, ctx]) => ctx === nextContext));
      assert.equal(h.decks.length, (i + 2) * 2);
      const playCount = h.calls.filter(([kind]) => kind === 'play').length;
      oldDecks.forEach(deck => { deck.end(); deck.timeupdate(200); });
      await flush();
      assert.equal(h.calls.filter(([kind]) => kind === 'play').length, playCount);
      assert.equal(d.state().playing, true);
    }
    d.destroy();
  });

  await check('BGM-RESET-02 等待媒体加载时重置，旧就绪事件不启动旧曲', async () => {
    const h = audioHarness(Director, { ready: false });
    const d = h.director;
    d.startBattle(calm);
    await d.unlock(); await flush();
    const oldDecks = h.decks.slice();
    d.stopBattle();
    h.replaceContext();
    d.startBattle(calm);
    await flush();
    oldDecks.forEach(deck => deck.canPlay());
    await flush();
    assert.equal(h.calls.some(([kind]) => kind === 'play'), false);
    assert.equal(h.decks.length, 4);
    h.decks.slice(2).forEach(deck => deck.canPlay());
    await flush();
    assert.equal(d.state().playing, true);
    assert.equal(h.calls.filter(([kind]) => kind === 'play').length, 1);
    d.destroy();
  });

  await check('BGM-RESET-03 play 尚未完成时重置，旧 Promise 不覆盖新曲', async () => {
    const h = audioHarness(Director, { playHold: true });
    const d = h.director;
    d.startBattle(calm);
    await d.unlock(); await flush();
    const oldDecks = h.decks.slice();
    d.stopBattle();
    h.replaceContext();
    d.startBattle(calm);
    await flush();
    assert.equal(h.decks.length, 4);
    oldDecks.forEach(deck => deck.releasePlay());
    await flush();
    assert.equal(d.state().track, null);
    h.decks.slice(2).forEach(deck => deck.releasePlay());
    await flush();
    assert.equal(d.state().playing, true);
    assert.ok(h.decks.slice(2).includes(h.active()));
    d.destroy();
  });

  await check('BGM-RESET-04 主动暂停跨局仍保留，恢复播放使用新上下文', async () => {
    const h = audioHarness(Director);
    const d = h.director;
    d.startBattle(calm);
    await d.unlock(); await flush();
    d.togglePause();
    d.stopBattle();
    const nextContext = h.replaceContext();
    d.startBattle(calm);
    await flush();
    assert.equal(d.state().mode, 'manual');
    assert.equal(d.state().paused, true);
    assert.equal(d.state().playing, false);
    d.togglePause();
    await flush();
    assert.equal(d.state().playing, true);
    assert.ok(h.calls.filter(([kind]) => kind === 'media-source').slice(-2).every(([, ctx]) => ctx === nextContext));
    d.destroy();
  });

  await check('BGM-RESET-05 首次解锁尚未完成时重置，旧解锁不建立新图', async () => {
    const h = audioHarness(Director);
    const d = h.director;
    let finishOld, finishNew;
    h.context.state = 'suspended';
    h.context.resume = () => new Promise(resolve => { finishOld = resolve; });
    d.startBattle(calm);
    const oldUnlock = d.unlock();
    d.stopBattle();
    const nextContext = h.replaceContext({ state: 'suspended', resume: () => new Promise(resolve => { finishNew = resolve; }) });
    d.startBattle(calm);
    finishOld();
    await oldUnlock; await flush();
    assert.equal(h.decks.length, 0);
    assert.equal(d.state().playing, false);
    nextContext.state = 'running';
    finishNew();
    await flush();
    assert.equal(h.decks.length, 2);
    assert.equal(d.state().playing, true);
    assert.ok(h.calls.filter(([kind]) => kind === 'media-source').every(([, ctx]) => ctx === nextContext));
    d.destroy();
  });

  await check('BGM-09 双主题曲库（八方旅人 11 首 + 33 号 11 首）结构与 cueIn 校验', () => {
    assert.equal(tracks.length, 11);
    for (const [themeId, prefix, dir] of [['octopath', 'BGM_OCTOPATH/', 'BGM_OCTOPATH'], ['e33', 'BGM_33/', 'BGM_33']]) {
      const th = themes[themeId];
      assert.equal(th.tracks.length, 11);
      assert.equal(new Set(th.tracks.map(t => t.path)).size, 11);
      for (const t of th.tracks) {
        assert.ok(t.path.startsWith(prefix), `${dir}: ${t.path}`);
        assert.ok(typeof t.cueIn === 'number' && t.cueIn >= 0);
        assert.ok(['vocal', 'chant', 'instrumental'].includes(t.vocal));
      }
      const allIds = [...th.pools.low, ...th.pools.medium, ...th.pools.high, ...th.comeback];
      assert.equal(th.pools.low.length, 3);
      assert.equal(th.pools.medium.length, 3);
      assert.equal(th.pools.high.length, 3);
      assert.equal(th.comeback.length, 2);
      assert.equal(new Set(allIds).size, 11);
    }
  });

  await check('BGM-10 精英击杀反击二选一，普通升温条件满足即交接', async () => {
    const enemy2 = hp => unit('enemy2', 'enemy', hp);
    for (const random of [0, 0.99]) {
      const h = audioHarness(Director, { random: () => random });
      const d = h.director;
      const pressure = frame([50, 50, 50, 50], [enemy(100), enemy2(100)]);
      const killOne = frame([50, 50, 50, 50], [enemy(0), enemy2(100)]);
      const killTwo = frame([50, 50, 50, 50], [enemy(0), enemy2(0)]);
      d.startBattle(pressure);
      await d.unlock(); await flush();
      d.syncBattle(killOne, 1); await flush(); await h.advance(1.1);
      const special = comeback[random === 0 ? 0 : 1];
      assert.equal(d.state().track.id, special);
      assert.equal(d.state().comeback, true);
      d.syncBattle(killTwo, 2); await flush();
      d.syncBattle(frame([20, 20, 20, 20], [enemy(0), enemy2(0)]), 3); await flush();
      assert.equal(d.state().track.id, special);
      assert.equal(d.state().level, 'high');
      h.active().end(); await flush();
      assert.ok(pools.high.includes(d.state().track.id));
      assert.equal(d.state().comeback, false);
      d.destroy();
    }

    const h3 = audioHarness(Director, { random: () => 0 });
    h3.director.startBattle(calm);
    await h3.director.unlock(); await flush();
    h3.director.syncBattle(frame([100, 100, 100, 70]), 1, calm);
    await flush(); await h3.advance(0.4);
    assert.equal(h3.director.state().level, 'medium');
    assert.ok(pools.medium.includes(h3.director.state().track.id));
    h3.director.destroy();
  });

  await check('BGM-11 慢 seek 与慢 play 期间旧轨保持原增益，兑现后才交接', async () => {
    for (const hold of ['seek', 'play']) {
      const h = audioHarness(Director, { random: () => 0, seekHold: hold === 'seek', playHold: hold === 'play' });
      const d = h.director;
      d.startBattle(calm); await d.unlock(); await flush();
      if (hold === 'play') { h.pendingPlays[0].audio.releasePlay(); await flush(); }
      const old = h.active(), oldTrack = d.state().track;
      const from = h.calls.length;
      d.syncBattle(frame([100, 100, 100, 70]), 1, calm); await flush();
      await h.advance(2);
      if (hold === 'seek') {
        assert.equal(old.paused, false);
        assert.equal(d.state().track, oldTrack);
        assert.ok(!h.calls.slice(from).some(([kind, value]) => kind === 'framp' || (kind === 'curve' && value.at(-1) === 0)));
        assert.equal(h.pendingSeeks.length, 1);
        h.pendingSeeks[0].releaseSeek();
        await flush(); await h.advance(2.35);
      } else {
        assert.equal(old.paused, false);
        assert.equal(d.state().track, oldTrack);
        assert.equal(h.pendingPlays.length, 1);
        h.pendingPlays[0].audio.releasePlay();
        await flush(); await h.advance(2.35);
      }
      assert.ok(pools.medium.includes(d.state().track.id));
      assert.ok(h.calls.slice(from).some(([kind, vals]) => kind === 'curve' && vals.at(-1) === 0));
      assert.equal(old.paused, true);
      d.destroy();
    }
  });

  await check('BGM-12 自然续播一次交接，升温即时起播，反击无需横幅', async () => {
    const h = audioHarness(Director, { random: () => 0 });
    const d = h.director;
    d.startBattle(calm); await d.unlock(); await flush();
    const old = h.active(), standby = h.decks.find(deck => deck !== old);
    assert.ok(standby.src);
    const startCount = h.calls.filter(([kind]) => kind === 'play').length;
    old.timeupdate(old.duration - 1);
    await flush(); await h.advance(0.4);
    assert.equal(h.calls.filter(([kind]) => kind === 'play').length, startCount + 1);
    d.destroy();

    const h2 = audioHarness(Director, { random: () => 0 });
    const d2 = h2.director;
    d2.startBattle(calm); await d2.unlock(); await flush();
    const base = frame([100, 100, 100, 100], [enemy(90)]);
    const medium = frame([100, 100, 100, 70]);
    d2.syncBattle(base, 1, calm);
    const before = h2.calls.filter(([kind]) => kind === 'play').length;
    d2.syncBattle(medium, 2, base); await flush(); await h2.advance(0.4);
    assert.ok(pools.medium.includes(d2.state().track.id));
    assert.equal(h2.calls.filter(([kind]) => kind === 'play').length, before + 1);
    d2.destroy();

    const h3 = audioHarness(Director, { random: () => 0 });
    const d3 = h3.director;
    d3.startBattle(calm); await d3.unlock(); await flush();
    d3.syncBattle(medium, 1, calm); await flush(); await h3.advance(0.5);
    const turning = frame([100, 100, 100, 65], [enemy(0), unit('survivor', 'enemy', 100)]);
    d3.syncBattle(turning, 2, medium); await flush(); await h3.advance(1.2);
    assert.ok(comeback.includes(d3.state().track.id));
    assert.equal(h3.calls.filter(([kind]) => kind === 'play').length, 3);
    await h3.advance(1.5);
    assert.ok(comeback.includes(d3.state().track.id));
    d3.destroy();
  });

  await check('BGM-13 快速暂停和终局取消等待中的跳转或起播', async () => {
    for (const hold of ['seek', 'play']) {
      for (const stop of [d => d.togglePause(), d => d.syncBattle({ ...calm, terminal: { type: 'victory' } })]) {
        const h = audioHarness(Director, { seekHold: hold === 'seek', playHold: hold === 'play' });
        const d = h.director;
        d.startBattle(calm); await d.unlock(); await flush();
        if (hold === 'play') { h.pendingPlays[0].audio.releasePlay(); await flush(); }
        const track = d.state().track, standby = h.decks.find(deck => deck !== h.active());
        d.syncBattle(frame([100, 100, 100, 70]), 1, calm); await flush();
        if (hold === 'play') await h.advance(0.4);
        assert.equal((hold === 'seek' ? h.pendingSeeks : h.pendingPlays).length, 1);
        stop(d);
        assert.ok(standby.paused && !standby.src);
        if (hold === 'seek') standby.releaseSeek(); else standby.releasePlay();
        await flush();
        assert.equal(d.state().track, track);
        assert.ok(standby.paused && !standby.src);
        d.destroy();
      }
    }
  });

  await check('BGM-14 新请求替换未起播任务，旧 play 完成不抢同一备用轨', async () => {
    const h = audioHarness(Director, { playHold: true });
    const d = h.director;
    d.startBattle(calm); await d.unlock(); await flush();
    h.pendingPlays[0].audio.releasePlay(); await flush();
    const track = d.state().track;
    d.syncBattle(frame([100, 100, 100, 70]), 1, calm); await flush();
    await h.advance(0.4);
    const standby = h.pendingPlays[0].audio;
    d.selectTrack(pools.high[0]);
    assert.ok(standby.paused);
    await flush();
    assert.equal(h.pendingPlays.length, 2);
    assert.equal(h.pendingPlays[1].audio, standby);
    const afterReplace = h.calls.length;
    standby.releasePlay(); await flush();
    assert.equal(d.state().track, track);
    assert.ok(!h.calls.slice(afterReplace).some(([kind, vals]) => kind === 'curve' && vals.at(-1) === 0));
    standby.releasePlay(); await flush();
    assert.equal(d.state().track.id, pools.high[0]);
    d.destroy();
  });

  await check('BGM-15 精英/首领同一次 Charge 真命中三人时，未掉血也立即升高档', async () => {
    const cast = { charge: 2 };
    const contact = { segmentId: 'hit-1', outcome: 'hit', hpDmg: 0, shieldDmg: 0, guardDmg: 30 };
    const [a, b, c, d] = calm.units;
    assert.equal(ChargeThreat({ side: 'enemy', level: '杂兵' }, cast), null);
    assert.equal(ChargeThreat({ side: 'hero', level: '首领' }, cast), null);
    assert.equal(ChargeThreat({ side: 'enemy', level: '精英' }, { delay: 2 }), null);
    for (const level of ['精英', '首领']) {
      const caster = { side: 'enemy', level }, tracker = ChargeThreat(caster, cast);
      const h = audioHarness(Director), director = h.director;
      director.startBattle(calm); await director.unlock(); await flush();
      for (const [hit, target] of [[contact, a], [contact, a], [{ ...contact, shieldDmg: 50 }, b],
        [{ ...contact, outcome: 'dodge' }, c], [{ ...contact, outcome: 'prevented' }, c], [contact, { ...d, isSummon: true }]]) {
        assert.equal(tracker(hit, target), false);
      }
      assert.equal(ChargeThreat(caster, cast)(contact, c), false); // 另一次施放不承接前两人
      assert.equal(director.state().level, 'low');
      assert.equal(tracker(contact, c), true);
      director.syncBattle(calm, 1, calm, { chargeThreat: true });
      await flush(); await h.advance(0.4);
      assert.equal(director.state().level, 'high');
      assert.ok(pools.high.includes(director.state().track.id)); // 无需行动横幅
      assert.equal(tracker(contact, d), false);
      director.syncBattle(calm, 2, calm);
      assert.equal(director.state().level, 'high');
      director.destroy();
    }
  });

  await check('BGM-16 同次施放交火只计一次，多人受创沿用施放前快照', () => {
    const mood = Mood();
    mood.reset(calm);
    let before = calm;
    for (const hp of [99, 98, 97]) {
      const after = frame([100, 100, 100, 100], [enemy(hp)]);
      assert.equal(mood.settle(before, after, { contactId: 'cast1' }).level, 'low');
      before = after;
    }
    const second = frame([100, 100, 100, 100], [enemy(96)]);
    assert.equal(mood.settle(before, second, { contactId: 'cast2' }).level, 'low');
    assert.equal(mood.settle(second, frame([100, 100, 100, 100], [enemy(95)]), { contactId: 'cast3' }).level, 'medium');
    mood.reset(calm);
    before = calm;
    for (const hp of [[70, 100, 100, 100], [70, 70, 100, 100], [70, 70, 70, 100], [70, 70, 70, 70]]) {
      const after = frame(hp);
      const result = mood.settle(before, after, { contactId: 'aoe', impactBefore: calm });
      assert.equal(result.level, hp.every(h => h === 70) ? 'high' : 'medium');
      before = after;
    }
  });

  await check('BGM-17 分级拍点量化：普通升温对齐半小节，紧急/反击对齐下一拍，刚过拍零等待', async () => {
    // ot1-for-revenge: bpm=107.61 (ibi≈0.5576s, halfBar≈1.1151s, anchor=0.0635s)
    // 在 0.25s 处：距下一半小节 0.9286s；距下一拍 0.3711s
    const h1 = audioHarness(Director, { random: () => 0 });
    h1.director.startBattle(calm); await h1.director.unlock(); await flush();
    h1.decks[0].timeupdate(0.25);
    h1.director.syncBattle(frame([100, 100, 100, 70]), 1, calm);
    await flush();
    await h1.advance(0.80);
    assert.equal(h1.director.state().level, 'medium');
    assert.equal(h1.director.state().track.id, pools.low[0]); // 仍在等半小节拍点
    await h1.advance(1.25);
    assert.equal(h1.director.state().track.id, pools.medium[0]);
    h1.director.destroy();

    const h2 = audioHarness(Director, { random: () => 0 });
    h2.director.startBattle(calm); await h2.director.unlock(); await flush();
    h2.decks[0].timeupdate(0.25);
    h2.director.syncBattle(frame([20, 20, 20, 20]), 1, calm); // 紧急危机 -> 仅等下一拍 (~0.37s)
    await flush();
    await h2.advance(0.25);
    assert.equal(h2.director.state().track.id, pools.low[0]);
    await h2.advance(0.65);
    assert.equal(h2.director.state().track.id, pools.high[0]);
    h2.director.destroy();

    // 刚过半小节拍点 <35ms（0.0635 + 1.1151 + 0.015 = 1.1936s）-> 零等待立即开始退场
    const h3 = audioHarness(Director, { random: () => 0 });
    h3.director.startBattle(calm); await h3.director.unlock(); await flush();
    h3.decks[0].timeupdate(1.1936);
    h3.director.syncBattle(frame([100, 100, 100, 70]), 1, calm);
    await flush();
    await h3.advance(0.21);
    assert.equal(h3.director.state().track.id, pools.medium[0]);
    h3.director.destroy();
  });

  await check('BGM-18 散板/未标定曲走 AnalyserNode 换气谷值检测，无谷值超时保底放行', async () => {
    const h = audioHarness(Director, { random: () => 0, initialTheme: 'e33' });
    h.director.startBattle(calm); await h.director.unlock(); await flush();
    // 切到散板曲 normal-skirmish-02 (bpm=0)
    h.director.selectTrack('normal-skirmish-02');
    await flush(); await h.advance(0.4);
    h.director.resumeAuto(); await flush();
    const d = h.director;
    assert.equal(d.state().track.id, 'normal-skirmish-02');
    // 无谷值（audioHarness 默认常值 160）-> 0.65s 上限 + 0.36s 人声退场 = 1.01s（绝对时钟 1.41s）
    d.syncBattle(frame([100, 100, 100, 70]), 1, calm);
    await flush();
    await h.advance(1.10);
    assert.equal(d.state().track.id, 'normal-skirmish-02');
    await h.advance(1.80);
    assert.ok(themes.e33.pools.medium.includes(d.state().track.id));
    d.destroy();
  });

  await check('BGM-19 人声旧轨退场保留 0.34s 淡出与 0.02s 换气空拍，单曲 gain 生效', async () => {
    // random=0.4 会在 high 池（3首）选中第 2 首 ot1-dark-god (vocal='chant', gain=0.78)
    const h = audioHarness(Director, { random: () => 0.4 });
    h.director.startBattle(frame([20, 20, 20, 20])); await h.director.unlock(); await flush();
    const darkDeck = h.active();
    assert.equal(h.director.state().track.id, 'ot1-dark-god');
    const anchor = themes.octopath.tracks.find(t => t.id === 'ot1-dark-god').barAnchor;
    darkDeck.timeupdate(anchor + 0.01); // 落在锚点内免额外拍点等待
    const from = h.calls.length;
    h.director.syncBattle(frame([20, 20, 20, 20], [enemy(0)]), 1, frame([20, 20, 20, 20]));
    await flush();
    // 0.34s 退场 + 0.02s 换气 = 0.36s 后才起播新轨
    await h.advance(0.25);
    assert.equal(h.director.state().track.id, 'ot1-dark-god');
    await h.advance(0.50);
    const comebackTrack = themes.octopath.tracks.find(t => t.id === comeback[0]);
    assert.equal(h.director.state().track.id, comebackTrack.id);
    assert.ok(h.calls.slice(from).some(([k, vals, , dur]) => k === 'curve' && vals.at(-1) === 0 && Math.abs(dur - 0.34) < 1e-6));
    assert.ok(h.calls.slice(from).some(([k, v]) => k === 'linear' && Math.abs(v - comebackTrack.gain) < 1e-6));
    h.director.destroy();
  });

  await check('BGM-20 拍点等待窗口期中断可安全取消并恢复旧轨全频与增益', async () => {
    const h = audioHarness(Director, { random: () => 0 });
    h.director.startBattle(calm); await h.director.unlock(); await flush();
    const lowTrack = h.director.state().track;
    h.decks[0].timeupdate(0.25); // 触发 ~0.93s 半小节等待
    const from = h.calls.length;
    h.director.syncBattle(frame([100, 100, 100, 70]), 1, calm);
    await flush();
    await h.advance(0.20); // 仍在等待期，未开始退场
    h.director.togglePause();
    await h.advance(1.5);
    assert.equal(h.director.state().track.id, lowTrack.id);
    assert.ok(!h.calls.slice(from).some(([k, vals]) => k === 'curve' && vals.at(-1) === 0));
    h.director.destroy();
  });

  return { cases };
}

export const groups = { BGM: { run: () => runBgmCases() } };
