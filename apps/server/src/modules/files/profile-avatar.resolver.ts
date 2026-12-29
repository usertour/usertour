import { ParseUUIDPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Args, Context, Int, Mutation, Parent, ResolveField, Resolver } from '@nestjs/graphql';
import type { Request } from 'express';
import { PrismaService } from 'nestjs-prisma';

import { UserEntity } from '@/modules/auth/decorators/user.decorator';
import { resolveOrigin } from '@/modules/common/utils/resolve-origin.util';
import { StorageService } from '@/modules/storage/services/storage.service';
import { UserDTO } from '@/modules/users/dtos/user.dto';

import { FileUploadTarget } from './dtos/file-upload-target.dto';
import { FilesService } from './services/files.service';
import { ProfileAvatarService } from './services/profile-avatar.service';
import { avatarFiles } from './utils/avatar-file.util';

// Self-scoped mutations. The authenticated account owns the upload, even if
// it is a viewer or has no project. No caller-supplied owner or public URL.
@Resolver(() => UserDTO)
export class ProfileAvatarResolver {
  constructor(
    private readonly files: FilesService,
    private readonly avatars: ProfileAvatarService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  @Mutation(() => FileUploadTarget)
  createAvatarUpload(
    @UserEntity() user: UserDTO,
    @Args('size', { type: () => Int }) size: number,
    @Context('req') req: Request,
  ) {
    return this.files.createAvatarUpload(user.id, size, resolveOrigin(this.config, req));
  }

  @Mutation(() => UserDTO)
  async completeAvatarUpload(
    @UserEntity() user: UserDTO,
    @Args('fileId', new ParseUUIDPipe({ version: '4' })) fileId: string,
  ) {
    await this.avatars.complete(user.id, fileId);
    return user;
  }

  @Mutation(() => UserDTO)
  async removeAvatar(@UserEntity() user: UserDTO) {
    await this.avatars.remove(user.id);
    return user;
  }

  @ResolveField(() => String, { nullable: true })
  async uploadedAvatarUrl(
    @Parent() user: UserDTO & { files?: { key: string }[] },
    @Context('req') req: Request,
  ) {
    if (!user.id) return null;
    const avatar = user.files
      ? user.files[0]
      : await this.prisma.file.findFirst({
          where: { userId: user.id, ...avatarFiles.where },
          select: avatarFiles.select,
        });
    return avatar ? this.storage.publicUrl(avatar.key, resolveOrigin(this.config, req)) : null;
  }
}
