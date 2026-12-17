// Image preview component with upload overlay and initial-load placeholder

import { cn } from '@usertour/tailwind';
import { forwardRef, memo } from 'react';
import type { CSSProperties, HTMLAttributes } from 'react';
import { useTranslation } from 'react-i18next';

import { UploadingOverlay } from '@/components/upload';

export interface ImagePreviewProps
  extends Omit<HTMLAttributes<HTMLDivElement>, 'onLoad' | 'onError'> {
  url: string;
  style?: CSSProperties;
  isLoaded: boolean;
  isUploading?: boolean;
  onLoad: () => void;
  onError: () => void;
}

export const ImagePreview = memo(
  forwardRef<HTMLDivElement, ImagePreviewProps>(
    ({ url, style, isLoaded, isUploading = false, onLoad, onError, className, ...props }, ref) => {
      const { t } = useTranslation();
      return (
        <div
          ref={ref}
          style={style}
          aria-busy={isUploading || undefined}
          className={cn(
            'relative inline-block max-w-full cursor-pointer',
            isUploading && 'min-h-12 min-w-12',
            className,
          )}
          {...props}
        >
          <img
            src={url}
            className={cn(
              'block h-auto',
              style?.width ? 'w-full' : 'max-w-full',
              !isLoaded && !isUploading && 'min-h-40 animate-pulse bg-muted',
            )}
            alt={t('contentBuilder.editor.image.previewAlt')}
            onLoad={onLoad}
            onError={onError}
          />
          {isUploading && <UploadingOverlay />}
        </div>
      );
    },
  ),
);

ImagePreview.displayName = 'ImagePreview';
