import { Field, ObjectType } from '@nestjs/graphql';

/**
 * Where the browser uploads a file: a PUT of exactly the declared size with
 * `Content-Type: application/octet-stream`, then completeFileUpload(fileId).
 */
@ObjectType()
export class FileUploadTarget {
  @Field(() => String)
  fileId: string;

  /** A presigned S3 URL, or this server's upload route when files are stored locally. */
  @Field(() => String)
  uploadUrl: string;
}
