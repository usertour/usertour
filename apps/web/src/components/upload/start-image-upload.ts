import { trackUpload } from '@/hooks/use-pending-uploads';

/** How long to wait for the published image before showing it anyway. */
const PRELOAD_TIMEOUT_MS = 10_000;

export interface StartImageUploadOptions {
  upload: (file: File, signal: AbortSignal) => Promise<string>;
  /** Resolves once the image at `url` is loaded, or loading it has failed. */
  preload: (url: string) => Promise<void>;
  /** The local preview while the upload runs, then undefined. */
  onPreview: (previewUrl: string | undefined) => void;
  onUploaded: (url: string) => void;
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
      await options.preload(url);
      if (!controller.signal.aborted) {
        options.onUploaded(url);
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

export const preloadImage = (url: string): Promise<void> =>
  new Promise((resolve) => {
    const image = new Image();
    const timer = setTimeout(resolve, PRELOAD_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    image.onload = done;
    image.onerror = done;
    image.src = url;
  });
