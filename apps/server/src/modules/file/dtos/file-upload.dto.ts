import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType('FileUpload')
export class FileUploadDTO {
  @Field()
  id: string;

  @Field()
  signedUrl: string;
}
