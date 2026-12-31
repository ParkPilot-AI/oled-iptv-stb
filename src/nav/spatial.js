// Deterministic 2D spatial focus engine.
//
// - Any element with [data-focusable] is a focus target (tabIndex=-1, real DOM focus).
// - Focus moves to the geometrically best candidate in the pressed direction
//   inside the current *scope* (modals push a scope; nothing outside is reachable).
// - [data-focus-group="name"] remembers its last focused child, so leaving and
//   re-entering a column/row/rail restores your position.
// - [data-focus-trap="up,down"] on a group keeps those directions inside it
//   (lists don't "fall out" sideways when you hit the end).
// - [data-nav-<dir>="none"|"<css selector>"] on an element overrides a direction.
// - If the focused element disappears (virtualised list, view change), the
//   element nearest to the last focused rectangle is recovered.
// - [data-nav-rows] (Home / Movies / TV): its [data-row] carousels are navigated
//   by row, not by geometry — ▲▼ go to the previous / next row (never skipping one
//   or jumping into the spotlight while the rows slide), ◀▶ to the previous / next
//   card in the row, stopping at its end. See rowMove().

// Disabled controls (Focusable disabled → data-disabled) are never focus targets.
export const SEL = '[data-focusable]:not([data-disabled])';
const scopes = [];
const memory = new Map();
let lastRect = null;
// The content button focused just before the side menu was entered (▶ returns to it).
let beforeSide = null;

export const currentScope = () => (scopes.length ? scopes[scopes.length - 1].el : document.body);

export function pushScope(el) {
  const entry = { el, restore: document.activeElement };
  scopes.push(entry);
  return () => {
    const i = scopes.indexOf(entry);
    if (i === -1) return;
    scopes.splice(i, 1);
    if (i === scopes.length && entry.restore?.isConnected) focusEl(entry.restore);
  };
}

const isVisible = (el) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

export const focusables = (scope = currentScope()) => [...scope.querySelectorAll(SEL)].filter(isVisible);
const groupEl = (el) => el.closest('[data-focus-group]');
const groupName = (el) => groupEl(el)?.getAttribute('data-focus-group') || null;

export function focusEl(el, { scroll = true } = {}) {
  if (!el) return false;
  el.focus({ preventScroll: true });
  const g = groupName(el);
  if (g) memory.set(g, el);
  if (scroll) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  lastRect = el.getBoundingClientRect();
  return true;
}

export function rememberedIn(group) {
  const el = memory.get(group);
  return el?.isConnected ? el : null;
}

export function focusFirst(root = currentScope()) {
  const auto = [...root.querySelectorAll(`${SEL}[data-autofocus]`)].find(isVisible);
  return focusEl(auto || focusables(root)[0]);
}

export function focusGroup(group, root = currentScope()) {
  const mem = rememberedIn(group);
  if (mem && root.contains(mem) && isVisible(mem)) return focusEl(mem);
  const g = root.querySelector(`[data-focus-group="${CSS.escape(group)}"]`);
  if (!g) return false;
  const def = g.querySelector(`${SEL}[data-focus-default]`);
  return def && isVisible(def) ? focusEl(def) : focusFirst(g);
}

export function focusByKey(key, root = currentScope()) {
  const el = root.querySelector(`[data-focus-key="${CSS.escape(key)}"]`);
  return el ? focusEl(el) : false;
}

function nearestTo(rect, list) {
  if (!rect) return null;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let best = null;
  let bd = Infinity;
  for (const el of list) {
    const r = el.getBoundingClientRect();
    const d = Math.hypot(r.left + r.width / 2 - cx, r.top + r.height / 2 - cy);
    if (d < bd) {
      bd = d;
      best = el;
    }
  }
  return best;
}

/** Lower is better; Infinity = not in that direction. */
export function score(a, b, dir) {
  const acx = a.left + a.width / 2;
  const acy = a.top + a.height / 2;
  const bcx = b.left + b.width / 2;
  const bcy = b.top + b.height / 2;
  let primary;
  let orthoGap;
  let orthoCenter;
  switch (dir) {
    case 'right':
      if (!(bcx > acx + 1 && b.left >= a.right - a.width * 0.3)) return Infinity;
      primary = Math.max(0, b.left - a.right);
      orthoGap = Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
      orthoCenter = Math.abs(bcy - acy);
      break;
    case 'left':
      if (!(bcx < acx - 1 && b.right <= a.left + a.width * 0.3)) return Infinity;
      primary = Math.max(0, a.left - b.right);
      orthoGap = Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
      orthoCenter = Math.abs(bcy - acy);
      break;
    case 'down':
      if (!(bcy > acy + 1 && b.top >= a.bottom - a.height * 0.3)) return Infinity;
      primary = Math.max(0, b.top - a.bottom);
      orthoGap = Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
      orthoCenter = Math.abs(bcx - acx);
      break;
    case 'up':
      if (!(bcy < acy - 1 && b.bottom <= a.top + a.height * 0.3)) return Infinity;
      primary = Math.max(0, a.top - b.bottom);
      orthoGap = Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right));
      orthoCenter = Math.abs(bcx - acx);
      break;
    default:
      return Infinity;
  }
  return primary + orthoGap * 6 + orthoCenter * 0.15;
}

/** In a row: the card nearest `rect` horizontally, preferring cards on screen. */
export function pickInRow(rect, cards, viewW = Infinity) {
  if (!cards.length) return null;
  const cx = rect.left + rect.width / 2;
  const on = cards.filter((c) => c.r.right > 0 && c.r.left < viewW);
  const pool = on.length ? on : cards;
  let best = pool[0];
  let bd = Infinity;
  for (const c of pool) {
    const d = Math.abs(c.r.left + c.r.width / 2 - cx);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best.el;
}

/**
 * Row navigation inside [data-nav-rows]. Returns true (moved or stayed on purpose),
 * or null to fall back to geometry (side menu, the spotlight from the first row…).
 */
function rowMove(cur, dir, scope) {
  const host = cur.closest('[data-nav-rows]');
  if (!host || !scope.contains(host)) return null;
  const rows = [...host.querySelectorAll('[data-row]')].filter((r) => focusables(r).length);
  const row = cur.closest('[data-row]');
  const viewW = window.innerWidth;
  const cardsOf = (r) => focusables(r).map((el) => ({ el, r: el.getBoundingClientRect() }));
  const enterRow = (target) => {
    // The row's remembered card if it's on screen, else the one in the same column.
    const g = target.querySelector('[data-focus-group]')?.getAttribute('data-focus-group');
    const mem = g && rememberedIn(g);
    if (mem && target.contains(mem) && isVisible(mem)) {
      const m = mem.getBoundingClientRect();
      if (m.right > 0 && m.left < viewW) return focusEl(mem);
    }
    return focusEl(pickInRow(cur.getBoundingClientRect(), cardsOf(target), viewW));
  };
  if (!row) {
    // Spotlight buttons / tabs: ▼ goes to what's below them in the header, else row 1.
    if (dir !== 'down' || !rows.length) return null;
    const r = cur.getBoundingClientRect();
    const head = focusables(host).filter((el) => el !== cur && !el.closest('[data-row]') && score(r, el.getBoundingClientRect(), 'down') < Infinity);
    if (head.length) return null;
    return enterRow(rows[0]);
  }
  const cards = focusables(row);
  const i = cards.indexOf(cur);
  if (dir === 'left' || dir === 'right') {
    const next = cards[i + (dir === 'right' ? 1 : -1)];
    if (next) return focusEl(next);
    // End of the row: stay. Start of the row: straight to the side menu, never into
    // a card of another row that happens to sit further left.
    return dir === 'right' ? true : toSide(scope);
  }
  const ri = rows.indexOf(row);
  const target = rows[ri + (dir === 'down' ? 1 : -1)];
  if (target) return enterRow(target);
  if (dir === 'down') return true; // last row
  // Above the first row: the spotlight buttons / tabs (nearest one), if any.
  const r = cur.getBoundingClientRect();
  const head = focusables(host)
    .filter((el) => !el.closest('[data-row]'))
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter((c) => c.r.bottom <= r.top + 1);
  if (!head.length) return null;
  const lowest = Math.max(...head.map((c) => c.r.bottom));
  return focusEl(pickInRow(r, head.filter((c) => c.r.bottom >= lowest - 4)));
}

/** Into the side menu at the current section (or where it was left); stays put if there's none. */
function toSide(scope) {
  const side = scope.querySelector('[data-focus-side]');
  if (!side) return true;
  const g = side.getAttribute('data-focus-group') || side.querySelector('[data-focus-group]')?.getAttribute('data-focus-group');
  const active = side.querySelector(`${SEL}.is-active`);
  if (active && isVisible(active)) return focusEl(active);
  return (g && focusGroup(g, scope)) || focusFirst(side) || true;
}

/**
 * ▶ from the side menu: back to the button you left it from, if it's still there;
 * otherwise the nearest button to the right of the menu's icon column. (The open
 * menu covers the left of the page, so measuring from its full width would skip
 * past the first button, e.g. Home's "Featured" tab.)
 */
function fromSideRight(cur, scope) {
  if (beforeSide?.isConnected && scope.contains(beforeSide) && isVisible(beforeSide) && !beforeSide.closest('[data-focus-side]')) return focusEl(beforeSide);
  const r = cur.getBoundingClientRect();
  const icon = cur.querySelector('svg')?.getBoundingClientRect();
  const from = icon ? { left: r.left, right: icon.right, top: r.top, bottom: r.bottom, width: icon.right - r.left, height: r.height } : r;
  let best = null;
  let bestScore = Infinity;
  for (const el of focusables(scope)) {
    if (el.closest('[data-focus-side]')) continue;
    const s = score(from, el.getBoundingClientRect(), 'right');
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }
  return best ? focusEl(best) : false;
}

export function move(dir) {
  const scope = currentScope();
  const cur = document.activeElement;
  if (!cur || !cur.matches?.(SEL) || !scope.contains(cur) || !isVisible(cur)) {
    const list = focusables(scope);
    return focusEl(nearestTo(lastRect, list) || list[0]);
  }
  if (!cur.getAttribute(`data-nav-${dir}`) && !cur.closest('[data-focus-side]')) {
    const moved = rowMove(cur, dir, scope);
    if (moved != null) return moved;
  }
  if (dir === 'right' && !cur.getAttribute('data-nav-right') && cur.closest('[data-focus-side]')) return fromSideRight(cur, scope);

  const override = cur.getAttribute(`data-nav-${dir}`);
  if (override === 'none') return false;
  if (override) {
    const t = scope.querySelector(override);
    if (t) return focusEl(t);
  }

  const curGroup = groupEl(cur);
  const trapped = curGroup?.getAttribute('data-focus-trap')?.split(',').includes(dir);
  const pool = trapped ? focusables(curGroup) : focusables(scope);

  const r = cur.getBoundingClientRect();
  let best = null;
  let bestScore = Infinity;
  const fromSide = !!cur.closest('[data-focus-side]');
  for (const el of pool) {
    if (el === cur) continue;
    // The side menu is entered with Left only, never by moving up/down the page.
    if (!fromSide && dir !== 'left' && el.closest('[data-focus-side]')) continue;
    const s = score(r, el.getBoundingClientRect(), dir);
    if (s < bestScore) {
      bestScore = s;
      best = el;
    }
  }
  if (!best) return false;

  // Entering a different group restores that group's remembered element
  // (or its [data-focus-default] child the first time).
  const bg = groupName(best);
  if (bg && bg !== groupName(cur)) {
    const mem = rememberedIn(bg) || groupEl(best).querySelector('[data-focus-default]');
    if (mem && mem !== best && scope.contains(mem) && isVisible(mem) && score(r, mem.getBoundingClientRect(), dir) < Infinity) {
      best = mem;
    }
  }
  return focusEl(best);
}

/**
 * Nothing focused (the focused button was re-rendered away, or the window just got
 * focus back): focus the button nearest to where focus last was. True if it did.
 */
export function recoverFocus() {
  const a = document.activeElement;
  const scope = currentScope();
  if (a && a !== document.body && a.matches?.(SEL) && scope.contains(a) && isVisible(a)) return false;
  // Something else legitimately has focus (a text field, the screensaver…).
  if (a && a !== document.body && !a.matches?.(SEL) && document.contains(a)) return false;
  const list = focusables(scope);
  const el = nearestTo(lastRect, list) || list[0];
  if (!el) return false;
  focusEl(el, { scroll: false });
  return true;
}

/** Track focus changes made by clicks/programmatic focus too. */
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (e) => {
    const el = e.target;
    if (el?.matches?.(SEL)) {
      const prev = e.relatedTarget;
      if (el.closest('[data-focus-side]') && prev?.matches?.(SEL) && !prev.closest('[data-focus-side]')) beforeSide = prev;
      const g = groupName(el);
      if (g) memory.set(g, el);
      lastRect = el.getBoundingClientRect();
    }
  });
}
