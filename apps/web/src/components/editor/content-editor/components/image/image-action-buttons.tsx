// Image-specific action buttons with replace functionality

import { cn } from '@usertour/tailwind';
import { Button, Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@usertour/ui';
import { ImageEditIcon } from '@usertour/icons';
import Upload from 'rc-upload';
import type { UploadRequestOption } from 'rc-upload/lib/interface';
import { memo, useCallback } from 'react';

import { FileUploadUnavailable, UPLOAD_IMAGE_ACCEPT } from '@/components/upload';
import { ActionButtonsBase } from '../../shared';

export interface ImageActionButtonsProps {
  onDelete: () => void;
  customRequest: (option: UploadRequestOption) => void;
  uploadEnabled: boolean;
  onAddLeft: () => void;
  onAddRight: () => void;
  isLoading: boolean;
}

export const ImageActionButtons = memo(
  ({
    onDelete,
    customRequest,
    uploadEnabled,
    onAddLeft,
    onAddRight,
    isLoading,
  }: ImageActionButtonsProps) => {
    // Without storage the button stays hoverable so its tooltip can say why.
    const renderReplaceButton = useCallback(
      () => (
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                className={cn('flex-none', !uploadEnabled && 'cursor-not-allowed opacity-50')}
                variant="ghost"
                size="icon"
                disabled={isLoading}
              >
                <Upload
                  accept={UPLOAD_IMAGE_ACCEPT}
                  disabled={!uploadEnabled}
                  customRequest={customRequest}
                >
                  <ImageEditIcon className="mx-1 fill-foreground" />
                </Upload>
              </Button>
            </TooltipTrigger>
            <TooltipContent className="max-w-xs">
              {uploadEnabled ? 'Replace image' : <FileUploadUnavailable />}
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      ),
      [customRequest, isLoading, uploadEnabled],
    );

    return (
      <ActionButtonsBase
        entityName="image"
        onDelete={onDelete}
        onAddLeft={onAddLeft}
        onAddRight={onAddRight}
        disabled={isLoading}
        renderMiddleActions={renderReplaceButton}
      />
    );
  },
);

ImageActionButtons.displayName = 'ImageActionButtons';
