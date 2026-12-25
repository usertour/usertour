import { HexColorPicker } from 'react-colorful';

interface ColorAreaProps {
  color: string;
  onChange: (value: string) => void;
}

export function ColorArea({ color, onChange }: ColorAreaProps) {
  // The picker edits RGB only. Preserve the author's alpha byte while dragging.
  return (
    <HexColorPicker
      color={color.slice(0, 7)}
      onChange={(rgb) => onChange(rgb + color.slice(7))}
      className={String.raw`!h-[178px] !w-full gap-3.5
        [&_.react-colorful\_\_saturation]:rounded-lg [&_.react-colorful\_\_saturation]:border-0
        [&_.react-colorful\_\_hue]:h-3 [&_.react-colorful\_\_hue]:rounded-full
        [&_.react-colorful\_\_pointer]:size-4
        [&_.react-colorful\_\_pointer]:shadow-[0_0_0_1px_rgba(0,0,0,0.16),0_1px_4px_rgba(0,0,0,0.32)]`}
    />
  );
}
