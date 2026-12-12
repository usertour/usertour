import { useMutation } from '@apollo/client';
import { useCallback } from 'react';
import {
  CreatePresignedUrlDocument,
  CreateFileUploadDocument,
  CompleteFileUploadDocument,
  type CreateFileUploadInput,
} from '../graphql';

/** A signed PUT URL for one file in the configured storage, with the CDN URL the file will have. */
export const useCreatePresignedUrlMutation = () => {
  const [mutation, { loading, error }] = useMutation(CreatePresignedUrlDocument);
  const invoke = useCallback(
    async (fileName: string, storageType = 'S3') => {
      const response = await mutation({ variables: { fileName, storageType } });
      return response.data?.createPresignedUrl;
    },
    [mutation],
  );
  return { invoke, loading, error };
};

export type { FilePurpose } from '../graphql';

export const useFileUploadMutations = () => {
  const [start] = useMutation(CreateFileUploadDocument);
  const [finish] = useMutation(CompleteFileUploadDocument);
  const createFileUpload = useCallback(
    async (data: CreateFileUploadInput) => {
      const response = await start({ variables: { data } });
      return response.data?.createFileUpload;
    },
    [start],
  );
  const completeFileUpload = useCallback(
    async (fileId: string) => {
      const response = await finish({ variables: { fileId } });
      return response.data?.completeFileUpload;
    },
    [finish],
  );
  return { createFileUpload, completeFileUpload };
};
