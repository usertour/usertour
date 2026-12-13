import { $Enums } from '@prisma/client';
import { FILE_PURPOSE_MAX_BYTES } from '@usertour/constants';
import { FilePurpose } from '@usertour/types';

import { MAX_SANITIZABLE_SVG_BYTES } from '../constants/file-upload.constant';

import { maxUploadBytes } from './upload-limits.util';

describe('upload limits', () => {
  it('knows every purpose the database stores, and only those', () => {
    expect(Object.values(FilePurpose).sort()).toEqual(Object.values($Enums.FilePurpose).sort());
  });

  it('caps SVGs at what can be sanitized, whatever the purpose allows', () => {
    expect(FILE_PURPOSE_MAX_BYTES[FilePurpose.CONTENT_IMAGE]).toBeGreaterThan(
      MAX_SANITIZABLE_SVG_BYTES,
    );
    expect(maxUploadBytes(FilePurpose.CONTENT_IMAGE, 'image/svg+xml')).toBe(
      MAX_SANITIZABLE_SVG_BYTES,
    );
    expect(maxUploadBytes(FilePurpose.CONTENT_IMAGE, 'image/png')).toBe(
      FILE_PURPOSE_MAX_BYTES[FilePurpose.CONTENT_IMAGE],
    );
    expect(maxUploadBytes(FilePurpose.PROJECT_LOGO, 'image/svg+xml')).toBe(
      FILE_PURPOSE_MAX_BYTES[FilePurpose.PROJECT_LOGO],
    );
  });
});
