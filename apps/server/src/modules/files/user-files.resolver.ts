import { ParseUUIDPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Args, Context, Mutation, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import { UserFilePurpose } from '@usertour/types';
import type { Request } from 'express';

import { UserEntity } from '@/modules/auth/decorators/user.decorator';
import { resolveOrigin } from '@/modules/common/utils/resolve-origin.util';
import { StorageService } from '@/modules/storage/services/storage.service';
import { UserDTO } from '@/modules/users/dtos/user.dto';

import { CreateUserFileUploadInput } from './dtos/create-user-file-upload.input';
import { FileUploadTarget } from './dtos/file-upload-target.dto';
import { UploadedUserFile } from './dtos/uploaded-user-file.dto';
import { FilesService } from './services/files.service';
import { UserFilesService } from './services/user-files.service';

// Self-scoped mutations. The authenticated account owns the upload, even if
// it is a viewer or has no project. No caller-supplied owner or public URL.
@Resolver(() => UserDTO)
export class UserFilesResolver {
  constructor(
    private readonly files: FilesService,
    private readonly userFiles: UserFilesService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
  ) {}

  @Mutation(() => FileUploadTarget)
  createUserFileUpload(
    @UserEntity() user: UserDTO,
    @Args('data') data: CreateUserFileUploadInput,
    @Context('req') req: Request,
  ) {
    return this.files.createUserFileUpload(user.id, data, resolveOrigin(this.config, req));
  }

  @Mutation(() => UploadedUserFile)
  async completeUserFileUpload(
    @UserEntity() user: UserDTO,
    @Args('fileId', new ParseUUIDPipe({ version: '4' })) fileId: string,
    @Context('req') req: Request,
  ) {
    const key = await this.userFiles.completeUserFileUpload(user.id, fileId);
    return { id: fileId, url: this.storage.publicUrl(key, resolveOrigin(this.config, req)), user };
  }

  @Mutation(() => UserDTO)
  async removeUserFile(
    @UserEntity() user: UserDTO,
    @Args('purpose', { type: () => UserFilePurpose }) purpose: UserFilePurpose,
  ) {
    await this.userFiles.removeUserFile(user.id, purpose);
    return user;
  }

  @ResolveField(() => String, { nullable: true })
  async uploadedAvatarUrl(
    @Parent() user: UserDTO & { files?: { key: string; purpose: string | null }[] },
    @Context('req') req: Request,
  ) {
    if (!user.id) return null;
    const purpose = UserFilePurpose.PROFILE_AVATAR;
    const avatar = user.files
      ? user.files.find((file) => file.purpose === purpose)
      : await this.userFiles.currentUserFile(user.id, purpose);
    return avatar ? this.storage.publicUrl(avatar.key, resolveOrigin(this.config, req)) : null;
  }
}
