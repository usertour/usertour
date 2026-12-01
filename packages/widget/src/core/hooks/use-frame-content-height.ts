import { useEffect } from 'react';
import { useFrame } from '@usertour/frame';

/**
 * Sizes the enclosing frame to its content, so the surface hugs it. The frame's
 * CSS caps that height to the viewport; when the cap applies, the content
 * scrolls inside the frame instead of being clipped.
 */
export const useFrameContentHeight = (height: number | undefined) => {
  const { setStyle, document: frameDocument, window: frameWindow } = useFrame();

  useEffect(() => {
    if (height === undefined) {
      return;
    }
    setStyle(`height: ${height}px !important`);

    // Explicit rather than left to the browser: a frame that fits its content
    // must never show a scrollbar over a sub-pixel difference.
    const syncOverflow = () => {
      const root = frameDocument.documentElement;
      const frameHeight = frameWindow?.innerHeight ?? height;
      if (height - frameHeight > 1) {
        root.style.overflowY = 'auto';
        return;
      }
      if (root.style.overflowY !== 'auto') {
        root.style.overflowY = 'hidden';
        return;
      }
      // A scrollbar that takes width (Windows, Linux, macOS with a mouse)
      // narrows the content, and content whose height follows its width (an
      // image at a percentage width, wrapped text) gets shorter: it may fit only
      // because of the scrollbar. Without it, it would widen, overflow and
      // bring the scrollbar back, flickering on and off for good. So check at
      // the full width, in the same task (nothing is painted, nor reported to
      // the ResizeObserver), and keep the scrollbar if it would still overflow.
      root.style.overflowY = 'hidden';
      if (root.scrollHeight - root.clientHeight > 1) {
        root.style.overflowY = 'auto';
      }
    };
    syncOverflow();
    // The frame's own window resizes whenever the cap changes with the viewport.
    frameWindow?.addEventListener('resize', syncOverflow);
    return () => frameWindow?.removeEventListener('resize', syncOverflow);
  }, [height, setStyle, frameDocument, frameWindow]);
};
