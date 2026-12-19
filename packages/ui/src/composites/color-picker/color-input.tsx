import { IconCheck } from '@tabler/icons-react';
import { useId } from 'react';
import { Button } from '../../primitives/button';
import { Input } from '../../primitives/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../primitives/tooltip';
import { EyeDropper } from './eye-dropper';
import type { ColorPickerPanelLabels } from './types';

interface ColorInputProps {
  color: string;
  value: string;
  labels: ColorPickerPanelLabels;
  invalid: boolean;
  onInput: (value: string) => void;
  onSubmit: () => void;
}

export function ColorInput({ color, value, labels, invalid, onInput, onSubmit }: ColorInputProps) {
  const errorId = useId();
  return (
    <>
      <div className="mt-3.5 flex items-center gap-2">
        <EyeDropper color={color} labels={labels} onChange={onInput} />
        <div className="relative min-w-0 flex-1">
          <span
            className="pointer-events-none absolute left-2 top-1/2 z-10 size-4 -translate-y-1/2 rounded ring-1 ring-inset ring-foreground/10"
            style={{ backgroundColor: color }}
          />
          <Input
            variant="compact"
            className="h-8 pl-8 pr-1.5 font-mono text-xs md:text-xs"
            aria-label={labels.colorValue}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? errorId : undefined}
            value={value}
            spellCheck={false}
            autoComplete="off"
            maxLength={80}
            onFocus={(event) => event.target.select()}
            onChange={(event) => onInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault();
                onSubmit();
              }
            }}
          />
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon"
              className="shrink-0 rounded-lg shadow-sm"
              aria-label={labels.useThisColor}
              onClick={onSubmit}
            >
              <IconCheck size={17} stroke={2.3} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{labels.useThisColor}</TooltipContent>
        </Tooltip>
      </div>
      {invalid && (
        <div className="mt-1.5 text-destructive" role="alert" id={errorId}>
          {labels.invalidColor}
        </div>
      )}
    </>
  );
}
