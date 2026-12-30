import { AVATAR_CROP_SIZE, MAX_AVATAR_BYTES, type UploadImageMimeType } from '@usertour/constants';
import { hasOwn } from '@usertour/helpers';
import { UserFilePurpose } from '@usertour/types';
import sharp from 'sharp';

import { FileContentInvalidError } from '@/modules/common/errors/errors';

// Each supported purpose has one current public image per account.
type UserFilePolicy = {
  inputType: UploadImageMimeType;
  maxBytes: number;
  outputType: UploadImageMimeType;
  prepare: (bytes: Buffer) => Promise<Buffer>;
};

export const USER_FILE_CACHE_CONTROL = 'public, max-age=3600';

// The browser sends a square PNG. Re-encoding removes metadata and trailing bytes.
const prepareProfileAvatar = async (bytes: Buffer) => {
  try {
    const image = sharp(bytes, { limitInputPixels: AVATAR_CROP_SIZE ** 2, failOn: 'warning' });
    const { width, height, format } = await image.metadata();
    if (format !== 'png' || !width || width !== height || width > AVATAR_CROP_SIZE) {
      throw new FileContentInvalidError();
    }
    return await image.resize(256, 256).webp({ quality: 88 }).toBuffer();
  } catch {
    throw new FileContentInvalidError();
  }
};

export const userFilePolicies: Record<UserFilePurpose, UserFilePolicy> = {
  [UserFilePurpose.PROFILE_AVATAR]: {
    inputType: 'image/png',
    maxBytes: MAX_AVATAR_BYTES,
    outputType: 'image/webp',
    prepare: prepareProfileAvatar,
  },
};

export const isUserFilePurpose = (purpose: string | null): purpose is UserFilePurpose =>
  purpose !== null && hasOwn(userFilePolicies, purpose);

export const isPublishedUserFileType = (type: UploadImageMimeType) =>
  Object.values(userFilePolicies).some((policy) => policy.outputType === type);
