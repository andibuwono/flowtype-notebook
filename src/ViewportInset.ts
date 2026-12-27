/** Track the visual viewport so FlowType surfaces can sit above the virtual keyboard. */
export const VIEWPORT_EVENT = 'flowtype:viewport';

function editingElement(): boolean {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (active.matches('textarea,input:not([type=checkbox]):not([type=radio]),[contenteditable=true]')) return true;
  if (active.closest('[contenteditable=true],.cm-editor')) return true;
  return false;
}

/** Pixels between the layout viewport bottom and the visible visual viewport bottom.
 * Browser chrome/URL-bar differences are ignored; only an editing keyboard moves FlowType UI. */
export function keyboardInset(): number {
  if (typeof window === 'undefined') return 0;
  const viewport = window.visualViewport;
  const layout = window.innerHeight || document.documentElement.clientHeight || 0;
  const height = viewport?.height ?? layout;
  const top = viewport?.offsetTop ?? 0;
  const inset = Math.max(0, Math.round(layout - (top + height)));
  if (inset < 80 || !editingElement()) return 0;
  return inset;
}

/** Install visual-viewport CSS variables and a shared event for keyboard animations. */
export function installViewportInset(): () => void {
  const root = document.documentElement;
  let frame = 0;
  const timers = new Set<number>();
  const apply = () => {
    frame = 0;
    const viewport = window.visualViewport;
    const inset = keyboardInset();
    const active = inset > 0;
    const height = active ? Math.round(viewport?.height ?? window.innerHeight) : null;
    const top = active ? Math.round(viewport?.offsetTop ?? 0) : 0;
    root.style.setProperty('--ft-keyboard-inset', `${inset}px`);
    root.style.setProperty('--ft-visual-height', height === null ? '100dvh' : `${height}px`);
    root.style.setProperty('--ft-visual-top', `${top}px`);
    window.dispatchEvent(new CustomEvent(VIEWPORT_EVENT));
  };
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(apply);
  };
  // Mobile browsers report the keyboard inset over a few frames, and some only on focus changes.
  const settle = () => {
    schedule();
    for (const delay of [60, 180, 360]) {
      const id = window.setTimeout(schedule, delay);
      timers.add(id);
      window.setTimeout(() => timers.delete(id), delay + 10);
    }
  };
  window.addEventListener('resize', settle);
  window.addEventListener('orientationchange', settle);
  window.visualViewport?.addEventListener('resize', settle);
  window.visualViewport?.addEventListener('scroll', schedule);
  document.addEventListener('focusin', settle, true);
  document.addEventListener('focusout', settle, true);
  apply();
  return () => {
    window.removeEventListener('resize', settle);
    window.removeEventListener('orientationchange', settle);
    window.visualViewport?.removeEventListener('resize', settle);
    window.visualViewport?.removeEventListener('scroll', schedule);
    document.removeEventListener('focusin', settle, true);
    document.removeEventListener('focusout', settle, true);
    for (const id of timers) window.clearTimeout(id);
    timers.clear();
    if (frame) cancelAnimationFrame(frame);
    root.style.removeProperty('--ft-keyboard-inset');
    root.style.removeProperty('--ft-visual-height');
    root.style.removeProperty('--ft-visual-top');
  };
}
