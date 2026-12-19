import { UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Args, Context, Mutation, Resolver } from '@nestjs/graphql';
import { Capability } from '@usertour/types';
import type { Request } from 'express';

import { UserEntity } from '@/modules/auth/decorators/user.decorator';
import { PermissionGuard } from '@/modules/auth/permission/permission.guard';
import { RequirePermission } from '@/modules/auth/permission/require-permission.decorator';
import { ScopeKind } from '@/modules/auth/permission/scope-resolver.registry';
import { resolveOrigin } from '@/modules/common/utils/resolve-origin.util';
import { UserDTO } from '@/modules/users/dtos/user.dto';

import { CreateFileUploadInput } from './dtos/create-file-upload.input';
import { FileUploadTarget } from './dtos/file-upload-target.dto';
import { UploadedFile } from './dtos/uploaded-file.dto';
import { FilesService } from './services/files.service';

@Resolver()
@UseGuards(PermissionGuard)
export class FilesResolver {
  constructor(
    private readonly service: FilesService,
    private readonly configService: ConfigService,
  ) {}

  @Mutation(() => FileUploadTarget)
  @RequirePermission({ capability: Capability.FileUpload, scope: ScopeKind.Project })
  async createFileUpload(
    @UserEntity() user: UserDTO,
    @Args('data') data: CreateFileUploadInput,
    @Context() context: { req?: Request },
  ): Promise<FileUploadTarget> {
    return await this.service.createFileUpload(
      user.id,
      data,
      resolveOrigin(this.configService, context.req),
    );
  }

  @Mutation(() => UploadedFile)
  @RequirePermission({ capability: Capability.FileUpload, scope: ScopeKind.File })
  async completeFileUpload(
    @UserEntity() user: UserDTO,
    @Args('fileId') fileId: string,
    @Context() context: { req?: Request },
  ): Promise<UploadedFile> {
    return await this.service.completeFileUpload(
      user.id,
      fileId,
      resolveOrigin(this.configService, context.req),
    );
  }
}
