import { pipeline } from 'node:stream/promises';

import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Put,
  Query,
  Req,
  Res,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { Public } from '@/modules/auth/decorators/public.decorator';
import { LOCAL_FILES_ROUTE } from '@/modules/storage/constants/local-files-route.constant';
import { StorageService } from '@/modules/storage/services/storage.service';

import {
  DIRECT_UPLOAD_CONTENT_TYPE,
  PUBLISHED_FILE_CACHE_CONTROL,
} from '../constants/file-upload.constant';
import { FilesService } from '../services/files.service';
import { projectFilesPrefix, userFilesPrefix } from '../utils/file-key.util';
import { isPublishedUserFileType, USER_FILE_CACHE_CONTROL } from '../utils/user-file-policy.util';
import { imageTypeOfExtension } from '../utils/sniff-image-type.util';

const OWNER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PUBLISHED_FILE_NAME =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.([a-z]{3,4})$/;

/**
 * What S3 and its CDN do for files when they are stored on the local disk:
 * receives the browser's upload (the presigned PUT) and serves published
 * files. Only `projects/` and `users/` are served — never an unverified `pending/` upload.
 * Unauthenticated, like a public bucket: an upload is authorized by its
 * token, a file by being published.
 */
@Public()
@Controller(LOCAL_FILES_ROUTE)
export class LocalFilesController {
  private readonly logger = new Logger(LocalFilesController.name);

  constructor(
    private readonly filesService: FilesService,
    private readonly storage: StorageService,
  ) {}

  @Put('upload/:fileId')
  @HttpCode(200)
  async upload(
    @Param('fileId', new ParseUUIDPipe({ version: '4' })) fileId: string,
    @Query('token') token: string | undefined,
    @Req() req: Request,
  ): Promise<void> {
    this.assertLocalStorage();
    // Exactly what the presigned S3 URL signs. Any other type could also be
    // claimed by a body parser before the stream reaches this handler.
    if (req.headers['content-type'] !== DIRECT_UPLOAD_CONTENT_TYPE) {
      throw new UnsupportedMediaTypeException(`Content-Type must be ${DIRECT_UPLOAD_CONTENT_TYPE}`);
    }
    const upload = token ? await this.filesService.authorizeLocalUpload(fileId, token) : null;
    if (!upload) {
      throw new ForbiddenException('The upload URL is invalid or has expired');
    }
    if (req.headers['content-length'] !== String(upload.size)) {
      throw new BadRequestException(`Content-Length must be ${upload.size}`);
    }
    try {
      await this.storage.write(upload.key, req, {
        contentType: DIRECT_UPLOAD_CONTENT_TYPE,
        contentLength: upload.size,
      });
    } catch (error) {
      this.logger.warn(`Local upload of file ${fileId} failed: ${error}`);
      throw new BadRequestException('The upload was incomplete');
    }
  }

  @Get('projects/:projectId/:fileName')
  async serve(
    @Param('projectId') projectId: string,
    @Param('fileName') fileName: string,
    @Res() res: Response,
  ): Promise<void> {
    this.assertLocalStorage();
    const extension = PUBLISHED_FILE_NAME.exec(fileName)?.[1];
    const mimeType = extension ? imageTypeOfExtension(extension) : null;
    if (!OWNER_ID.test(projectId) || !mimeType) {
      throw new NotFoundException();
    }
    return this.serveObject(
      `${projectFilesPrefix(projectId)}${fileName}`,
      mimeType,
      PUBLISHED_FILE_CACHE_CONTROL,
      res,
    );
  }

  @Get('users/:userId/:fileName')
  async serveUserFile(
    @Param('userId') userId: string,
    @Param('fileName') fileName: string,
    @Res() res: Response,
  ): Promise<void> {
    this.assertLocalStorage();
    const extension = PUBLISHED_FILE_NAME.exec(fileName)?.[1];
    const mimeType = extension ? imageTypeOfExtension(extension) : null;
    if (!OWNER_ID.test(userId) || !mimeType || !isPublishedUserFileType(mimeType)) {
      throw new NotFoundException();
    }
    return this.serveObject(
      `${userFilesPrefix(userId)}${fileName}`,
      mimeType,
      USER_FILE_CACHE_CONTROL,
      res,
    );
  }

  private async serveObject(key: string, mimeType: string, cacheControl: string, res: Response) {
    const object = await this.storage.stream(key);
    if (!object) {
      throw new NotFoundException();
    }
    res.set({
      'Content-Type': mimeType,
      'Content-Length': String(object.size),
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      // Served from the app's own origin: a file opened directly must not run
      // scripts or load anything.
      'Content-Security-Policy': "sandbox; default-src 'none'",
      // Embeddable by any site, including ones that require it (COEP).
      'Cross-Origin-Resource-Policy': 'cross-origin',
      ...(mimeType === 'image/svg+xml' ? { 'Content-Disposition': 'attachment' } : {}),
    });
    try {
      await pipeline(object.body, res);
    } catch (error) {
      // Usually the client went away; the response is already under way.
      this.logger.debug(`Serving ${key} stopped: ${error}`);
    }
  }

  /** On S3, uploads go to presigned URLs and files are served by the bucket or CDN. */
  private assertLocalStorage(): void {
    if (this.storage.type !== 'local' || !this.storage.isEnabled()) {
      throw new NotFoundException();
    }
  }
}
