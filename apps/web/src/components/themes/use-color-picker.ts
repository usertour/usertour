import { useCurrentUserId } from '@usertour/data';
import type { ThemeTypesSetting } from '@usertour/types';
import type { ColorPickerPanelLabels } from '@usertour/ui';
import { createContext, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { getThemeColors } from './theme-colors';

// Rich-text editors can also be used without a project theme.
export const EditorThemeContext = createContext<ThemeTypesSetting | undefined>(undefined);

export function useColorPicker(settings?: ThemeTypesSetting) {
  const userId = useCurrentUserId();
  const { t } = useTranslation();
  const labels = useMemo<ColorPickerPanelLabels>(
    () => ({
      useThisColor: t('common.colorPicker.useThisColor'),
      removeColor: t('common.colorPicker.removeColor'),
      tailwindColors: t('common.colorPicker.tailwindColors'),
      themeColors: t('common.colorPicker.themeColors'),
      recentlyUsed: t('common.colorPicker.recentlyUsed'),
      editRecent: t('common.colorPicker.editRecent'),
      deleteRecent: t('common.colorPicker.deleteRecent'),
      showMore: t('common.colorPicker.showMore'),
      showLess: t('common.colorPicker.showLess'),
      done: t('common.colorPicker.done'),
      colorPicker: t('common.colorPicker.colorPicker'),
      colorPalette: t('common.colorPicker.colorPalette'),
      colorValue: t('common.colorPicker.colorValue'),
      invalidColor: t('common.colorPicker.invalidColor'),
      pickFromScreen: t('common.colorPicker.pickFromScreen'),
      systemPicker: t('common.colorPicker.systemPicker'),
    }),
    [t],
  );
  const themeColors = useMemo(() => settings && getThemeColors(settings, t), [settings, t]);
  return useMemo(() => ({ labels, userId, themeColors }), [labels, userId, themeColors]);
}
