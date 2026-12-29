import { FileStatus } from '@prisma/client';

// Account files are never accepted by the project-scoped FilePurpose input.
export const AVATAR_PURPOSE = 'PROFILE_AVATAR';
export const AVATAR_CACHE_CONTROL = 'public, max-age=3600';
export const avatarKey = (userId: string, id: string) => `users/${userId}/${id}.webp`;

// Preload the one active avatar for lists, without exposing arbitrary legacy
// User.avatarUrl strings or doing a file lookup for each member.
export const avatarFiles = {
  where: { purpose: AVATAR_PURPOSE, status: FileStatus.UPLOADED },
  select: { key: true },
};
