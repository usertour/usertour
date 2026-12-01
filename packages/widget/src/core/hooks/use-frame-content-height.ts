import { useEffect } from 'react';
import { useFrame } from '@usertour/frame';
import { useSize } from '@usertour/react-use-size';

/**
 * Sizes the enclosing frame to its content, so the surface hugs it. The frame's
 * CSS caps that height to the room the viewport leaves; past the cap, the
 * content scrolls inside the frame instead of being clipped.
 *
 * A scrollbar that takes width (Windows, Linux, macOS set to always show them)
 * narrows the content, and content whose height follows its width (an image at
 * a percentage width) gets shorter. Deciding from that height would let the
 * scrollbar undo its own cause: it shows, the content fits, it goes, the
 * content overflows again. So the decision only looks at the content at the
 * full width, measured without a scrollbar, against the cap. Just past the cap,
 * the narrowed content may then fit under a scrollbar with nothing to scroll:
 * a stable state that hides nothing.
 */
export const useFrameContentHeight = (content: HTMLElement | null) => {
  const { setStyle, document: frameDocument, window: frameWindow } = useFrame();
  // Only a trigger: under a scrollbar, this is the narrowed content's height.
  const height = useSize(content)?.height;

  useEffect(() => {
    if (!content || height === undefined) {
      return;
    }
    const root = frameDocument.documentElement;
    const frame = frameWindow?.frameElement;

    // All in one task: the full-width layout it measures is never painted nor
    // reported to the ResizeObserver, and the frame's size only changes when
    // the content or the cap does.
    const sync = () => {
      root.style.overflowY = 'hidden';
      const fullHeight = content.getBoundingClientRect().height;
      setStyle(`height: ${fullHeight}px !important`);
      // The content's height, or the cap. Computed style, not the box: an enter
      // animation may scale the surface.
      const room = frame
        ? Number.parseFloat(getComputedStyle(frame).height)
        : (frameWindow?.innerHeight ?? fullHeight);
      // A pixel of slack: a frame that fits must never scroll over a sub-pixel
      // difference. `scroll`, not `auto`: just past the cap the narrowed content
      // fits, and the browser would take an `auto` scrollbar off again.
      root.style.overflowY = fullHeight - room > 1 ? 'scroll' : 'hidden';
    };
    sync();
    // The frame's own window resizes whenever the cap changes with the viewport.
    frameWindow?.addEventListener('resize', sync);
    return () => frameWindow?.removeEventListener('resize', sync);
  }, [content, height, setStyle, frameDocument, frameWindow]);
};
