import { createUploadToken, isValidUploadToken } from './upload-token.util';

const SECRET = 'jwt-secret';
const CLAIMS = { fileId: '6f1c1f8e-3f4e-4c55-9d3a-2f6b0a9f7a11', size: 2048 };
const NOW = new Date('2026-01-01T00:00:00Z');
const EXPIRES = new Date(NOW.getTime() + 15 * 60 * 1000);

describe('upload token', () => {
  const token = createUploadToken(SECRET, CLAIMS, EXPIRES);

  it('authorizes the upload it was issued for until it expires', () => {
    expect(isValidUploadToken(SECRET, token, CLAIMS, NOW)).toBe(true);
    expect(isValidUploadToken(SECRET, token, CLAIMS, EXPIRES)).toBe(false);
  });

  it('is bound to the file, the size and the secret', () => {
    expect(isValidUploadToken(SECRET, token, { ...CLAIMS, size: 2049 }, NOW)).toBe(false);
    expect(
      isValidUploadToken(
        SECRET,
        token,
        { ...CLAIMS, fileId: CLAIMS.fileId.replace('6', '7') },
        NOW,
      ),
    ).toBe(false);
    expect(isValidUploadToken('another-secret', token, CLAIMS, NOW)).toBe(false);
  });

  it('rejects a token whose expiry or signature was altered', () => {
    const [expiry, signature] = token.split('.');
    expect(isValidUploadToken(SECRET, `${Number(expiry) + 3600}.${signature}`, CLAIMS, NOW)).toBe(
      false,
    );
    const flipped = `${signature.startsWith('A') ? 'B' : 'A'}${signature.slice(1)}`;
    expect(isValidUploadToken(SECRET, `${expiry}.${flipped}`, CLAIMS, NOW)).toBe(false);
    expect(isValidUploadToken(SECRET, 'not-a-token', CLAIMS, NOW)).toBe(false);
  });
});
