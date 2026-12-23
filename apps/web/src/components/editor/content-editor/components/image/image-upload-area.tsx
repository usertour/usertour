// Image upload area component with placeholder

import { ImageIcon } from '@usertour/icons';
import Upload from 'rc-upload';
import type { UploadRequestOption } from 'rc-upload/lib/interface';
import { memo } from 'react';

import { FileUploadUnavailable, UPLOAD_IMAGE_ACCEPT } from '@/components/upload';
import { DEFAULT_IMAGE_SIZE } from '../../constants/styles';
import { LoadingSpinner } from '../../shared';

export interface ImageUploadAreaProps {
  isLoading: boolean;
  uploadEnabled: boolean;
  customRequest: (option: UploadRequestOption) => void;
}

export const ImageUploadArea = memo(
  ({ isLoading, uploadEnabled, customRequest }: ImageUploadAreaProps) => (
    <div className="flex flex-col items-center gap-1">
      <Upload
        accept={UPLOAD_IMAGE_ACCEPT}
        disabled={isLoading || !uploadEnabled}
        customRequest={customRequest}
      >
        {isLoading ? (
          <LoadingSpinner size={DEFAULT_IMAGE_SIZE} />
        ) : (
          <ImageIcon
            className="fill-slate-300"
            style={{ width: DEFAULT_IMAGE_SIZE, height: DEFAULT_IMAGE_SIZE }}
          />
        )}
      </Upload>
      {!uploadEnabled && <FileUploadUnavailable className="max-w-[240px] text-center" />}
    </div>
  ),
);

ImageUploadArea.displayName = 'ImageUploadArea';
