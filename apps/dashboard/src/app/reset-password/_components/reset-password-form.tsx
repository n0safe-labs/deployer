'use client'

import type { Route } from 'next'
import { useState } from 'react'

import {
    Button,
    Field,
    InlineAlert,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { RECOVERY_COPY } from '@/domains/identity-security/recovery-copy'
import {
    resetFailureCode,
    resetFailureCopy,
} from '@/domains/identity-security/recovery-model'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'
import { orpcClient } from '@/lib/orpc'

export function ResetPasswordForm({ token }: { token: string | null }) {
    const [busy, setBusy] = useState(false)
    const [done, setDone] = useState(false)
    const [failureCode, setFailureCode] = useState<
        | 'missing-token'
        | 'invalid-token'
        | 'rate-limited'
        | 'password-policy'
        | 'unknown'
        | null
    >(token === null ? 'missing-token' : null)
    const form = useFormState({
        initial: { password: '', confirm: '' },
        rules: {
            password: [
                rules.minLength(PASSWORD_MIN, RECOVERY_COPY.passwordTooShort),
            ],
        },
        validate: (values) =>
            values.confirm !== values.password
                ? { confirm: RECOVERY_COPY.passwordMismatch }
                : {},
    })

    async function submit(values: {
        password: string
        confirm: string
    }): Promise<void> {
        if (token === null) return
        setBusy(true)
        setFailureCode(null)
        try {
            await orpcClient.auth.resetPassword({
                token,
                newPassword: values.password,
            })
            setDone(true)
            form.reset()
        } catch (caught) {
            const code = resetFailureCode(
                caught as {
                    status?: number | null
                    code?: string | null
                    message?: string | null
                },
                token !== null
            )
            setFailureCode(code)
        } finally {
            setBusy(false)
        }
    }

    const signInHref = '/signin' as Route
    const failure = failureCode === null ? null : resetFailureCopy(failureCode)

    return (
        <div className="space-y-5">
            {done ? (
                <InlineAlert
                    tone="info"
                    title={RECOVERY_COPY.resetSuccessTitle}
                >
                    <p>{RECOVERY_COPY.resetSuccessBody}</p>
                </InlineAlert>
            ) : null}
            {failure === null ? null : (
                <InlineAlert tone="danger" title={failure.title}>
                    <p>{failure.body}</p>
                </InlineAlert>
            )}
            {done ? null : token === null ? null : (
                <form
                    noValidate
                    method="post"
                    onSubmit={form.submit((values) => submit(values))}
                    className="space-y-5"
                >
                    <Field
                        label={RECOVERY_COPY.newPasswordLabel}
                        error={form.error('password')}
                        required
                    >
                        <PasswordInput
                            {...form.bind('password')}
                            autoComplete="new-password"
                            maxLength={PASSWORD_MAX}
                            strength
                        />
                    </Field>
                    <Field
                        label={RECOVERY_COPY.confirmPasswordLabel}
                        error={form.error('confirm')}
                        required
                    >
                        <PasswordInput
                            {...form.bind('confirm')}
                            autoComplete="new-password"
                        />
                    </Field>
                    <Button
                        type="submit"
                        variant="primary"
                        size="lg"
                        className="w-full"
                        loading={busy}
                    >
                        {busy
                            ? RECOVERY_COPY.resetSaving
                            : RECOVERY_COPY.resetSubmit}
                    </Button>
                </form>
            )}
            <a
                href={signInHref}
                className="text-primary block text-center text-sm font-medium hover:underline"
            >
                {RECOVERY_COPY.backToSignIn}
            </a>
        </div>
    )
}
