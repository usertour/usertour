import type { PrismaClient } from '@prisma/client';
import type { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import { isLegacyKey, sameMetadata } from '@/modules/file-storage/utils/legacy-path.util';
import { scanReferences } from './legacy-references';

export async function purgeLegacyFiles(
  db: PrismaClient,
  storage: FileStorageService,
  projectId: string,
  prefix: string,
) {
  const files = await db.file.findMany({
    where: { projectId, NOT: { path: { startsWith: prefix } } },
    select: {
      id: true,
      path: true,
      status: true,
      size: true,
      mimeType: true,
      legacyETag: true,
      legacyStorageId: true,
    },
  });
  const scope = storage.legacyStorage;
  for (const file of files) {
    if (
      !scope ||
      !isLegacyKey(file.path) ||
      file.status !== 'UPLOADED' ||
      !file.legacyETag ||
      file.legacyStorageId !== scope.id
    ) {
      throw new Error(`File ${file.id} requires legacy storage reconciliation`);
    }
  }
  if (!scope) return;

  // Keep evidence outside the project cascade. Otherwise a shared key might
  // look like a single-owner candidate once the first project is gone.
  const paths = new Set(files.map((file) => file.path));
  const local = await scanReferences(db, scope.base, { projectId });
  const unreviewed = [...local.keys()].filter((path) => !paths.has(path));
  for (let i = 0; i < unreviewed.length; i += 500) {
    await db.legacyFileHold.createMany({
      data: unreviewed.slice(i, i + 500).map((path) => ({ path, reason: 'unreviewed-at-purge' })),
      skipDuplicates: true,
    });
  }
  if (!paths.size) return;

  // Only an approved row warrants an installation-wide scan. A reference can
  // veto that approval but can never authorize an object deletion by itself.
  const refs = await scanReferences(db, scope.base, { only: paths });
  for (const file of files) {
    const path = file.path;
    if (await db.legacyFileHold.findUnique({ where: { path } })) continue;
    const evidence = refs.get(path);
    const shared =
      evidence && (evidence.owners.size > 1 || !evidence.owners.has(`project:${projectId}`));
    let reason = shared
      ? 'shared'
      : evidence?.ambiguous || evidence?.purposes.size > 1
        ? 'ambiguous'
        : undefined;
    if (!reason) {
      const metadata = await storage.legacyMetadata(path);
      if (metadata && !sameMetadata(file, metadata)) reason = 'changed';
    }
    if (reason) {
      await db.legacyFileHold.createMany({ data: [{ path, reason }], skipDuplicates: true });
      continue;
    }
    // A missing HEAD can still hide previous versions behind a delete marker.
    await storage.deleteLegacyFile(path, file.legacyETag);
  }
}
