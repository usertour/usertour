'use client';

import { EditorThemeContext, useColorPicker } from '@/components/themes/use-color-picker';
import { EDITOR_RICH_ACTION_CONTENT } from '@usertour/constants';
import { convertSettings, parseColorInput } from '@usertour/helpers';
import { ColorPickerPanel } from '@usertour/ui';
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ReactEditor, useSlate } from 'slate-react';
import { getTextProps, removeTextProps, setTextProps } from '../../../lib/text';
import { useColorPreview } from '../../color-preview';
import { usePopperEditorContext } from '../../editor';
import { ICON_SIZE } from '../toolbar.styles';
import type { ColorToolbarItemConfig } from '../toolbar.types';
import { ToolbarPopoverItem } from './toolbar-popover-item';

interface ColorButtonProps {
  config: ColorToolbarItemConfig;
}

const readInheritedColor = (editor: ReactEditor): string | undefined => {
  if (!editor.selection) return undefined;
  try {
    // A mark lives on the leaf. Its parent still inherits the block/link color.
    const [node] = ReactEditor.toDOMPoint(editor, editor.selection.anchor);
    const text = node.parentElement?.closest('[data-slate-node="text"]');
    return text ? parseColorInput(getComputedStyle(text).color) : undefined;
  } catch {
    return undefined;
  }
};

export const ColorButton = memo(({ config }: ColorButtonProps) => {
  const editor = useSlate();
  const { zIndex } = usePopperEditorContext();
  const [colorPreview, setColorPreview] = useColorPreview();
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [inherited, setInherited] = useState<string>();
  const theme = useContext(EditorThemeContext);
  const settings = useMemo(
    () => (open && theme ? convertSettings(theme) : undefined),
    [open, theme],
  );
  const picker = useColorPicker(settings);
  const fallback = inherited ?? settings?.mainColor.color ?? '#000000';
  const currentColor = getTextProps(editor, 'color') || fallback;
  const Icon = config.icon;
  const anchorKey = editor.selection
    ? `${editor.selection.anchor.path.join(',')}:${editor.selection.anchor.offset}`
    : '';

  // Keep the trigger indicator synced with the selected block/link color even
  // while the popover is closed or selection moves via keyboard.
  useLayoutEffect(() => {
    setInherited(readInheritedColor(editor));
  }, [editor, anchorKey, editor.children, theme, open]);

  // The floating toolbar can disappear on deselection without a popover close event.
  useEffect(() => () => setColorPreview(null), [setColorPreview]);

  const handleOpenChange = (next: boolean) => {
    if (next) {
      setSession((count) => count + 1);
      setInherited(readInheritedColor(editor));
    } else {
      setColorPreview(null);
    }
    setOpen(next);
  };

  return (
    <ToolbarPopoverItem
      tooltip={config.tooltip}
      ariaLabel={config.ariaLabel}
      open={open}
      onOpenChange={handleOpenChange}
      popoverZIndex={zIndex + EDITOR_RICH_ACTION_CONTENT}
      popoverContent={
        <ColorPickerPanel
          key={session}
          {...picker}
          color={currentColor}
          autoColor={fallback}
          showAutoButton
          onPreview={setColorPreview}
          onChange={(auto, color) => {
            handleOpenChange(false);
            if (auto) removeTextProps(editor, 'color');
            else if (color) setTextProps(editor, 'color', color);
          }}
        />
      }
    >
      <div className="flex flex-col items-center justify-center h-full">
        <Icon size={ICON_SIZE.COLOR} />
        <div
          className="w-4 h-0.5 rounded-sm"
          style={{ backgroundColor: colorPreview ?? currentColor }}
        />
      </div>
    </ToolbarPopoverItem>
  );
});

ColorButton.displayName = 'ColorButton';
