'use client'

import { useState, type SyntheticEvent } from 'react'

import { Button, Field, InlineAlert, TextInput } from '@deployer/ui/dashboard'

import { credentialErrorMessage } from '@/domains/identity-security/credential-errors'
import { RECOVERY_COPY } from '@/domains/identity-security/recovery-copy'
import {
    forgotViewState,
    type ForgotViewState,
} from '@/domains/identity-security/recovery-model'
import { orpcClient } from '@/lib/orpc'
import type { Route } from 'next'

export function ForgotPasswordForm() {
    const [email, setEmail] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<ForgotViewState | null>(null)

    async function onSubmit(event: SyntheticEvent<HTMLFormElement>) {
        event.preventDefault()
        const value = email.trim()
        if (value === '') {
            setError(RECOVERY_COPY.emailLabel)
            return
        }
        setBusy(true)
        setError(null)
        setOutcome(null)
        try {
            const result = await orpcClient.auth.forgotPassword({
                email: value,
            })
            setOutcome(forgotViewState(result))
        } catch (caught) {
            setError(credentialErrorMessage(caught))
        } finally {
            setBusy(false)
        }
    }

    const signInHref = '/signin' as Route

    return (
        <div className="space-y-5">
            {outcome === null ? null : (
                <InlineAlert
                    tone={outcome.kind === 'unavailable' ? 'warn' : 'info'}
                    title={outcome.title}
                >
                    <p>{outcome.body}</p>
                    {outcome.reason === null ? null : (
                        <p className="font-mono text-xs">{outcome.reason}</p>
                    )}
                    {outcome.manualPath === null ? null : (
                        <p className="font-medium">
                            {RECOVERY_COPY.forgotManualPrefix}{' '}
                            {outcome.manualPath}
                        </p>
                    )}
                </InlineAlert>
            )}
            {error === null ? null : (
                <InlineAlert tone="danger" title={error} />
            )}
            <form
                method="post"
                onSubmit={(event) => void onSubmit(event)}
                className="space-y-5"
            >
                <Field label={RECOVERY_COPY.emailLabel} required>
                    <TextInput
                        name="email"
                        type="email"
                        autoComplete="email"
                        placeholder={RECOVERY_COPY.emailPlaceholder}
                        value={email}
                        onChange={(event) => {
                            setEmail(event.target.value)
                        }}
                        required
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
                        ? RECOVERY_COPY.forgotSending
                        : RECOVERY_COPY.forgotSubmit}
                </Button>
            </form>
            <a
                href={signInHref}
                className="text-primary block text-center text-sm font-medium hover:underline"
            >
                {RECOVERY_COPY.backToSignIn}
            </a>
        </div>
    )
}
