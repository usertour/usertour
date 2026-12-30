import { useMutation } from '@apollo/client';
import { useCallback } from 'react';
import {
  CompleteUserFileUploadDocument,
  CreateUserFileUploadDocument,
  RemoveUserFileDocument,
  CompleteFileUploadDocument,
  CreateFileUploadDocument,
  type CreateFileUploadInput,
  type CreateUserFileUploadInput,
  type UserFilePurpose,
} from '../graphql';
import { NOTIFIES_OWN_FAILURES } from '../query';

export type { CreateFileUploadInput, CreateUserFileUploadInput };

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

export const useUserFileMutations = () => {
  const [create] = useMutation(CreateUserFileUploadDocument);
  const [complete] = useMutation(CompleteUserFileUploadDocument);
  const [remove] = useMutation(RemoveUserFileDocument);

  return {
    create: async (data: CreateUserFileUploadInput, signal?: AbortSignal) => {
      // The upload dialog handles failures and knows when the user cancelled.
      const response = await create({
        variables: { data },
        context: { fetchOptions: { signal }, [NOTIFIES_OWN_FAILURES]: true },
      });
      return response.data?.createUserFileUpload;
    },
    complete: async (fileId: string) =>
      (await complete({ variables: { fileId } })).data?.completeUserFileUpload.url,
    remove: async (purpose: UserFilePurpose) =>
      (await remove({ variables: { purpose } })).data?.removeUserFile.id,
  };
};
