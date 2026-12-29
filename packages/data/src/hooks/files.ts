import { useMutation } from '@apollo/client';
import { useCallback } from 'react';
import {
  CompleteAvatarUploadDocument,
  CreateAvatarUploadDocument,
  RemoveAvatarDocument,
  CompleteFileUploadDocument,
  CreateFileUploadDocument,
  type CreateFileUploadInput,
} from '../graphql';

export type { CreateFileUploadInput };

/**
 * Registers an upload and returns where to PUT the bytes: exactly the declared
 * size, with `Content-Type: application/octet-stream`.
 */
export const useCreateFileUploadMutation = () => {
  const [mutation, { loading, error }] = useMutation(CreateFileUploadDocument);
  const invoke = useCallback(
    async (data: CreateFileUploadInput) => {
      const response = await mutation({ variables: { data } });
      return response.data?.createFileUpload;
    },
    [mutation],
  );
  return { invoke, loading, error };
};

/** Verifies the uploaded bytes and publishes them; returns the file's public URL. */
export const useCompleteFileUploadMutation = () => {
  const [mutation, { loading, error }] = useMutation(CompleteFileUploadDocument);
  const invoke = useCallback(
    async (fileId: string) => {
      const response = await mutation({ variables: { fileId } });
      return response.data?.completeFileUpload;
    },
    [mutation],
  );
  return { invoke, loading, error };
};

export const useAvatarMutations = () => {
  const [create] = useMutation(CreateAvatarUploadDocument);
  const [complete] = useMutation(CompleteAvatarUploadDocument);
  const [remove] = useMutation(RemoveAvatarDocument);

  return {
    create: async (size: number) =>
      (await create({ variables: { size } })).data?.createAvatarUpload,
    complete: async (fileId: string) =>
      (await complete({ variables: { fileId } })).data?.completeAvatarUpload.uploadedAvatarUrl,
    remove: async () => (await remove()).data?.removeAvatar.id,
  };
};
