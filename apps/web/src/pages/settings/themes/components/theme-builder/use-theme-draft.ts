import {
  convertSettings,
  cuid,
  deriveThemeAutoColors,
  mergeThemeDefaultSettings,
  parseColorInput,
} from '@usertour/helpers';
import type { RulesCondition, ThemeTypesSetting, ThemeVariation } from '@usertour/types';
import isEqual from 'fast-deep-equal';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cloneDeep, getPath, setPath } from './draft-util';

// Color fields that feed into derived `autoHover` / `autoActive` state caches.
const AUTO_COLOR_TRIGGERS = new Set([
  'brandColor.background',
  'brandColor.color',
  'mainColor.background',
  'buttons.primary.textColor.color',
  'buttons.primary.backgroundColor.background',
  'buttons.primary.border.color.color',
  'buttons.secondary.textColor.color',
  'buttons.secondary.backgroundColor.background',
  'buttons.secondary.border.color.color',
]);

// A preview and a committed edit must derive the exact same hover/active colors,
// matching the server's `deriveThemeAutoColors` so base color edits keep all
// dependent button state caches in sync.
export function updateThemeField(settings: ThemeTypesSetting, path: string, value: unknown) {
  const next = setPath(settings, path, value);
  return AUTO_COLOR_TRIGGERS.has(path) ? deriveThemeAutoColors(next) : next;
}

export interface UseThemeDraftArgs {
  initialBase: ThemeTypesSetting;
  initialVariations: ThemeVariation[];
  activeVariationId: string | null;
}

export interface UseThemeDraftResult {
  base: ThemeTypesSetting;
  variations: ThemeVariation[];
  activeSettings: ThemeTypesSetting;
  // activeSettings post-`convertSettings`: every "Auto" sentinel resolved to a
  // concrete color, used by ColorField to display the Auto fallback color.
  finalSettings: ThemeTypesSetting;
  activeVariation: ThemeVariation | null;
  setField: (path: string, value: unknown) => void;
  getField: <T = unknown>(path: string) => T | undefined;
  addVariation: (name?: string) => string;
  removeVariation: (id: string) => void;
  renameVariation: (id: string, name: string) => void;
  updateVariationConditions: (id: string, conditions: RulesCondition[]) => void;
  // Reorder variations by id. The list order is semantic — first match wins
  // when multiple variations' conditions are true at runtime.
  reorderVariations: (fromIndex: number, toIndex: number) => void;
  reset: () => void;
  markSaved: () => void;
  hasUnsavedChanges: boolean;
}

interface Snapshot {
  base: ThemeTypesSetting;
  variations: ThemeVariation[];
}

const HEX_COLOR_RE = /^\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\s*$/i;
// Derived state-color caches written lazily by updateThemeField; never user-edited.
const DERIVED_KEYS = new Set(['autoHover', 'autoActive']);

const normalizeHexAndStripDerived = (value: unknown): unknown => {
  if (typeof value === 'string') {
    return HEX_COLOR_RE.test(value)
      ? (parseColorInput(value) ?? value.trim().toLowerCase())
      : value;
  }
  if (Array.isArray(value)) {
    return value.map(normalizeHexAndStripDerived);
  }
  if (value && typeof value === 'object') {
    const normalized: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (DERIVED_KEYS.has(key)) continue;
      normalized[key] = normalizeHexAndStripDerived(entry);
    }
    return normalized;
  }
  return value;
};

// Compare both stored intent (without derived autoHover/autoActive caches) and
// the resolved output of `convertSettings`: reverting an Auto button field
// stays clean even when autoHover/autoActive keys were lazily added, while any
// actual rendered hover/active change on a legacy stale theme still reads dirty.
const normalizeSettingsForDiff = (settings: ThemeTypesSetting) => ({
  intent: normalizeHexAndStripDerived(settings),
  resolved: normalizeHexAndStripDerived(convertSettings(settings)),
});

export const normalizeDraftSnapshot = (snapshot: Snapshot) => ({
  base: normalizeSettingsForDiff(snapshot.base),
  variations: snapshot.variations.map((v) => ({
    ...v,
    settings: normalizeSettingsForDiff(v.settings),
  })),
});

const cloneSnapshot = (s: Snapshot): Snapshot => ({
  base: cloneDeep(s.base),
  variations: cloneDeep(s.variations),
});

// Themes saved before a schema field existed will lack that key in the DB row.
// Merging defaults at draft init guarantees the editable draft always has the
// full structure, so schema `visibleWhen` predicates can read nested paths
// directly without optional chaining for every newly added field.
const hydrateVariations = (variations: ThemeVariation[]): ThemeVariation[] =>
  variations.map((v) => ({ ...v, settings: mergeThemeDefaultSettings(v.settings) }));

export function useThemeDraft({
  initialBase,
  initialVariations,
  activeVariationId,
}: UseThemeDraftArgs): UseThemeDraftResult {
  const initial: Snapshot = useMemo(
    () => ({
      base: mergeThemeDefaultSettings(initialBase),
      variations: hydrateVariations(initialVariations),
    }),
    [initialBase, initialVariations],
  );

  const [base, setBase] = useState<ThemeTypesSetting>(() => cloneDeep(initial.base));
  const [variations, setVariations] = useState<ThemeVariation[]>(() =>
    cloneDeep(initial.variations),
  );
  const [baseline, setBaseline] = useState<Snapshot>(() => cloneSnapshot(initial));

  // Reset drafts when the upstream theme reference changes (refetch / theme switch).
  const initialRef = useRef(initial);
  useEffect(() => {
    if (initialRef.current !== initial) {
      initialRef.current = initial;
      setBase(cloneDeep(initial.base));
      setVariations(cloneDeep(initial.variations));
      setBaseline(cloneSnapshot(initial));
    }
  }, [initial]);

  const activeVariation = useMemo(
    () => (activeVariationId ? (variations.find((v) => v.id === activeVariationId) ?? null) : null),
    [activeVariationId, variations],
  );

  const activeSettings = activeVariation ? activeVariation.settings : base;

  const setField = useCallback(
    (path: string, value: unknown) => {
      if (activeVariationId === null) {
        setBase((prev) => updateThemeField(prev, path, value));
      } else {
        setVariations((prev) =>
          prev.map((v) => {
            if (v.id !== activeVariationId) return v;
            return { ...v, settings: updateThemeField(v.settings, path, value) };
          }),
        );
      }
    },
    [activeVariationId],
  );

  const getField = useCallback(
    <T>(path: string): T | undefined => getPath(activeSettings, path) as T | undefined,
    [activeSettings],
  );

  const finalSettings = useMemo(() => convertSettings(activeSettings), [activeSettings]);

  // Seed new variations from the current Base, not from `defaultSettings`.
  // Variations are deltas off Base for a specific audience — starting from
  // factory defaults would wipe out everything the author has tuned in
  // Base and force them to redo it before they can begin diverging. To
  // duplicate an existing variation, that's a separate explicit action.
  const addVariation = useCallback(
    (name?: string): string => {
      const id = cuid();
      const next: ThemeVariation = {
        id,
        name: name ?? '',
        conditions: [],
        settings: cloneDeep(base),
      };
      setVariations((prev) => {
        const fallbackName = name ?? `Variation ${prev.length + 1}`;
        return [...prev, { ...next, name: next.name || fallbackName }];
      });
      return id;
    },
    [base],
  );

  const removeVariation = useCallback((id: string) => {
    setVariations((prev) => prev.filter((v) => v.id !== id));
  }, []);

  const renameVariation = useCallback((id: string, name: string) => {
    setVariations((prev) => prev.map((v) => (v.id === id ? { ...v, name } : v)));
  }, []);

  const updateVariationConditions = useCallback((id: string, conditions: RulesCondition[]) => {
    setVariations((prev) => prev.map((v) => (v.id === id ? { ...v, conditions } : v)));
  }, []);

  const reorderVariations = useCallback((fromIndex: number, toIndex: number) => {
    setVariations((prev) => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    setBase(cloneDeep(baseline.base));
    setVariations(cloneDeep(baseline.variations));
  }, [baseline]);

  const markSaved = useCallback(() => {
    setBaseline({ base: cloneDeep(base), variations: cloneDeep(variations) });
  }, [base, variations]);

  // Deep equality (order-insensitive) instead of JSON.stringify so that
  // server-side key reordering doesn't read as a dirty change. Variations
  // are stored as JSONB, which Postgres normalizes alphabetically — keys
  // we constructed in insertion order come back rearranged, so the same
  // data round-trips with a different stringification. JSON.stringify
  // would flag that as dirty even though the values are identical;
  // fast-deep-equal compares the values themselves and reports clean.
  // Normalize hex casing and ignore derived autoHover/autoActive caches so
  // reverting a color back to its original value returns the draft to clean.
  const normalizedBaseline = useMemo(() => normalizeDraftSnapshot(baseline), [baseline]);

  const hasUnsavedChanges = useMemo(() => {
    return !isEqual(normalizeDraftSnapshot({ base, variations }), normalizedBaseline);
  }, [base, variations, normalizedBaseline]);

  return {
    base,
    variations,
    activeSettings,
    finalSettings,
    activeVariation,
    setField,
    getField,
    addVariation,
    removeVariation,
    renameVariation,
    updateVariationConditions,
    reorderVariations,
    reset,
    markSaved,
    hasUnsavedChanges,
  };
}
