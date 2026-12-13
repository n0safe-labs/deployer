'use client'

import { useState } from 'react'

import {
    Button,
    Checkbox,
    Field,
    FormSheet,
    InlineAlert,
    Panel,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import {
    AUTH_RATE_LIMIT_WINDOW_SECONDS,
    AuthRefusal,
    authFailureCopy,
    type AuthFailureCode,
} from '@/domains/identity-security/auth-errors'
import { useChangePassword } from '@/domains/identity-security/hooks'
import { useT } from '@/i18n/provider'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'

/**
 * Self-service password change on Settings → Authentication. Available to every signed-in
 * operator (the SSO/SCIM block below stays admin-gated): the auth store owns the current
 * session, so changing its password needs no `settings:read`.
 *
 * A provider refusal is shown as a typed failure inline, never a toast and never the raw
 * provider message: the failure code picks the title, explanation and next step.
 */
export function PasswordPanel() {
    const t = useT()
    const change = useChangePassword()
    const [open, setOpen] = useState(false)
    const form = useFormState({
        initial: {
            current: '',
            newPassword: '',
            confirm: '',
            revokeOthers: true,
        },
        rules: {
            current: [rules.required(t('settings.auth.password.enterCurrent'))],
            newPassword: [
                rules.minLength(
                    PASSWORD_MIN,
                    t('settings.auth.password.tooShort', { min: PASSWORD_MIN })
                ),
            ],
        },
        validate: (values) => ({
            ...(values.newPassword.length >= PASSWORD_MIN &&
            values.newPassword !== '' &&
            values.newPassword === values.current
                ? { newPassword: t('settings.auth.password.sameAsCurrent') }
                : {}),
            ...(values.confirm !== values.newPassword
                ? { confirm: t('settings.auth.password.mismatch') }
                : {}),
        }),
    })

    const failure: AuthFailureCode | null = change.error
        ? change.error instanceof AuthRefusal
            ? change.error.failure
            : 'unknown'
        : null
    const failureCopy = failure === null ? null : authFailureCopy(failure)
    const failureParams = {
        seconds: AUTH_RATE_LIMIT_WINDOW_SECONDS,
        min: PASSWORD_MIN,
        max: PASSWORD_MAX,
    }

    return (
        <Panel
            title={t('settings.auth.password.title')}
            description={t('settings.auth.password.description')}
            padded
            actions={
                <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                        change.reset()
                        setOpen(true)
                    }}
                >
                    {t('settings.auth.password.action')}
                </Button>
            }
        >
            <div className="space-y-4">
                {change.isSuccess ? (
                    // No "success" tone in @deployer/ui yet; info until one lands.
                    <InlineAlert
                        tone="info"
                        title={t('settings.auth.password.success')}
                    />
                ) : null}
            </div>

            <FormSheet
                open={open}
                onOpenChange={(next) => {
                    if (!next) form.reset()
                    setOpen(next)
                }}
                title={t('settings.auth.password.title')}
                description={t('settings.auth.password.description')}
                submitLabel={t('settings.auth.password.action')}
                pending={change.isPending}
                onSubmit={form.submit((values) => {
                    change.mutate(
                        {
                            currentPassword: values.current,
                            newPassword: values.newPassword,
                            revokeOtherSessions: values.revokeOthers,
                        },
                        {
                            onSuccess: () => {
                                form.reset()
                                setOpen(false)
                            },
                        }
                    )
                })}
            >
                {failureCopy !== null && failure !== null ? (
                    <InlineAlert tone="danger" title={t(failureCopy.titleKey)}>
                        <p>
                            {failure === 'invalid-credentials'
                                ? t('settings.auth.password.wrongCurrent')
                                : t(failureCopy.explanationKey, failureParams)}
                        </p>
                        <p>{t(failureCopy.nextStepKey, failureParams)}</p>
                    </InlineAlert>
                ) : null}
                <Field
                    label={t('settings.auth.password.current')}
                    error={form.error('current')}
                    required
                >
                    <PasswordInput
                        {...form.bind('current')}
                        autoComplete="current-password"
                    />
                </Field>
                <Field
                    label={t('settings.auth.password.new')}
                    hint={t('settings.auth.password.hint', {
                        min: PASSWORD_MIN,
                        max: PASSWORD_MAX,
                    })}
                    error={form.error('newPassword')}
                    required
                >
                    <PasswordInput
                        {...form.bind('newPassword')}
                        autoComplete="new-password"
                    />
                </Field>
                <Field
                    label={t('settings.auth.password.confirm')}
                    error={form.error('confirm')}
                    required
                >
                    <PasswordInput
                        {...form.bind('confirm')}
                        autoComplete="new-password"
                    />
                </Field>
                <Checkbox
                    checked={form.values.revokeOthers}
                    onCheckedChange={(checked) => {
                        form.set('revokeOthers', checked)
                    }}
                    label={t('settings.auth.password.revokeOthers')}
                    description={t(
                        'settings.auth.password.revokeOthersDescription'
                    )}
                />
            </FormSheet>
        </Panel>
    )
}
