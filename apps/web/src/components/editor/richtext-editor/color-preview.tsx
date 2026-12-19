import { createContext, type PropsWithChildren, useCallback, useContext, useState } from 'react';
import { Range, Text, type NodeEntry } from 'slate';
import { useSlateStatic } from 'slate-react';

type ColorPreview = [string | null, (color: string | null) => void];
const ColorPreviewContext = createContext<ColorPreview | null>(null);

export function ColorPreviewProvider({ children }: PropsWithChildren) {
  const state = useState<string | null>(null);
  return <ColorPreviewContext.Provider value={state}>{children}</ColorPreviewContext.Provider>;
}

export function useColorPreview() {
  const value = useContext(ColorPreviewContext);
  if (!value) throw new Error('useColorPreview requires ColorPreviewProvider');
  return value;
}

export function useColorPreviewDecoration() {
  const editor = useSlateStatic();
  const [colorPreview] = useColorPreview();
  // Decorations affect rendering only. Dragging must not mutate Slate marks,
  // create undo entries, or flatten a selection with several original colors.
  return useCallback(
    ([node, path]: NodeEntry) => {
      if (!colorPreview || !editor.selection || !Text.isText(node)) return [];
      const selection = Range.intersection(editor.selection, {
        anchor: { path, offset: 0 },
        focus: { path, offset: node.text.length },
      });
      return selection && !Range.isCollapsed(selection)
        ? [{ ...selection, color: colorPreview }]
        : [];
    },
    [colorPreview, editor],
  );
}
