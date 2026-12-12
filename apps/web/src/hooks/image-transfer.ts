import type {
  FilePurpose,
  useCreatePresignedUrlMutation,
  useFileUploadMutations,
} from '@usertour/data';

export type UploadedImage = { url: string; fileId?: string };
export type UploadImage = (file: File, signal?: AbortSignal) => Promise<UploadedImage>;
export const MANAGED_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

type TransferOptions = ReturnType<typeof useFileUploadMutations> & {
  createPresignedUrl: ReturnType<typeof useCreatePresignedUrlMutation>['invoke'];
  mode?: string;
  projectId?: string;
  purpose: FilePurpose;
  failureMessage: string;
};

const inlineImage = (file: File) =>
  new Promise<UploadedImage>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ url: reader.result as string });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

// Decide how to upload *before* signing. Never downgrade on a failed PUT or confirmation.
export async function transferImage(
  file: File,
  options: TransferOptions,
  signal?: AbortSignal,
): Promise<UploadedImage> {
  const { mode, projectId, purpose, failureMessage } = options;
  if (mode === 'inline') return inlineImage(file);

  async function put(signedUrl: string) {
    signal?.throwIfAborted();
    const response = await fetch(signedUrl, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': file.type },
      signal,
    });
    if (!response.ok) throw new Error(failureMessage);
    signal?.throwIfAborted();
  }

  if (mode === 'legacy') {
    const signed = await options.createPresignedUrl(file.name);
    if (!signed?.signedUrl || !signed.cdnUrl) throw new Error(failureMessage);
    await put(signed.signedUrl);
    return { url: signed.cdnUrl };
  }
  if (mode !== 'managed' || !projectId || !MANAGED_TYPES.includes(file.type)) {
    throw new Error(failureMessage);
  }
  const pending = await options.createFileUpload({
    fileName: file.name,
    size: file.size,
    mimeType: file.type,
    projectId,
    purpose,
  });
  if (!pending?.signedUrl || !pending.id) throw new Error(failureMessage);
  await put(pending.signedUrl);
  const fileRecord = await options.completeFileUpload(pending.id);
  if (!fileRecord?.url || fileRecord.id !== pending.id) throw new Error(failureMessage);
  return { url: fileRecord.url, fileId: fileRecord.id };
}
