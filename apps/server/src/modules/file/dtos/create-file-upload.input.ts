import { Field, InputType, Int, registerEnumType } from '@nestjs/graphql';
import { FilePurpose } from '@prisma/client';
import type { FileUploadRequest } from '../types/file-upload-request.type';

registerEnumType(FilePurpose, { name: 'FilePurpose' });

@InputType()
export class CreateFileUploadInput implements FileUploadRequest {
  @Field({ nullable: true })
  projectId?: string;

  @Field(() => FilePurpose)
  purpose: FilePurpose;

  @Field()
  fileName: string;

  @Field(() => Int)
  size: number;

  @Field()
  mimeType: string;
}
