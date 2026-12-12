import { InvalidFileReferenceError } from '@/modules/common/errors/errors';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';

type Image = Record<string, unknown>;
type Reference = { url: string; field: string; image?: Image };

// Only visit image slots. Links, embed destinations and plain text can contain
// the same URL without attaching a file to the project.
function references(root: unknown): Reference[] {
  const result: Reference[] = [];
  const stack = [{ value: root, key: '' }];
  while (stack.length) {
    const { value, key } = stack.pop()!;
    if (!value || typeof value !== 'object') continue;
    const node = value as Image;
    if (node.type === 'image' && (node.fileId != null || typeof node.url === 'string')) {
      if (typeof node.url !== 'string') throw new InvalidFileReferenceError();
      result.push({ url: node.url, field: 'image', image: node });
    } else if (key === 'avatar' && typeof node.url === 'string') {
      result.push({ url: node.url, field: 'avatar' });
    }
    for (const [field, child] of Object.entries(node)) {
      if (child && typeof child === 'object') stack.push({ value: child, key: field });
      if (typeof child === 'string' && ['imageUrl', 'iconUrl', 'logoUrl'].includes(field)) {
        result.push({ url: child, field });
      }
    }
  }
  return result;
}

// A configured CDN can have a base path. Recognize encoded or non-canonical
// spellings too, then require the exact canonical URL before persisting it.
function managedPath(url: string, base: URL | undefined): string | undefined {
  if (/^\s*blob:/i.test(url)) throw new InvalidFileReferenceError();
  if (!base || !url || url.startsWith('data:')) return;
  let parsed: URL;
  try {
    parsed = new URL(url, base);
  } catch {
    return;
  }
  if (parsed.host !== base.host) return;
  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    throw new InvalidFileReferenceError();
  }
  const prefix = decodeURIComponent(base.pathname);
  if (!path.startsWith(prefix)) return;
  const key = path.slice(prefix.length).replace(/^\/+/, '');
  if (/^(temporary|users)\//.test(key)) throw new InvalidFileReferenceError();
  if (key.startsWith('projects/')) return key;
}

@Injectable()
export class FileReferenceService {
  constructor(private readonly config: ConfigService) {}

  /**
   * Normalize the caller's JSON before writing it. A URL-only client can
   * round-trip a managed image, but only a confirmed row proves ownership.
   * Keep this independent of the switch for starting new uploads.
   */
  async normalize(
    db: Pick<Prisma.TransactionClient, 'file'>,
    projectId: string | null,
    next: unknown,
    previous?: unknown,
  ) {
    const domain = this.config.get<string>('aws.s3.domain')?.replace(/\/+$/, '');
    const base = domain && URL.canParse(domain) ? new URL(`${domain}/`) : undefined;
    const pending = references(next)
      .map((ref) => ({ ...ref, path: managedPath(ref.url, base) }))
      .filter((ref) => ref.path || ref.image?.fileId != null);
    if (!pending.length) return;
    if (!projectId) throw new InvalidFileReferenceError();

    const priorIds = new Map<string, string>();
    // Count occurrences so an unchanged deleted image can survive a style
    // edit, without making that file available to attach a second time.
    const retained = new Map<string, number>();
    for (const { url, field, image } of references(previous)) {
      if (typeof image?.fileId === 'string') priorIds.set(image.fileId, url);
      if (!url || url.startsWith('data:')) continue;
      const key = `${field}:${url}`;
      retained.set(key, (retained.get(key) ?? 0) + 1);
    }
    const paths = new Set<string>();
    for (const { path, image, url } of pending) {
      if (path) {
        paths.add(path);
      } else if (typeof image?.fileId === 'string' && priorIds.has(image.fileId)) {
        if (priorIds.get(image.fileId) === url) continue;
        // A shallow merge on an older client may echo the replaced ID.
        image.fileId = undefined;
      } else {
        throw new InvalidFileReferenceError();
      }
    }
    if (!paths.size) return;
    const files = await db.file.findMany({
      where: {
        projectId,
        project: { deletedAt: null },
        status: 'UPLOADED',
        path: { in: [...paths] },
      },
      select: { id: true, path: true, deletedAt: true },
    });
    const byPath = new Map(files.map((file) => [file.path, file]));
    for (const { url, field, image, path } of pending) {
      if (!path) continue;
      const file = byPath.get(path);
      if (
        !file ||
        url !== `${domain}/${file.path}` ||
        (image?.fileId != null && image.fileId !== file.id)
      ) {
        throw new InvalidFileReferenceError();
      }
      if (file.deletedAt) {
        const key = `${field}:${url}`;
        const remaining = retained.get(key) ?? 0;
        if (!remaining) throw new InvalidFileReferenceError();
        retained.set(key, remaining - 1);
      }
      if (image) image.fileId = file.id;
    }
  }
}
