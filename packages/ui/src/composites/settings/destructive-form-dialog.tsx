import type { ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
} from '../../primitives/alert-dialog';
import { LoadingButton } from '../loading-button';
import { DestructiveDialogHeader } from './destructive-dialog-header';

export interface DestructiveFormDialogProps {
  /** Localised, action-named title — same copy rules as `DestructiveConfirmDialog`. */
  title: ReactNode;
  /** Localised one-sentence description with the entity name bolded via `<Trans>`. */
  description: ReactNode;
  /** Localised confirm label mirroring the title's action + object. */
  confirmLabel: ReactNode;
  /** Localised cancel label — always the plain word. */
  cancelLabel: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The body between header and footer: inline fields (a code, the typed
   * name), notes and the acknowledgement checkbox. Aligned under the title.
   */
  children?: ReactNode;
  /**
   * Runs on confirm click or Enter in a field. The consumer owns the
   * mutation, its toasts and closing the dialog — the body's fields make the
   * flow too specific for the managed mode of `DestructiveConfirmDialog`.
   */
  onConfirm: () => void | Promise<void>;
  /** Keeps confirm disabled until the body's fields are complete. */
  confirmDisabled?: boolean;
  /** Spinner on confirm; also locks dismissal while the action is in flight. */
  loading?: boolean;
}

/**
 * Sibling of `DestructiveConfirmDialog` for destructive flows that need
 * inline form fields (a verification code, type-the-name-to-confirm, an
 * acknowledgement checkbox). Same chrome — warning badge, row header,
 * `max-w-xl`, `<AlertDialog>` strict dismiss, destructive confirm — plus a
 * body slot and a confirm gate. See ADR 0003, "Triggers".
 */
export const DestructiveFormDialog = (props: DestructiveFormDialogProps) => {
  const {
    title,
    description,
    confirmLabel,
    cancelLabel,
    open,
    onOpenChange,
    children,
    onConfirm,
    confirmDisabled,
    loading,
  } = props;

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && loading) {
          return;
        }
        onOpenChange(next);
      }}
    >
      <AlertDialogContent
        className="max-w-xl"
        onEscapeKeyDown={(event) => {
          if (loading) {
            event.preventDefault();
          }
        }}
      >
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!confirmDisabled && !loading) {
              void onConfirm();
            }
          }}
        >
          <DestructiveDialogHeader title={title} description={description} />
          {/* pl-14 = badge (w-10) + header gap (gap-4): the body lines up
              under the title rather than under the badge. */}
          {children && <div className="flex min-w-0 flex-col gap-4 sm:pl-14">{children}</div>}
          <AlertDialogFooter>
            <AlertDialogCancel type="button" disabled={loading}>
              {cancelLabel}
            </AlertDialogCancel>
            <LoadingButton
              type="submit"
              variant="destructive"
              loading={loading}
              disabled={confirmDisabled}
            >
              {confirmLabel}
            </LoadingButton>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
};

DestructiveFormDialog.displayName = 'DestructiveFormDialog';
