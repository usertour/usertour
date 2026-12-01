import { useEffect } from 'react';
import { useFrame } from '@usertour/frame';
import { useSize } from '@usertour/react-use-size';
import { WidgetClass } from '../class-names';

/**
 * Sizes the enclosing frame to its content, so the surface hugs it. The frame's
 * CSS caps that height to the room the viewport leaves; past the cap, the
 * content scrolls inside the frame instead of being clipped.
 *
 * A scrollbar that takes width (Windows, Linux, macOS set to always show them)
 * narrows the content, and content whose height follows its width (an image at
 * a percentage width) gets shorter: whether the content fits depends on the
 * scrollbar the answer adds or removes. So every pass measures the content both
 * without and with a scrollbar, against the cap itself, never against what the
 * last pass left. It lands on the same layout whatever came before:
 *
 * - it fits at the full width: no scrollbar;
 * - it fits only once narrowed by a scrollbar: no scrollbar, but the room one
 *   takes is kept as an empty gutter, so the content keeps the width it fits at;
 * - it overflows even narrowed: a scrollbar.
 */
export const useFrameContentHeight = (content: HTMLElement | null) => {
  const { setStyle, document: frameDocument, window: frameWindow } = useFrame();
  const height = useSize(content)?.height;

  useEffect(() => {
    if (!content || height === undefined) {
      return;
    }
    const root = frameDocument.documentElement;
    const frame = frameWindow?.frameElement;
    const panel =
      content.closest(`.${WidgetClass.surfacePanel}`) ??
      content.querySelector(`.${WidgetClass.surfacePanel}`);

    // All in one task: the states it goes through to measure are never
    // painted, nor reported to the ResizeObserver.
    const sync = () => {
      root.style.overflowY = 'hidden';
      root.style.paddingRight = '';
      root.style.backgroundColor = '';
      const fullHeight = content.getBoundingClientRect().height;
      setStyle(`height: ${fullHeight}px !important`);
      // The frame's height once asked for the full-width content: the content,
      // or the cap. Computed style, not the box: an enter animation may scale it.
      const room = frame
        ? Number.parseFloat(getComputedStyle(frame).height)
        : (frameWindow?.innerHeight ?? fullHeight);
      // A pixel of slack: a frame that fits must never scroll over a sub-pixel difference.
      if (fullHeight - room <= 1) {
        return;
      }

      root.style.overflowY = 'scroll';
      const scrollbarWidth = (frameWindow?.innerWidth ?? root.clientWidth) - root.clientWidth;
      const narrowHeight = content.getBoundingClientRect().height;
      if (scrollbarWidth > 0 && narrowHeight - room <= 1) {
        root.style.overflowY = 'hidden';
        root.style.paddingRight = `${scrollbarWidth}px`;
        // The gutter lies outside the panel: give it the panel's background
        // rather than whatever is behind the frame.
        if (panel) {
          root.style.backgroundColor = getComputedStyle(panel).backgroundColor;
        }
        setStyle(`height: ${narrowHeight}px !important`);
        return;
      }
      root.style.overflowY = 'auto';
    };
    sync();
    // The frame's own window resizes whenever the cap changes with the viewport.
    frameWindow?.addEventListener('resize', sync);
    return () => frameWindow?.removeEventListener('resize', sync);
  }, [content, height, setStyle, frameDocument, frameWindow]);
};
