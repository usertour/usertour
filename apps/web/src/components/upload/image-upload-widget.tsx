import type { FilePurpose } from '@usertour/types';
import { Button } from '@usertour/ui';
import { RiDeleteBinFill, RiImageLine, RiUpload2Fill, SpinnerIcon } from '@usertour/icons';
import Upload from 'rc-upload';
import { useTranslation } from 'react-i18next';

import { UPLOAD_IMAGE_ACCEPT } from './constants';
import { FileUploadUnavailable } from './file-upload-unavailable';
import { UploadingOverlay } from './uploading-overlay';
import { useUploadRequest } from './use-upload-request';

export interface ImageUploadWidgetProps {
  value: string | undefined;
  onChange: (url: string) => void;
  /** What the image is for; sets the size limit. */
  purpose: FilePurpose;
  /** Owning project id when not provided by an enclosing UploadProjectProvider. */
  projectId?: string;
  description?: string;
  previewAspect?: 'square' | 'wide';
  /**
   * `dropzone` (default) is the large dashed drop area for builder image
   * fields where the image is the primary content. `inline` is a compact
   * thumbnail + buttons row, sized for a secondary settings field (a logo).
   */
  layout?: 'dropzone' | 'inline';
  disabled?: boolean;
}

export const ImageUploadWidget = (props: ImageUploadWidgetProps) => {
  const {
    value,
    onChange,
    purpose,
    projectId,
    description,
    previewAspect = 'square',
    layout = 'dropzone',
    disabled = false,
  } = props;
  const { t } = useTranslation();
  const { customRequest, isUploading, previewUrl, uploadEnabled } = useUploadRequest({
    purpose,
    projectId,
    onUploaded: onChange,
  });
  // Removing an image needs no storage; choosing one does.
  const uploadDisabled = disabled || !uploadEnabled || isUploading;
  const shownUrl = previewUrl ?? value;

  const previewSizeClass = previewAspect === 'wide' ? 'h-12 w-24' : 'h-12 w-12';

  if (layout === 'inline') {
    return (
      <div className="flex items-center gap-4">
        <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {shownUrl ? (
            <img src={shownUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <RiImageLine className="h-6 w-6 text-muted-foreground/70" />
          )}
          {isUploading && <UploadingOverlay />}
        </div>
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Upload
              accept={UPLOAD_IMAGE_ACCEPT}
              customRequest={customRequest}
              disabled={uploadDisabled}
              className="inline-block"
            >
              <Button type="button" variant="outline" size="sm" disabled={uploadDisabled}>
                {isUploading ? (
                  <span className="inline-flex items-center">
                    <SpinnerIcon className="mr-2 animate-spin" />
                    {t('components.upload.uploading')}
                  </span>
                ) : value ? (
                  t('components.upload.change')
                ) : (
                  t('components.upload.upload')
                )}
              </Button>
            </Upload>
            {value && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => onChange('')}
                disabled={disabled || isUploading}
              >
                {t('components.upload.remove')}
              </Button>
            )}
          </div>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
          {!uploadEnabled && <FileUploadUnavailable />}
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-lg border bg-card p-4">
      {description && <p className="mb-3 text-sm text-muted-foreground">{description}</p>}
      {!uploadEnabled && <FileUploadUnavailable className="mb-3 block" />}
      <Upload
        accept={UPLOAD_IMAGE_ACCEPT}
        customRequest={customRequest}
        disabled={uploadDisabled}
        className="block min-w-0"
      >
        <div
          className={`flex min-w-0 cursor-pointer flex-col items-center gap-3 rounded-md border-2 p-4 transition-colors ${
            uploadDisabled
              ? 'cursor-not-allowed border-muted/50 bg-muted/30'
              : 'border-dashed border-muted bg-transparent'
          }`}
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-md bg-muted">
            <RiUpload2Fill className="text-muted-foreground/70" size={20} />
          </div>
          <Button variant="outline" className="whitespace-nowrap" disabled={uploadDisabled}>
            {isUploading ? (
              <span className="inline-flex items-center">
                <SpinnerIcon className="mr-2 animate-spin" />
                {t('components.upload.uploading')}
              </span>
            ) : (
              t('components.upload.chooseFile')
            )}
          </Button>
        </div>
      </Upload>
      {shownUrl && (
        <div className="mt-4 flex min-w-0 items-center justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <div
              className={`relative flex flex-shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted/70 ${previewSizeClass}`}
            >
              <img
                src={shownUrl}
                alt="Uploaded"
                className={
                  previewAspect === 'wide'
                    ? 'h-full w-full object-contain'
                    : 'h-full w-full object-cover'
                }
              />
              {isUploading && <UploadingOverlay />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-foreground">
                {t('components.upload.uploadedImage')}
              </div>
              <div className="truncate break-all text-sm text-muted-foreground">
                {isUploading ? t('components.upload.uploading') : value}
              </div>
            </div>
          </div>
          <Button
            className="flex-none hover:bg-destructive/10"
            variant="ghost"
            size="icon"
            onClick={() => onChange('')}
            disabled={disabled || isUploading}
          >
            <RiDeleteBinFill className="h-4 w-4 text-destructive" />
          </Button>
        </div>
      )}
    </div>
  );
};
