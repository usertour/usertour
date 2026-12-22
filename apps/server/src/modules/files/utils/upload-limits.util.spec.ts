import { FILE_PURPOSE_MAX_BYTES } from '@usertour/constants';
import { FilePurpose } from '@usertour/types';

import { MAX_SANITIZABLE_SVG_BYTES } from '../constants/file-upload.constant';

import { isFilePurpose, maxUploadBytes } from './upload-limits.util';

describe('upload limits', () => {
  it('defines a positive byte limit for every FilePurpose and validates purpose strings', () => {
    expect(Object.keys(FILE_PURPOSE_MAX_BYTES).sort()).toEqual(Object.values(FilePurpose).sort());
    for (const purpose of Object.values(FilePurpose)) {
      expect(isFilePurpose(purpose)).toBe(true);
      expect(FILE_PURPOSE_MAX_BYTES[purpose]).toBeGreaterThan(0);
    }
    expect(isFilePurpose(null)).toBe(false);
    expect(isFilePurpose('')).toBe(false);
    expect(isFilePurpose('UNKNOWN_PURPOSE')).toBe(false);
    expect(isFilePurpose('toString')).toBe(false);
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
