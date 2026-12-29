import { AVATAR_CROP_SIZE } from '@usertour/constants';
import { useAvatarMutations } from '@usertour/data';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  LoadingButton,
  Slider,
  useToast,
} from '@usertour/ui';
import { type RefObject, useEffect, useRef, useState } from 'react';
import Cropper, { type Area } from 'react-easy-crop';
import { useTranslation } from 'react-i18next';
import { publishUpload } from '@/hooks/use-file-upload';

// The original never leaves the browser. Keep a square for display at any
// radius and send only the visible crop, without the source file's metadata.
const cropPhoto = async (image: HTMLImageElement, area: Area) => {
  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_CROP_SIZE;
  canvas.height = AVATAR_CROP_SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas unavailable');
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    area.x,
    area.y,
    area.width,
    area.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Crop failed'))), 'image/png');
  });
};

export const AvatarCropDialog = ({ file, onClose }: { file: File; onClose: () => void }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { create, complete } = useAvatarMutations();
  const [url, setUrl] = useState<string>();
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [area, setArea] = useState<Area>();
  const [saving, setSaving] = useState(false);
  const image = useRef<RefObject<HTMLImageElement>>();

  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);

  const invalid = () => {
    toast({ variant: 'destructive', title: t('settings.account.profile.avatar.invalid') });
    onClose();
  };

  const save = async () => {
    const source = image.current?.current;
    if (!source || !area || saving) return;
    setSaving(true);
    const failure = t('settings.account.profile.avatar.failed');
    try {
      const blob = await cropPhoto(source, area);
      await publishUpload(blob, await create(blob.size), complete, failure);
      toast({ variant: 'success', title: t('settings.account.profile.avatar.saved') });
      onClose();
    } catch {
      toast({ variant: 'destructive', title: failure });
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      {/* The cropper measures its viewport on mount, before dialog scaling would finish. */}
      <DialogContent className="max-h-[95dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto data-[state=open]:!animate-none">
        <DialogHeader>
          <DialogTitle>{t('settings.account.profile.avatar.crop')}</DialogTitle>
          <DialogDescription>{t('settings.account.profile.avatar.cropHint')}</DialogDescription>
        </DialogHeader>
        <div className="relative aspect-square max-h-[48dvh] overflow-hidden rounded-lg bg-muted">
          {url && (
            <Cropper
              image={url}
              crop={crop}
              zoom={zoom}
              aspect={1}
              objectFit="cover"
              style={{ mediaStyle: { maxWidth: 'none', flexShrink: 0 } }}
              cropShape="round"
              showGrid={false}
              onZoomChange={setZoom}
              onCropChange={setCrop}
              onCropAreaChange={(_, pixels) => setArea(pixels)}
              setImageRef={(ref) => {
                image.current = ref;
              }}
              mediaProps={{ onError: invalid, alt: t('settings.account.profile.avatar.label') }}
              cropperProps={{ 'aria-label': t('settings.account.profile.avatar.cropHint') }}
            />
          )}
        </div>
        <div className="flex items-center gap-4 text-sm">
          <span>{t('settings.account.profile.avatar.zoom')}</span>
          <Slider
            aria-label={t('settings.account.profile.avatar.zoom')}
            min={1}
            max={3}
            step={0.01}
            value={[zoom]}
            onValueChange={([value]) => setZoom(value)}
            disabled={saving}
          />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
            {t('settings.common.cancel')}
          </Button>
          <LoadingButton type="button" disabled={!area} loading={saving} onClick={save}>
            {t('settings.account.profile.avatar.save')}
          </LoadingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
