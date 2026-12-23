import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

import { LocalStorageDriver } from './local.driver';

// The real rm, wrapped so a test can make deleting one file fail.
jest.mock('node:fs/promises', () => {
  const actual = jest.requireActual('node:fs/promises');
  return { ...actual, rm: jest.fn(actual.rm) };
});
const actualRm = jest.requireActual<typeof import('node:fs/promises')>('node:fs/promises').rm;

const PNG = { contentType: 'image/png' };

describe('LocalStorageDriver', () => {
  let base: string;
  let root: string;
  let outside: string;
  let driver: LocalStorageDriver;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'usertour-storage-'));
    root = join(base, 'root');
    outside = join(base, 'outside');
    await mkdir(outside);
    await writeFile(join(outside, 'secret.txt'), 'secret');
    driver = await LocalStorageDriver.open(root);
  });

  afterEach(async () => {
    jest.mocked(rm).mockImplementation(actualRm);
    await rm(base, { recursive: true, force: true });
  });

  const files = async (dir: string) => readdir(join(root, dir));

  it('creates the root and leaves no write probe behind', async () => {
    expect(await readdir(root)).toEqual([]);
  });

  it('refuses a root it cannot create', async () => {
    await expect(LocalStorageDriver.open(join(outside, 'secret.txt'))).rejects.toThrow();
  });

  it('writes, heads, reads and streams an object', async () => {
    await driver.write('projects/p1/f1.png', Buffer.from('hello world'), PNG);

    expect(await driver.head('projects/p1/f1.png')).toEqual({ size: 11 });
    expect((await driver.read('projects/p1/f1.png'))?.body.toString()).toBe('hello world');

    const stream = await driver.stream('projects/p1/f1.png');
    const chunks: Buffer[] = [];
    for await (const chunk of stream?.body ?? []) {
      chunks.push(chunk as Buffer);
    }
    expect(stream?.size).toBe(11);
    expect(Buffer.concat(chunks).toString()).toBe('hello world');
  });

  it('reads a byte range and reports the full size', async () => {
    await driver.write('pending/f1', Buffer.from('hello world'), PNG);

    expect(await driver.read('pending/f1', { start: 0, end: 4 })).toEqual({
      body: Buffer.from('hello'),
      size: 11,
    });
    expect(await driver.read('pending/f1', { start: 6, end: 4095 })).toEqual({
      body: Buffer.from('world'),
      size: 11,
    });
    expect(await driver.read('pending/f1', { start: 20, end: 30 })).toEqual({
      body: Buffer.alloc(0),
      size: 11,
    });
  });

  it('answers null for a missing object or directory', async () => {
    expect(await driver.head('projects/p1/missing.png')).toBeNull();
    expect(await driver.read('nowhere/missing.png')).toBeNull();
    expect(await driver.stream('nowhere/missing.png')).toBeNull();
    await expect(driver.delete('nowhere/missing.png')).resolves.toBeUndefined();
  });

  it('replaces an existing object', async () => {
    await driver.write('pending/f1', Buffer.from('first'), PNG);
    await driver.write('pending/f1', Buffer.from('second'), PNG);

    expect((await driver.read('pending/f1'))?.body.toString()).toBe('second');
    expect(await files('pending')).toEqual(['f1']);
  });

  it('writes a stream of exactly the declared length', async () => {
    await driver.write('pending/f1', Readable.from([Buffer.from('hello '), Buffer.from('world')]), {
      ...PNG,
      contentLength: 11,
    });

    expect((await driver.read('pending/f1'))?.body.toString()).toBe('hello world');
  });

  it.each([
    ['a longer stream', () => Readable.from([Buffer.from('hello world!')])],
    ['a shorter stream', () => Readable.from([Buffer.from('hello')])],
    ['a buffer of another length', () => Buffer.from('hello')],
  ])('refuses %s than declared and leaves nothing behind', async (_, body) => {
    await expect(driver.write('pending/f1', body(), { ...PNG, contentLength: 11 })).rejects.toThrow(
      /Refusing to write/,
    );

    expect(await files('pending')).toEqual([]);
  });

  it('keeps the previous object when a replacing write fails', async () => {
    await driver.write('pending/f1', Buffer.from('hello world'), PNG);
    await expect(
      driver.write('pending/f1', Readable.from([Buffer.from('evil')]), {
        ...PNG,
        contentLength: 11,
      }),
    ).rejects.toThrow();

    expect((await driver.read('pending/f1'))?.body.toString()).toBe('hello world');
  });

  it.each(['../outside/secret.txt', 'projects/../../outside/secret.txt', '/etc/passwd'])(
    'rejects the key %p',
    async (key) => {
      await expect(driver.read(key)).rejects.toThrow(/Invalid storage key/);
      await expect(driver.write(key, Buffer.from('x'), PNG)).rejects.toThrow(/Invalid storage key/);
    },
  );

  it('reserves hidden names for in-flight writes', async () => {
    await expect(driver.write('pending/.f1.tmp', Buffer.from('x'), PNG)).rejects.toThrow(
      /hidden names are reserved/,
    );
    await expect(driver.read('.cache/f1')).rejects.toThrow(/hidden names are reserved/);
    await expect(driver.deletePrefix('pending/.f1')).rejects.toThrow(/hidden names are reserved/);
  });

  it('refuses a directory symlinked outside the root', async () => {
    await symlink(outside, join(root, 'projects'));

    await expect(driver.read('projects/secret.txt')).rejects.toThrow(/outside the storage root/);
    await expect(driver.write('projects/p1/f1.png', Buffer.from('x'), PNG)).rejects.toThrow(
      /outside the storage root/,
    );
    await expect(driver.deletePrefix('projects/')).rejects.toThrow(/outside the storage root/);
    expect(await readdir(outside)).toEqual(['secret.txt']);
  });

  it('refuses to open a file that is a symlink', async () => {
    await mkdir(join(root, 'projects'));
    await symlink(join(outside, 'secret.txt'), join(root, 'projects', 'f1.png'));

    await expect(driver.read('projects/f1.png')).rejects.toThrow();
  });

  it('answers null for a directory read as a file', async () => {
    await driver.write('projects/p1/f1.png', Buffer.from('x'), PNG);

    expect(await driver.read('projects/p1')).toBeNull();
  });

  it('deletes one object', async () => {
    await driver.write('projects/p1/f1.png', Buffer.from('x'), PNG);
    await driver.delete('projects/p1/f1.png');

    expect(await driver.head('projects/p1/f1.png')).toBeNull();
  });

  describe('deleteMany', () => {
    it('deletes every listed object, ignores missing and duplicate keys, and keeps others', async () => {
      await driver.write('projects/p1/f1.png', Buffer.from('1'), PNG);
      await driver.write('projects/p1/f2.png', Buffer.from('2'), PNG);
      await driver.write('pending/f1', Buffer.from('3'), PNG);

      await driver.deleteMany([
        'projects/p1/f1.png',
        'projects/p1/f1.png',
        'pending/f1',
        'projects/p1/missing.png',
        'missing-dir/file.png',
      ]);

      expect(await driver.head('projects/p1/f1.png')).toBeNull();
      expect(await driver.head('pending/f1')).toBeNull();
      expect(await driver.head('projects/p1/f2.png')).toEqual({ size: 1 });
    });

    it('validates every key before deleting anything', async () => {
      await driver.write('projects/p1/f1.png', Buffer.from('1'), PNG);

      await expect(
        driver.deleteMany(['projects/p1/f1.png', 'projects/p1/.hidden']),
      ).rejects.toThrow(/hidden names are reserved/);

      expect(await driver.head('projects/p1/f1.png')).toEqual({ size: 1 });
    });
  });

  describe('deletePrefix', () => {
    beforeEach(async () => {
      await driver.write('projects/p1/f1.png', Buffer.from('1'), PNG);
      await driver.write('projects/p1/f12.webp', Buffer.from('12'), PNG);
      await driver.write('projects/p1/f2.png', Buffer.from('2'), PNG);
      await driver.write('projects/p1/nested/f3.png', Buffer.from('3'), PNG);
      await driver.write('projects/p2/f1.png', Buffer.from('other project'), PNG);
    });

    it('deletes a whole directory and counts the files', async () => {
      expect(await driver.deletePrefix('projects/p1/')).toBe(4);

      expect(await files('projects')).toEqual(['p2']);
      expect(await driver.head('projects/p2/f1.png')).toEqual({ size: 13 });
    });

    it('deletes a whole directory along with the partial writes in it', async () => {
      await writeFile(join(root, 'projects/p1/.f9.png.0.tmp'), 'partial');
      await writeFile(join(root, 'projects/p1/nested/.f4.png.0.tmp'), 'partial');

      expect(await driver.deletePrefix('projects/p1/')).toBe(4);

      expect(await files('projects')).toEqual(['p2']);
    });

    it('deletes the entries of a directory whose names start with a prefix', async () => {
      expect(await driver.deletePrefix('projects/p1/f1')).toBe(2);

      expect((await files('projects/p1')).sort()).toEqual(['f2.png', 'nested']);
    });

    it('deletes the partial writes of the entries it deletes, and only those', async () => {
      await writeFile(join(root, 'projects/p1/.f1.png.0.tmp'), 'partial');
      await writeFile(join(root, 'projects/p1/.f2.png.0.tmp'), 'partial');

      expect(await driver.deletePrefix('projects/p1/f1.')).toBe(1);

      expect((await files('projects/p1')).sort()).toEqual([
        '.f2.png.0.tmp',
        'f12.webp',
        'f2.png',
        'nested',
      ]);
    });

    it('deletes nothing under a missing directory', async () => {
      expect(await driver.deletePrefix('projects/p9/')).toBe(0);
      expect(await driver.deletePrefix('projects/p9/f1')).toBe(0);
    });

    it('never takes an empty prefix', async () => {
      await expect(driver.deletePrefix('')).rejects.toThrow(/Invalid storage prefix/);
      await expect(driver.deletePrefix('/')).rejects.toThrow(/Invalid storage prefix/);

      expect(await readFile(join(root, 'projects/p2/f1.png'), 'utf8')).toBe('other project');
    });
  });

  describe('deleteOlderThan', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const cutoff = new Date(Date.now() - DAY);
    const age = (path: string, ms: number) => {
      const time = new Date(Date.now() - ms);
      return utimes(join(root, path), time, time);
    };

    beforeEach(async () => {
      await driver.write('pending/old', Buffer.from('1'), PNG);
      await driver.write('pending/fresh', Buffer.from('2'), PNG);
      await writeFile(join(root, 'pending/.old.0.tmp'), 'partial');
      await writeFile(join(root, 'pending/.fresh.0.tmp'), 'partial');
      await driver.write('pending/nested/old', Buffer.from('3'), PNG);
      for (const path of ['pending/old', 'pending/.old.0.tmp', 'pending/nested/old']) {
        await age(path, DAY + 60_000);
      }
    });

    it('deletes the files written before the cutoff, partial writes included', async () => {
      expect(await driver.deleteOlderThan('pending/', cutoff)).toBe(1);

      expect((await files('pending')).sort()).toEqual(['.fresh.0.tmp', 'fresh', 'nested']);
      expect(await files('pending/nested')).toEqual(['old']);
    });

    it('deletes the rest when one file fails, then reports it', async () => {
      await driver.write('pending/old2', Buffer.from('4'), PNG);
      await age('pending/old2', DAY + 60_000);
      const failing = join(await realpath(root), 'pending/old');
      jest.mocked(rm).mockImplementation(async (path, options) => {
        if (path === failing) {
          throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
        }
        return actualRm(path, options);
      });

      await expect(driver.deleteOlderThan('pending/', cutoff)).rejects.toThrow(
        /Deleted 1 stale files under pending\/, but 1 couldn't be deleted, the first: Error: EPERM/,
      );

      expect((await files('pending')).sort()).toEqual(['.fresh.0.tmp', 'fresh', 'nested', 'old']);
    });

    it('deletes nothing under a missing directory', async () => {
      expect(await driver.deleteOlderThan('missing/', cutoff)).toBe(0);
    });

    it('only takes a directory', async () => {
      await expect(driver.deleteOlderThan('pending/old', cutoff)).rejects.toThrow(
        /not a directory/,
      );
      await expect(driver.deleteOlderThan('/', cutoff)).rejects.toThrow(/Invalid storage prefix/);
      await expect(driver.deleteOlderThan('.cache/', cutoff)).rejects.toThrow(
        /hidden names are reserved/,
      );
    });

    it('deletes nothing when the cutoff is an invalid date', async () => {
      await expect(driver.deleteOlderThan('pending/', new Date(Number.NaN))).rejects.toThrow(
        /Invalid expiration cutoff/,
      );

      expect((await files('pending')).sort()).toEqual([
        '.fresh.0.tmp',
        '.old.0.tmp',
        'fresh',
        'nested',
        'old',
      ]);
    });
  });

  it('never copies conditionally and has no upload URLs', async () => {
    expect(await driver.copyIfMatch()).toBe('unsupported');
    expect(await driver.createUploadUrl()).toBeNull();
  });
});
