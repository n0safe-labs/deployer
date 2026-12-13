'use client'

import {
    Checkbox,
    Field,
    FormSheet,
    errorMessage,
    useFormState,
} from '@deployer/ui/dashboard'

import { PasswordInput } from '@/components/forms/password-input'
import { useChangePassword } from '@/domains/settings/hooks'
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password'

/**
 * Change the password. Other devices are signed out unless the box is cleared: a password
 * change is what a person does after a suspected leak, so the safe answer is the default.
 */
export function PasswordSheet({
    open,
    onOpenChange,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
}) {
    const change = useChangePassword()
    const form = useFormState({
        initial: {
            current: '',
            next: '',
            confirm: '',
            signOutOthers: true,
        },
        validate: (values) => ({
            ...(values.current === ''
                ? { current: 'Enter your current password' }
                : {}),
            ...(values.next.length < PASSWORD_MIN
                ? {
                      next: `Use at least ${String(PASSWORD_MIN)} characters`,
                  }
                : values.next === values.current
                  ? { next: 'Choose a password different from the current one' }
                  : {}),
            ...(values.confirm !== values.next
                ? { confirm: 'Type the same new password again' }
                : {}),
        }),
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) form.reset()
                onOpenChange(next)
            }}
            title="Change password"
            description="You use the new password the next time you sign in."
            submitLabel="Change password"
            pending={change.pending}
            onSubmit={form.submit((values) => {
                change.mutate(
                    {
                        currentPassword: values.current,
                        newPassword: values.next,
                        revokeOtherSessions: values.signOutOthers,
                    },
                    {
                        onSuccess: () => {
                            form.reset()
                            onOpenChange(false)
                        },
                    }
                )
            })}
            error={change.error ? errorMessage(change.error) : undefined}
        >
            <div className="space-y-4">
                <Field
                    label="Current password"
                    error={form.error('current')}
                    required
                >
                    <PasswordInput
                        {...form.bind('current')}
                        autoComplete="current-password"
                    />
                </Field>
                <Field
                    label="New password"
                    hint={`${String(PASSWORD_MIN)} to ${String(PASSWORD_MAX)} characters. A few unrelated words make a strong one.`}
                    error={form.error('next')}
                    required
                >
                    <PasswordInput
                        {...form.bind('next')}
                        autoComplete="new-password"
                        strength
                    />
                </Field>
                <Field
                    label="Confirm new password"
                    error={form.error('confirm')}
                    required
                >
                    <PasswordInput
                        {...form.bind('confirm')}
                        autoComplete="new-password"
                    />
                </Field>
                <Checkbox
                    checked={form.values.signOutOthers}
                    onCheckedChange={(checked) => {
                        form.set('signOutOthers', checked)
                    }}
                    label="Also sign out other devices"
                    description="On by default. You stay signed in here."
                />
            </div>
        </FormSheet>
    )
}
