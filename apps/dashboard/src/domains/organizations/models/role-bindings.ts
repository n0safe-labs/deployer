import type {
    OrganizationRoleBinding,
    OrganizationRoleBindingRole,
    OrganizationRoleBindingScopeType,
    OrganizationRoleBindingSubjectType,
} from '@deployer/bff-contracts/modules/organizations'

/**
 * Pure wording and validation for the organization role-binding screen.
 *
 * Kept out of the component so the contract-mirroring scope rule and the option
 * labels have a spec without rendering React.
 */

export interface RoleBindingOption<Value extends string> {
    readonly value: Value
    readonly label: string
    readonly description: string
}

export const ROLE_BINDING_SUBJECT_TYPE_OPTIONS: readonly RoleBindingOption<OrganizationRoleBindingSubjectType>[] =
    [
        {
            value: 'user',
            label: 'User',
            description: 'A person account by id.',
        },
        {
            value: 'group',
            label: 'Group',
            description: 'A SCIM group; its members inherit the binding.',
        },
        {
            value: 'service',
            label: 'Service',
            description: 'A service subject matched directly by id.',
        },
    ]

export const ROLE_BINDING_SCOPE_TYPE_OPTIONS: readonly RoleBindingOption<OrganizationRoleBindingScopeType>[] =
    [
        {
            value: 'organization',
            label: 'Organization',
            description:
                'Applies to the whole organization and its descendants.',
        },
        {
            value: 'project',
            label: 'Project',
            description:
                'Applies to one project and its environments and services.',
        },
        {
            value: 'environment',
            label: 'Environment',
            description: 'Applies to exactly one environment.',
        },
        {
            value: 'service',
            label: 'Service',
            description: 'Applies to exactly one service.',
        },
    ]

export const ROLE_BINDING_ROLE_OPTIONS: readonly RoleBindingOption<OrganizationRoleBindingRole>[] =
    [
        {
            value: 'owner',
            label: 'Owner',
            description:
                'Owns the organization. Can transfer ownership and delete it.',
        },
        {
            value: 'admin',
            label: 'Admin',
            description:
                'Runs the organization day to day. Cannot transfer ownership or delete it.',
        },
        {
            value: 'member',
            label: 'Member',
            description: 'Works in the organization’s projects.',
        },
        {
            value: 'viewer',
            label: 'Viewer',
            description: 'Read-only access.',
        },
    ]

export function isRoleBindingSubjectType(
    value: string
): value is OrganizationRoleBindingSubjectType {
    return value === 'user' || value === 'group' || value === 'service'
}

export function isRoleBindingScopeType(
    value: string
): value is OrganizationRoleBindingScopeType {
    return (
        value === 'organization' ||
        value === 'project' ||
        value === 'environment' ||
        value === 'service'
    )
}

export function isRoleBindingRole(
    value: string
): value is OrganizationRoleBindingRole {
    return (
        value === 'owner' ||
        value === 'admin' ||
        value === 'member' ||
        value === 'viewer'
    )
}

export function roleBindingSubjectTypeLabel(
    subjectType: OrganizationRoleBindingSubjectType
): string {
    return (
        ROLE_BINDING_SUBJECT_TYPE_OPTIONS.find(
            (option) => option.value === subjectType
        )?.label ?? 'Subject'
    )
}

export function roleBindingScopeTypeLabel(
    scopeType: OrganizationRoleBindingScopeType
): string {
    return (
        ROLE_BINDING_SCOPE_TYPE_OPTIONS.find(
            (option) => option.value === scopeType
        )?.label ?? 'Scope'
    )
}

/** The same coherence rule as the identity contract and the SQL check. */
export function isValidRoleBindingScope(
    scopeType: OrganizationRoleBindingScopeType,
    scopeId: string
): boolean {
    if (scopeType === 'organization') return scopeId.trim() === ''
    return scopeId.trim() !== ''
}

export function roleBindingScopeSummary(
    binding: Pick<OrganizationRoleBinding, 'scopeType' | 'scopeId'>
): string {
    const label = roleBindingScopeTypeLabel(binding.scopeType)
    if (binding.scopeType === 'organization') return label
    return binding.scopeId === null ? label : `${label} ${binding.scopeId}`
}

export function roleBindingSubjectSummary(
    binding: Pick<OrganizationRoleBinding, 'subjectType' | 'subjectId'>
): string {
    return `${roleBindingSubjectTypeLabel(binding.subjectType)} ${binding.subjectId}`
}

export function roleBindingRolesFor(actorCanGrantOwner: boolean) {
    return actorCanGrantOwner
        ? ROLE_BINDING_ROLE_OPTIONS
        : ROLE_BINDING_ROLE_OPTIONS.filter((option) => option.value !== 'owner')
}
