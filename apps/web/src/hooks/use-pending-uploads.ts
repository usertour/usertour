import { useSyncExternalStore } from 'react';

// Uploads still running in this tab. One count is enough: only one editing
// page is mounted at a time, and an uploader aborts and releases its upload
// when it unmounts, so the count never outlives the page that started it.
let pendingUploads = 0;
const listeners = new Set<() => void>();

// Closing or reloading the tab would drop the upload, so the browser asks
// first while any upload runs — on every page, without each page wiring it.
const warnBeforeUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
};

const notify = () => {
  if (typeof window !== 'undefined') {
    if (pendingUploads > 0) {
      window.addEventListener('beforeunload', warnBeforeUnload);
    } else {
      window.removeEventListener('beforeunload', warnBeforeUnload);
    }
  }
  for (const listener of listeners) {
    listener();
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const hasPendingUploads = (): boolean => pendingUploads > 0;

/** Counts one upload as running. The returned release may be called more than once. */
export const trackUpload = (): (() => void) => {
  pendingUploads += 1;
  notify();
  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    pendingUploads -= 1;
    notify();
  };
};

/** Whether an upload is running; saving, publishing and leaving wait for it. */
export const useHasPendingUploads = (): boolean =>
  useSyncExternalStore(subscribe, hasPendingUploads);
