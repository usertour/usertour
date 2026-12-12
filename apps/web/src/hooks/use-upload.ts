import {
  useCreatePresignedUrlMutation,
  useFileUploadMutations,
  type FilePurpose,
} from '@usertour/data';
import { createContext, useCallback, useContext } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router-dom';
import { useAppContext } from '@/contexts/app-context';
import { transferImage, type UploadImage } from './image-transfer';

export const UploadScope = createContext<{ projectId: string; contentId: string } | null>(null);

export const useUpload = (purpose: FilePurpose = 'CONTENT_IMAGE') => {
  const { t } = useTranslation();
  const { project, globalConfig } = useAppContext();
  const mode = globalConfig?.imageUploadMode;
  const scope = useContext(UploadScope);
  const params = useParams();
  const projectId = scope?.projectId ?? params.projectId ?? project?.id;
  const contentId = scope?.contentId ?? params.contentId;
  const { invoke: createPresignedUrl } = useCreatePresignedUrlMutation();
  const { createFileUpload, completeFileUpload } = useFileUploadMutations();
  const upload = useCallback<UploadImage>(
    (file, signal) =>
      transferImage(
        file,
        {
          mode,
          projectId,
          purpose,
          createPresignedUrl,
          createFileUpload,
          completeFileUpload,
          failureMessage: t('components.upload.uploadFailed'),
        },
        signal,
      ),
    [mode, projectId, purpose, createPresignedUrl, createFileUpload, completeFileUpload, t],
  );
  return { upload, projectId, contentId, inline: mode === 'inline', managed: mode === 'managed' };
};
