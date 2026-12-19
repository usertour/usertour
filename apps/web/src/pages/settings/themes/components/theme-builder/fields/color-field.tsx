import { convertSettings } from '@usertour/helpers';
import { ColorPicker, CompactColorButton } from '@usertour/ui';
import { useCallback, useEffect, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { useBuilderContext } from '../builder-context';
import { getPath } from '../draft-util';
import type { ColorResolver } from '../schema/types';
import { updateThemeField } from '../use-theme-draft';
import { FieldRow } from './field-row';

interface ColorControlProps {
  path: string;
  allowAuto?: boolean;
  autoFallback?: ColorResolver;
  id: string;
  className?: string;
}

export function ColorControl({
  id,
  path,
  allowAuto = false,
  autoFallback,
  className,
}: ColorControlProps) {
  const {
    activeSettings,
    finalSettings,
    getField,
    setField,
    previewColor,
    colorPicker,
    isReadOnly,
  } = useBuilderContext();
  const { t } = useTranslation();
  const value = getField<string>(path);
  const isAuto = value === 'Auto';
  const resolved = isAuto
    ? (autoFallback?.(activeSettings) ?? getPath(finalSettings, path))
    : value;
  const color = typeof resolved === 'string' ? resolved : '';

  // For an explicit color, finalSettings still holds that color. Resolve what
  // Auto would actually produce, including the button-state cascade.
  const getAutoColor = useCallback(() => {
    if (isAuto) return color;
    const reset = updateThemeField(activeSettings, path, 'Auto');
    const fallback = autoFallback?.(reset) ?? getPath(convertSettings(reset), path);
    return typeof fallback === 'string' ? fallback : undefined;
  }, [activeSettings, autoFallback, color, isAuto, path]);

  const clearPreview = useCallback(() => previewColor(path, null), [path, previewColor]);
  useEffect(() => clearPreview, [clearPreview]);

  return (
    <ColorPicker
      {...colorPicker}
      color={color}
      autoColor={getAutoColor}
      showAutoButton={allowAuto}
      onPreview={(hex) => previewColor(path, hex)}
      onClose={clearPreview}
      onChange={(auto, hex) => setField(path, auto ? 'Auto' : hex)}
    >
      <CompactColorButton
        id={id}
        color={color}
        isAuto={isAuto}
        autoLabel={t('common.colorPicker.auto')}
        disabled={isReadOnly}
        className={className}
      />
    </ColorPicker>
  );
}

export interface ColorFieldProps {
  path: string;
  label: string;
  allowAuto?: boolean;
  autoFallback?: ColorResolver;
  vertical?: boolean;
  tooltip?: string;
}

export const ColorField = ({ label, vertical, tooltip, ...props }: ColorFieldProps) => {
  const id = useId();
  return (
    <FieldRow label={label} htmlFor={id} forceVertical={vertical} tooltip={tooltip}>
      <ColorControl id={id} {...props} />
    </FieldRow>
  );
};
