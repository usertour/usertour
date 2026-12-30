import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { type File, FileStatus } from '@prisma/client';
import { FILE_PURPOSE_MAX_BYTES } from '@usertour/constants';
import { FilePurpose } from '@usertour/types';
import type { PrismaService } from 'nestjs-prisma';

import {
  FileContentInvalidError,
  FileTooLargeError,
  FileTypeNotAllowedError,
  FileUploadInProgressError,
  FileUploadNotFoundError,
  ImageTooLargeError,
  StorageUnavailableError,
} from '@/modules/common/errors/errors';
import { StorageService } from '@/modules/storage/services/storage.service';

import { PUBLISHED_FILE_CACHE_CONTROL } from '../constants/file-upload.constant';

import { FilesService } from './files.service';

const API = 'https://api.example.com';
const PROJECT = 'p1';
const OWNER = 'u-owner';
const VIEWER = 'u-viewer';

/** A PNG header claiming `width` × `height`, with some bytes after it. */
const png = (width: number, height: number) => {
  const bytes = Buffer.alloc(72, 1);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]).copy(bytes);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
};

/** A 64 × 48 JPEG whose frame header follows `metadata` bytes of APP1 segments. */
const jpeg = (metadata = 16) => {
  const segments = [Buffer.from([0xff, 0xd8])];
  for (let left = metadata; left > 0; left -= 0xfff0) {
    const app1 = Buffer.alloc(4 + Math.min(left, 0xfff0), 2);
    app1.writeUInt16BE(0xffe1, 0);
    app1.writeUInt16BE(app1.length - 2, 2);
    segments.push(app1);
  }
  const frameHeader = Buffer.alloc(19, 2);
  frameHeader.writeUInt16BE(0xffc0, 0);
  frameHeader.writeUInt16BE(17, 2);
  frameHeader.writeUInt16BE(48, 5);
  frameHeader.writeUInt16BE(64, 7);
  return Buffer.concat([...segments, frameHeader, Buffer.alloc(64, 2)]);
};

const PNG = png(64, 64);
const JPEG = jpeg();
const OCTET = { contentType: 'application/octet-stream' };

/**
 * The File table, evaluating the where clauses the service sends — including
 * the claim's project conditions, so membership, role and soft deletion are
 * decided the way the database decides them.
 */
const fakePrisma = () => {
  const rows = new Map<string, File>();
  const project = {
    deleted: false,
    members: { [OWNER]: 'OWNER', [VIEWER]: 'VIEWER' } as Record<string, string>,
  };
  const inProject = (where: any) => {
    if (!where.project) {
      return true;
    }
    if (where.project.deletedAt === null && project.deleted) {
      return false;
    }
    const member = where.project.users?.some;
    return !member || (member.role.in as string[]).includes(project.members[member.userId]);
  };
  const matches = (row: File, where: any) =>
    (where.id === undefined || row.id === where.id) &&
    (where.status === undefined || row.status === where.status) &&
    (where.createdAt === undefined || row.createdAt > where.createdAt.gt) &&
    (where.OR
      ? where.OR.some((clause: any) =>
          clause.project
            ? row.projectId && inProject(clause)
            : row.userId && clause.purpose.in.includes(row.purpose),
        )
      : inProject(where));
  const find = (where: any) => [...rows.values()].filter((row) => matches(row, where));
  const file = {
    create: jest.fn(async ({ data }: any) => {
      const row = { legacy: false, createdAt: new Date(), completedAt: null, ...data } as File;
      rows.set(row.id, row);
      return { ...row };
    }),
    updateMany: jest.fn(async ({ where, data }: any) => {
      const hits = find(where);
      for (const row of hits) {
        Object.assign(row, data);
      }
      return { count: hits.length };
    }),
    findUnique: jest.fn(async ({ where }: any) =>
      rows.has(where.id) ? { ...rows.get(where.id) } : null,
    ),
    findUniqueOrThrow: jest.fn(async ({ where }: any) => ({ ...rows.get(where.id) })),
    findFirst: jest.fn(async ({ where }: any) => {
      const [row] = find(where);
      return row ? { ...row } : null;
    }),
    deleteMany: jest.fn(async ({ where }: any) => {
      const hits = find(where);
      for (const row of hits) {
        rows.delete(row.id);
      }
      return { count: hits.length };
    }),
  };
  return { prisma: { file } as unknown as PrismaService, file, rows, project };
};

const config = {
  get: (key: string) => (key === 'auth.jwt.secret' ? 'jwt-secret' : undefined),
} as ConfigService;

const localStorage = async (localPath: string) => {
  const storage = new StorageService({
    get: () => ({
      type: 'local',
      typeForced: false,
      publicUrl: '',
      legacyPublicUrls: [],
      localPath,
      s3: {
        region: '',
        endpoint: '',
        accessKeyId: '',
        secretAccessKey: '',
        bucket: '',
        forcePathStyle: false,
        presignedUrlBase: '',
      },
    }),
  } as unknown as ConfigService);
  await storage.onModuleInit();
  return storage;
};

const imageUpload = (
  purpose = FilePurpose.CONTENT_IMAGE,
  contentType = 'image/png',
  size = PNG.length,
) => ({
  projectId: PROJECT,
  purpose,
  contentType,
  size,
});

describe('FilesService', () => {
  let base: string;

  beforeEach(async () => {
    base = await mkdtemp(join(tmpdir(), 'usertour-files-service-'));
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await rm(base, { recursive: true, force: true });
  });

  describe('on the local disk', () => {
    let storage: StorageService;
    let db: ReturnType<typeof fakePrisma>;
    let service: FilesService;

    const projectFiles = async () => readdir(join(base, 'projects', PROJECT)).catch(() => []);

    /** Creates an upload and stores `bytes` where the browser's PUT would. */
    const uploaded = async (bytes: Buffer | null, upload = imageUpload()) => {
      const { fileId } = await service.createFileUpload(OWNER, upload, API);
      if (bytes) {
        await storage.write(`pending/${fileId}`, bytes, OCTET);
      }
      return fileId;
    };

    beforeEach(async () => {
      storage = await localStorage(base);
      db = fakePrisma();
      service = new FilesService(db.prisma, storage, config);
    });

    it('hands out a local upload URL that authorizes exactly that upload', async () => {
      const { fileId, uploadUrl } = await service.createFileUpload(OWNER, imageUpload(), API);

      const url = new URL(uploadUrl);
      expect(`${url.origin}${url.pathname}`).toBe(`${API}/api/files/upload/${fileId}`);
      expect(db.rows.get(fileId)).toMatchObject({
        projectId: PROJECT,
        key: `pending/${fileId}`,
        status: FileStatus.PENDING,
        purpose: FilePurpose.CONTENT_IMAGE,
        size: PNG.length,
        createdByUserId: OWNER,
      });
      const token = url.searchParams.get('token') as string;
      expect(await service.authorizeLocalUpload(fileId, token)).toEqual(
        expect.objectContaining({ key: `pending/${fileId}`, size: PNG.length }),
      );
      expect(await service.authorizeLocalUpload(fileId, `${token}x`)).toBeNull();

      db.project.deleted = true;
      expect(await service.authorizeLocalUpload(fileId, token)).toBeNull();
    });

    it('refuses a type or a declared size the purpose does not accept, before storing anything', async () => {
      await expect(
        service.createFileUpload(
          OWNER,
          imageUpload(FilePurpose.CONTENT_IMAGE, 'application/pdf'),
          API,
        ),
      ).rejects.toBeInstanceOf(FileTypeNotAllowedError);
      const tooLarge = FILE_PURPOSE_MAX_BYTES[FilePurpose.PROJECT_LOGO] + 1;
      await expect(
        service.createFileUpload(
          OWNER,
          imageUpload(FilePurpose.PROJECT_LOGO, 'image/png', tooLarge),
          API,
        ),
      ).rejects.toBeInstanceOf(FileTooLargeError);
      expect(db.rows.size).toBe(0);
    });

    it('publishes under the type the bytes really are, then removes the pending object', async () => {
      const fileId = await uploaded(
        JPEG,
        imageUpload(FilePurpose.CONTENT_IMAGE, 'image/png', JPEG.length),
      );

      const result = await service.completeFileUpload(OWNER, fileId, API);

      const key = `projects/${PROJECT}/${fileId}.jpg`;
      expect(result).toEqual({ id: fileId, url: `${API}/api/files/${key}` });
      expect(db.rows.get(fileId)).toMatchObject({
        status: FileStatus.UPLOADED,
        key,
        mimeType: 'image/jpeg',
        size: JPEG.length,
        completedAt: expect.any(Date),
      });
      expect((await storage.read(key))?.body).toEqual(JPEG);
      expect(await storage.head(`pending/${fileId}`)).toBeNull();
    });

    it('publishes the bytes it checked, even if the upload is replaced right after', async () => {
      const fileId = await uploaded(PNG);
      const read = storage.read.bind(storage);
      jest.spyOn(storage, 'read').mockImplementation(async (key, range) => {
        const result = await read(key, range);
        if (key === `pending/${fileId}` && !range) {
          await storage.write(key, Buffer.from('<html><script>alert(1)</script></html>'), OCTET);
        }
        return result;
      });

      const { url } = await service.completeFileUpload(OWNER, fileId, API);

      expect(url).toBe(`${API}/api/files/projects/${PROJECT}/${fileId}.png`);
      expect((await read(`projects/${PROJECT}/${fileId}.png`))?.body).toEqual(PNG);
    });

    it('answers a repeated complete with the same URL, and one still running with "in progress"', async () => {
      const fileId = await uploaded(PNG);
      const first = await service.completeFileUpload(OWNER, fileId, API);

      expect(await service.completeFileUpload(OWNER, fileId, API)).toEqual(first);
      expect(await projectFiles()).toEqual([`${fileId}.png`]);

      const busy = await uploaded(PNG);
      (db.rows.get(busy) as File).status = FileStatus.PROCESSING;
      await expect(service.completeFileUpload(OWNER, busy, API)).rejects.toBeInstanceOf(
        FileUploadInProgressError,
      );
      // The losing side never touches the upload.
      expect(await storage.head(`pending/${busy}`)).toEqual({ size: PNG.length });
    });

    it.each([
      ['a member without upload rights', (_: ReturnType<typeof fakePrisma>) => VIEWER],
      [
        'a deleted project',
        (db: ReturnType<typeof fakePrisma>) => {
          db.project.deleted = true;
          return OWNER;
        },
      ],
      [
        'an upload created over an hour ago',
        (db: ReturnType<typeof fakePrisma>) => {
          for (const row of db.rows.values()) {
            row.createdAt = new Date(Date.now() - 61 * 60 * 1000);
          }
          return OWNER;
        },
      ],
    ])('does not complete for %s, and leaves the upload alone', async (_, arrange) => {
      const fileId = await uploaded(PNG);
      const userId = arrange(db);

      await expect(service.completeFileUpload(userId, fileId, API)).rejects.toBeInstanceOf(
        FileUploadNotFoundError,
      );
      expect(db.rows.get(fileId)?.status).toBe(FileStatus.PENDING);
      expect(await storage.head(`pending/${fileId}`)).toEqual({ size: PNG.length });
    });

    it.each([
      ['bytes that are not an allowed image', Buffer.from('%PDF-1.7 ...'), FileTypeNotAllowedError],
      ['nothing uploaded', null, FileUploadNotFoundError],
    ])('discards an upload of %s', async (_, bytes, error) => {
      const fileId = await uploaded(
        bytes,
        imageUpload(FilePurpose.CONTENT_IMAGE, 'image/png', bytes?.length ?? 10),
      );

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(error);
      expect(db.rows.has(fileId)).toBe(false);
      expect(await storage.head(`pending/${fileId}`)).toBeNull();
      expect(await projectFiles()).toEqual([]);
    });

    it('checks the real size against the purpose, not the declared one', async () => {
      const limit = FILE_PURPOSE_MAX_BYTES[FilePurpose.PROJECT_LOGO];
      const fileId = await uploaded(
        Buffer.concat([PNG, Buffer.alloc(limit)]),
        imageUpload(FilePurpose.PROJECT_LOGO, 'image/png', 100),
      );

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(
        FileTooLargeError,
      );
      expect(db.rows.has(fileId)).toBe(false);
    });

    it('fails closed when a pending row carries an unknown purpose', async () => {
      const fileId = await uploaded(PNG);
      (db.rows.get(fileId) as File).purpose = 'UNKNOWN_PURPOSE';

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(
        FileUploadNotFoundError,
      );
      expect(db.rows.has(fileId)).toBe(false);
      expect(await storage.head(`pending/${fileId}`)).toBeNull();
      expect(await projectFiles()).toEqual([]);
    });

    it.each([
      ['more pixels than browsers should decode', png(10_000, 5_001), ImageTooLargeError],
      ['image headers that never give its size', PNG.subarray(0, 20), FileContentInvalidError],
    ])('discards a small file with %s', async (_, bytes, error) => {
      const fileId = await uploaded(
        bytes,
        imageUpload(FilePurpose.CONTENT_IMAGE, 'image/png', bytes.length),
      );

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(error);
      expect(db.rows.has(fileId)).toBe(false);
      expect(await storage.head(`pending/${fileId}`)).toBeNull();
      expect(await projectFiles()).toEqual([]);
    });

    it('publishes a sanitized SVG', async () => {
      const svg = Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><circle r="1"/></svg>',
      );
      const fileId = await uploaded(
        svg,
        imageUpload(FilePurpose.CONTENT_ICON, 'image/svg+xml', svg.length),
      );

      const { url } = await service.completeFileUpload(OWNER, fileId, API);

      const key = `projects/${PROJECT}/${fileId}.svg`;
      expect(url).toBe(`${API}/api/files/${key}`);
      const published = (await storage.read(key))?.body.toString('utf8');
      expect(published).toContain('<circle');
      expect(published).not.toMatch(/alert|onload|script/);
      expect(db.rows.get(fileId)?.size).toBe(Buffer.byteLength(published as string));
    });
  });

  describe('when storage is unavailable', () => {
    it('refuses to start an upload', async () => {
      const db = fakePrisma();
      const storage = { isEnabled: () => false } as unknown as StorageService;
      const service = new FilesService(db.prisma, storage, config);

      await expect(service.createFileUpload(OWNER, imageUpload(), API)).rejects.toBeInstanceOf(
        StorageUnavailableError,
      );
      expect(db.rows.size).toBe(0);
    });
  });

  describe('on S3', () => {
    const ETAG = '"etag-1"';
    let db: ReturnType<typeof fakePrisma>;
    let storage: Record<string, jest.Mock>;
    let service: FilesService;

    const created = async (upload = imageUpload()) =>
      (await service.createFileUpload(OWNER, upload, API)).fileId;

    beforeEach(() => {
      db = fakePrisma();
      storage = {
        isEnabled: jest.fn(() => true),
        createUploadUrl: jest.fn(async () => 'https://bucket.example.com/pending/x?signed'),
        read: jest.fn(async () => ({ body: PNG, size: PNG.length, etag: ETAG })),
        copyIfMatch: jest.fn(async () => 'copied'),
        write: jest.fn(async () => undefined),
        delete: jest.fn(async () => undefined),
        publicUrl: jest.fn((key: string) => `https://assets.example.com/${key}`),
      };
      service = new FilesService(db.prisma, storage as unknown as StorageService, config);
    });

    it('presigns a PUT of an inert body of the declared size', async () => {
      const { uploadUrl } = await service.createFileUpload(OWNER, imageUpload(), API);

      expect(uploadUrl).toBe('https://bucket.example.com/pending/x?signed');
      expect(storage.createUploadUrl).toHaveBeenCalledWith(expect.stringMatching(/^pending\//), {
        contentType: 'application/octet-stream',
        contentLength: PNG.length,
        expiresInSeconds: 900,
      });
    });

    it('drops the row when the upload URL cannot be made', async () => {
      storage.createUploadUrl.mockRejectedValueOnce(new Error('S3 down'));

      await expect(service.createFileUpload(OWNER, imageUpload(), API)).rejects.toThrow('S3 down');
      expect(db.rows.size).toBe(0);
    });

    it('publishes the checked version only, with replaced metadata, by a conditional copy', async () => {
      const fileId = await created();

      const { url } = await service.completeFileUpload(OWNER, fileId, API);

      const key = `projects/${PROJECT}/${fileId}.png`;
      expect(url).toBe(`https://assets.example.com/${key}`);
      expect(storage.read).toHaveBeenCalledTimes(1);
      expect(storage.read).toHaveBeenCalledWith(`pending/${fileId}`, { start: 0, end: 65535 });
      expect(storage.copyIfMatch).toHaveBeenCalledWith(`pending/${fileId}`, key, ETAG, {
        contentType: 'image/png',
        cacheControl: PUBLISHED_FILE_CACHE_CONTROL,
      });
      expect(storage.write).not.toHaveBeenCalled();
      expect(storage.delete).toHaveBeenCalledWith(`pending/${fileId}`);
      expect(db.rows.get(fileId)?.status).toBe(FileStatus.UPLOADED);
    });

    it('fails the upload when the pending object changed after it was checked', async () => {
      storage.copyIfMatch.mockResolvedValueOnce('source-changed');
      const fileId = await created();

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(
        FileContentInvalidError,
      );
      expect(storage.write).not.toHaveBeenCalled();
      expect(storage.delete).toHaveBeenCalledTimes(1);
      expect(storage.delete).toHaveBeenCalledWith(`pending/${fileId}`);
      expect(db.rows.has(fileId)).toBe(false);
    });

    it('without conditional copies, re-checks the whole file and writes that buffer', async () => {
      storage.copyIfMatch.mockResolvedValueOnce('unsupported');
      storage.read
        .mockResolvedValueOnce({ body: PNG, size: PNG.length, etag: ETAG })
        .mockResolvedValueOnce({ body: Buffer.from('not an image'), size: 12, etag: '"etag-2"' });
      const fileId = await created();

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(
        FileTypeNotAllowedError,
      );
      expect(storage.read).toHaveBeenLastCalledWith(`pending/${fileId}`);
      expect(storage.write).not.toHaveBeenCalled();
      expect(db.rows.has(fileId)).toBe(false);
    });

    it('reads the whole file when its dimensions lie past the first read, and publishes that buffer', async () => {
      const photo = jpeg(100_000);
      storage.read.mockImplementation(
        async (_key: string, range?: { start: number; end: number }) => ({
          body: range ? photo.subarray(range.start, range.end + 1) : photo,
          size: photo.length,
          etag: ETAG,
        }),
      );
      const fileId = await created(
        imageUpload(FilePurpose.CONTENT_IMAGE, 'image/jpeg', photo.length),
      );

      await service.completeFileUpload(OWNER, fileId, API);

      expect(storage.read).toHaveBeenCalledTimes(2);
      expect(storage.copyIfMatch).not.toHaveBeenCalled();
      expect(storage.write).toHaveBeenCalledWith(
        `projects/${PROJECT}/${fileId}.jpg`,
        photo,
        expect.objectContaining({ contentType: 'image/jpeg', contentLength: photo.length }),
      );
    });

    it('writes SVGs from the sanitized buffer as attachments, never by copying', async () => {
      const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><circle r="1"/></svg>');
      storage.read.mockResolvedValue({ body: svg, size: svg.length, etag: ETAG });
      const fileId = await created(
        imageUpload(FilePurpose.THEME_AVATAR, 'image/svg+xml', svg.length),
      );

      await service.completeFileUpload(OWNER, fileId, API);

      expect(storage.copyIfMatch).not.toHaveBeenCalled();
      expect(storage.write).toHaveBeenCalledWith(
        `projects/${PROJECT}/${fileId}.svg`,
        expect.any(Buffer),
        expect.objectContaining({
          contentType: 'image/svg+xml',
          contentDisposition: 'attachment',
          cacheControl: PUBLISHED_FILE_CACHE_CONTROL,
        }),
      );
    });

    it('keeps the published file when recording it failed after committing', async () => {
      const fileId = await created();
      const update = db.file.updateMany.getMockImplementation() as (...args: any[]) => any;
      db.file.updateMany
        .mockImplementationOnce(update)
        .mockImplementationOnce(async (args: any) => {
          await update(args);
          throw new Error('connection reset');
        });

      const { url } = await service.completeFileUpload(OWNER, fileId, API);

      expect(url).toBe(`https://assets.example.com/projects/${PROJECT}/${fileId}.png`);
      expect(storage.delete).not.toHaveBeenCalledWith(`projects/${PROJECT}/${fileId}.png`);
      expect(db.rows.get(fileId)?.status).toBe(FileStatus.UPLOADED);
    });

    it('removes the published copy when recording it failed', async () => {
      const fileId = await created();
      const update = db.file.updateMany.getMockImplementation() as (...args: any[]) => any;
      db.file.updateMany
        .mockImplementationOnce(update)
        .mockRejectedValueOnce(new Error('connection reset'));

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toThrow(
        'connection reset',
      );
      expect(storage.delete).toHaveBeenCalledWith(`projects/${PROJECT}/${fileId}.png`);
      expect(storage.delete).toHaveBeenCalledWith(`pending/${fileId}`);
      expect(db.rows.has(fileId)).toBe(false);
    });

    it('leaves the row for the cleanup job when an object cannot be deleted', async () => {
      storage.copyIfMatch.mockResolvedValueOnce('source-changed');
      storage.delete.mockRejectedValueOnce(new Error('S3 down'));
      const fileId = await created();

      await expect(service.completeFileUpload(OWNER, fileId, API)).rejects.toBeInstanceOf(
        FileContentInvalidError,
      );
      expect(db.rows.get(fileId)?.status).toBe(FileStatus.PROCESSING);
    });
  });
});
