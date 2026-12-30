import { Field, ObjectType } from '@nestjs/graphql';
import { UserDTO } from '@/modules/users/dtos/user.dto';
import { UploadedFile } from './uploaded-file.dto';

@ObjectType()
export class UploadedUserFile extends UploadedFile {
  /** Clients may request the updated account fields in the same round trip. */
  @Field(() => UserDTO)
  user: UserDTO;
}
