import { IconColorPicker } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import { Button } from '../../primitives/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../primitives/tooltip';
import type { ColorPickerPanelLabels } from './types';

type EyeDropperConstructor = new () => {
  open: (options: { signal: AbortSignal }) => Promise<{ sRGBHex: string }>;
};

interface EyeDropperProps {
  color: string;
  labels: ColorPickerPanelLabels;
  onChange: (color: string) => void;
}

export function EyeDropper({ color, labels, onChange }: EyeDropperProps) {
  const native = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>();
  useEffect(() => () => request.current?.abort(), []);

  const Picker = (globalThis as typeof globalThis & { EyeDropper?: EyeDropperConstructor })
    .EyeDropper;
  const label = Picker ? labels.pickFromScreen : labels.systemPicker;
  const pick = async () => {
    if (!Picker) return native.current?.click();
    const controller = new AbortController();
    request.current = controller;
    try {
      const result = await new Picker().open({ signal: controller.signal });
      if (!controller.signal.aborted) onChange(result.sRGBHex);
    } catch (error) {
      // Escape cancels sampling. Restricted browser contexts may expose the API but deny access.
      if (!controller.signal.aborted && (error as Error).name !== 'AbortError')
        native.current?.click();
    }
  };

  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="outline"
            className="shrink-0 rounded-lg shadow-sm"
            onClick={pick}
            aria-label={label}
          >
            <IconColorPicker size={17} stroke={1.8} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <input
        hidden
        type="color"
        value={color.slice(0, 7)}
        onChange={(e) => onChange(e.target.value)}
        ref={native}
      />
    </>
  );
}
