import { FilePurpose } from '@usertour/types';

const MiB = 1024 * 1024;

/**
 * Upload size limit per purpose, enforced by the server on the declared size
 * when the upload starts and on the stored size when it completes; the web
 * checks it first to fail fast.
 */
export const FILE_PURPOSE_MAX_BYTES: Record<FilePurpose, number> = {
  [FilePurpose.PROJECT_LOGO]: 1 * MiB,
  [FilePurpose.CONTENT_ICON]: 1 * MiB,
  [FilePurpose.THEME_IMAGE]: 2 * MiB,
  [FilePurpose.THEME_AVATAR]: 2 * MiB,
  [FilePurpose.CONTENT_IMAGE]: 10 * MiB,
};

/**
 * Image types accepted by every upload entry point (the `accept` attribute of
 * file inputs) and by the server, which checks the file's actual bytes.
 */
export const UPLOAD_IMAGE_MIME_TYPES = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml',
] as const;

export type UploadImageMimeType = (typeof UPLOAD_IMAGE_MIME_TYPES)[number];
