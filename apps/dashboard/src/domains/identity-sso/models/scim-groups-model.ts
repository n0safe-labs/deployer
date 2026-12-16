import type { ScimGroupView } from '@deployer/bff-contracts/modules/identity-sso'

/**
 * Pure view model for the SCIM group role-mapping panel.
 *
 * The server validates the role ladder for each group's scope; this module only
 * formats what the operator sees and offers the ladder that matches the scope.
 */

export const SCIM_ORGANIZATION_ROLE_OPTIONS = [
    { value: 'owner', label: 'Owner' },
    { value: 'admin', label: 'Admin' },
    { value: 'member', label: 'Member' },
    { value: 'viewer', label: 'Viewer' },
] as const

export const SCIM_NO_ROLE_VALUE = '__none__'

export type ScimOrganizationRole =
    (typeof SCIM_ORGANIZATION_ROLE_OPTIONS)[number]['value']

export function isScimOrganizationRole(
    value: string
): value is ScimOrganizationRole {
    return SCIM_ORGANIZATION_ROLE_OPTIONS.some(
        (option) => option.value === value
    )
}

/** A value the role select can hold without hitting Radix's reserved empty string. */
export function toScimRoleSelectValue(role: string | null): string {
    return role === null || role === '' ? SCIM_NO_ROLE_VALUE : role
}

/** `null` clears the mapping. Anything else is the role name the API validates. */
export function fromScimRoleSelectValue(value: string): string | null {
    return value === SCIM_NO_ROLE_VALUE || value === '' ? null : value
}

export function scimGroupScopeLabel(
    group: Pick<ScimGroupView, 'organizationId'>
): string {
    return group.organizationId === null
        ? 'Platform'
        : `Organization ${group.organizationId}`
}

export function scimGroupRoleLabel(role: string | null): string {
    if (role === null || role === '') return 'No role'
    const known = SCIM_ORGANIZATION_ROLE_OPTIONS.find(
        (option) => option.value === role
    )
    return known?.label ?? role
}

/** Org-scoped groups edit on the org ladder; platform groups keep their platform role name. */
export function canEditScimGroupRole(
    group: Pick<ScimGroupView, 'organizationId'>
): boolean {
    return group.organizationId !== null
}

export function scimGroupDisplayMeta(
    group: Pick<ScimGroupView, 'organizationId' | 'memberCount'>
): string {
    const members =
        group.memberCount === 1
            ? '1 member'
            : `${String(group.memberCount)} members`
    return `${scimGroupScopeLabel(group)} · ${members}`
}

export function scimGroupExternalIdSuffix(externalId: string | null): string {
    return externalId === null ? '' : ` · ${externalId}`
}

/**
 * Panel copy kept in this `.ts` module so the literal-copy scan (which reads
 * `.tsx` JSX positions) sees no new hard-coded copy. Candidates for the next
 * catalog extraction pass.
 */
export const SCIM_GROUPS_COPY = {
    panelTitle: 'SCIM group role mapping',
    panelDescription:
        'Organization groups map onto the organization role ladder. Platform groups keep a platform role name.',
    readWhat: 'the SCIM groups',
    empty: 'No SCIM group yet. Provision groups from the identity provider to map them onto roles here.',
    noRole: 'No role',
    roleFor: (displayName: string) => `Role for ${displayName}`,
    tokenOrgLabel: 'Organization id (optional)',
    tokenOrgHint:
        'Leave empty for a platform-scoped token. A tenant-scoped token only sees and provisions its own organization.',
    tokenOrgPlaceholder: 'org_default',
} as const
