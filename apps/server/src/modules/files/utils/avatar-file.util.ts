import { FileStatus } from '@prisma/client';
import { UserFilePurpose } from '@usertour/types';

// Preload the one active avatar for lists, without exposing arbitrary legacy
// User.avatarUrl strings or doing a file lookup for each member.
export const avatarFiles = {
  where: { purpose: UserFilePurpose.PROFILE_AVATAR, status: FileStatus.UPLOADED },
  select: { key: true, purpose: true },
};
