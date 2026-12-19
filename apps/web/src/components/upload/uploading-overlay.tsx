import { cn } from '@usertour/tailwind';
import { SpinnerIcon } from '@usertour/icons';

/** Covers an image preview while it uploads; the parent must be `relative`. */
export const UploadingOverlay = ({ className }: { className?: string }) => (
  <div
    className={cn(
      'pointer-events-none absolute inset-0 flex items-center justify-center bg-background/60',
      className,
    )}
  >
    <SpinnerIcon className="h-5 w-5 animate-spin text-foreground" />
  </div>
);
