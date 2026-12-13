import { serverErrorMessage } from '@usertour/helpers';
import type { FilePurpose } from '@usertour/types';
import { useToast } from '@usertour/ui';
import type { UploadRequestOption } from 'rc-upload/lib/interface';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { FileUploadError, useFileUpload, useFileUploadEnabled } from '@/hooks/use-file-upload';

export interface UseUploadRequestOptions {
  purpose: FilePurpose;
  onUploaded: (url: string) => void;
}

/**
 * rc-upload's `customRequest` for one upload purpose: uploads the chosen
 * image, hands its public URL to `onUploaded`, and toasts any failure.
 * `uploadEnabled` is false when the instance has no file storage; entry
 * points disable themselves and show FileUploadUnavailable.
 */
export const useUploadRequest = ({ purpose, onUploaded }: UseUploadRequestOptions) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { upload } = useFileUpload(purpose);
  const uploadEnabled = useFileUploadEnabled();
  const [isUploading, setIsUploading] = useState(false);

  const customRequest = useCallback(
    (option: UploadRequestOption) => {
      const { file } = option;
      if (!(file instanceof File)) {
        toast({ variant: 'destructive', title: t('components.upload.invalidFile') });
        option.onError?.(new Error('Invalid file'));
        return;
      }
      setIsUploading(true);
      upload(file)
        .then((url) => {
          option.onSuccess?.({ url });
          onUploaded(url);
        })
        .catch((error: unknown) => {
          const title =
            error instanceof FileUploadError
              ? error.message
              : (serverErrorMessage(error) ?? t('components.upload.uploadFailed'));
          toast({ variant: 'destructive', title });
          option.onError?.(error instanceof Error ? error : new Error(title));
        })
        .finally(() => setIsUploading(false));
    },
    [onUploaded, t, toast, upload],
  );

  return { customRequest, isUploading, uploadEnabled };
};
