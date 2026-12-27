import { useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Button,
  useToast,
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Input,
} from '@usertour/ui';
import { getErrorMessage } from '@usertour/helpers';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import * as z from 'zod';
import { useParams } from 'react-router-dom';
import { SpinnerIcon } from '@usertour/icons';
import { cn } from '@usertour/tailwind';
import { useAcceptInviteMutation, useSignupMutation } from '@usertour/data';
import { useAuthAfterLogin } from './use-auth-after-login';

interface SignUpFormProps {
  inviteCode?: string;
  buttonText?: string;
  className?: string;
  /**
   * When set, a read-only email field is rendered at the top of the form
   * (display-only, not part of submission — the server derives the actual
   * email from the inviteCode). Used by the invite page.
   */
  fixedEmail?: string;
}

export const SignUpForm = ({ inviteCode, buttonText, className, fixedEmail }: SignUpFormProps) => {
  const { t } = useTranslation('ui');
  const { invoke: signup } = useSignupMutation();
  const { invoke: acceptInvite } = useAcceptInviteMutation();
  const handleAuthResult = useAuthAfterLogin();
  const { toast } = useToast();
  const { registrationCode } = useParams();

  const isInvite = !!inviteCode;

  const schema = useMemo(
    () =>
      z.object({
        userName: z
          .string()
          .trim()
          .min(1, { message: t('auth.errors.fullNameRequired') })
          .max(80),
        companyName: isInvite
          ? z.string().trim().max(80).optional()
          : z
              .string()
              .trim()
              .min(1, { message: t('auth.errors.projectNameRequired') })
              .max(80),
        password: z.string().min(8).max(160),
      }),
    [isInvite, t],
  );

  type SignUpFormValues = z.infer<typeof schema>;

  const form = useForm<SignUpFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { userName: '', companyName: '', password: '' },
    mode: 'onChange',
  });

  const onSubmit = async (formData: SignUpFormValues) => {
    const code = inviteCode ?? registrationCode;
    if (!code) {
      toast({ variant: 'destructive', title: t('auth.errors.invalidLink') });
      return;
    }
    try {
      const result = isInvite
        ? await acceptInvite({
            code,
            userName: formData.userName,
            password: formData.password,
          })
        : await signup({
            code,
            userName: formData.userName,
            password: formData.password,
            companyName: formData.companyName ?? '',
          });
      // Fresh signups detour through the connect-AI step before first landing;
      // invited members join an existing project and go straight in.
      handleAuthResult(result, isInvite ? undefined : { landingPath: '/onboarding/connect-ai' });
    } catch (error) {
      toast({ variant: 'destructive', title: getErrorMessage(error) });
    }
  };

  const isSubmitting = form.formState.isSubmitting;
  const submitLabel = buttonText ?? t('auth.signUp.submitButton');

  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4">
        {fixedEmail && (
          <FormItem>
            <FormLabel>{t('auth.signUp.emailLabel')}</FormLabel>
            <FormControl>
              <Input value={fixedEmail} type="email" readOnly disabled />
            </FormControl>
          </FormItem>
        )}
        <FormField
          control={form.control}
          name="userName"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('auth.signUp.nameLabel')}</FormLabel>
              <FormControl>
                <Input placeholder={t('auth.signUp.namePlaceholder')} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {!isInvite && (
          <FormField
            control={form.control}
            name="companyName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('auth.signUp.projectNameLabel')}</FormLabel>
                <FormControl>
                  <Input
                    placeholder={t('auth.signUp.projectNamePlaceholder')}
                    {...field}
                    value={field.value ?? ''}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        <FormField
          control={form.control}
          name="password"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t('auth.signUp.passwordLabel')}</FormLabel>
              <FormControl>
                <Input
                  placeholder={t('auth.signUp.passwordPlaceholder')}
                  type="password"
                  {...field}
                />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button className={cn('w-full', className)} type="submit" disabled={isSubmitting}>
          {isSubmitting && <SpinnerIcon className="mr-2 h-4 w-4 animate-spin" />}
          {submitLabel}
        </Button>
      </form>
    </Form>
  );
};

SignUpForm.displayName = 'SignUpForm';
