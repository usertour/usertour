import type { ReactElement } from 'react';

export interface ColorSwatchData {
  color: string;
  name: string;
}

export interface ColorPickerPanelLabels {
  useThisColor: string;
  removeColor: string;
  tailwindColors: string;
  themeColors: string;
  recentlyUsed: string;
  editRecent: string;
  deleteRecent: string;
  showMore: string;
  showLess: string;
  done: string;
  colorPicker: string;
  colorPalette: string;
  colorValue: string;
  invalidColor: string;
  pickFromScreen: string;
  systemPicker: string;
}

export interface ColorPickerPanelProps {
  /** The resolved value, including when this field inherits its color. */
  color: string;
  onChange: (isAuto: boolean, color?: string) => void;
  /** Only valid, uncommitted values. The popover owner clears its preview on close. */
  onPreview?: (color: string) => void;
  showAutoButton?: boolean;
  /** Resolve lazily so closed fields do not have to compute their default. */
  autoColor?: string | (() => string | undefined);
  themeColors?: ColorSwatchData[];
  /** Scope recent colors to the signed-in user without coupling UI to the data layer. */
  userId?: string | null;
  labels: ColorPickerPanelLabels;
}

export interface ColorPickerProps extends ColorPickerPanelProps {
  children: ReactElement;
  onClose?: () => void;
}
