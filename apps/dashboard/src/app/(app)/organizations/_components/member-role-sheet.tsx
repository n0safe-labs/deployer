'use client'

import type { OrganizationMember } from '@deployer/bff-contracts/modules/organizations'
import {
    errorMessage,
    Field,
    FormSheet,
    Select,
    useFormState,
} from '@deployer/ui/dashboard'

import {
    ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS,
    isAssignableOrganizationRole,
} from '@/domains/organizations/format'
import { useSetMemberRole } from '@/domains/organizations/hooks'

/**
 * Change one member's role.
 *
 * The owner is deliberately not offered: `owner` is not an assignable role, and ownership moves
 * only through the explicit transfer action on this screen.
 */
export function MemberRoleSheet({
    organizationId,
    member,
    onClose,
}: {
    organizationId: string
    member: OrganizationMember
    onClose: () => void
}) {
    const form = useFormState({
        initial: { role: '' },
        validate: (values) =>
            isAssignableOrganizationRole(values.role)
                ? {}
                : { role: 'Choose the new role' },
    })
    const change = useSetMemberRole(onClose)

    const options = ASSIGNABLE_ORGANIZATION_ROLE_OPTIONS.filter(
        (option) => option.value !== member.role
    )

    return (
        <FormSheet
            open
            onOpenChange={(next) => {
                if (!next) onClose()
            }}
            title={`Change the role of ${member.name}`}
            description="The new role applies the next time they use this organization."
            submitLabel="Change role"
            pending={change.pending}
            onSubmit={form.submit((values) => {
                const role = values.role
                if (!isAssignableOrganizationRole(role)) return
                change.mutate({
                    params: { organizationId, userId: member.userId },
                    body: { role },
                })
            })}
            error={change.error ? errorMessage(change.error) : undefined}
        >
            <Field
                label="New role"
                required
                hint={`Currently ${member.roleLabel}. Only assignable roles are offered.`}
                error={form.error('role')}
            >
                <Select
                    value={form.values.role}
                    onValueChange={(role) => {
                        form.set('role', role)
                    }}
                    placeholder="Choose a role"
                    disabled={options.length === 0}
                    options={options.map((option) => ({
                        value: option.value,
                        label: option.label,
                        description: option.description,
                    }))}
                />
            </Field>
            {options.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                    No assignable role is left for this member.
                </p>
            ) : null}
        </FormSheet>
    )
}
