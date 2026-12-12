import { InvalidImageUploadError, NoPermissionError } from '@/modules/common/errors/errors';
import type { FileOwner } from '@/modules/file-storage/utils/file-path.util';
import type { File, Prisma } from '@prisma/client';
import { roleCan } from '@usertour/constants';
import type { Role } from '@usertour/types';
import { UPLOAD_POLICY } from '../constants/file-upload.constant';

export function fileOwner(file: Pick<File, 'projectId' | 'userId'>): FileOwner {
  if (file.projectId && !file.userId) return { type: 'project', id: file.projectId };
  if (file.userId && !file.projectId) return { type: 'user', id: file.userId };
  throw new InvalidImageUploadError();
}

// A project deletion, membership change or account removal waits for an
// authorized write to commit. Other uploads can still share the same owner.
export async function requireUploadAccess(
  tx: Prisma.TransactionClient,
  userId: string,
  owner: FileOwner,
  purpose: File['purpose'],
) {
  const { capability } = UPLOAD_POLICY[purpose];
  if (owner.type === 'user') {
    if (capability !== null || userId !== owner.id) throw new NoPermissionError();
    const users = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM "User" WHERE id = ${userId} AND disabled = false FOR SHARE
    `;
    if (!users.length) throw new NoPermissionError();
    return;
  }

  const [member] = await tx.$queryRaw<{ role: Role }[]>`
    SELECT m.role::text AS role FROM "UserOnProject" m
    JOIN "Project" p ON p.id = m."projectId"
    JOIN "User" u ON u.id = m."userId" AND u.disabled = false
    WHERE m."userId" = ${userId} AND p.id = ${owner.id} AND p."deletedAt" IS NULL
    FOR SHARE OF p, m, u
  `;
  if (!capability || !member || !roleCan(member.role, capability)) throw new NoPermissionError();
}
