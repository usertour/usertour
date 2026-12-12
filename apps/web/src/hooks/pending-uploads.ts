import { useSyncExternalStore } from 'react';

// The editor and publish dialog can live in different React subtrees.
const counts = new Map<string, number>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const hasPendingUploads = (contentId?: string) => !!contentId && counts.has(contentId);

export const usePendingUploads = (contentId?: string) =>
  useSyncExternalStore(subscribe, () => hasPendingUploads(contentId));

export function startPreview(file: File, contentId?: string) {
  const url = URL.createObjectURL(file);
  const controller = new AbortController();
  if (contentId) {
    counts.set(contentId, (counts.get(contentId) ?? 0) + 1);
    for (const listener of listeners) listener();
  }
  const dispose = () => {
    if (controller.signal.aborted) return;
    controller.abort();
    URL.revokeObjectURL(url);
    if (!contentId) return;
    const remaining = (counts.get(contentId) ?? 1) - 1;
    if (remaining) counts.set(contentId, remaining);
    else counts.delete(contentId);
    for (const listener of listeners) listener();
  };
  return { url, signal: controller.signal, dispose };
}
