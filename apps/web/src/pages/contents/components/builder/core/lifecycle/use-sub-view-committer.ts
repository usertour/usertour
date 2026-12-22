import { isEqual } from '@usertour/helpers';
import { useEffect, useRef } from 'react';
import { useBuilderMethods } from '@/pages/contents/components/builder/core/access/use-builder-methods';
import { useBuilderStore } from '@/pages/contents/components/builder/core/access/use-builder-store';

export interface UseSubViewCommitterOptions<T> {
  /**
   * The active sub-view's local draft buffer, or null/undefined before it has
   * been seeded. The first non-nullish value seen after mount (or a `resetKey`
   * change) becomes the clean baseline; any divergence marks the sub-view
   * dirty so `BuilderLeaveGuard` protects it.
   */
  draft: T | null | undefined;
  /** Changes when the sub-view switches to another entity (step / tab / block / item id). */
  resetKey?: string | number | null;
  /**
   * Validates and commits the draft into `currentVersion` WITHOUT navigating
   * out of the sub-view. Returns true on commit (or no-op), false when
   * validation failed so the user stays in the sub-view to fix it.
   */
  commit: () => boolean;
}

export const useSubViewCommitter = <T>(options: UseSubViewCommitterOptions<T>) => {
  const { draft, resetKey, commit } = options;
  const { setSubViewCommitter } = useBuilderMethods();
  const setSubViewDirty = useBuilderStore((s) => s.setSubViewDirty);

  const commitRef = useRef(commit);
  commitRef.current = commit;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const resetKeyRef = useRef(resetKey);
  resetKeyRef.current = resetKey;
  const baselineRef = useRef<{ key: string | number | null | undefined; value: T } | null>(null);

  useEffect(() => {
    if (baselineRef.current && baselineRef.current.key !== resetKey) {
      baselineRef.current = null;
    }
    if (draft == null) {
      setSubViewDirty(false);
      return;
    }
    if (baselineRef.current === null) {
      baselineRef.current = { key: resetKey, value: structuredClone(draft) };
      setSubViewDirty(false);
      return;
    }
    setSubViewDirty(!isEqual(draft, baselineRef.current.value));
  }, [draft, resetKey, setSubViewDirty]);

  useEffect(() => {
    setSubViewCommitter(() => {
      const currentDraft = draftRef.current;
      const dirty =
        currentDraft != null &&
        baselineRef.current !== null &&
        !isEqual(currentDraft, baselineRef.current.value);
      if (!dirty) {
        return true;
      }
      const committed = commitRef.current();
      if (committed) {
        baselineRef.current = {
          key: resetKeyRef.current,
          value: structuredClone(currentDraft),
        };
        setSubViewDirty(false);
      }
      return committed;
    });
    return () => {
      setSubViewCommitter(null);
      setSubViewDirty(false);
    };
  }, [setSubViewCommitter, setSubViewDirty]);
};
