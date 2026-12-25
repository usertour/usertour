import type { RefObject } from 'react';
import { useCallback, useRef } from 'react';
import { useEvent } from 'react-use';
import { window } from '@usertour/helpers';

import { createClickOutsideTracker } from './toolbar-popover-utils';

/**
 * Hook to detect clicks outside of specified elements
 * Supports multiple refs and Radix Popover detection
 */
export const useClickOutside = (
  refs: RefObject<HTMLElement | null>[],
  onClickOutside: () => void,
  enabled = true,
) => {
  const trackerRef = useRef<ReturnType<typeof createClickOutsideTracker> | null>(null);
  if (!trackerRef.current) {
    trackerRef.current = createClickOutsideTracker();
  }

  const handleMouseDown = useCallback(
    (event: Event) => {
      trackerRef.current?.onPointerDown(refs, event);
    },
    [refs],
  );

  const handleMouseUp = useCallback(() => {
    trackerRef.current?.onPointerUp();
  }, []);

  const handleKeyDown = useCallback(() => {
    trackerRef.current?.onKeyDown();
  }, []);

  const handleClickOutside = useCallback(
    (event: Event) => {
      if (trackerRef.current?.shouldTriggerClickOutside(refs, event, enabled)) {
        onClickOutside();
      }
    },
    [refs, onClickOutside, enabled],
  );

  // Capture mousedown so dragging inside a popover/editor and releasing outside
  // does not misclassify the trailing click on document.body as an outside click.
  useEvent('mousedown', handleMouseDown, window, { capture: true });
  useEvent('mouseup', handleMouseUp, window, { capture: true });
  useEvent('keydown', handleKeyDown, window, { capture: true });
  useEvent('click', handleClickOutside, window, { capture: false });
};
