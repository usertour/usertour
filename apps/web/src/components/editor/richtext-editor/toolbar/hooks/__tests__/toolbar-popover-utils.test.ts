import {
  createClickOutsideTracker,
  isEventInsideRefs,
  isInsideToolbarPopover,
  TOOLBAR_POPOVER_DATA_ATTR,
} from '../toolbar-popover-utils';

type MockElement = {
  attributes: Record<string, string>;
  parent: MockElement | null;
  hasAttribute: (name: string) => boolean;
  getAttribute: (name: string) => string | null;
  closest: (selector: string) => MockElement | null;
  contains: (other: unknown) => boolean;
};

function makeElement(
  attributes: Record<string, string> = {},
  parent: MockElement | null = null,
): MockElement {
  const el: MockElement = {
    attributes,
    parent,
    hasAttribute: (name) => name in el.attributes,
    getAttribute: (name) => el.attributes[name] ?? null,
    closest: (selector) => {
      let cur: MockElement | null = el;
      while (cur) {
        if (
          selector === `[${TOOLBAR_POPOVER_DATA_ATTR}]` &&
          cur.hasAttribute(TOOLBAR_POPOVER_DATA_ATTR)
        ) {
          return cur;
        }
        cur = cur.parent;
      }
      return null;
    },
    contains: (other) => {
      let cur = other as MockElement | null;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parent;
      }
      return false;
    },
  };
  return el;
}

describe('toolbar-popover-utils', () => {
  it('recognizes a detached click target inside a toolbar popover via composedPath', () => {
    const popover = makeElement({ [TOOLBAR_POPOVER_DATA_ATTR]: '' });
    const button = makeElement({}, popover);
    const svg = makeElement({}, button);

    // Capture path at dispatch time, then detach svg (as React does when toggling icons on click)
    const composedPath = [svg, button, popover] as unknown as EventTarget[];
    svg.parent = null;

    expect(svg.closest(`[${TOOLBAR_POPOVER_DATA_ATTR}]`)).toBeNull();
    expect(isInsideToolbarPopover(svg as unknown as Element, composedPath)).toBe(true);
  });

  it('recognizes a detached click target inside a watched ref via composedPath', () => {
    const toolbar = makeElement();
    const icon = makeElement({}, toolbar);

    const composedPath = [icon, toolbar] as unknown as EventTarget[];
    icon.parent = null;

    const toolbarRef = { current: toolbar as unknown as HTMLElement };
    expect(toolbar.contains(icon)).toBe(false);
    expect(isEventInsideRefs([toolbarRef], icon as unknown as Element, composedPath)).toBe(true);
  });

  it('returns false for clicks outside both refs and toolbar popovers', () => {
    const toolbar = makeElement();
    const outside = makeElement();
    const composedPath = [outside] as unknown as EventTarget[];
    const toolbarRef = { current: toolbar as unknown as HTMLElement };

    expect(isEventInsideRefs([toolbarRef], outside as unknown as Element, composedPath)).toBe(
      false,
    );
    expect(isInsideToolbarPopover(outside as unknown as Element, composedPath)).toBe(false);
  });

  it('does not treat unrelated open Radix elements (data-state="open") as toolbar popovers', () => {
    const accordion = makeElement({ 'data-state': 'open' });
    const trigger = makeElement({}, accordion);
    const icon = makeElement({}, trigger);

    const composedPath = [icon, trigger, accordion] as unknown as EventTarget[];
    expect(isInsideToolbarPopover(icon as unknown as Element, composedPath)).toBe(false);

    // Also when the clicked icon inside the external accordion is unmounted on click
    icon.parent = null;
    expect(isInsideToolbarPopover(icon as unknown as Element, composedPath)).toBe(false);
  });

  it('falls back to target.closest when composedPath is unavailable', () => {
    const popover = makeElement({ [TOOLBAR_POPOVER_DATA_ATTR]: '' });
    const child = makeElement({}, popover);

    expect(isInsideToolbarPopover(child as unknown as Element)).toBe(true);
  });

  it('ignores trailing click on document.body after dragging from a toolbar popover and releasing outside', () => {
    const toolbar = makeElement();
    const body = makeElement();
    const popover = makeElement({ [TOOLBAR_POPOVER_DATA_ATTR]: '' }, body);
    const colorArea = makeElement({}, popover);
    const toolbarRef = { current: toolbar as unknown as HTMLElement };
    const tracker = createClickOutsideTracker();

    // Pointer starts inside ColorArea inside the portaled toolbar popover
    tracker.onPointerDown([toolbarRef], {
      target: colorArea as unknown as EventTarget,
      composedPath: () => [colorArea, popover, body] as unknown as EventTarget[],
    });

    // Pointer is released outside the popover, so browser dispatches click on document.body
    const trailingClick = {
      target: body as unknown as EventTarget,
      composedPath: () => [body] as unknown as EventTarget[],
    };
    expect(tracker.shouldTriggerClickOutside([toolbarRef], trailingClick, true)).toBe(false);

    // A subsequent genuine outside click still triggers click-outside
    tracker.onPointerDown([toolbarRef], {
      target: body as unknown as EventTarget,
      composedPath: () => [body] as unknown as EventTarget[],
    });
    expect(tracker.shouldTriggerClickOutside([toolbarRef], trailingClick, true)).toBe(true);
  });

  it('keeps drag protection active if a key such as Shift is pressed mid-drag', () => {
    const toolbar = makeElement();
    const body = makeElement();
    const popover = makeElement({ [TOOLBAR_POPOVER_DATA_ATTR]: '' }, body);
    const colorArea = makeElement({}, popover);
    const toolbarRef = { current: toolbar as unknown as HTMLElement };
    const tracker = createClickOutsideTracker();

    tracker.onPointerDown([toolbarRef], {
      target: colorArea as unknown as EventTarget,
      composedPath: () => [colorArea, popover, body] as unknown as EventTarget[],
    });
    // Pressing Shift while still holding the pointer button should not cancel drag tracking
    tracker.onKeyDown();
    tracker.onPointerUp();

    const trailingClick = {
      target: body as unknown as EventTarget,
      composedPath: () => [body] as unknown as EventTarget[],
    };
    expect(tracker.shouldTriggerClickOutside([toolbarRef], trailingClick, true)).toBe(false);
  });

  it('resets pointer-down state on keydown after pointer release so keyboard clicks outside still dismiss the toolbar', () => {
    const toolbar = makeElement();
    const outsideButton = makeElement();
    const popover = makeElement({ [TOOLBAR_POPOVER_DATA_ATTR]: '' });
    const colorArea = makeElement({}, popover);
    const toolbarRef = { current: toolbar as unknown as HTMLElement };
    const tracker = createClickOutsideTracker();

    // Drag started inside popover and ended without dispatching a click
    tracker.onPointerDown([toolbarRef], {
      target: colorArea as unknown as EventTarget,
      composedPath: () => [colorArea, popover] as unknown as EventTarget[],
    });
    tracker.onPointerUp();

    // User then navigates with keyboard and activates an external button
    tracker.onKeyDown();
    const keyboardClick = {
      target: outsideButton as unknown as EventTarget,
      composedPath: () => [outsideButton] as unknown as EventTarget[],
    };
    expect(tracker.shouldTriggerClickOutside([toolbarRef], keyboardClick, true)).toBe(true);
  });
});
