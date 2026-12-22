import { FILE_PURPOSE_MAX_BYTES, UPLOAD_IMAGE_MIME_TYPES } from '@usertour/constants';
import { useCompleteFileUploadMutation, useCreateFileUploadMutation } from '@usertour/data';
import { serverErrorCode } from '@usertour/helpers';
import type { FilePurpose } from '@usertour/types';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { useAppContext } from '@/contexts/app-context';
import { useUploadProjectId } from '@/contexts/upload-project-context';

const MiB = 1024 * 1024;

/** The server's "still being processed" code: another request is publishing this upload. */
const FILE_UPLOAD_IN_PROGRESS = 'E0081';
const COMPLETE_RETRY_DELAYS_MS = [500, 1000, 2000, 3000, 5000];

const isUploadImageType = (type: string): boolean =>
  (UPLOAD_IMAGE_MIME_TYPES as readonly string[]).includes(type);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A failure the browser detected itself; its message is already translated. */
export class FileUploadError extends Error {}

/** Whether this instance has file storage; until globalConfig loads, assume it does. */
export const useFileUploadEnabled = (): boolean => {
  const { globalConfig } = useAppContext();
  return globalConfig?.fileUploadEnabled !== false;
};

/**
 * Uploads an image into a project: registers the upload, PUTs the bytes to
 * the returned URL (S3 or this server), then asks the server to verify and
 * publish them. Resolves to the file's public URL.
 *
 * Uses `explicitProjectId`, then the enclosing `UploadProjectProvider`'s
 * project (the owner of the resource being edited), falling back to the
 * active project from AppContext only when neither is set.
 */
export const useFileUpload = (purpose: FilePurpose, explicitProjectId?: string) => {
  const { t } = useTranslation();
  const contextProjectId = useUploadProjectId();
  const { project } = useAppContext();
  const projectId = explicitProjectId ?? contextProjectId ?? project?.id;
  const { invoke: createFileUpload } = useCreateFileUploadMutation();
  const { invoke: completeFileUpload } = useCompleteFileUploadMutation();

  const complete = useCallback(
    async (fileId: string, signal?: AbortSignal): Promise<string | undefined> => {
      for (let attempt = 0; ; attempt += 1) {
        signal?.throwIfAborted();
        try {
          return (await completeFileUpload(fileId))?.url;
        } catch (error) {
          const delay = COMPLETE_RETRY_DELAYS_MS[attempt];
          if (serverErrorCode(error) !== FILE_UPLOAD_IN_PROGRESS || delay === undefined) {
            throw error;
          }
          await sleep(delay);
        }
      }
    },
    [completeFileUpload],
  );

  /**
   * An aborted upload stops at the next step; one already sent may still be
   * registered, and the cleanup job removes what was never completed.
   */
  const upload = useCallback(
    async (file: File, signal?: AbortSignal): Promise<string> => {
      if (!projectId || file.size === 0) {
        throw new FileUploadError(t('components.upload.invalidFile'));
      }
      if (!isUploadImageType(file.type)) {
        throw new FileUploadError(t('components.upload.unsupportedImageType'));
      }
      const maxBytes = FILE_PURPOSE_MAX_BYTES[purpose];
      if (file.size > maxBytes) {
        throw new FileUploadError(
          t('components.upload.maxFileSizeExceeded', { mb: maxBytes / MiB }),
        );
      }

      const target = await createFileUpload({
        projectId,
        purpose,
        contentType: file.type,
        size: file.size,
      });
      if (!target) {
        throw new FileUploadError(t('components.upload.uploadFailed'));
      }
      signal?.throwIfAborted();
      // Only this content type is signed: storage keeps the bytes inert until
      // the server has checked them.
      const response = await fetch(target.uploadUrl, {
        method: 'PUT',
        body: file,
        headers: { 'Content-Type': 'application/octet-stream' },
        signal,
      });
      if (!response.ok) {
        throw new FileUploadError(t('components.upload.uploadFailed'));
      }
      const url = await complete(target.fileId, signal);
      if (!url) {
        throw new FileUploadError(t('components.upload.uploadFailed'));
      }
      return url;
    },
    [complete, createFileUpload, projectId, purpose, t],
  );

  return { upload };
};
