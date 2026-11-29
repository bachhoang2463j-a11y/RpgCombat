// 气泡挂在当前实例的卡片或棋盘头像上，跟随镜头和卡片位置。
export function createDialogueBubbles(root, anchorOf) {
  const doc = root.ownerDocument, win = doc.defaultView;
  const layer = doc.createElement('div');
  layer.className = 't-dialogue-layer';
  layer.setAttribute('aria-live', 'polite');
  root.append(layer);
  const lines = new Map();
  let pending = null, frame = 0;

  function position() {
    frame = 0;
    for (const bubble of [...lines.values(), pending].filter(Boolean)) {
      const rect = anchorOf(bubble.id)?.getBoundingClientRect();
      const visible = rect?.width && rect?.height && rect.right > 0 && rect.left < win.innerWidth && rect.bottom > 0 && rect.top < win.innerHeight;
      bubble.el.style.visibility = visible ? 'visible' : 'hidden';
      if (!visible) continue;
      const width = bubble.el.offsetWidth, height = bubble.el.offsetHeight;
      const x = Math.max(8, Math.min(win.innerWidth - width - 8, (rect.left + rect.right - width) / 2));
      const y = Math.max(8, rect.top - height - 5);
      bubble.el.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    }
    if (lines.size || pending) frame = win.requestAnimationFrame(position);
  }
  function make(speaker, text, kind) {
    if (!anchorOf(speaker.id)) return null;
    const el = doc.createElement('div');
    el.className = 't-dialogue-bubble t-dialogue-' + kind;
    el.dataset.speakerId = speaker.id;
    const heading = doc.createElement('b'), speech = doc.createElement('div');
    heading.textContent = speaker.label; speech.textContent = text;
    el.append(heading, speech); layer.append(el);
    if (!frame) frame = win.requestAnimationFrame(position);
    return { id: speaker.id, el, timer: 0 };
  }
  function remove(bubble) {
    if (!bubble) return;
    clearTimeout(bubble.timer);
    bubble.el.remove();
  }
  function show(speaker, text, kind = speaker.side === 'enemy' ? 'enemy' : 'ally') {
    const bubble = make(speaker, text, kind);
    if (!bubble) return;
    remove(lines.get(speaker.id));
    lines.set(speaker.id, bubble);
    bubble.timer = setTimeout(() => { remove(bubble); lines.delete(speaker.id); }, kind === 'player' ? 5000 : 6000);
  }
  function thinking(speaker) {
    remove(pending);
    pending = speaker ? make(speaker, '思考中…', 'thinking') : null;
  }
  function clear() {
    for (const bubble of lines.values()) remove(bubble);
    lines.clear(); thinking(null);
    if (frame) win.cancelAnimationFrame(frame);
    frame = 0;
  }
  return { show, thinking, clear };
}
