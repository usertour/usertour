import type { Locator } from '@playwright/test';
import { button, image, modalFlow, paragraph, row } from './content';
import { expect, test } from './fixtures';

/**
 * A step's content frame scrolls once the step is taller than the room it
 * has. Where a scrollbar takes width (Windows, Linux, macOS with a mouse), it
 * narrows the content, and an image at a percentage width gets shorter with
 * it: the layout must not depend on whether a scrollbar was there before.
 */

// Headless Chromium gives scrollbars no width at all; this file needs them to
// take some, as they do on a customer's screen.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

const SCROLLBAR = 15;
// 32px: the cap keeps a 16px margin above and below the modal.
const MARGIN_Y = 32;

const height = async (locator: Locator) => {
  const found = await locator.boundingBox();
  if (!found) {
    throw new Error('the element has no box');
  }
  return found.height;
};

test('a step keeps one layout per room, whatever it had before', async ({ sdk, protocol }) => {
  // A 2:1 image at 100% width: its height follows the width it is given.
  const banner = `data:image/svg+xml,${encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='300'/>",
  )}`;
  await sdk.page.setViewportSize({ width: 1280, height: 1200 });
  await sdk.init();
  await sdk.identify('u1');
  await protocol.push(
    'SetFlowSession',
    modalFlow('session-1', 'flow-1', [
      row({ ...image(banner), width: { type: 'percent', value: 100 } }),
      row(paragraph('Banner step')),
      row(button('Next', [])),
    ]),
  );
  await expect(sdk.frame().getByText('Banner step')).toBeVisible();

  // The same scrollbar width on every platform (macOS would overlay it), and
  // no side padding, which a theme allows: nothing but the content for a
  // scrollbar to sit over.
  const html = sdk.frame().locator('html');
  await html.evaluate((root, width) => {
    const style = root.ownerDocument.createElement('style');
    style.textContent = `::-webkit-scrollbar { width: ${width}px; } .usertour-widget-surface-panel { padding-left: 0 !important; padding-right: 0 !important; }`;
    root.ownerDocument.head.appendChild(style);
  }, SCROLLBAR);
  // The frame follows the wider, taller content once the hook has re-measured it.
  await expect.poll(() => html.evaluate((root) => root.scrollHeight - root.clientHeight)).toBe(0);
  const fullHeight = Math.round(await height(sdk.surface));

  const layout = () =>
    html.evaluate((root) => {
      const view = root.ownerDocument.defaultView as Window;
      const image = root.ownerDocument.querySelector('img') as HTMLImageElement;
      return {
        scrollbar: root.style.overflowY !== 'hidden' && root.clientWidth < view.innerWidth,
        // How far the image runs under the scrollbar.
        covered: Math.max(0, Math.round(image.getBoundingClientRect().right - root.clientWidth)),
        scrollable: root.scrollHeight - root.clientHeight,
      };
    });

  const settledAt = async (room: number) => {
    await sdk.page.setViewportSize({ width: 1280, height: room + MARGIN_Y });
    await expect.poll(async () => Math.round(await height(sdk.surface)) <= room).toBe(true);
    // Settled: once the resize is handled, the same state and no more work, not
    // a state switching back and forth nor one rewritten frame after frame.
    const idle = await html.evaluate(async (root) => {
      const view = root.ownerDocument.defaultView as Window;
      const frame = view.frameElement as HTMLElement;
      const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      await wait(300);
      let resizes = 0;
      let writes = 0;
      const countResize = () => resizes++;
      view.addEventListener('resize', countResize);
      const observer = new MutationObserver((records) => {
        writes += records.length;
      });
      observer.observe(root, { attributes: true, attributeFilter: ['style'] });
      observer.observe(frame, { attributes: true, attributeFilter: ['style'] });
      await wait(600);
      view.removeEventListener('resize', countResize);
      observer.disconnect();
      return { resizes, writes };
    });
    expect(idle).toEqual({ resizes: 0, writes: 0 });
    return layout();
  };

  const fits = { scrollbar: false, covered: 0, scrollable: 0 };
  // 3px short: at the full width the step does not fit. Narrowed by the
  // scrollbar, the image loses 7.5px and the step fits under it, with nothing
  // to scroll; the scrollbar stays, as taking it off would widen the image.
  const justOver = { scrollbar: true, covered: 0, scrollable: 0 };
  const overflows = { scrollbar: true, covered: 0 };

  expect(await settledAt(fullHeight)).toEqual(fits);
  expect(await settledAt(fullHeight - 3)).toEqual(justOver);
  expect(await settledAt(fullHeight - 40)).toMatchObject(overflows);
  expect(await settledAt(fullHeight - 3)).toEqual(justOver);
  expect(await settledAt(fullHeight)).toEqual(fits);
  await expect.poll(async () => Math.round(await height(sdk.surface))).toBe(fullHeight);

  // With a scrollbar, the last block can still be reached.
  await settledAt(fullHeight - 40);
  const next = sdk.frame().getByRole('button', { name: 'Next' });
  await next.scrollIntoViewIfNeeded();
  await expect(next).toBeInViewport({ ratio: 1 });
});
