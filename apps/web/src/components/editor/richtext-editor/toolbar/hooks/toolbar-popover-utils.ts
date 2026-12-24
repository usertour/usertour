import type { RefObject } from 'react';

/**
 * Data attribute to identify toolbar popovers
 * Used to distinguish toolbar popovers from other popovers in the page
 */
export const TOOLBAR_POPOVER_DATA_ATTR = 'data-toolbar-popover';

/**
 * Check if an event target is inside a toolbar popover.
 * Toolbar popovers are rendered via Portal, so they're not in the toolbar DOM tree.
 * Checking `eventPath` (`event.composedPath()`) preserves detection even when a
 * React click handler synchronously unmounts the clicked icon/node before the
 * native event finishes bubbling to `window`.
 */
export const isInsideToolbarPopover = (
  target: Element | null,
  eventPath?: readonly EventTarget[],
): boolean => {
  if (eventPath && eventPath.length > 0) {
    return eventPath.some((entry) => {
      const element = entry as Partial<Element> | null;
      return (
        typeof element?.hasAttribute === 'function' &&
        element.hasAttribute(TOOLBAR_POPOVER_DATA_ATTR)
      );
    });
  }

  return Boolean(target?.closest?.(`[${TOOLBAR_POPOVER_DATA_ATTR}]`));
};

/**
 * Check if an event originated inside any of the given container refs, using
 * `event.composedPath()` first so detached click targets remain recognized.
 */
export const isEventInsideRefs = (
  refs: readonly RefObject<HTMLElement | null>[],
  target: Element | null,
  eventPath?: readonly EventTarget[],
): boolean => {
  return refs.some((ref) => {
    const node = ref.current;
    if (!node) return false;
    if (eventPath?.includes(node)) return true;
    return target ? node.contains(target as Node) : false;
  });
};

export type ToolbarPointerEvent = Pick<Event, 'target'> & {
  composedPath?: () => EventTarget[];
};

/**
 * Check if an event originated inside any of the given container refs or a
 * portaled toolbar popover.
 */
export const isEventInsideToolbarContext = (
  refs: readonly RefObject<HTMLElement | null>[],
  event: ToolbarPointerEvent,
): boolean => {
  const target = event.target as Element | null;
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  return isEventInsideRefs(refs, target, path) || isInsideToolbarPopover(target, path);
};

/**
 * Track whether a pointer press originated inside the toolbar context so that
 * dragging from a portaled toolbar popover (e.g. ColorArea or ColorInput) and
 * releasing outside does not treat the browser's trailing `click` on
 * `document.body` as an outside click.
 */
export const createClickOutsideTracker = () => {
  let pointerDownInside = false;
  let pointerPressed = false;

  return {
    onPointerDown(refs: readonly RefObject<HTMLElement | null>[], event: ToolbarPointerEvent) {
      pointerPressed = true;
      pointerDownInside = isEventInsideToolbarContext(refs, event);
    },
    onPointerUp() {
      pointerPressed = false;
    },
    onKeyDown() {
      if (!pointerPressed) {
        pointerDownInside = false;
      }
    },
    shouldTriggerClickOutside(
      refs: readonly RefObject<HTMLElement | null>[],
      event: ToolbarPointerEvent,
      enabled: boolean,
    ): boolean {
      const startedInside = pointerDownInside;
      pointerDownInside = false;
      pointerPressed = false;
      if (!enabled || startedInside) return false;
      return !isEventInsideToolbarContext(refs, event);
    },
  };
};
