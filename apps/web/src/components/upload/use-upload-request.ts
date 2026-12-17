import { serverErrorMessage } from '@usertour/helpers';
import type { FilePurpose } from '@usertour/types';
import { useToast } from '@usertour/ui';
import type { UploadRequestOption } from 'rc-upload/lib/interface';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FileUploadError, useFileUpload, useFileUploadEnabled } from '@/hooks/use-file-upload';
import { preloadImage, startImageUpload } from './start-image-upload';

export interface UseUploadRequestOptions {
  purpose: FilePurpose;
  /** Owning project id; overrides UploadProjectProvider and active project. */
  projectId?: string;
  onUploaded: (url: string, preloaded: boolean) => void;
}

/**
 * rc-upload's `customRequest` for one upload purpose: uploads the chosen
 * image, hands its public URL to `onUploaded`, and toasts any failure.
 * While it runs, `previewUrl` shows the chosen file from memory; display it
 * in place of the current image, never save it. Leaving the page or
 * unmounting the uploader aborts the upload. The result goes to the
 * `onUploaded` from when the file was chosen, so it lands where the upload
 * started (e.g. the theme variation selected then), not wherever the user
 * has moved on to. Callers that merge it into data edited meanwhile read
 * that data's latest state themselves. Callers whose uploader stays mounted
 * while the user picks something else instead (e.g. a built-in icon) call
 * `cancel`, so the finished upload can't overwrite that newer choice.
 * `uploadEnabled` is false when the instance has no file storage; entry
 * points disable themselves and show FileUploadUnavailable.
 */
export const useUploadRequest = ({ purpose, projectId, onUploaded }: UseUploadRequestOptions) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { upload } = useFileUpload(purpose, projectId);
  const uploadEnabled = useFileUploadEnabled();
  const [previewUrl, setPreviewUrl] = useState<string>();
  const current = useRef<ReturnType<typeof startImageUpload>>();

  useEffect(
    () => () => {
      current.current?.abort();
    },
    [],
  );

  const customRequest = useCallback(
    (option: UploadRequestOption) => {
      const { file } = option;
      if (!(file instanceof File)) {
        toast({ variant: 'destructive', title: t('components.upload.invalidFile') });
        option.onError?.(new Error('Invalid file'));
        return;
      }
      current.current?.abort();
      current.current = startImageUpload(file, {
        upload,
        preload: preloadImage,
        onPreview: setPreviewUrl,
        onUploaded: (url, preloaded) => {
          option.onSuccess?.({ url });
          onUploaded(url, preloaded);
        },
        onError: (error) => {
          const title =
            error instanceof FileUploadError
              ? error.message
              : (serverErrorMessage(error) ?? t('components.upload.uploadFailed'));
          toast({ variant: 'destructive', title });
          option.onError?.(error instanceof Error ? error : new Error(title));
        },
      });
    },
    [onUploaded, t, toast, upload],
  );

  const cancel = useCallback(() => {
    current.current?.abort();
    current.current = undefined;
    setPreviewUrl(undefined);
  }, []);

  return {
    customRequest,
    cancel,
    isUploading: previewUrl !== undefined,
    previewUrl,
    uploadEnabled,
  };
};
