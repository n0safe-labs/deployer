'use client'

import { useState } from 'react'

import {
    errorMessage,
    Field,
    FormSheet,
    InlineAlert,
    rules,
    Select,
    TextInput,
    useFormState,
} from '@deployer/ui/dashboard'

import { useInvitations, useInvite } from '@/domains/access/hooks'

import { SecretDialog } from './secret-dialog'

/**
 * Invite one person. If the deployment has SMTP, the invitation is mailed; the answer always carries a link that is
 * shown once, so a missing or failing transport falls back to copy-link instead of failing the request. The ledger never
 * carries the token.
 */
export function InviteSheet({
    open,
    onClose,
}: {
    open: boolean
    onClose: () => void
}) {
    const invitations = useInvitations()
    const [issued, setIssued] = useState<{
        url: string
        email: string
        emailDelivered: boolean
        emailReason: string | null
    } | null>(null)
    const options = invitations.data?.grantableRoles ?? []
    // The plain `user` role when it is on offer, otherwise the least powerful role.
    const defaultRole =
        options.find((entry) => entry.name === 'user')?.name ??
        [...options].sort((a, b) => a.rank - b.rank)[0]?.name ??
        ''
    const form = useFormState({
        initial: { email: '', role: '' },
        rules: {
            email: [
                rules.required(
                    'Enter the email address of the person to invite'
                ),
                rules.email(
                    'Enter a valid email address, like name@example.com'
                ),
            ],
        },
        validate: (values) =>
            (values.role || defaultRole) === ''
                ? { role: 'Choose a role' }
                : {},
    })

    const chosen = form.values.role || defaultRole
    const ttlHours = invitations.data?.ttlHours

    const mutation = useInvite((result) => {
        setIssued({
            email: result.invitation.email,
            url: `${window.location.origin}/invite/${encodeURIComponent(result.token)}`,
            emailDelivered: result.emailDelivered,
            emailReason: result.emailReason,
        })
        form.reset()
        onClose()
    })

    const deliveryWords =
        issued === null
            ? ''
            : issued.emailDelivered
              ? `The email was accepted by the mail server for ${issued.email}. You can also send this link yourself.`
              : issued.emailReason === null
                ? 'The email was not delivered, and no reason was recorded. Send this link yourself.'
                : `The email was not delivered (${issued.emailReason}). Send this link yourself.`

    return (
        <>
            <FormSheet
                open={open}
                onOpenChange={(next) => {
                    if (!next) {
                        form.reset()
                        onClose()
                    }
                }}
                title="Invite a person"
                description={`Creates a link that works once and expires in ${String(ttlHours ?? 72)} hours. If email is configured the person receives it; otherwise send them the link shown after you create the invitation.`}
                submitLabel="Create invitation"
                onSubmit={form.submit((values) => {
                    mutation.mutate({
                        email: values.email.trim(),
                        role: values.role || defaultRole,
                    })
                })}
                pending={mutation.pending}
                submitDisabled={options.length === 0}
                error={
                    mutation.error ? errorMessage(mutation.error) : undefined
                }
            >
                <div className="space-y-4">
                    <Field
                        label="Email address"
                        required
                        hint="The invitation only works for this address."
                        error={form.error('email')}
                    >
                        <TextInput
                            {...form.bind('email')}
                            type="email"
                            inputMode="email"
                            autoComplete="off"
                            autoCapitalize="none"
                            spellCheck={false}
                        />
                    </Field>
                    <Field
                        label="Role"
                        required
                        hint="What they can do once they sign in. Only roles below your own are offered."
                        error={form.error('role')}
                    >
                        <Select
                            value={chosen}
                            onValueChange={(role) => {
                                form.set('role', role)
                            }}
                            placeholder="Choose a role"
                            disabled={options.length === 0}
                            options={options.map((entry) => ({
                                value: entry.name,
                                label: entry.label,
                                description: `Rank ${String(entry.rank)}`,
                            }))}
                        />
                    </Field>
                    {invitations.data?.notChecked.includes('roles') ? (
                        <InlineAlert tone="warn" title="Roles not checked">
                            Couldn’t read the role list, so no role can be
                            offered. Choosing a role needs permission to read
                            roles.
                        </InlineAlert>
                    ) : options.length === 0 && invitations.data ? (
                        <p className="text-muted-foreground text-sm">
                            No role ranks below yours, so you cannot invite
                            anyone from this account.
                        </p>
                    ) : null}
                </div>
            </FormSheet>
            <SecretDialog
                open={issued !== null}
                onClose={() => {
                    setIssued(null)
                }}
                title="Invitation created"
                description={`${deliveryWords} The link works once.`}
                label="Invitation link"
                value={issued?.url ?? ''}
            />
        </>
    )
}
