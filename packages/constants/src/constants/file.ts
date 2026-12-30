import { FilePurpose } from '@usertour/types';

const MiB = 1024 * 1024;

/** The original stays in the browser. The upload limit applies to the PNG crop. */
export const MAX_AVATAR_SOURCE_BYTES = 10 * MiB;
export const MAX_AVATAR_BYTES = 5 * MiB;
export const AVATAR_CROP_SIZE = 512;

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
 * Image types accepted by project upload entry points (the `accept` attribute of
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

/**
 * Images the built-in content templates point at. They sit in the Usertour
 * cloud bucket under the key layout uploads had before files were tracked, but
 * they belong to Usertour, not to a project: every new content created from a
 * template points at them. The legacy file backfill therefore never registers
 * them, so purging a project never deletes them. A template image added later
 * goes here too.
 */
export const TEMPLATE_IMAGE_URLS = {
  modalWelcome:
    'https://assets.usertour.io/5d9975de-f095-40ee-a6f9-8da3c3c38515/stick-figures-holding-word-welcome-vector-banner-text-welcome-welcome-together-people-big-colorful-letters-114865217.webp',
} as const;
