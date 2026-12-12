import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType('UploadedFile')
export class UploadedFileDTO {
  @Field()
  id: string;

  @Field()
  url: string;
}
