// Image preview component with upload overlay and initial-load placeholder

import { cn } from '@usertour/tailwind';
import { forwardRef, memo } from 'react';
import type { CSSProperties, HTMLAttributes, Ref } from 'react';
import { useTranslation } from 'react-i18next';

import { UploadingOverlay } from '@/components/upload';

export interface ImagePreviewProps extends Omit<HTMLAttributes<HTMLElement>, 'onLoad' | 'onError'> {
  url: string;
  style?: CSSProperties;
  isLoaded: boolean;
  isUploading?: boolean;
  onLoad: () => void;
  onError: () => void;
}

export const ImagePreview = memo(
  forwardRef<HTMLElement, ImagePreviewProps>(
    ({ url, style, isLoaded, isUploading = false, onLoad, onError, className, ...props }, ref) => {
      const { t } = useTranslation();

      // Keep the resting DOM a bare <img> matching SDK's ImageSerialize so
      // flex-row sizing (replaced-element min-width: auto with margins) stays
      // identical between builder and published output.
      if (!isUploading) {
        return (
          <img
            ref={ref as Ref<HTMLImageElement>}
            src={url}
            style={style}
            className={cn(
              'cursor-pointer',
              !isLoaded && 'min-h-40 animate-pulse bg-muted',
              className,
            )}
            alt={t('contentBuilder.editor.image.previewAlt')}
            onLoad={onLoad}
            onError={onError}
            {...props}
          />
        );
      }

      return (
        <div
          ref={ref as Ref<HTMLDivElement>}
          style={style}
          aria-busy={true}
          className={cn(
            'relative inline-block max-w-full cursor-pointer overflow-hidden',
            style?.width && 'shrink-0',
            className,
          )}
          {...props}
        >
          <img
            src={url}
            className={cn('block h-auto', style?.width ? 'w-full' : 'max-w-full')}
            alt={t('contentBuilder.editor.image.previewAlt')}
            onLoad={onLoad}
            onError={onError}
          />
          <UploadingOverlay />
        </div>
      );
    },
  ),
);

ImagePreview.displayName = 'ImagePreview';
