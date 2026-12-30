import { useUserFileMutations } from '@usertour/data';
import { serverErrorMessage } from '@usertour/helpers';
import { UserFilePurpose } from '@usertour/types';
import { RiAddLine, RiRestartLine, RiSubtractLine } from '@usertour/icons';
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
import { preloadImage } from '@/components/upload/start-image-upload';
import { publishUpload } from '@/hooks/use-file-upload';
import { trackUpload } from '@/hooks/use-pending-uploads';
import { clockwise, cropPhoto, type Rotation } from './avatar-crop';

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.1;

export const AvatarCropDialog = ({ file, onClose }: { file: File; onClose: () => void }) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { create, complete } = useUserFileMutations();
  const [url, setUrl] = useState<string>();
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [rotation, setRotation] = useState<Rotation>(0);
  const [area, setArea] = useState<Area>();
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'publishing'>('idle');
  const saving = phase !== 'idle';
  const busy = saving || !area;
  const pristine = !rotation && zoom === MIN_ZOOM && !crop.x && !crop.y;
  const upload = useRef<AbortController>();
  const image = useRef<RefObject<HTMLImageElement>>();

  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => {
      upload.current?.abort();
      URL.revokeObjectURL(src);
    };
  }, [file]);

  const rotate = () => {
    setCrop(({ x, y }) => ({ x: -y, y: x }));
    setRotation(clockwise[rotation]);
  };

  const reset = () => {
    setRotation(0);
    setZoom(MIN_ZOOM);
    setCrop({ x: 0, y: 0 });
  };

  const cancel = () => {
    // Once completion starts, the server may already have switched the photo.
    if (phase === 'publishing') return;
    upload.current?.abort();
    onClose();
  };

  const invalid = () => {
    toast({ variant: 'destructive', title: t('settings.account.profile.avatar.invalid') });
    onClose();
  };

  const save = async () => {
    const source = image.current?.current;
    if (!source || !area || upload.current) return;
    const controller = new AbortController();
    upload.current = controller;
    const { signal } = controller;
    const release = trackUpload();
    signal.addEventListener('abort', release, { once: true });
    setPhase('uploading');
    const failure = t('settings.account.profile.avatar.failed');
    try {
      const blob = await cropPhoto(source, area, rotation);
      signal.throwIfAborted();
      if (!blob) {
        toast({ variant: 'warning', title: t('settings.account.profile.avatar.cropTooSmall') });
        setPhase('idle');
        return;
      }
      const target = await create(
        { purpose: UserFilePurpose.PROFILE_AVATAR, contentType: blob.type, size: blob.size },
        signal,
      );
      const photoUrl = await publishUpload(
        blob,
        target,
        (id) => {
          setPhase('publishing');
          return complete(id);
        },
        failure,
        signal,
      );
      // The upload is durable. Waiting for the image cache no longer needs a leave warning.
      release();
      if (signal.aborted) return;
      const preloaded = await preloadImage(photoUrl);
      if (signal.aborted) return;
      toast({
        variant: preloaded ? 'success' : 'warning',
        title: preloaded
          ? t('settings.account.profile.avatar.saved')
          : t('settings.account.profile.avatar.previewUnavailable'),
      });
      onClose();
    } catch (error) {
      if (signal.aborted) return;
      toast({ variant: 'destructive', title: serverErrorMessage(error) ?? failure });
      setPhase('idle');
    } finally {
      release();
      upload.current = undefined;
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      {/* The cropper measures its viewport on mount, before dialog scaling would finish. */}
      <DialogContent className="max-h-[95dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto max-[370px]:px-4 data-[state=open]:!animate-none">
        <DialogHeader>
          <DialogTitle>{t('settings.account.profile.avatar.crop')}</DialogTitle>
          <DialogDescription>{t('settings.account.profile.avatar.cropHint')}</DialogDescription>
        </DialogHeader>
        <div className="relative mx-auto aspect-square w-full max-w-[48dvh] overflow-hidden rounded-lg bg-muted">
          {url && (
            <Cropper
              image={url}
              crop={crop}
              zoom={zoom}
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              rotation={rotation}
              aspect={1}
              objectFit="cover"
              style={{ mediaStyle: { maxWidth: 'none', flexShrink: 0 } }}
              cropShape="round"
              showGrid={false}
              onZoomChange={(value) => {
                if (!saving) setZoom(value);
              }}
              onCropChange={(value) => {
                if (!saving) setCrop(value);
              }}
              onCropAreaChange={(_, pixels) => setArea(pixels)}
              setImageRef={(ref) => {
                image.current = ref;
              }}
              mediaProps={{ onError: invalid, alt: t('settings.account.profile.avatar.label') }}
              cropperProps={{ 'aria-label': t('settings.account.profile.avatar.cropHint') }}
            />
          )}
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="absolute top-2 right-2 rounded-full shadow-sm dark:bg-card"
            aria-label={t('settings.account.profile.avatar.rotate')}
            title={t('settings.account.profile.avatar.rotate')}
            disabled={busy}
            onClick={rotate}
          >
            <RiRestartLine className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        <div className="flex items-center gap-3">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={t('settings.account.profile.avatar.zoomOut')}
            disabled={busy || zoom <= MIN_ZOOM}
            onClick={() => setZoom(Math.max(MIN_ZOOM, zoom - ZOOM_STEP))}
          >
            <RiSubtractLine className="h-4 w-4" aria-hidden />
          </Button>
          <Slider
            aria-label={t('settings.account.profile.avatar.zoom')}
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={[zoom]}
            onValueChange={([value]) => setZoom(value)}
            disabled={busy}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="shrink-0"
            aria-label={t('settings.account.profile.avatar.zoomIn')}
            disabled={busy || zoom >= MAX_ZOOM}
            onClick={() => setZoom(Math.min(MAX_ZOOM, zoom + ZOOM_STEP))}
          >
            <RiAddLine className="h-4 w-4" aria-hidden />
          </Button>
        </div>
        <DialogFooter className="flex-row flex-wrap items-center gap-2 sm:space-x-0 max-[370px]:[&>button]:px-2">
          <Button
            type="button"
            variant="ghost"
            className="mr-auto"
            disabled={busy || pristine}
            onClick={reset}
          >
            {t('settings.account.profile.avatar.reset')}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={phase === 'publishing'}
            onClick={cancel}
          >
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
