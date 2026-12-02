import { RiErrorWarningLine } from '@usertour/icons';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@usertour/ui';
import { Trans, useTranslation } from 'react-i18next';

export interface ProjectDeleteBlockedDialogProps {
  projectName: string;
  /** Localised plan of the subscription to cancel first, e.g. "Business". */
  planName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onManageBilling: () => void;
}

/**
 * Shown instead of the delete confirmation while the project has a
 * subscription to cancel first. Not destructive — nothing to confirm, only
 * the way to billing or close.
 */
export const ProjectDeleteBlockedDialog = (props: ProjectDeleteBlockedDialogProps) => {
  const { projectName, planName, open, onOpenChange, onManageBilling } = props;
  const { t } = useTranslation();

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="max-w-xl">
        <AlertDialogHeader className="flex-row gap-4 space-y-0 text-left sm:text-left">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-warning/10">
            <RiErrorWarningLine className="h-5 w-5 text-warning" />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <AlertDialogTitle>{t('settings.project.delete.blockedTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              <Trans
                i18nKey="settings.project.delete.blockedDescription"
                values={{ name: projectName, plan: planName }}
                components={{ strong: <strong className="font-bold text-foreground" /> }}
              />
            </AlertDialogDescription>
          </div>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('settings.project.delete.close')}</AlertDialogCancel>
          <Button type="button" onClick={onManageBilling}>
            {t('settings.project.delete.manageBilling')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

ProjectDeleteBlockedDialog.displayName = 'ProjectDeleteBlockedDialog';
