import { assertStorageKey, assertStoragePrefix } from './storage-key.util';

describe('assertStorageKey', () => {
  it.each([
    'projects/p1/f1.png',
    'pending/f1',
    // Legacy keys embed the uploaded file name.
    '0b6e2c8e-uuid/My Logo (final).PNG',
    '0b6e2c8e-uuid/图片.png',
  ])('accepts %p', (key) => {
    expect(() => assertStorageKey(key)).not.toThrow();
  });

  it.each([
    ['', 'empty'],
    ['/projects/p1/f1.png', 'absolute'],
    ['projects//f1.png', 'empty segment'],
    ['projects/p1/', 'trailing slash'],
    ['projects/../secrets', '..'],
    ['./f1.png', '.'],
    ['projects\\p1', 'backslash'],
    ['projects/p1/f1\u0000.png', 'control character'],
    [`projects/${'a'.repeat(1024)}`, 'too long'],
  ])('rejects %p (%s)', (key) => {
    expect(() => assertStorageKey(key)).toThrow(/Invalid storage key/);
  });
});

describe('assertStoragePrefix', () => {
  it.each(['projects/p1/', 'projects/p1/f1', 'pending/'])('accepts %p', (prefix) => {
    expect(() => assertStoragePrefix(prefix)).not.toThrow();
  });

  it.each(['', '/', 'projects//', '../', 'projects/../'])('rejects %p', (prefix) => {
    expect(() => assertStoragePrefix(prefix)).toThrow(/Invalid storage prefix/);
  });
});
