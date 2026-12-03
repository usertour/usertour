import { Logger } from '@nestjs/common';

import { parseProjectDeletionGraceDays } from './config';

describe('parseProjectDeletionGraceDays', () => {
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warn.mockRestore();
  });

  it('defaults to 7 days when unset', () => {
    expect(parseProjectDeletionGraceDays(undefined)).toBe(7);
    expect(parseProjectDeletionGraceDays(' ')).toBe(7);
    expect(warn).not.toHaveBeenCalled();
  });

  it('takes whole days from 1 to 365', () => {
    expect(parseProjectDeletionGraceDays('1')).toBe(1);
    expect(parseProjectDeletionGraceDays(' 30 ')).toBe(30);
    expect(parseProjectDeletionGraceDays('365')).toBe(365);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(['0', '-3', '1.5', '366', 'seven'])(
    'falls back to 7 days with a warning for %p',
    (raw) => {
      expect(parseProjectDeletionGraceDays(raw)).toBe(7);
      expect(warn).toHaveBeenCalledTimes(1);
    },
  );
});
