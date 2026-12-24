import { IconCheck, IconX } from '@tabler/icons-react';
import { needsDarkText } from '@usertour/helpers';
import { cn } from '@usertour/tailwind';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../primitives/tooltip';

interface ColorSwatchProps {
  color: string;
  name?: string;
  selected: boolean;
  onSelect: (color: string) => void;
  removeLabel?: string;
}

export function ColorSwatch({ color, name, selected, onSelect, removeLabel }: ColorSwatchProps) {
  const value = color.toUpperCase();
  const label = removeLabel ? `${removeLabel} ${value}` : name ? `${name} · ${value}` : value;
  const alphaByte = color.length === 9 ? Number.parseInt(color.slice(7, 9), 16) : 255;
  // Low-alpha swatches show mostly the popover surface underneath, so use the
  // theme's foreground token instead of contrasting against opaque RGB.
  const iconTone =
    alphaByte < 128
      ? 'text-foreground'
      : needsDarkText(color.slice(0, 7))
        ? 'text-black'
        : 'text-white';
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          aria-pressed={removeLabel ? undefined : selected}
          className={cn(
            'flex aspect-square w-full items-center justify-center rounded-[5px] ring-1 ring-inset ring-foreground/10 outline-offset-1 hover:outline hover:outline-1 hover:outline-muted-foreground focus-visible:outline-ring',
            iconTone,
          )}
          style={{ backgroundColor: color }}
          onClick={() => onSelect(color)}
        >
          {removeLabel ? <IconX size={14} /> : selected && <IconCheck size={15} stroke={2.5} />}
        </button>
      </TooltipTrigger>
      <TooltipContent disableCloseAnimation>{label}</TooltipContent>
    </Tooltip>
  );
}
