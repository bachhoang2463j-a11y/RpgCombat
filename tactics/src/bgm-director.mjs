import { ALL_BGM_TRACKS, BGM_THEMES, DEFAULT_BGM_THEME } from './bgm-library.mjs';

const TRACK_BY_ID = new Map(ALL_BGM_TRACKS.map(track => [track.id, track]));
const COMEBACK_IDS = new Set(Object.values(BGM_THEMES).flatMap(t => t.comeback));
const isComeback = track => Boolean(track && COMEBACK_IDS.has(track.id));
const LEVELS = ['low', 'medium', 'high'];
const RANK = { low: 0, medium: 1, high: 2 };
const VOLUME_KEY = 'tactics.bgm.volume';
const THEME_KEY = 'tactics.bgm.theme';
const NEXT_TRACK_LEAD = 1.2;
const CROSSFADE = 0.30;
const EXIT_FADE_INSTR = 0.26;
const EXIT_FADE_VOCAL = 0.34;
const VOCAL_BREATH_GAP = 0.02;
const INSTR_OVERLAP_LEAD = 0.20;
const ATTACK_RAMP = 0.015;
const EXIT_FILTER_HZ = 2200;
const trackGain = track => (Number.isFinite(track?.gain) && track.gain > 0) ? track.gain : 1;
const trackBpm = track => (Number.isFinite(track?.bpm) && track.bpm > 0) ? track.bpm : 0;
const trackAnchor = track => Number.isFinite(track?.barAnchor) ? track.barAnchor : 0;
const isVocalTrack = track => Boolean(track && track.vocal && track.vocal !== 'instrumental');
const hpRatio = unit => unit.status === 'active' ? unit.hp / unit.maxHp : 0;

function partyState(frame) {
  const heroes = frame.units.filter(u => u.primary && !u.isSummon);
  const down = heroes.filter(u => u.status !== 'active').length;
  const average = heroes.length ? heroes.reduce((sum, u) => sum + hpRatio(u), 0) / heroes.length : 1;
  return { heroes, down, average, halfDown: down > 0 && down * 2 >= heroes.length };
}

function sustainedPressure(party, previous) {
  if (party.average <= 0.25 || party.halfDown || (previous === 2 && party.average <= 0.35)) return 2;
  if (party.average <= 0.55 || party.down || (previous >= 1 && party.average <= 0.65)) return 1;
  return 0;
}

export function createChargeThreatTracker(caster, skill) {
  if (caster?.side !== 'enemy' || (caster.level !== '精英' && caster.level !== '首领') || !(skill?.charge > 0)) return null;
  const targets = new Set();
  return (hit, target) => {
    if (targets.size >= 3 || !hit.segmentId || hit.outcome !== 'hit' || hit.heal || target.side !== 'hero' || target.isSummon) return false;
    targets.add(target.id);
    return targets.size === 3;
  };
}

export function createBattleMood() {
  let level, pressure, contacts, comebackUsed, contactIds;

  function reset(frame) {
    pressure = sustainedPressure(partyState(frame), 0);
    level = LEVELS[pressure];
    contacts = 0;
    contactIds = new Set();
    comebackUsed = false;
  }

  function settle(before, after, { chargeThreat = false, contactId = null, impactBefore = before } = {}) {
    if (after.terminal) return { level, upgraded: false, urgent: false, comeback: false, crisis: false };
    const previous = pressure;
    const party = partyState(after);
    pressure = sustainedPressure(party, previous);
    const prior = new Map(before.units.map(unit => [unit.id, unit]));
    const damage = after.units.some(u => {
      const old = prior.get(u.id);
      return old && !u.isSummon && (u.primary || u.side === 'enemy') && (old.hp > u.hp || old.shield > u.shield);
    });
    const defeated = after.units.some(u => u.side === 'enemy' && !u.isSummon &&
      u.status !== 'active' && prior.get(u.id)?.status === 'active');
    const impactPrior = new Map(impactBefore.units.map(unit => [unit.id, unit]));
    const heavyHit = partyState(impactBefore).average - party.average >= 0.30 - 1e-9 || party.heroes.some(u => {
      const old = impactPrior.get(u.id);
      return old && hpRatio(u) <= 0.15 && hpRatio(old) - hpRatio(u) >= 0.35 - 1e-9;
    });
    const hurtHero = party.down > 0 || party.heroes.some(u => hpRatio(u) <= 0.75 + 1e-9);

    if (damage && (contactId == null || !contactIds.has(contactId))) {
      contacts++;
      if (contactId != null) contactIds.add(contactId);
    }
    const eliteDefeated = after.units.some(u => u.side === 'enemy' && !u.isSummon && u.status === 'dead'
      && prior.get(u.id)?.status === 'active' && (u.level === '精英' || u.level === '首领'));
    const canComeback = !comebackUsed && !heavyHit && eliteDefeated;
    if (canComeback) comebackUsed = true;

    const crisis = chargeThreat || heavyHit || pressure === 2;
    const raw = crisis ? 'high'
      : (pressure === 1 || hurtHero || defeated || contacts >= 3 || canComeback) ? 'medium' : 'low';
    const prevLevel = level;
    if (RANK[raw] > RANK[level]) level = raw;
    const upgraded = level !== prevLevel;
    const urgent = canComeback || (upgraded && level === 'high');
    return { level, upgraded, urgent, comeback: canComeback, crisis };
  }

  return { reset, settle, level: () => level };
}

function localStorageForBgm() {
  try { return globalThis.localStorage; } catch (_) { return null; }
}

export function createBgmDirector({ assetBase, context, output = null, createAudio = () => new Audio(), random = Math.random,
  storage = localStorageForBgm() } = {}) {
  const mood = createBattleMood();
  const listeners = new Set();
  const recent = [];
  let volume = 0.30;
  let theme = DEFAULT_BGM_THEME;
  try {
    const saved = storage?.getItem(VOLUME_KEY);
    if (saved != null) volume = Math.max(0, Math.min(1, Number(saved)));
    const savedTheme = storage?.getItem(THEME_KEY);
    if (savedTheme && BGM_THEMES[savedTheme]) theme = savedTheme;
  } catch (_) { /* sandbox without storage */ }
  let ctx, master, analyser = null, freqBuf = null, decks = [], current = null;
  let battle = null, terminal = false, lastSettlement = null, settledFrame = null;
  let mode = 'auto', paused = false, error = null;
  let unlocked = false, destroyed = false, job = null, queued = null;

  const activeTheme = () => BGM_THEMES[theme] || BGM_THEMES[DEFAULT_BGM_THEME];
  const themeSummary = () => Object.values(BGM_THEMES).map(t => ({ id: t.id, label: t.label, tracks: t.tracks }));

  function state() {
    return { level: mood.level() || 'low', mode, theme, themes: themeSummary(), track: current?.track || null, paused,
      playing: Boolean(current && !current.audio.paused && !current.audio.ended), loading: !current && Boolean(job || queued),
      volume, comeback: isComeback(current?.track), error };
  }

  function notify() {
    const actual = state();
    for (const fn of listeners) fn(actual);
  }

  function draw(level) {
    const pool = activeTheme().pools[level] || [];
    const avail = pool.filter(id => !recent.includes(id));
    const list = avail.length ? avail : pool;
    return TRACK_BY_ID.get(list[Math.floor(random() * list.length)]);
  }

  function gain(deck, value, at = ctx.currentTime) {
    deck.gain.gain.cancelScheduledValues(deck.curveFrom ?? at);
    deck.curveFrom = null;
    deck.gain.gain.setValueAtTime(value, at);
  }

  function resetFilter(deck, at = ctx?.currentTime || 0) {
    if (!deck?.filter?.frequency) return;
    deck.filter.frequency.cancelScheduledValues?.(at);
    deck.filter.frequency.setValueAtTime?.(20000, at);
  }

  function clear(deck) {
    deck.audio.pause();
    if (deck.track) {
      deck.track = null;
      deck.audio.removeAttribute('src');
      deck.audio.load();
    }
    resetFilter(deck);
    gain(deck, 0);
  }

  function load(deck, track) {
    if (deck.track === track) return;
    clear(deck);
    deck.track = track;
    deck.audio.src = assetBase.replace(/\/$/, '') + '/' + track.path.split('/').map(encodeURIComponent).join('/');
    deck.audio.load();
  }

  function warmNext() {
    if (mode !== 'auto' || paused || terminal || !battle || !current || current.audio.ended) return;
    const standby = decks.find(deck => deck !== current);
    const level = mood.level();
    const pool = activeTheme().pools[level] || [];
    if (!pool.includes(standby.track?.id) || recent.includes(standby.track?.id)) load(standby, draw(level));
  }

  function cosineCurve(from, to, steps = 16) {
    const out = new Float32Array(steps);
    for (let i = 0; i < steps; i++) {
      if (i === steps - 1) { out[i] = to; continue; }
      const phase = (i / (steps - 1)) * Math.PI * 0.5;
      out[i] = to === 0 ? from * Math.cos(phase) : from + (to - from) * Math.sin(phase);
    }
    return out;
  }

  function rampCurve(deck, from, to, start, duration) {
    const g = deck.gain.gain;
    g.cancelScheduledValues(deck.curveFrom ?? start);
    if (typeof g.setValueCurveAtTime === 'function' && duration > 0.02) {
      deck.curveFrom = start;
      g.setValueCurveAtTime(cosineCurve(from, to), start, duration);
    } else {
      deck.curveFrom = null;
      g.setValueAtTime(from, start);
      g.linearRampToValueAtTime(to, start + duration);
    }
  }

  function cancelJob() {
    if (!job) return;
    const oldJob = job;
    job = null;
    oldJob.cancelWait?.();
    if (oldJob.incoming !== current) clear(oldJob.incoming);
    for (const deck of decks) if (deck !== current && deck.track) clear(deck);
    if (current) {
      resetFilter(current);
      gain(current, trackGain(current.track));
    }
  }

  function mediaReady(op, reached, ...events) {
    const audio = op.incoming.audio;
    if (audio.error) throw new Error('media');
    if (reached(audio)) return true;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        for (const event of events) audio.removeEventListener(event, success);
        audio.removeEventListener('error', failure);
        op.cancelWait = null;
      };
      const success = () => { if (reached(audio)) { cleanup(); resolve(true); } };
      const failure = () => { cleanup(); reject(new Error('media')); };
      for (const event of events) audio.addEventListener(event, success);
      audio.addEventListener('error', failure);
      op.cancelWait = () => { cleanup(); resolve(false); };
    });
  }

  function audioTime(op, time) {
    return new Promise(resolve => {
      // 单样点静音源只用来收到音频时钟回调，旋律仍由流式媒体元素播放。
      const timer = ctx.createBufferSource();
      timer.buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
      timer.connect(master);
      timer.onended = () => { timer.disconnect(); op.cancelWait = null; resolve(true); };
      timer.start(time);
      op.cancelWait = () => {
        timer.onended = null;
        timer.stop();
        timer.disconnect();
        op.cancelWait = null;
        resolve(false);
      };
    });
  }

  function markStarted(deck) {
    current = deck;
    recent.unshift(deck.track.id);
    if (recent.length > 2) recent.pop();
    error = null;
    notify();
  }

  function resolveGridDelay(track, pos, urgent) {
    const bpm = trackBpm(track);
    if (!bpm) return null;
    const ibi = 60 / bpm;
    const step = urgent ? ibi : ibi * 2;
    const cap = urgent ? 0.55 : 1.10;
    const phase = (((pos - trackAnchor(track)) % step) + step) % step;
    if (phase < 0.035) return 0;
    return Math.min(cap, step - phase);
  }

  async function waitForExitCue(op) {
    const out = op.outgoing;
    if (!op.dramatic || !out || out.audio.paused || out.audio.ended || out === op.incoming) return true;
    const gridDelay = resolveGridDelay(out.track, Number(out.audio.currentTime) || 0, op.urgent);
    if (gridDelay != null) {
      if (gridDelay <= 0.01) return true;
      return await audioTime(op, ctx.currentTime + gridDelay) && job === op;
    }
    if (!analyser || !freqBuf || typeof analyser.getByteFrequencyData !== 'function') return true;
    const sampleEnergy = () => {
      analyser.getByteFrequencyData(freqBuf);
      let sum = 0;
      for (let i = 0; i < freqBuf.length; i++) sum += freqBuf[i];
      return sum / Math.max(1, freqBuf.length);
    };
    const startT = ctx.currentTime;
    const maxWait = op.urgent ? 0.35 : 0.65;
    let peak = sampleEnergy();
    while (ctx.currentTime - startT < maxWait - 0.02) {
      if (!await audioTime(op, ctx.currentTime + 0.035) || job !== op) return false;
      const cur = sampleEnergy();
      if (cur > peak) peak = cur;
      if (peak > 8 && cur <= peak * 0.75) break;
    }
    return job === op;
  }

  function startOffset(audio, track) {
    const cue = Number(track.cueIn) || 0;
    if (Number.isFinite(audio.duration) && audio.duration > 6) return Math.min(cue, audio.duration - 5);
    return cue;
  }

  async function switchTrack(op) {
    const { incoming, outgoing, track, dramatic } = op;
    const audio = incoming.audio;
    try {
      if (op.useCue && track.cueIn) {
        if (!await mediaReady(op, a => a.readyState >= 1, 'loadedmetadata', 'canplay') || job !== op) return;
        const offset = startOffset(audio, track);
        if (audio.currentTime !== offset) audio.currentTime = offset;
      }
      if (!await mediaReady(op, a => a.readyState >= 3 && !a.seeking, 'canplay', 'seeked') || job !== op) return;
      if (!await waitForExitCue(op) || job !== op) return;
      const overlap = outgoing && !outgoing.audio.paused && !outgoing.audio.ended && outgoing !== incoming;
      const gOut = trackGain(outgoing?.track), gIn = trackGain(track);
      if (overlap) {
        const t0 = ctx.currentTime;
        if (dramatic) {
          const vocalOut = isVocalTrack(outgoing.track);
          const exitDur = vocalOut ? EXIT_FADE_VOCAL : EXIT_FADE_INSTR;
          const inDelay = vocalOut ? exitDur + VOCAL_BREATH_GAP : INSTR_OVERLAP_LEAD;
          const tIn = t0 + inDelay;
          if (outgoing.filter) {
            resetFilter(outgoing, t0);
            outgoing.filter.frequency.exponentialRampToValueAtTime?.(EXIT_FILTER_HZ, t0 + exitDur);
          }
          rampCurve(outgoing, gOut, 0, t0, exitDur);
          if (inDelay > 0 && (!await audioTime(op, tIn) || job !== op)) return;
          resetFilter(incoming);
          gain(incoming, 0);
          await audio.play();
          if (job !== op) return;
          op.fading = true;
          const playAt = ctx.currentTime;
          gain(incoming, 0, playAt);
          incoming.gain.gain.linearRampToValueAtTime(gIn, playAt + ATTACK_RAMP);
          markStarted(incoming);
          const endAt = Math.max(t0 + exitDur, playAt + ATTACK_RAMP);
          if (ctx.currentTime < endAt && (!await audioTime(op, endAt) || job !== op)) return;
          clear(outgoing);
        } else {
          resetFilter(incoming);
          gain(incoming, 0);
          await audio.play();
          if (job !== op) return;
          op.fading = true;
          const end = t0 + CROSSFADE;
          rampCurve(outgoing, gOut, 0, t0, CROSSFADE);
          rampCurve(incoming, 0, gIn, t0, CROSSFADE);
          markStarted(incoming);
          if (!await audioTime(op, end) || job !== op) return;
          clear(outgoing);
        }
      } else {
        resetFilter(incoming);
        gain(incoming, gIn);
        await audio.play();
        if (job !== op) return;
        if (outgoing && outgoing !== incoming) clear(outgoing);
        markStarted(incoming);
      }
    } catch (_) {
      if (job !== op) return;
      cancelJob();
      error = '无法播放：' + track.title;
      notify();
      if (queued) pump();
      return;
    }
    if (job !== op) return;
    job = null;
    if (queued) pump();
    else if (current.audio.ended && mode === 'auto') enqueue({ level: mood.level() });
    else warmNext();
  }

  function pump() {
    if (!unlocked || paused || terminal || (mode !== 'manual' && !battle) || !queued || job) return;
    const intent = queued;
    queued = null;
    const standby = decks.find(deck => deck !== current);
    const active = activeTheme();
    const pool = active.pools[intent.level] || [];
    const canReuse = intent.reuse && pool.includes(standby.track?.id) && !recent.includes(standby.track?.id);
    const track = intent.comeback ? TRACK_BY_ID.get(active.comeback[Math.floor(random() * active.comeback.length)])
      : intent.id ? TRACK_BY_ID.get(intent.id) : canReuse ? standby.track : draw(intent.level);
    if (!track || (current?.track === track && !current.audio.ended && !current.audio.paused)) return;
    load(standby, track);
    job = { incoming: standby, outgoing: current, track, dramatic: Boolean(intent.dramatic),
      urgent: Boolean(intent.urgent || intent.comeback),
      useCue: Boolean(intent.dramatic || intent.useCue), fading: false, cancelWait: null };
    void switchTrack(job);
  }

  function enqueue(intent) {
    if (terminal || (!battle && mode !== 'manual')) return;
    queued = intent;
    if (job && !job.fading) cancelJob();
    pump();
  }

  function queueNaturalNext(deck) {
    if (deck !== current || mode !== 'auto' || paused || job || queued || terminal) return;
    if (deck.audio.ended || deck.audio.duration - deck.audio.currentTime <= NEXT_TRACK_LEAD) {
      enqueue({ level: mood.level(), reuse: true });
    }
  }

  function ended(deck) {
    if (deck !== current) return;
    if (mode === 'manual' && !job) paused = true;
    notify();
    queueNaturalNext(deck);
  }

  async function unlock() {
    if (destroyed) return;
    if (ctx?.state === 'closed') releaseAudio();
    if (unlocked) return;
    ctx ||= context();
    const audioCtx = ctx;
    if (!audioCtx) return;
    if (audioCtx.state === 'suspended') {
      try { await audioCtx.resume(); } catch (_) { return; }
    }
    if (destroyed || unlocked || ctx !== audioCtx) return;
    unlocked = true;
    master = ctx.createGain();
    master.gain.value = volume;
    const dest = output ? output() : ctx.destination;   // 宿主主总线：主音量与静音同样作用于配乐
    if (typeof ctx.createAnalyser === 'function') {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
      master.connect(analyser);
      analyser.connect(dest);
    } else {
      master.connect(dest);
    }
    decks = [0, 1].map(() => {
      const audio = createAudio();
      audio.preload = 'auto';
      audio.crossOrigin = 'anonymous';
      const node = ctx.createGain();
      const source = ctx.createMediaElementSource(audio);
      let filter = null;
      if (typeof ctx.createBiquadFilter === 'function') {
        filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 20000;
        filter.Q.value = 0.7;
        source.connect(filter);
        filter.connect(node);
      } else {
        source.connect(node);
      }
      node.connect(master);
      const deck = { audio, gain: node, filter, source, track: null, onEnded: () => ended(deck), onTime: () => queueNaturalNext(deck) };
      audio.addEventListener('ended', deck.onEnded);
      audio.addEventListener('timeupdate', deck.onTime);
      gain(deck, 0);
      return deck;
    });
    pump();
  }

  function stopBattle() {
    battle = settledFrame = current = queued = null;
    terminal = false;
    lastSettlement = null;
    error = null;
    cancelJob();
    for (const deck of decks) clear(deck);
    paused = mode === 'manual';
    notify();
  }

  function startBattle(frame) {
    stopBattle();
    battle = settledFrame = frame;
    terminal = Boolean(frame.terminal);
    mood.reset(frame);
    // 清场会关闭共享混音器上下文，已解锁的配乐随新战斗重建连接。
    if (ctx?.state === 'closed') void unlock();
    if (mode === 'auto') enqueue({ level: mood.level() });
    notify();
  }

  function syncBattle(frame, settlementId = null, beforeFrame, { chargeThreat = false, contactId = null, impactBefore = beforeFrame || settledFrame } = {}) {
    if (!battle || terminal) return;
    battle = frame;
    if (frame.terminal) {
      terminal = true;
      queued = null;
      if (job && !job.fading) cancelJob();
      if (!job) for (const deck of decks) if (deck !== current) clear(deck);
      notify();
      return;
    }
    if (settlementId == null || (lastSettlement != null && settlementId <= lastSettlement)) return;
    lastSettlement = settlementId;
    const result = mood.settle(beforeFrame || settledFrame, frame, { chargeThreat, contactId, impactBefore });
    settledFrame = frame;
    if (mode === 'auto' && !paused) {
      const special = isComeback(current?.track) || isComeback(job?.track) || queued?.comeback;
      if (!special) {
        if (result.urgent) enqueue(result.comeback ? { comeback: true, dramatic: true, urgent: true } : { level: result.level, dramatic: true, urgent: true });
        else if (result.upgraded) enqueue({ level: result.level, dramatic: true, urgent: false });
      }
    }
    notify();
  }

  function selectTrack(id) {
    if (!TRACK_BY_ID.has(id)) return;
    mode = 'manual';
    paused = false;
    error = null;
    enqueue({ id });
    notify();
  }

  function nextTrack() {
    mode = 'manual';
    paused = false;
    error = null;
    enqueue({ level: mood.level() || 'low', useCue: Boolean(current && !current.audio.paused) });
    notify();
  }

  function togglePause() {
    mode = 'manual';
    paused = !paused;
    if (paused) {
      queued = null;
      for (const deck of decks) deck.audio.pause();
      cancelJob();
      for (const deck of decks) if (deck !== current) clear(deck);
    } else if (current && !current.audio.ended) {
      error = null;
      const deck = current;
      deck.audio.play().then(() => { if (current === deck) notify(); }, () => {
        if (current !== deck || paused) return;
        error = '无法播放：' + deck.track.title;
        notify();
      });
    } else if (current) { error = null; enqueue({ id: current.track.id }); }
    else { error = null; enqueue({ level: mood.level() || 'low' }); }
    notify();
  }

  function resumeAuto() {
    mode = 'auto';
    paused = false;
    error = null;
    if (battle && !terminal) {
      const pool = activeTheme().pools[mood.level()] || [];
      if (!current || current.audio.paused || current.audio.ended || !pool.includes(current.track?.id) || job) {
        enqueue({ level: mood.level() });
      } else warmNext();
    }
    notify();
  }

  function setTheme(nextTheme) {
    if (!BGM_THEMES[nextTheme] || nextTheme === theme) return;
    theme = nextTheme;
    recent.length = 0;
    error = null;
    try { storage?.setItem(THEME_KEY, theme); } catch (_) { /* sandbox without storage */ }
    if (paused && current && !activeTheme().tracks.some(t => t.id === current.track?.id)) {
      clear(current);
      current = null;
    }
    if (battle && !terminal && !paused) {
      mode = 'auto';
      enqueue({ level: mood.level() || 'low', useCue: Boolean(current && !current.audio.paused) });
    }
    notify();
  }

  function setVolume(value) {
    volume = Math.max(0, Math.min(1, value));
    if (master) master.gain.value = volume;
    try { storage?.setItem(VOLUME_KEY, String(volume)); } catch (_) { /* sandbox without storage */ }
    notify();
  }

  function sampleSpectrum(bars = 24) {
    if (!analyser || !freqBuf || !current || current.audio.paused || current.audio.ended || volume <= 0) return null;
    analyser.getByteFrequencyData(freqBuf);
    let maxVal = 0;
    for (let i = 0; i < freqBuf.length; i++) if (freqBuf[i] > maxVal) maxVal = freqBuf[i];
    if (maxVal === 0) return null;
    const out = new Array(bars);
    const maxBin = freqBuf.length - 1;
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(maxBin, 1 + Math.round(Math.pow(i / Math.max(1, bars - 1), 1.5) * (maxBin - 1)));
      const tilt = 0.60 + 0.60 * (i / Math.max(1, bars - 1));
      out[i] = Math.min(1, (freqBuf[idx] / 255) * tilt);
    }
    return out;
  }

  function releaseAudio() {
    for (const deck of decks) {
      deck.audio.removeEventListener('ended', deck.onEnded);
      deck.audio.removeEventListener('timeupdate', deck.onTime);
      deck.source.disconnect();
      deck.filter?.disconnect();
      deck.gain.disconnect();
    }
    master?.disconnect();
    analyser?.disconnect();
    decks = [];
    ctx = master = analyser = freqBuf = null;
    unlocked = false;
  }

  function destroy() {
    destroyed = true;
    listeners.clear();
    stopBattle();
    releaseAudio();
  }

  function subscribe(fn) {
    listeners.add(fn);
    fn(state());
    return () => listeners.delete(fn);
  }

  return {
    startBattle, syncBattle, stopBattle, unlock, state, subscribe,
    selectTrack, nextTrack, togglePause, setVolume, setTheme, resumeAuto, sampleSpectrum, destroy,
  };
}
