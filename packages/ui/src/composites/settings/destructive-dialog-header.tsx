import type { ReactNode } from 'react';
import {
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../primitives/alert-dialog';
import { RiAlertFill } from '@usertour/icons';

/**
 * The red warning badge + title/description column shared by the destructive
 * dialogs (`DestructiveConfirmDialog`, `DestructiveFormDialog`). Internal to
 * this folder so the chrome has a single source — see ADR 0003.
 */
export const DestructiveDialogHeader = ({
  title,
  description,
}: {
  title: ReactNode;
  description: ReactNode;
}) => (
  // Overrides AlertDialogHeader's default column layout to row-align the
  // warning badge with the title+description column. shadcn's `cn()` uses
  // tailwind-merge so the override wins.
  <AlertDialogHeader className="flex-row gap-4 space-y-0 text-left sm:text-left">
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-destructive/10">
      <RiAlertFill className="h-5 w-5 text-destructive" />
    </div>
    <div className="flex min-w-0 flex-col gap-1">
      <AlertDialogTitle>{title}</AlertDialogTitle>
      <AlertDialogDescription>{description}</AlertDialogDescription>
    </div>
  </AlertDialogHeader>
);
