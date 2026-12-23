import { createHmac, timingSafeEqual } from 'node:crypto';

/** Keeps these MACs apart from anything else signed with the same secret. */
const PURPOSE = 'usertour:local-file-upload';

type UploadTokenClaims = {
  fileId: string;
  /** Exact byte count the upload must have. */
  size: number;
};

const signingKey = (secret: string) => createHmac('sha256', secret).update(PURPOSE).digest();

const sign = (secret: string, claims: UploadTokenClaims, expiresAtSeconds: number) =>
  createHmac('sha256', signingKey(secret))
    .update(`${claims.fileId}.${expiresAtSeconds}.${claims.size}`)
    .digest();

/**
 * Authorizes one PUT to the local driver's upload route — what a presigned
 * URL is for S3: `{expiry in unix seconds}.{base64url HMAC-SHA256}` over the
 * file id, expiry and size, so it can't be replayed for another file, after
 * it expires, or with another size.
 */
export const createUploadToken = (
  secret: string,
  claims: UploadTokenClaims,
  expiresAt: Date,
): string => {
  const expiresAtSeconds = Math.floor(expiresAt.getTime() / 1000);
  return `${expiresAtSeconds}.${sign(secret, claims, expiresAtSeconds).toString('base64url')}`;
};

export const isValidUploadToken = (
  secret: string,
  token: string,
  claims: UploadTokenClaims,
  now: Date,
): boolean => {
  const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) {
    return false;
  }
  const expiresAtSeconds = Number(match[1]);
  if (expiresAtSeconds * 1000 <= now.getTime()) {
    return false;
  }
  const expected = sign(secret, claims, expiresAtSeconds);
  const actual = Buffer.from(match[2], 'base64url');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
};
