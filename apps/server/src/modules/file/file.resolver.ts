import { UserEntity } from '@/modules/auth/decorators/user.decorator';
import { S3ConfigGuard } from '@/modules/common/guards/s3-config.guard';
import { UserDTO } from '@/modules/users/dtos/user.dto';
import { UseGuards } from '@nestjs/common';
import { Args, Mutation, Resolver } from '@nestjs/graphql';
import { CreateFileUploadInput } from './dtos/create-file-upload.input';
import { FileUploadDTO } from './dtos/file-upload.dto';
import { UploadedFileDTO } from './dtos/uploaded-file.dto';
import { FileService } from './services/file.service';

// Project permissions depend on the purpose. Completion derives both from
// the locked file record. Account uploads always belong to the signed-in user.
@Resolver()
@UseGuards(S3ConfigGuard)
export class FileResolver {
  constructor(private readonly files: FileService) {}

  @Mutation(() => FileUploadDTO)
  createFileUpload(@UserEntity() user: UserDTO, @Args('data') data: CreateFileUploadInput) {
    return this.files.createFileUpload(user.id, data);
  }

  @Mutation(() => UploadedFileDTO)
  completeFileUpload(@UserEntity() user: UserDTO, @Args('fileId') fileId: string) {
    return this.files.completeFileUpload(user.id, fileId);
  }
}
