import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  AlertDescription,
  Button,
  Checkbox,
  DestructiveFormDialog,
  Input,
  Skeleton,
  useToast,
} from '@usertour/ui';
import {
  useDeleteProjectMutation,
  useProjectDeletionPreflightQuery,
  useRequestProjectDeletionCodeMutation,
} from '@usertour/data';
import { getErrorMessage, serverErrorCode, serverErrorMessage } from '@usertour/helpers';
import { useAppContext } from '@/contexts/app-context';
import { ProjectDeleteBlockedDialog } from './project-delete-blocked-dialog';

const CODE_LENGTH = 6;
// Mirrors the server's per-user resend cooldown.
const RESEND_COOLDOWN_SECONDS = 60;
const PROJECT_HAS_ACTIVE_SUBSCRIPTION = 'E0073';
const TOO_MANY_CODE_ATTEMPTS = 'E0075';
const CODE_COOLDOWN = 'E0076';

const strong = <strong className="font-bold text-foreground" />;
const emailChip = (
  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground" />
);

/** Seconds left until `until` (epoch ms), re-rendering once a second while counting. */
const useSecondsUntil = (until: number | null) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) {
      return;
    }
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
};

export interface ProjectDeleteDialogProps {
  projectId: string;
  /** Shown in the description until the preflight returns the server's copy. */
  projectName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Confirms deleting the active project. Mount a fresh instance per opening
 * (the caller keys it) so the preflight is re-read and no code or
 * acknowledgement carries over from a previous attempt. While a subscription
 * blocks the delete, `ProjectDeleteBlockedDialog` shows in its place.
 */
export const ProjectDeleteDialog = (props: ProjectDeleteDialogProps) => {
  const { projectId, projectName, open, onOpenChange } = props;
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const navigate = useNavigate();
  const { userInfo } = useAppContext();
  const email = userInfo?.email ?? '';
  const codeInputId = useId();
  const nameInputId = useId();
  const acknowledgeId = useId();

  const { preflight, loading, error, refetch } = useProjectDeletionPreflightQuery(projectId, !open);
  const { invoke: requestCode, loading: requestingCode } = useRequestProjectDeletionCodeMutation();
  const { invoke: deleteProject } = useDeleteProjectMutation();

  const [code, setCode] = useState('');
  const [confirmText, setConfirmText] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [resendAt, setResendAt] = useState<number | null>(null);
  const resendIn = useSecondsUntil(resendAt);
  const autoSent = useRef(false);
  // Open nothing until the first answer is in, so a blocked delete never
  // flashes its confirmation first. A retry after a failed read keeps the
  // dialog up and shows the skeleton instead.
  const [answered, setAnswered] = useState(false);
  if (open && !loading && !answered) {
    setAnswered(true);
  }

  const blocker = preflight?.blockers[0];
  const usesEmailCode = preflight?.verification === 'EMAIL_CODE';
  const canProceed = !!preflight && !blocker;

  const sendCode = useCallback(async () => {
    try {
      await requestCode(projectId);
      setResendAt(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
      toast({
        variant: 'success',
        title: t('settings.project.delete.codeSent'),
        description: t('settings.project.delete.codeSentDescription', { email }),
      });
    } catch (err) {
      // A code went out less than a minute ago (the dialog was reopened, or
      // another tab sent one). That code is the one to use, not an error.
      if (serverErrorCode(err) === CODE_COOLDOWN) {
        setResendAt(Date.now() + RESEND_COOLDOWN_SECONDS * 1000);
        toast({
          variant: 'success',
          title: t('settings.project.delete.codeAlreadySent'),
          description: t('settings.project.delete.codeAlreadySentDescription', { email }),
        });
        return;
      }
      toast({ variant: 'destructive', title: serverErrorMessage(err) ?? getErrorMessage(err) });
    }
  }, [projectId, requestCode, t, toast, email]);

  // Mail the code as soon as the dialog knows the project can be deleted.
  useEffect(() => {
    if (open && canProceed && usesEmailCode && !autoSent.current) {
      autoSent.current = true;
      void sendCode();
    }
  }, [open, canProceed, usesEmailCode, sendCode]);

  const nameMatches =
    !!preflight && confirmText.trim() !== '' && confirmText.trim() === preflight.projectName.trim();
  const verified = usesEmailCode ? code.length === CODE_LENGTH : nameMatches;
  const confirmDisabled = !canProceed || !verified || !acknowledged;

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      const deleted = await deleteProject(
        projectId,
        usesEmailCode ? { verificationCode: code } : { confirmText: confirmText.trim() },
      );
      if (!deleted) {
        toast({ variant: 'destructive', title: t('settings.project.delete.deleteFailed') });
        setDeleting(false);
        return;
      }
      toast({ variant: 'success', title: t('settings.project.delete.successToast') });
      // The server already moved every member's active project elsewhere; a
      // full reload drops the deleted project's cache and lands on the next
      // active project, or on /select-project when none is left.
      window.location.assign('/');
    } catch (err) {
      const errorCode = serverErrorCode(err);
      if (errorCode === TOO_MANY_CODE_ATTEMPTS) {
        setCode('');
      }
      if (errorCode === PROJECT_HAS_ACTIVE_SUBSCRIPTION) {
        void refetch();
      }
      toast({ variant: 'destructive', title: serverErrorMessage(err) ?? getErrorMessage(err) });
      setDeleting(false);
    }
  };

  const goToBilling = () => {
    onOpenChange(false);
    navigate(`/project/${projectId}/settings/billing`);
  };

  const renderBody = () => {
    if (loading) {
      return (
        <div className="space-y-3">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-9 w-full" />
        </div>
      );
    }

    if (error || !preflight) {
      return (
        <Alert variant="destructive">
          <AlertDescription className="flex items-center justify-between gap-4">
            <span>{t('settings.project.delete.loadFailed')}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => void refetch()}>
              {t('appError.retry')}
            </Button>
          </AlertDescription>
        </Alert>
      );
    }

    return (
      <>
        <div className="space-y-2 text-sm text-muted-foreground">
          <p>
            {t('settings.project.delete.dataScope', {
              count: preflight.environments.length,
              environments: preflight.environments.map((env) => env.name),
            })}
          </p>
          <p>{t('settings.project.delete.gracePeriod', { count: preflight.gracePeriodDays })}</p>
        </div>
        {preflight.subscriptionCancelAt && (
          <Alert variant="warning">
            <AlertDescription>
              {t('settings.project.delete.subscriptionEnding', {
                date: new Date(preflight.subscriptionCancelAt).toLocaleDateString(i18n.language, {
                  dateStyle: 'medium',
                }),
              })}
            </AlertDescription>
          </Alert>
        )}
        {usesEmailCode ? (
          <div className="space-y-1.5">
            <label htmlFor={codeInputId} className="text-sm">
              <Trans
                i18nKey="settings.project.delete.codeLabel"
                values={{ email }}
                components={{ code: emailChip }}
              />
            </label>
            <Input
              id={codeInputId}
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={CODE_LENGTH}
              placeholder={t('settings.project.delete.codePlaceholder')}
              value={code}
              onChange={(event) =>
                setCode(event.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))
              }
              disabled={deleting}
              className="font-mono tracking-widest placeholder:font-sans placeholder:tracking-normal"
            />
            <button
              type="button"
              onClick={() => void sendCode()}
              disabled={resendIn > 0 || requestingCode || deleting}
              className="text-xs text-muted-foreground underline-offset-4 enabled:hover:text-primary enabled:hover:underline disabled:cursor-not-allowed"
            >
              {resendIn > 0
                ? t('settings.project.delete.resendIn', { seconds: resendIn })
                : t('settings.project.delete.resend')}
            </button>
          </div>
        ) : (
          <div className="space-y-1.5">
            <label htmlFor={nameInputId} className="text-sm">
              <Trans
                i18nKey="settings.project.delete.typeName"
                values={{ name: preflight.projectName }}
                components={{ strong }}
              />
            </label>
            <Input
              id={nameInputId}
              autoFocus
              autoComplete="off"
              value={confirmText}
              onChange={(event) => setConfirmText(event.target.value)}
              disabled={deleting}
            />
          </div>
        )}
        <div className="flex items-start gap-2">
          <Checkbox
            id={acknowledgeId}
            checked={acknowledged}
            onCheckedChange={(checked) => setAcknowledged(checked === true)}
            disabled={deleting}
            className="mt-0.5"
          />
          <label htmlFor={acknowledgeId} className="text-sm leading-snug">
            {t('settings.project.delete.acknowledge')}
          </label>
        </div>
      </>
    );
  };

  if (open && !answered) {
    return null;
  }

  if (preflight && blocker) {
    return (
      <ProjectDeleteBlockedDialog
        projectName={preflight.projectName}
        planName={
          blocker.planType
            ? t(`settings.billing.plans.${blocker.planType}`, { defaultValue: blocker.planType })
            : ''
        }
        open={open}
        onOpenChange={onOpenChange}
        onManageBilling={goToBilling}
      />
    );
  }

  return (
    <DestructiveFormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('settings.project.delete.title')}
      description={
        <Trans
          i18nKey="settings.project.delete.dialogDescription"
          values={{ name: preflight?.projectName ?? projectName }}
          components={{ strong }}
        />
      }
      confirmLabel={t('settings.project.delete.button')}
      cancelLabel={t('settings.common.cancel')}
      onConfirm={handleConfirm}
      confirmDisabled={confirmDisabled}
      loading={deleting}
    >
      {renderBody()}
    </DestructiveFormDialog>
  );
};

ProjectDeleteDialog.displayName = 'ProjectDeleteDialog';
