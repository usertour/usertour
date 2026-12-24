import type { RefObject } from 'react';

/**
 * Data attribute to identify toolbar popovers
 * Used to distinguish toolbar popovers from other popovers in the page
 */
export const TOOLBAR_POPOVER_DATA_ATTR = 'data-toolbar-popover';

const isToolbarPopoverElement = (
  node: unknown,
  toolbarRef?: RefObject<HTMLElement | null>,
): boolean => {
  if (!node || typeof node !== 'object') {
    return false;
  }
  const element = node as Partial<Element>;
  if (
    typeof element.hasAttribute === 'function' &&
    element.hasAttribute(TOOLBAR_POPOVER_DATA_ATTR)
  ) {
    return true;
  }
  if (
    typeof element.getAttribute === 'function' &&
    element.getAttribute('data-state') === 'open' &&
    !toolbarRef?.current?.contains(element as Node)
  ) {
    return true;
  }
  return false;
};

/**
 * Check if an event target is inside a toolbar popover.
 * Toolbar popovers are rendered via Portal, so they're not in the toolbar DOM tree.
 * Checking `eventPath` (`event.composedPath()`) preserves detection even when a
 * React click handler synchronously unmounts the clicked icon/node before the
 * native event finishes bubbling to `window`.
 */
export const isInsideToolbarPopover = (
  target: Element | null,
  toolbarRef?: RefObject<HTMLElement | null>,
  eventPath?: readonly EventTarget[],
): boolean => {
  if (eventPath && eventPath.length > 0) {
    for (const entry of eventPath) {
      if (isToolbarPopoverElement(entry, toolbarRef)) {
        return true;
      }
    }
  }

  if (!target) {
    return false;
  }

  // Fallback when composedPath is unavailable or empty:
  // Check for toolbar-specific popover data attribute
  const toolbarPopover = target.closest?.(`[${TOOLBAR_POPOVER_DATA_ATTR}]`);
  if (toolbarPopover) {
    return true;
  }

  // Fallback: Check for open Radix UI components that are not inside the toolbar
  // This is a safety net in case data-toolbar-popover attribute is missing
  // Only consider it a toolbar popover if it's not inside the toolbar ref (meaning it's in a Portal)
  const openPopover = target.closest?.('[data-state="open"]');
  if (openPopover && !toolbarRef?.current?.contains(openPopover as Node)) {
    // If it's an open component outside the toolbar, it's likely a Portal popover
    return true;
  }

  return false;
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
