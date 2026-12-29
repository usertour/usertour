import type { UploadImageMimeType } from '@usertour/constants';

import { imageExtension } from './sniff-image-type.util';

/**
 * Unverified uploads stay outside both published prefixes.
 */
export const PENDING_FILES_PREFIX = 'pending/';

export const pendingFileKey = (fileId: string): string => `${PENDING_FILES_PREFIX}${fileId}`;

/** Every published object of a project; a project purge sweeps it. */
export const projectFilesPrefix = (projectId: string): string => `projects/${projectId}/`;

export const userFilesPrefix = (userId: string): string => `users/${userId}/`;

export const publishedUserFilePrefix = (userId: string, fileId: string): string =>
  `${userFilesPrefix(userId)}${fileId}.`;

export const publishedUserFileKey = (
  userId: string,
  fileId: string,
  mimeType: UploadImageMimeType,
): string => `${publishedUserFilePrefix(userId, fileId)}${imageExtension(mimeType)}`;

/**
 * A published object. Its extension comes from the sniffed type, never from
 * the name the user uploaded the file under.
 */
export const publishedFileKey = (
  projectId: string,
  fileId: string,
  mimeType: UploadImageMimeType,
): string => `${projectFilesPrefix(projectId)}${fileId}.${imageExtension(mimeType)}`;

/**
 * The published object of a file whatever its extension: a crash between
 * publishing and recording the key leaves an object no row names yet.
 */
export const publishedFilePrefix = (projectId: string, fileId: string): string =>
  `${projectFilesPrefix(projectId)}${fileId}.`;
