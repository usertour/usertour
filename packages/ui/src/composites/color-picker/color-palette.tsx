import { ColorSwatch } from './color-swatch';
import type { ColorPickerPanelProps } from './types';
import { tailwindColors } from './utils';

interface ColorPaletteProps
  extends Pick<ColorPickerPanelProps, 'themeColors' | 'labels' | 'color'> {
  onSelect: (color: string) => void;
}

export function ColorPalette({ themeColors, labels, color, onSelect }: ColorPaletteProps) {
  return (
    <div className="space-y-3">
      {themeColors && themeColors.length > 0 && (
        <div>
          <div className="mb-2 font-medium text-muted-foreground">{labels.themeColors}</div>
          <div className="grid grid-cols-8 gap-[7px]">
            {themeColors.map((item) => (
              <ColorSwatch
                key={item.color}
                {...item}
                selected={color === item.color}
                onSelect={onSelect}
              />
            ))}
          </div>
        </div>
      )}
      <div>
        <div className="mb-2 font-medium text-muted-foreground">{labels.tailwindColors}</div>
        <div className="grid grid-cols-10 gap-1">
          {tailwindColors.map((item) => (
            <ColorSwatch
              key={item.name}
              {...item}
              selected={color === item.color}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
