import { hasOwn } from '@usertour/helpers';
import {
  FILE_PURPOSE_MAX_BYTES,
  UPLOAD_IMAGE_MIME_TYPES,
  type UploadImageMimeType,
} from '@usertour/constants';
import type { FilePurpose } from '@usertour/types';

import { MAX_SANITIZABLE_SVG_BYTES } from '../constants/file-upload.constant';

export const isFilePurpose = (value: unknown): value is FilePurpose =>
  typeof value === 'string' && hasOwn(FILE_PURPOSE_MAX_BYTES, value);

export const isUploadImageMimeType = (value: string): value is UploadImageMimeType =>
  (UPLOAD_IMAGE_MIME_TYPES as readonly string[]).includes(value);

/** The largest file a purpose accepts, which for SVGs is also capped by what can be sanitized. */
export const maxUploadBytes = (purpose: FilePurpose, mimeType: UploadImageMimeType): number => {
  const limit = FILE_PURPOSE_MAX_BYTES[purpose];
  return mimeType === 'image/svg+xml' ? Math.min(limit, MAX_SANITIZABLE_SVG_BYTES) : limit;
};
