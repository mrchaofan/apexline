// All geometry is in CSS pixels, shared by drawing, pointer hit testing and
// directional focus. Only the final composited canvas is visible.
export function createCanvasUI(activate, invalidate) {
  let surface, controls = [], semantics = '';
  const ui = {
    width: 0, height: 0, focus: 'drive', hover: null,
    attach(canvas) {
      surface = canvas;
      semantics = '';
    },
    begin(width, height) {
      ui.width = width;
      ui.height = height;
      ui.page = null;
      controls = [];
    },
    hit(id, x, y, w, h, label, options = {}) {
      controls.push({ id, x, y, w, h, label, ...options });
    },
    finish() {
      const usable = controls.filter(c => !c.disabled && !c.pointerOnly && !c.id.startsWith('touch:'));
      if (!usable.some(c => c.id === ui.focus)) {
        ui.focus = (usable.find(c => c.id !== 'back' && !c.id.startsWith('page:')) ?? usable[0])?.id;
        if (ui.focus) invalidate();
      }
      if (ui.hover && !controls.some(c => c.id === ui.hover && !c.disabled)) ui.hover = null;
      if (!surface) return;
      const next = JSON.stringify(controls.map(c => [c.id, c.label, c.disabled, c.value]));
      if (next === semantics) return;
      semantics = next;
      // Canvas fallback descendants expose the same actions to assistive
      // technology. The game's visual controls and hit regions are drawn above.
      const fragment = document.createDocumentFragment();
      for (const c of controls) {
        const button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = -1;
        button.dataset.action = c.id;
        button.disabled = Boolean(c.disabled);
        button.textContent = c.value == null ? c.label : c.label + ' · ' + c.value;
        button.addEventListener('click', () => activate(c.id));
        button.addEventListener('focus', () => { ui.focus = c.id; invalidate(); });
        fragment.append(button);
      }
      surface.replaceChildren(fragment);
    },
    reset(focus = null) {
      ui.focus = focus;
      ui.hover = null;
      controls = [];
    },
    has(id) { return controls.some(c => c.id === id); },
    get(id) { return controls.find(c => c.id === id && !c.disabled); },
    at(x, y) {
      return controls.findLast(c => !c.disabled && x >= c.x && y >= c.y && x < c.x + c.w && y < c.y + c.h);
    },
    cycle(direction) {
      const list = controls.filter(c => !c.disabled && !c.pointerOnly && !c.id.startsWith('touch:'));
      if (!list.length) return;
      const i = list.findIndex(c => c.id === ui.focus);
      const next = i < 0 ? (direction > 0 ? 0 : list.length - 1) : (i + direction + list.length) % list.length;
      ui.select(list[next].id);
    },
    select(id) {
      ui.focus = id;
      ui.hover = null;
      invalidate();
    },
    move(dx, dy) {
      const current = ui.get(ui.focus);
      if (!current) { ui.cycle(1); return; }
      if (dx && current.adjustable) { activate(current.id, dx); return; }
      const cx = current.x + current.w / 2, cy = current.y + current.h / 2;
      let best, score = Infinity;
      for (const c of controls) {
        if (c === current || c.disabled || c.pointerOnly || c.id.startsWith('touch:')) continue;
        const x = c.x + c.w / 2 - cx, y = c.y + c.h / 2 - cy;
        const forward = dx ? x * dx : y * dy;
        if (forward < 1) continue;
        const lateral = Math.abs(dx ? y : x);
        const span = dx ? (current.h + c.h) / 2 : (current.w + c.w) / 2;
        const cost = forward + 0.35 * lateral + 4 * Math.max(0, lateral - span);
        if (cost < score) { score = cost; best = c; }
      }
      if (best) ui.select(best.id);
    },
  };
  return ui;
}
