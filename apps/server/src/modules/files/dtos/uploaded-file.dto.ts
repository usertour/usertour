import { Field, ObjectType } from '@nestjs/graphql';

@ObjectType()
export class UploadedFile {
  @Field(() => String)
  id: string;

  /** Public URL the file is served from; store it where the image is used. */
  @Field(() => String)
  url: string;
}
