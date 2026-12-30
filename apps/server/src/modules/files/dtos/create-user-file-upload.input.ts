import { Field, InputType, Int, registerEnumType } from '@nestjs/graphql';
import { UserFilePurpose } from '@usertour/types';
import { IsEnum, IsInt, IsString, MaxLength, Min } from 'class-validator';

import type { NewUserFileUpload } from '../types/new-file-upload.type';

registerEnumType(UserFilePurpose, { name: 'UserFilePurpose' });

@InputType()
export class CreateUserFileUploadInput implements NewUserFileUpload {
  @Field(() => UserFilePurpose)
  @IsEnum(UserFilePurpose)
  purpose: UserFilePurpose;

  @Field(() => String)
  @IsString()
  @MaxLength(255)
  contentType: string;

  @Field(() => Int)
  @IsInt()
  @Min(1)
  size: number;
}
