import type { ThemeTypesSetting } from '@usertour/types';
import { useColorPicker } from '@/components/themes/use-color-picker';
import {
  createContext,
  type PropsWithChildren,
  useContext,
  useCallback,
  useState,
  useMemo,
} from 'react';
import { updateThemeField } from './use-theme-draft';

interface BuilderContextValue {
  // Raw, editable settings: drives `visibleWhen` predicates and stores 'Auto'
  // sentinels picked by the user.
  activeSettings: ThemeTypesSetting;
  // Settings post-`convertSettings`: every Auto sentinel resolved to a real
  // color. Used by ColorField to display the Auto fallback color, and by
  // schema fields' optional `autoFallback` overrides.
  finalSettings: ThemeTypesSetting;
  getField: <T = unknown>(path: string) => T | undefined;
  setField: (path: string, value: unknown) => void;
  isReadOnly: boolean;
  // Whether the project's plan unlocks custom CSS / custom fonts. When false,
  // schema fields flagged `requiresCustomCss` render an upsell instead of an
  // editor. Purely the UI affordance — the server strips customCss when
  // shipping the theme to the SDK regardless.
  canUseCustomCss: boolean;
}

interface BuilderControls extends BuilderContextValue {
  colorPicker: ReturnType<typeof useColorPicker>;
  previewColor: (path: string, color: string | null) => void;
}

const BuilderContext = createContext<BuilderControls | null>(null);

// Only the preview pane subscribes to transient changes. Dragging a color
// should neither re-render the entire inspector nor touch the saved draft.
const ColorPreviewContext = createContext<ThemeTypesSetting | null>(null);

export function BuilderProvider({
  value,
  children,
}: PropsWithChildren<{ value: BuilderContextValue }>) {
  const { activeSettings, finalSettings } = value;
  const colorPicker = useColorPicker(finalSettings);
  const [preview, setPreview] = useState<{
    source: ThemeTypesSetting;
    path: string;
    color: string;
  } | null>(null);
  const previewColor = useCallback(
    (path: string, color: string | null) => {
      setPreview((prev) => {
        if (color === null) return prev?.path === path ? null : prev;
        return { source: activeSettings, path, color };
      });
    },
    [activeSettings],
  );
  const previewSettings = useMemo(
    () =>
      preview?.source === activeSettings
        ? updateThemeField(activeSettings, preview.path, preview.color)
        : null,
    [activeSettings, preview],
  );
  const controls = useMemo(
    () => ({ ...value, colorPicker, previewColor }),
    [value, colorPicker, previewColor],
  );
  return (
    <BuilderContext.Provider value={controls}>
      <ColorPreviewContext.Provider value={previewSettings}>
        {children}
      </ColorPreviewContext.Provider>
    </BuilderContext.Provider>
  );
}

export const usePreviewSettings = (settings: ThemeTypesSetting) =>
  useContext(ColorPreviewContext) ?? settings;

export function useBuilderContext(): BuilderControls {
  const ctx = useContext(BuilderContext);
  if (!ctx) {
    throw new Error('useBuilderContext must be used inside <BuilderProvider>');
  }
  return ctx;
}
