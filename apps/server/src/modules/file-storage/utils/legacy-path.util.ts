import { createHash } from 'node:crypto';
import type { FileMetadata } from '../drivers/storage-driver';
import type { Config } from '@/modules/common/types/config.type';
import { FileStorageUnavailableError } from '@/modules/common/errors/errors';

// The old signer used uuid.v4() and one original filename. Never treat a
// managed prefix, folder, traversal segment or double-encoded key as legacy.
const legacyPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\/[^/\\]+$/;
// Report odd filenames too, but keep them out of all storage operations.
export const looksLikeLegacyKey = (key: string) => legacyPattern.test(key);

export function isLegacyKey(key: string) {
  return (
    looksLikeLegacyKey(key) &&
    !/\/\.{1,2}$|%[0-9a-f]{2}|[\p{Cc}?#]/iu.test(key) &&
    Buffer.byteLength(key) <= 1024
  );
}

export function legacyStorage(s3: Config['aws']['s3']) {
  if (!s3?.domain || !URL.canParse(s3.domain)) throw new FileStorageUnavailableError();
  const base = new URL(s3.domain);
  if (
    !['http:', 'https:'].includes(base.protocol) ||
    base.search ||
    base.hash ||
    base.username ||
    base.password
  ) {
    throw new FileStorageUnavailableError();
  }
  base.pathname = `${base.pathname.replace(/\/+$/, '')}/`;
  // Pin approvals to a deployment's storage, without retaining credentials.
  const id = createHash('sha256')
    .update(JSON.stringify([s3.endpoint || null, s3.region, s3.bucket, base.href]))
    .digest('hex');
  return { base, id };
}

export function sameMetadata(
  file: { size: bigint; mimeType: string; legacyETag: string | null },
  metadata: FileMetadata,
) {
  return (
    metadata.etag === file.legacyETag &&
    BigInt(metadata.size) === file.size &&
    metadata.contentType === file.mimeType
  );
}

// Both the original raw filename and the later encodeURIComponent spelling
// exist in the wild. Decode exactly once, without interpreting '+' as a space.
export function legacyReference(url: string, base: URL) {
  if (!/^https?:\/\//i.test(url)) return;
  let parsed: URL;
  let path: string;
  try {
    parsed = new URL(url);
    if (parsed.origin !== base.origin || !parsed.pathname.startsWith(base.pathname)) return;
    path = decodeURIComponent(parsed.pathname.slice(base.pathname.length).replace(/^\/+/, ''));
  } catch {
    return;
  }
  if (!isLegacyKey(path)) return;
  const ambiguous =
    !!(parsed.username || parsed.password || parsed.search || parsed.hash) ||
    url.includes('\\') ||
    url.trim() !== url ||
    /%2f|%5c|\p{Cc}|\/(?:\.|%2e){1,2}\//iu.test(url);
  return { path, ambiguous };
}
