import { ParamsError } from '@/modules/common/errors/errors';
import { finalKey, ownerPrefix, uploadKey } from './file-path.util';

describe('managed file keys', () => {
  const project = { type: 'project', id: 'p1' } as const;
  const user = { type: 'user', id: 'p1' } as const;

  it('separates owners, temporary keys and final keys', () => {
    expect(ownerPrefix(project)).toBe('projects/p1/');
    expect(ownerPrefix(user)).toBe('users/p1/');
    expect(uploadKey(user, 'f1')).toBe('temporary/users/p1/f1/upload');
    expect(finalKey(project, 'f1', 'image.png')).toBe('projects/p1/f1/image.png');
    expect(finalKey(user, 'f1', 'avatar.png')).toBe('users/p1/f1/avatar.png');
  });

  it.each(['', '.', '..', '../other', 'a/b', 'a\\b', '%2f', 'a?b', ' a'])(
    'refuses unsafe owner and file components %p',
    (unsafe) => {
      expect(() => ownerPrefix({ type: 'project', id: unsafe })).toThrow(ParamsError);
      expect(() => uploadKey(project, unsafe)).toThrow(ParamsError);
      expect(() => finalKey(project, 'f1', unsafe)).toThrow(ParamsError);
    },
  );
});
