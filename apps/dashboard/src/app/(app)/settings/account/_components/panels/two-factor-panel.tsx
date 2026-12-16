'use client'

import { useState } from 'react'

import {
    Button,
    CodeBlock,
    ConfirmDialog,
    Dialog,
    DialogContent,
    Field,
    FormSheet,
    InlineAlert,
    StatusMark,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { RECOVERY_COPY } from '@/domains/identity-security/recovery-copy'
import { codesText } from '@/domains/settings/format'
import { useTwoFactor } from '@/domains/settings/hooks'
import { useSession } from '@/lib/auth'

/** The base32 secret inside an `otpauth://` address, for typing into an app by hand. */
function setupKey(uri: string): string | null {
    try {
        return new URL(uri).searchParams.get('secret')
    } catch {
        return null
    }
}

/** Authenticator apps show the code in groups ("123 456"): accept it pasted that way. */
const digitsOnly = (value: string) => value.replace(/\s/g, '')

/**
 * Two-factor authentication with an authenticator app.
 *
 * Turning it on is two steps (password, then the first code) because Better Auth only enables it
 * once a code verifies: a mis-scanned secret cannot lock the account out. The enabled flag is the
 * session's `twoFactorEnabled`; `local` carries the answer of an action just taken until the
 * session catches up.
 */
export function TwoFactorPanel({ readOnly = false }: { readOnly?: boolean }) {
    const { data: session } = useSession()
    const fromSession = Boolean(
        (session?.user as { twoFactorEnabled?: boolean } | undefined)
            ?.twoFactorEnabled
    )
    const [local, setLocal] = useState<boolean | null>(null)
    const enabled = local ?? fromSession

    const tf = useTwoFactor()
    const [setupOpen, setSetupOpen] = useState(false)
    const [offOpen, setOffOpen] = useState(false)
    const [newCodesOpen, setNewCodesOpen] = useState(false)
    const actionForm = useFormState({
        initial: { password: '' },
        validate: (values) =>
            values.password === ''
                ? { password: RECOVERY_COPY.enterPassword }
                : {},
    })
    const form = useFormState({
        initial: { password: '', code: '' },
        validate: (values) =>
            tf.totpUri === null
                ? values.password === ''
                    ? { password: 'Enter your password' }
                    : {}
                : !/^\d{6}$/.test(digitsOnly(values.code))
                  ? { code: 'Enter the 6 digits the app shows now' }
                  : {},
    })

    const closeSetup = () => {
        setSetupOpen(false)
        form.reset()
        // Leaving between the steps drops the unconfirmed secret from the screen.
        if (tf.totpUri !== null) tf.clear()
    }

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <p className="font-medium">Two-factor authentication</p>
                    <p className="text-muted-foreground">
                        A code from an authenticator app on top of your
                        password.
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <StatusMark
                        tone={enabled ? 'live' : 'idle'}
                        word={enabled ? 'On' : 'Off'}
                    />
                    {enabled ? (
                        <>
                            <Button
                                size="sm"
                                disabled={readOnly || tf.busy}
                                onClick={() => {
                                    actionForm.reset()
                                    setNewCodesOpen(true)
                                }}
                            >
                                Get new backup codes
                            </Button>
                            <Button
                                size="sm"
                                variant="danger"
                                disabled={readOnly || tf.busy}
                                onClick={() => {
                                    actionForm.reset()
                                    setOffOpen(true)
                                }}
                            >
                                Turn off two-factor
                            </Button>
                        </>
                    ) : (
                        <Button
                            size="sm"
                            variant="primary"
                            disabled={readOnly}
                            onClick={() => {
                                tf.clear()
                                setSetupOpen(true)
                            }}
                        >
                            Turn on two-factor
                        </Button>
                    )}
                </div>
            </div>

            {tf.error !== null && !setupOpen ? (
                <InlineAlert tone="danger" title="Two-factor request failed">
                    {tf.error}
                </InlineAlert>
            ) : null}

            <FormSheet
                open={setupOpen}
                onOpenChange={(next) => {
                    if (!next) closeSetup()
                }}
                title="Turn on two-factor"
                description={
                    tf.totpUri === null
                        ? 'Enter your password to start. You then add this account to an authenticator app.'
                        : 'Add this account to your authenticator app, then enter the 6-digit code it shows. Two-factor turns on only once the code is accepted.'
                }
                submitLabel={
                    tf.totpUri === null ? 'Start setup' : 'Confirm code'
                }
                pending={tf.busy}
                error={tf.error ?? undefined}
                onSubmit={form.submit(async (values) => {
                    if (tf.totpUri === null) {
                        await tf.start(values.password)
                        form.set('password', '')
                        return
                    }
                    const ok = await tf.confirm(digitsOnly(values.code))
                    if (ok) {
                        setLocal(true)
                        setSetupOpen(false)
                        form.reset()
                    }
                })}
            >
                {tf.totpUri === null ? (
                    <Field
                        label="Password"
                        hint="Confirms it is you before a second factor is added."
                        error={form.error('password')}
                        required
                    >
                        <PasswordInput
                            {...form.bind('password')}
                            autoComplete="current-password"
                        />
                    </Field>
                ) : (
                    <div className="space-y-4">
                        <div className="space-y-1.5">
                            <p className="text-sm font-medium">
                                Add it to your authenticator app
                            </p>
                            <p className="text-muted-foreground text-sm">
                                On a phone,{' '}
                                <a
                                    href={tf.totpUri}
                                    className="text-primary underline underline-offset-2"
                                >
                                    open the setup link
                                </a>
                                . Otherwise choose “enter a setup key” in the
                                app and type the key below.
                            </p>
                            {setupKey(tf.totpUri) !== null ? (
                                <CodeBlock
                                    code={setupKey(tf.totpUri) ?? ''}
                                    label="Setup key"
                                    wrap
                                />
                            ) : (
                                <CodeBlock
                                    code={tf.totpUri}
                                    label="Two-factor setup address"
                                    wrap
                                />
                            )}
                        </div>
                        <Field
                            label="Code from the app"
                            hint="The 6 digits it shows now. They change every 30 seconds."
                            error={form.error('code')}
                            required
                        >
                            <TextInput
                                {...form.bind('code')}
                                mono
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={7}
                            />
                        </Field>
                    </div>
                )}
            </FormSheet>

            <ConfirmDialog
                open={offOpen}
                onOpenChange={(next) => {
                    if (!next) actionForm.reset()
                    setOffOpen(next)
                }}
                title="Turn off two-factor authentication?"
                consequence="The authenticator app is removed and every backup code stops working. Sign-in asks for your password only until you turn it on again."
                confirmLabel="Turn off two-factor"
                pending={tf.busy}
                onConfirm={async () => {
                    const ok = await tf.turnOff(actionForm.values.password)
                    if (!ok) throw new Error('Two-factor was not turned off')
                    setLocal(false)
                    actionForm.reset()
                }}
            >
                <Field
                    label={RECOVERY_COPY.twoFactorPasswordLabel}
                    hint={RECOVERY_COPY.twoFactorPasswordHint}
                    error={actionForm.error('password')}
                    required
                >
                    <PasswordInput
                        {...actionForm.bind('password')}
                        autoComplete="current-password"
                    />
                </Field>
                <p className="text-sm">{RECOVERY_COPY.twoFactorStepUpHint}</p>
                {tf.error === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title="Two-factor request failed"
                    >
                        {tf.error}
                    </InlineAlert>
                )}
            </ConfirmDialog>

            <ConfirmDialog
                open={newCodesOpen}
                onOpenChange={(next) => {
                    if (!next) actionForm.reset()
                    setNewCodesOpen(next)
                }}
                title="Get new backup codes?"
                consequence="The codes you have now stop working. The new ones are shown once."
                confirmLabel="Get new backup codes"
                destructive={false}
                pending={tf.busy}
                onConfirm={async () => {
                    const ok = await tf.newBackupCodes(
                        actionForm.values.password
                    )
                    if (!ok) throw new Error('No new codes were issued')
                    actionForm.reset()
                }}
            >
                <Field
                    label={RECOVERY_COPY.twoFactorPasswordLabel}
                    hint={RECOVERY_COPY.twoFactorPasswordHint}
                    error={actionForm.error('password')}
                    required
                >
                    <PasswordInput
                        {...actionForm.bind('password')}
                        autoComplete="current-password"
                    />
                </Field>
                <p className="text-sm">{RECOVERY_COPY.twoFactorStepUpHint}</p>
                {tf.error === null ? null : (
                    <InlineAlert
                        tone="danger"
                        title="Two-factor request failed"
                    >
                        {tf.error}
                    </InlineAlert>
                )}
            </ConfirmDialog>

            <Dialog
                open={tf.backupCodes.length > 0 && !setupOpen && !newCodesOpen}
                onOpenChange={(next) => {
                    if (!next) tf.clear()
                }}
            >
                <DialogContent
                    title="Save your backup codes"
                    description="Each code works once if you lose your authenticator app. They are shown only now."
                    footer={
                        <Button variant="primary" onClick={tf.clear}>
                            I saved the codes
                        </Button>
                    }
                >
                    <CodeBlock
                        code={codesText(tf.backupCodes)}
                        label="Backup codes"
                    />
                </DialogContent>
            </Dialog>
        </div>
    )
}
