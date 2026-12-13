import type { FilePurpose, Prisma, PrismaClient } from '@prisma/client';
import type { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import type { FileMetadata } from '@/modules/file-storage/drivers/storage-driver';
import type { FileOwner } from '@/modules/file-storage/utils/file-path.util';
import { isLegacyKey, sameMetadata } from '@/modules/file-storage/utils/legacy-path.util';
import { fileOwner } from '../utils/file-owner.util';
import { scanReferences, type LegacyEvidence } from './legacy-references';

type Status =
  | 'candidate'
  | 'tracked'
  | 'shared'
  | 'ambiguous'
  | 'missing'
  | 'unreferenced'
  | 'held'
  | 'changed';
type Entry = {
  path: string;
  status: Status;
  owners: FileOwner[];
  sources: string[];
  references: number;
  purpose?: FilePurpose;
  metadata?: FileMetadata;
  reason?: string;
  approved?: boolean;
};

export type LegacyReport = {
  version: 1;
  storageId: string;
  generatedAt: string;
  counts: Partial<Record<Status, number>>;
  items: Entry[];
};

async function snapshot(db: Prisma.TransactionClient, base: URL) {
  const refs = await scanReferences(db, base);
  const files = await db.file.findMany({
    where: {
      NOT: { OR: [{ path: { startsWith: 'projects/' } }, { path: { startsWith: 'users/' } }] },
    },
    select: {
      path: true,
      projectId: true,
      userId: true,
      purpose: true,
      status: true,
      size: true,
      mimeType: true,
      legacyETag: true,
      legacyStorageId: true,
    },
  });
  const holds = await db.legacyFileHold.findMany({ select: { path: true, reason: true } });
  return {
    refs,
    files: new Map(files.map((file) => [file.path, file])),
    holds: new Map(holds.map((hold) => [hold.path, hold.reason])),
  };
}

function describe(path: string, refs: LegacyEvidence | undefined, file: FileOwner | undefined) {
  const owners = new Map(refs?.owners);
  if (file) owners.set(`${file.type}:${file.id}`, file);
  return {
    path,
    owners: [...owners.values()].sort(
      (a, b) => a.type.localeCompare(b.type) || a.id.localeCompare(b.id),
    ),
    sources: [...(refs?.sources ?? [])].sort(),
    references: refs?.count ?? 0,
  };
}

export async function inventory(
  db: PrismaClient,
  storage: FileStorageService,
): Promise<LegacyReport> {
  const scope = storage.legacyStorage;
  if (!scope) throw new Error('A storage domain is required');
  const keys = new Set<string>();
  for await (const page of storage.listLegacyFiles()) {
    for (const key of page) keys.add(key);
  }
  // Release the database snapshot before any HEAD requests.
  const { refs, files, holds } = await db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return snapshot(tx, scope.base);
    },
    { isolationLevel: 'RepeatableRead', timeout: 600_000 },
  );

  async function inspect(path: string): Promise<Entry> {
    const evidence = refs.get(path);
    const file = files.get(path);
    const info = describe(path, evidence, file && fileOwner(file));
    if (holds.has(path)) return { ...info, status: 'held', reason: holds.get(path) };
    if (info.owners.length > 1) return { ...info, status: 'shared' };
    if (!isLegacyKey(path) || evidence?.ambiguous || evidence?.purposes.size > 1) {
      return { ...info, status: 'ambiguous' };
    }
    if (!info.owners.length) return { ...info, status: 'unreferenced' };
    if (file && (file.status !== 'UPLOADED' || file.legacyStorageId !== scope.id)) {
      return { ...info, status: 'changed' };
    }
    if (!keys.has(path)) return { ...info, status: 'missing' };
    const metadata = await storage.legacyMetadata(path);
    if (!metadata) return { ...info, status: 'missing' };
    const purpose = file?.purpose ?? evidence?.purposes.values().next().value;
    if (
      !purpose ||
      !Number.isSafeInteger(metadata.size) ||
      metadata.size <= 0 ||
      !metadata.etag ||
      metadata.etag === '*' ||
      !/^image\/[a-z0-9.+-]+$/i.test(metadata.contentType ?? '')
    ) {
      return { ...info, status: 'ambiguous' };
    }
    if (file) {
      return {
        ...info,
        purpose,
        metadata,
        status: sameMetadata(file, metadata) ? 'tracked' : 'changed',
      };
    }
    return { ...info, purpose, metadata, status: 'candidate', approved: false };
  }

  const paths = [...new Set([...keys, ...refs.keys(), ...files.keys(), ...holds.keys()])].sort();
  const items: Entry[] = [];
  const counts: LegacyReport['counts'] = {};
  for (let i = 0; i < paths.length; i += 8) {
    const entries = await Promise.all(paths.slice(i, i + 8).map(inspect));
    for (const entry of entries) {
      items.push(entry);
      counts[entry.status] = (counts[entry.status] ?? 0) + 1;
    }
  }
  return { version: 1, storageId: scope.id, generatedAt: new Date().toISOString(), counts, items };
}

// Only these messages may be printed by the operator CLI.
export class InventoryReviewError extends Error {}

// Approval authorizes only the reviewed tuple. Always derive writes from a
// fresh scan, never from paths, owner IDs or metadata supplied by the operator.
export async function applyReviewed(
  db: PrismaClient,
  storage: FileStorageService,
  reviewed: LegacyReport,
) {
  if (
    reviewed?.version !== 1 ||
    !Array.isArray(reviewed.items) ||
    reviewed.storageId !== storage.legacyStorage?.id
  ) {
    throw new InventoryReviewError('Invalid report or storage configuration changed.');
  }
  const fresh = await inventory(db, storage);
  const current = new Map(fresh.items.map((item) => [item.path, item]));
  const rows: Prisma.FileCreateManyInput[] = [];
  for (const [index, item] of reviewed.items.entries()) {
    if (item.approved !== true) continue;
    const entry = current.get(item.path);
    const owner = entry?.owners[0];
    if (
      item.status !== 'candidate' ||
      !entry ||
      !['candidate', 'tracked'].includes(entry.status) ||
      item.owners?.length !== 1 ||
      !owner ||
      item.owners[0]?.type !== owner.type ||
      item.owners[0]?.id !== owner.id ||
      item.purpose !== entry.purpose ||
      !entry.metadata ||
      item.metadata?.size !== entry.metadata.size ||
      item.metadata.etag !== entry.metadata.etag ||
      item.metadata.contentType !== entry.metadata.contentType
    ) {
      throw new InventoryReviewError(
        `Approval at items[${index}] is stale or invalid. Review a fresh inventory.`,
      );
    }
    current.delete(item.path);
    if (entry.status === 'tracked') continue;
    rows.push({
      path: entry.path,
      name: entry.path.slice(entry.path.indexOf('/') + 1),
      projectId: owner.type === 'project' ? owner.id : null,
      userId: owner.type === 'user' ? owner.id : null,
      purpose: entry.purpose,
      status: 'UPLOADED',
      size: entry.metadata.size,
      mimeType: entry.metadata.contentType,
      legacyStorageId: fresh.storageId,
      legacyETag: entry.metadata.etag,
    });
  }
  if (rows.length) {
    await db.$transaction(
      async (tx) => {
        for (let i = 0; i < rows.length; i += 500) {
          const data = rows.slice(i, i + 500);
          const held = await tx.legacyFileHold.findFirst({
            where: { path: { in: data.map((r) => r.path) } },
          });
          if (held)
            throw new InventoryReviewError('A reviewed key has been held for reconciliation.');
          // Do not skip conflicts. Concurrent changes should invalidate the batch.
          await tx.file.createMany({ data });
        }
      },
      { timeout: 60_000 },
    );
  }
  return rows.length;
}
