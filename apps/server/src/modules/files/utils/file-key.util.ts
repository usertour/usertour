import type { UploadImageMimeType } from '@usertour/constants';

import { imageExtension } from './sniff-image-type.util';

/**
 * Where uploads wait until completeFileUpload has verified them. Outside
 * `projects/`, so nothing unverified ever sits under a published prefix.
 */
export const PENDING_FILES_PREFIX = 'pending/';

export const pendingFileKey = (fileId: string): string => `${PENDING_FILES_PREFIX}${fileId}`;

/** Every published object of a project; a project purge sweeps it. */
export const projectFilesPrefix = (projectId: string): string => `projects/${projectId}/`;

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
