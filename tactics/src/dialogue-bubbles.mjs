// 气泡挂在当前实例的卡片或棋盘头像上，跟随镜头和卡片位置；目标在屏幕外时停靠顶部安全区并带单位图标。
export function createDialogueBubbles(root, anchorOf, {
  unitOf,
  allyIntervalMs = 1500,
  now = () => Date.now(),
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = id => clearTimeout(id),
} = {}) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const layer = doc.createElement('div');
  layer.className = 't-dialogue-layer';
  layer.setAttribute('aria-live', 'polite');
  root.append(layer);
  const lines = new Map();
  const allyQueue = [];
  const delayTimers = new Set();
  let pending = null, frame = 0, allyTimer = 0, lastAllyShownAt = -Infinity;

  function resolveUnit(speaker) {
    const u = unitOf?.(speaker.id);
    return {
      name: u?.name || speaker.name || '',
      side: speaker.side || u?.side || 'ally',
      emoji: speaker.emoji || u?.emoji || '',
      avatarUrl: speaker.avatarUrl || u?.avatarUrl || '',
    };
  }
  function createIconEl(info) {
    const icon = doc.createElement('span');
    icon.className = 't-dialogue-icon' + (info.side === 'enemy' ? ' t-dialogue-icon-enemy' : '');
    icon.setAttribute('aria-hidden', 'true');
    if (info.emoji) {
      icon.classList.add('t-face-emoji');
      icon.textContent = info.emoji;
    } else if (info.avatarUrl) {
      const img = doc.createElement('img');
      img.src = info.avatarUrl;
      img.alt = '';
      img.draggable = false;
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => { img.remove(); icon.textContent = info.side === 'enemy' ? '👾' : '👤'; });
      icon.appendChild(img);
    } else {
      icon.textContent = info.side === 'enemy' ? '👾' : '👤';
    }
    return icon;
  }
  function topSafeZone() {
    const vw = win.innerWidth || 1280;
    const rail = root.querySelector('#turn-order-rail')?.getBoundingClientRect();
    const topbar = root.querySelector('#tactics-topbar')?.getBoundingClientRect();
    const left = Math.max(10, rail?.width ? rail.right + 10 : 10);
    const rightLimit = topbar?.width && topbar.top < 72 ? topbar.left - 10 : vw - 10;
    if (rightLimit - left >= 240) return { left, right: rightLimit, top: 12 };
    return { left: Math.max(10, left), right: vw - 10, top: topbar?.height ? topbar.bottom + 8 : 48 };
  }
  function position() {
    frame = 0;
    const vw = win.innerWidth || 1280, vh = win.innerHeight || 720;
    const offscreen = [];
    for (const bubble of [...lines.values(), pending].filter(Boolean)) {
      const rect = anchorOf(bubble.id)?.getBoundingClientRect();
      const inView = !!(rect?.width && rect?.height && rect.right > 4 && rect.left < vw - 4 && rect.bottom > 4 && rect.top < vh - 4);
      bubble.el.style.visibility = 'visible';
      if (!inView) {
        bubble.el.classList.add('t-dialogue-offscreen');
        offscreen.push(bubble);
        continue;
      }
      bubble.el.classList.remove('t-dialogue-offscreen');
      const width = bubble.el.offsetWidth, height = bubble.el.offsetHeight;
      const x = Math.max(8, Math.min(vw - width - 8, (rect.left + rect.right - width) / 2));
      const y = Math.max(8, rect.top - height - 8);
      bubble.el.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
    }
    if (offscreen.length) {
      const zone = topSafeZone();
      const maxWidth = Math.max(220, zone.right - zone.left);
      const rows = [];
      let row = { items: [], width: 0, height: 0 };
      for (const bubble of offscreen) {
        const w = bubble.el.offsetWidth || 180, h = bubble.el.offsetHeight || 48;
        const nextW = row.items.length ? row.width + 8 + w : w;
        if (row.items.length && nextW > maxWidth) {
          rows.push(row);
          row = { items: [{ bubble, w, h }], width: w, height: h };
        } else {
          row.items.push({ bubble, w, h });
          row.width = nextW;
          row.height = Math.max(row.height, h);
        }
      }
      if (row.items.length) rows.push(row);
      let y = zone.top;
      for (const r of rows) {
        let x = zone.left + Math.max(0, (maxWidth - r.width) / 2);
        for (const item of r.items) {
          item.bubble.el.style.transform = 'translate3d(' + Math.round(x) + 'px,' + Math.round(y) + 'px,0)';
          x += item.w + 8;
        }
        y += r.height + 6;
      }
    }
    if (lines.size || pending) frame = win.requestAnimationFrame(position);
  }
  function make(speaker, text, kind) {
    const info = resolveUnit(speaker);
    if (!anchorOf(speaker.id) && !unitOf?.(speaker.id)) return null;
    const el = doc.createElement('div');
    el.className = 't-dialogue-bubble t-dialogue-' + kind;
    el.dataset.speakerId = speaker.id;
    const card = doc.createElement('div');
    card.className = 't-dialogue-card';
    const icon = createIconEl(info);
    const body = doc.createElement('div');
    body.className = 't-dialogue-body';
    const head = doc.createElement('div');
    head.className = 't-dialogue-head';
    const heading = doc.createElement('b');
    heading.textContent = info.name || speaker.label || '';
    const offTag = doc.createElement('span');
    offTag.className = 't-dialogue-offtag';
    offTag.textContent = '屏幕外';
    head.append(heading, offTag);
    const speech = doc.createElement('div');
    speech.className = 't-dialogue-text';
    if (kind === 'thinking') {
      speech.innerHTML = '<span class="t-think-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>思索中</span>';
    } else {
      speech.textContent = text;
    }
    body.append(head, speech);
    card.append(icon, body);
    el.appendChild(card);
    layer.append(el);
    if (!frame) frame = win.requestAnimationFrame(position);
    return { id: speaker.id, el, timer: 0, fadeTimer: 0 };
  }
  function remove(bubble) {
    if (!bubble) return;
    clearTimer(bubble.timer);
    clearTimer(bubble.fadeTimer);
    bubble.el.remove();
  }
  function presentNow(speaker, text, kind) {
    const bubble = make(speaker, text, kind);
    if (!bubble) return false;
    remove(lines.get(speaker.id));
    lines.set(speaker.id, bubble);
    const ttl = kind === 'player' ? 5000 : 6000;
    bubble.fadeTimer = setTimer(() => bubble.el.classList.add('t-dialogue-leaving'), Math.max(0, ttl - 240));
    bubble.timer = setTimer(() => { remove(bubble); lines.delete(speaker.id); }, ttl);
    return true;
  }
  function pumpAllyQueue() {
    if (allyTimer) { clearTimer(allyTimer); allyTimer = 0; }
    const current = now();
    while (allyQueue.length) {
      const next = allyQueue[0];
      const readyAt = Math.max(lastAllyShownAt + allyIntervalMs, next.readyAt);
      if (current < readyAt) {
        allyTimer = setTimer(pumpAllyQueue, readyAt - current);
        return;
      }
      allyQueue.shift();
      if (presentNow(next.speaker, next.text, next.kind)) {
        lastAllyShownAt = now();
      }
    }
  }
  function show(speaker, text, kind = resolveUnit(speaker).side === 'enemy' ? 'enemy' : 'ally', delayMs = 0) {
    if (kind === 'enemy') {
      if (delayMs > 0) {
        const id = setTimer(() => { delayTimers.delete(id); presentNow(speaker, text, kind); }, delayMs);
        delayTimers.add(id);
        return;
      }
      presentNow(speaker, text, kind);
      return;
    }
    if (kind === 'player' && delayMs <= 0) {
      if (presentNow(speaker, text, kind)) {
        lastAllyShownAt = now();
        if (allyQueue.length) pumpAllyQueue();
      }
      return;
    }
    // 我方多角色发言通过排队严格保证前一个出现后至少间隔 allyIntervalMs 才展示下一个
    const item = { speaker, text, kind, readyAt: now() + Math.max(0, delayMs) };
    const idx = allyQueue.findIndex(q => q.readyAt > item.readyAt);
    if (idx >= 0) allyQueue.splice(idx, 0, item);
    else allyQueue.push(item);
    pumpAllyQueue();
  }
  function thinking(speaker) {
    remove(pending);
    pending = speaker ? make(speaker, '思考中…', 'thinking') : null;
  }
  function clear() {
    if (allyTimer) { clearTimer(allyTimer); allyTimer = 0; }
    allyQueue.length = 0;
    lastAllyShownAt = -Infinity;
    for (const id of delayTimers) clearTimer(id);
    delayTimers.clear();
    for (const bubble of lines.values()) remove(bubble);
    lines.clear(); thinking(null);
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
  }
  return { show, thinking, clear };
}
