import { parseColorInput } from '@usertour/helpers';
import type { ThemeTypesSetting } from '@usertour/types';
import type { ColorSwatchData } from '@usertour/ui';

// Use the resolved theme, not the raw "Auto" sentinels. A reused color is a
// snapshot, so the same hex value only needs one entry, with the first label.
export function getThemeColors(
  settings: ThemeTypesSetting,
  t: (key: string) => string,
): ColorSwatchData[] {
  const { brandColor, mainColor, buttons, font, border, progress } = settings;
  const candidates = [
    [brandColor.background, 'common.colorPicker.brandBackground'],
    [brandColor.color, 'common.colorPicker.brandText'],
    [mainColor.color, 'common.colorPicker.mainText'],
    [mainColor.background, 'common.colorPicker.mainBackground'],
    [font.linkColor, 'themeBuilder.fields.font.linkColor'],
    [buttons.primary.backgroundColor.background, 'themeBuilder.subSections.primaryButton'],
    [buttons.secondary.backgroundColor.background, 'themeBuilder.subSections.secondaryButton'],
    [border.borderColor, 'themeBuilder.fields.common.borderColor'],
    [brandColor.hover, 'common.colorPicker.brandHover'],
    [brandColor.active, 'common.colorPicker.brandActive'],
    [progress.color, 'themeBuilder.fields.progress.progressBarColor'],
  ];
  const colors = new Map<string, string>();
  for (const [value, key] of candidates) {
    const color = value && parseColorInput(value);
    if (color && !colors.has(color)) colors.set(color, t(key));
    if (colors.size === 8) break;
  }
  return Array.from(colors, ([color, name]) => ({ color, name }));
}
