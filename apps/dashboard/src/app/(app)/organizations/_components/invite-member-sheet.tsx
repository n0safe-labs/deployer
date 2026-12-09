'use client'

import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    TextInput,
    rules,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS,
    isAssignableOrganizationRole,
} from '@/domains/organizations/format'
import { useInviteMember } from '@/domains/organizations/hooks'

/**
 * Invite one person to the active organization.
 *
 * The contract answers the invitation row, not the token: delivery (mail) and the accept link
 * belong to identity, and the screen must not reconstruct a credential it was not given.
 */
export function InviteMemberSheet({
    organizationId,
    open,
    onClose,
}: {
    organizationId: string
    open: boolean
    onClose: () => void
}) {
    const form = useFormState({
        initial: { email: '', role: 'member' },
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
            isAssignableOrganizationRole(values.role)
                ? {}
                : { role: 'Choose a role' },
    })
    const invite = useInviteMember(() => {
        form.reset()
        onClose()
    })

    return (
        <FormSheet
            open={open}
            onOpenChange={(next) => {
                if (!next) {
                    form.reset()
                    onClose()
                }
            }}
            title="Invite a member"
            description="They join as the chosen role after accepting the invitation sent to this address."
            submitLabel="Send invitation"
            pending={invite.pending}
            onSubmit={form.submit((values) => {
                const role = values.role
                if (!isAssignableOrganizationRole(role)) return
                invite.mutate({
                    params: { organizationId },
                    body: {
                        email: values.email.trim(),
                        role,
                    },
                })
            })}
            error={invite.error ? errorMessage(invite.error) : undefined}
        >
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
                hint="What they can do once they join. Ownership is not offered: it only moves through transfer."
                error={form.error('role')}
            >
                <Select
                    value={form.values.role}
                    onValueChange={(role) => {
                        form.set('role', role)
                    }}
                    options={ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS.map(
                        (option) => ({
                            value: option.value,
                            label: option.label,
                            description: option.description,
                        })
                    )}
                />
            </Field>
        </FormSheet>
    )
}
