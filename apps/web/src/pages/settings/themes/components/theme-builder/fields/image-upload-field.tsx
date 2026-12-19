import type { FilePurpose } from '@usertour/types';

import { ImageUploadWidget } from '@/components/upload';
import { useBuilderContext } from '../builder-context';

export interface ImageUploadFieldProps {
  path: string;
  label: string;
  description?: string;
  purpose: FilePurpose;
  previewAspect?: 'square' | 'wide';
}

export const ImageUploadField = (props: ImageUploadFieldProps) => {
  const { path, label, description, purpose, previewAspect } = props;
  const { getField, setField, isReadOnly } = useBuilderContext();
  const value = getField<string>(path);
  return (
    <div className="space-y-1.5">
      {label && <h4 className="text-sm font-medium text-foreground">{label}</h4>}
      <ImageUploadWidget
        value={value}
        onChange={(url) => setField(path, url)}
        description={description}
        purpose={purpose}
        previewAspect={previewAspect}
        disabled={isReadOnly}
      />
    </div>
  );
};
