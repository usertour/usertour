'use client';

import { IconArrowBackUp } from '@tabler/icons-react';
import { StorageKeys } from '@usertour/constants';
import { parseColorInput } from '@usertour/helpers';
import { useEffect, useMemo, useState } from 'react';
import { Button } from '../../primitives/button';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../../primitives/tabs';
import { TooltipProvider } from '../../primitives/tooltip';
import { ColorArea } from './color-area';
import { ColorInput } from './color-input';
import { ColorPalette } from './color-palette';
import { RecentColors } from './recent-colors';
import type { ColorPickerPanelProps } from './types';
import { getRecentColors, removeRecentColor, saveRecentColor } from './utils';

export function ColorPickerPanel({
  color,
  autoColor,
  showAutoButton,
  userId,
  labels,
  themeColors,
  onPreview,
  onChange,
}: ColorPickerPanelProps) {
  const storageKey = userId
    ? `${StorageKeys.COLOR_PICKER_RECENT}-${userId}`
    : StorageKeys.COLOR_PICKER_RECENT;
  const normalizedColor = parseColorInput(color) ?? '#000000';
  const [recent, setRecent] = useState(() => getRecentColors(storageKey));
  const [draft, setDraft] = useState(normalizedColor);
  const [input, setInput] = useState(() => normalizedColor.toUpperCase());
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setRecent(getRecentColors(storageKey));
  }, [storageKey]);

  useEffect(() => {
    setDraft(normalizedColor);
    setInput(normalizedColor.toUpperCase());
    setInvalid(false);
  }, [normalizedColor]);
  const resetColor = useMemo(
    () => showAutoButton && (typeof autoColor === 'function' ? autoColor() : autoColor),
    [autoColor, showAutoButton],
  );

  const preview = (value: string) => {
    setInput(value);
    setInvalid(false);
    const parsed = parseColorInput(value);
    if (!parsed) return;
    setDraft(parsed);
    onPreview?.(parsed);
  };

  const apply = (value: string) => {
    const parsed = parseColorInput(value);
    if (!parsed) {
      setInvalid(true);
      return;
    }
    setRecent(saveRecentColor(storageKey, parsed));
    onChange(false, parsed);
  };

  return (
    <TooltipProvider delayDuration={350}>
      <div className="w-[264px] max-w-[calc(100vw-16px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain rounded-xl bg-popover p-3 text-xs text-popover-foreground dark:bg-card">
        <Tabs defaultValue="custom">
          <TabsList className="flex h-8 gap-1 p-[3px]">
            <TabsTrigger className="h-full flex-1 text-[13px]" value="custom">
              {labels.colorPicker}
            </TabsTrigger>
            <TabsTrigger className="h-full flex-1 text-[13px]" value="palette">
              {labels.colorPalette}
            </TabsTrigger>
          </TabsList>
          <TabsContent className="mt-3" value="custom">
            <ColorArea color={draft} onChange={(hex) => preview(hex.toUpperCase())} />
            <ColorInput
              color={draft}
              value={input}
              labels={labels}
              invalid={invalid}
              onInput={preview}
              onSubmit={() => apply(input)}
            />
          </TabsContent>
          <TabsContent className="mt-3" value="palette">
            <ColorPalette
              themeColors={themeColors}
              labels={labels}
              color={draft}
              onSelect={apply}
            />
          </TabsContent>
        </Tabs>
        {recent.length > 0 && (
          <RecentColors
            colors={recent}
            color={draft}
            labels={labels}
            onSelect={apply}
            onRemove={(value) => setRecent(removeRecentColor(storageKey, value))}
          />
        )}
        {showAutoButton && (
          <div className="-mx-3 -mb-1.5 mt-3.5 border-t px-1.5 pt-1.5">
            <Button
              type="button"
              size="compact"
              variant="ghost"
              className="w-full justify-start gap-2 px-1.5 text-xs text-muted-foreground shadow-none"
              onClick={() => onChange(true)}
            >
              <IconArrowBackUp size={16} />
              {labels.removeColor}
              {resetColor && (
                <span
                  className="ml-auto size-3.5 rounded ring-1 ring-inset ring-foreground/10"
                  style={{ backgroundColor: resetColor }}
                />
              )}
            </Button>
          </div>
        )}
      </div>
    </TooltipProvider>
  );
}
