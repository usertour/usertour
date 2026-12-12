import { FileStorageUnavailableError, ParamsError } from '@/modules/common/errors/errors';
import { FileStorageModule } from '@/modules/file-storage/file-storage.module';
import { FileStorageService } from '@/modules/file-storage/services/file-storage.service';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaService } from 'nestjs-prisma';
import { FileService } from './file.service';

describe('FileService with path-style storage', () => {
  const s3 = {
    region: 'us-east-1',
    endpoint: 'https://storage.example.com',
    bucket: 'assets',
    domain: 'https://cdn.example.com',
    accessKeyId: 'test',
    secretAccessKey: 'test',
    forcePathStyle: true,
  };
  let app: TestingModule;

  beforeAll(async () => {
    app = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          isGlobal: true,
          load: [() => ({ aws: { s3 } })],
        }),
        FileStorageModule,
      ],
      providers: [FileService, { provide: PrismaService, useValue: {} }],
    }).compile();
  });

  afterAll(async () => app.close());

  it('requires opt-in before issuing managed uploads even when legacy signing is configured', async () => {
    await expect(
      app.get(FileService).createFileUpload('u1', {
        fileName: 'test.png',
        size: 128,
        mimeType: 'image/png',
        purpose: 'USER_AVATAR',
      }),
    ).rejects.toBeInstanceOf(FileStorageUnavailableError);
  });

  it('keeps the one-hour legacy upload and CDN URL on the same key', async () => {
    const { signedUrl, cdnUrl } = await app.get(FileService).createLegacyUpload('test #1.png');
    const url = new URL(signedUrl);
    expect(url.origin).toBe(s3.endpoint);
    expect(url.pathname).toMatch(/^\/assets\/[a-f0-9-]{36}\/test%20%231\.png$/);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('3600');
    expect(cdnUrl).toBe(s3.domain + url.pathname.slice('/assets'.length));
  });

  it('rejects path segments in a legacy filename', async () => {
    await expect(app.get(FileService).createLegacyUpload('../other')).rejects.toBeInstanceOf(
      ParamsError,
    );
  });

  it('only signs temporary keys for managed uploads', async () => {
    const storage = app.get(FileStorageService);
    const signed = await storage.signUpload(
      { owner: { type: 'project', id: 'p1' }, fileId: 'f1' },
      60,
      128,
    );
    expect(new URL(signed).pathname).toBe('/assets/temporary/projects/p1/f1/upload');
    expect(new URL(signed).searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
  });
});
