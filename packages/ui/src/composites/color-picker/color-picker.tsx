'use client';

import { useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '../../primitives/popover';
import { ColorPickerPanel } from './color-picker-panel';
import type { ColorPickerProps } from './types';

/** The trigger stays owned by the caller, so compact and joined fields share one popover. */
export const ColorPicker = ({ children, onChange, onClose, ...panel }: ColorPickerProps) => {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const handleOpenChange = (next: boolean) => {
    if (next) setSession((count) => count + 1);
    setOpen(next);
    if (!next) onClose?.();
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="w-auto rounded-xl p-0"
      >
        <ColorPickerPanel
          key={session}
          {...panel}
          onChange={(auto, color) => {
            handleOpenChange(false);
            onChange(auto, color);
          }}
        />
      </PopoverContent>
    </Popover>
  );
};
