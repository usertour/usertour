import { trackUpload } from '@/hooks/use-pending-uploads';

/** How long to wait for the published image before showing it anyway. */
const PRELOAD_TIMEOUT_MS = 10_000;

export interface StartImageUploadOptions {
  upload: (file: File, signal: AbortSignal) => Promise<string>;
  /** Resolves `true` once the image at `url` loaded, or `false` on error / timeout. */
  preload: (url: string) => Promise<boolean>;
  /** The local preview while the upload runs, then undefined. */
  onPreview: (previewUrl: string | undefined) => void;
  onUploaded: (url: string, preloaded: boolean) => void;
  onError: (error: unknown) => void;
}

/**
 * Uploads `file` while showing it from memory. The preview URL is only ever
 * passed to `onPreview`, never to `onUploaded`, so a `blob:` URL can't end
 * up in saved data. The published URL is handed over once that image has
 * loaded, so the preview doesn't blink out while it downloads. Aborting
 * stops the upload and its callbacks, and releases it at once.
 */
export const startImageUpload = (file: File, options: StartImageUploadOptions) => {
  const controller = new AbortController();
  const previewUrl = URL.createObjectURL(file);
  const release = trackUpload();
  const end = () => {
    release();
    URL.revokeObjectURL(previewUrl);
  };

  options.onPreview(previewUrl);
  void (async () => {
    try {
      const url = await options.upload(file, controller.signal);
      const preloaded = await options.preload(url);
      if (!controller.signal.aborted) {
        options.onUploaded(url, preloaded);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        options.onError(error);
      }
    } finally {
      if (!controller.signal.aborted) {
        end();
        options.onPreview(undefined);
      }
    }
  })();

  return {
    abort: () => {
      if (!controller.signal.aborted) {
        controller.abort();
        end();
      }
    },
  };
};

export const preloadImage = (url: string): Promise<boolean> =>
  new Promise((resolve) => {
    const image = new Image();
    const finish = (loaded: boolean) => {
      clearTimeout(timer);
      resolve(loaded);
    };
    const timer = setTimeout(() => finish(false), PRELOAD_TIMEOUT_MS);
    image.onload = () => finish(true);
    image.onerror = () => finish(false);
    image.src = url;
  });
