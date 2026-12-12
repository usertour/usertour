import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@usertour/ui';
import { getErrorMessage } from '@usertour/helpers';
import type { FilePurpose } from '@usertour/data';
import { useUpload } from '@/hooks/use-upload';
import { MANAGED_TYPES, type UploadedImage } from '@/hooks/image-transfer';
import { startPreview } from '@/hooks/pending-uploads';

interface UploadOption {
  file: File | Blob | string;
  onError?: (error: Error, body?: unknown) => void;
  onSuccess?: (body: UploadedImage) => void;
}

interface ImageUploadProps {
  purpose?: FilePurpose;
  nodeId?: string;
  value?: string | null;
  onUploadSuccess: (url: string, fileId?: string) => void;
}

export const useImageUpload = ({
  purpose = 'THEME_IMAGE',
  nodeId,
  value,
  onUploadSuccess,
}: ImageUploadProps) => {
  const { toast } = useToast();
  const { t } = useTranslation();
  const { upload, projectId, contentId, inline, managed } = useUpload(purpose);
  const [previewUrl, setPreviewUrl] = useState<string>();
  const current = useRef<ReturnType<typeof startPreview>>();
  const onSuccess = useRef(onUploadSuccess);

  // Width, styling and other edits made during the PUT must survive completion.
  useLayoutEffect(() => {
    onSuccess.current = onUploadSuccess;
  }, [onUploadSuccess]);
  useLayoutEffect(() => {
    setPreviewUrl(undefined);
    return () => {
      current.current?.dispose();
      current.current = undefined;
    };
  }, [nodeId, value, projectId, contentId, purpose]);

  const handleUpload = useCallback(
    async (option: UploadOption) => {
      const file = option.file;
      if (
        !(file instanceof File) ||
        !file.type.startsWith('image/') ||
        (managed && !MANAGED_TYPES.includes(file.type))
      ) {
        const title = t(
          managed ? 'components.upload.managedTypes' : 'components.upload.invalidImageFile',
        );
        toast({ variant: 'destructive', title });
        option.onError?.(new Error(title));
        return;
      }

      current.current?.dispose();
      const preview = startPreview(file, contentId);
      current.current = preview;
      setPreviewUrl(preview.url);
      try {
        const result = await upload(file, preview.signal);
        if (preview.signal.aborted) return;
        onSuccess.current(result.url, result.fileId);
        option.onSuccess?.(result);
      } catch (err) {
        if (preview.signal.aborted) return;
        const title = getErrorMessage(err);
        toast({
          variant: 'destructive',
          title,
          action: {
            label: t('contentBuilder.common.retry'),
            onClick: () => {
              if (current.current === preview) void handleUpload(option);
            },
          },
        });
        option.onError?.(new Error(title));
      } finally {
        preview.dispose();
        if (current.current === preview) setPreviewUrl(undefined);
      }
    },
    [contentId, managed, upload, t, toast],
  );

  return {
    handleUpload,
    inline,
    previewUrl,
    isUploading: !!previewUrl,
    managed,
    accept: managed ? MANAGED_TYPES.join(',') : 'image/*',
  };
};
