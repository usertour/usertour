import { Field, InputType, Int, registerEnumType } from '@nestjs/graphql';
import { FilePurpose } from '@usertour/types';
import { IsEnum, IsInt, IsString, MaxLength, Min } from 'class-validator';

import type { NewFileUpload } from '../types/new-file-upload.type';

registerEnumType(FilePurpose, { name: 'FilePurpose' });

@InputType()
export class CreateFileUploadInput implements NewFileUpload {
  @Field(() => String)
  @IsString()
  projectId: string;

  @Field(() => FilePurpose)
  @IsEnum(FilePurpose)
  purpose: FilePurpose;

  @Field(() => String)
  @IsString()
  @MaxLength(255)
  contentType: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  size: number;
}
