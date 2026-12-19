import { IconChevronDown, IconChevronUp, IconPencil } from '@tabler/icons-react';
import { useState } from 'react';
import { Button } from '../../primitives/button';
import { ColorSwatch } from './color-swatch';
import type { ColorPickerPanelLabels } from './types';
import { SWATCHES_PER_ROW, tailwindColors } from './utils';

interface RecentColorsProps {
  color: string;
  colors: string[];
  labels: ColorPickerPanelLabels;
  onSelect: (color: string) => void;
  onRemove: (color: string) => void;
}

export function RecentColors({ color, colors, labels, onSelect, onRemove }: RecentColorsProps) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? colors : colors.slice(0, SWATCHES_PER_ROW);
  return (
    <div className="mt-3">
      <div className="mb-1.5 flex h-6 items-center gap-1 text-muted-foreground">
        <span className="mr-auto font-medium">{labels.recentlyUsed}</span>
        {colors.length > SWATCHES_PER_ROW && (
          <Button
            type="button"
            variant="compact-ghost"
            size="compact-icon-sm"
            aria-expanded={expanded}
            aria-label={expanded ? labels.showLess : labels.showMore}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? <IconChevronUp size={15} /> : <IconChevronDown size={15} />}
          </Button>
        )}
        <Button
          type="button"
          variant="compact-ghost"
          size="compact-icon-sm"
          className="-mr-1 w-auto min-w-6"
          aria-label={editing ? labels.done : labels.editRecent}
          onClick={() => setEditing(!editing)}
        >
          {editing ? (
            <span className="px-1 text-xs text-primary">{labels.done}</span>
          ) : (
            <IconPencil size={15} />
          )}
        </Button>
      </div>
      <div className="grid grid-cols-8 gap-[7px]">
        {visible.map((value) => (
          <ColorSwatch
            key={value}
            color={value}
            name={tailwindColors.find((item) => item.color === value)?.name}
            selected={color === value}
            onSelect={editing ? onRemove : onSelect}
            removeLabel={editing ? labels.deleteRecent : undefined}
          />
        ))}
      </div>
    </div>
  );
}
