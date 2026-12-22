import type {
    MfaPolicyView,
    OrganizationMfaPolicyView,
} from '@deployer/bff-contracts/modules/identity-sso'

/**
 * Pure model and copy for the organization MFA policy panel (`AUTH-064`).
 *
 * The server merges the platform floor with the organization override and rejects
 * weakening writes; this module formats the honest effective answer and warns the
 * operator before they try. Copy lives in `.ts` so the TSX literal scan stays clean.
 */

export type MfaPolicyFactorValue = MfaPolicyView['factor']

export interface OrganizationMfaPolicyForm {
    readonly enabled: boolean
    readonly factor: MfaPolicyFactorValue
    readonly roles: string
    readonly projects: string
}

export interface OrganizationMfaPolicyUpdateBody {
    readonly enabled: boolean
    readonly factor: MfaPolicyFactorValue
    readonly roles: string[]
    readonly projects: string[]
}

export const ORGANIZATION_MFA_POLICY_COPY = {
    panelTitle: 'Organization sign-in factor policy',
    panelDescription:
        'Require multi-factor sign-in or a passkey for this organization. The platform policy is a floor: an organization policy can make it stricter, never weaker.',
    noActiveOrganization:
        'Select an active organization to view or edit its sign-in factor policy.',
    loadingOrganizations: 'Loading the active organization…',
    readWhat: 'the organization sign-in factor policy',
    readRefused: 'The identity service refused the organization policy read.',
    writeRefused: 'The identity service refused the organization policy write.',
    saveRefused: 'Could not save the organization policy',
    clearRefused: 'Could not clear the organization policy',
    overrideOn: 'Overridden',
    overrideOff: 'Inherited from platform',
    requireSecondFactor: 'Require a second factor for this organization',
    factorLabel: 'Factor',
    factorHint:
        'A passkey satisfies every option; a TOTP code never satisfies “passkey only”.',
    rolesLabel: 'Roles',
    rolesHint:
        'Comma separated platform roles. Empty means every role (stricter than a subset).',
    projectsLabel: 'Projects',
    projectsHint:
        'Comma separated project ids. Empty means every project (stricter than a subset).',
    rolesPlaceholder: 'superAdmin, admin',
    projectsPlaceholder: 'a1b2c3d4-…',
    factorEither: 'TOTP or passkey',
    factorTotp: 'TOTP (passkey also counts)',
    factorPasskey: 'Passkey only (phishing-resistant)',
    save: 'Save organization policy',
    clear: 'Clear organization override',
    reset: 'Reset',
    effectiveLabel: 'Effective policy',
    effectiveDisabled:
        'No second factor required: both the platform and organization policies are off.',
    effectiveEnabled: (
        factor: string,
        roles: string,
        projects: string
    ): string =>
        `Second factor required: ${factor}. Roles: ${roles}. Projects: ${projects}.`,
    allRoles: 'all roles',
    allProjects: 'all projects',
    updated: (when: string): string =>
        `Applies from the next catalogue refresh. Organization policy updated ${when}.`,
    never: 'never',
    platformFloorTitle: 'Platform floor applies',
    platformFloorInherited:
        'The platform enables a sign-in factor policy; this organization inherits it until an override is added. The platform floor cannot be weakened.',
    platformFloorDisabled:
        'disabling the organization override does not bypass the platform floor',
    platformFloorFactor: (platform: string, organization: string): string =>
        `organization factor “${organization}” is weaker than the platform floor “${platform}”`,
    platformFloorRoles:
        'organization roles do not cover every role required by the platform floor',
    platformFloorProjects:
        'organization projects do not cover every project required by the platform floor',
    platformFloorWarning: (reason: string): string =>
        `The platform floor cannot be weakened: ${reason}.`,
    platformFloorSummary:
        'The platform floor applies to every organization and cannot be disabled or narrowed here.',
    statusEnforced: 'Enforced',
    statusOff: 'Off',
    effectiveStatusLabel: 'Effective',
    overrideStatusLabel: 'Override',
} as const

export function mfaPolicyFactorLabel(factor: MfaPolicyFactorValue): string {
    switch (factor) {
        case 'passkey':
            return ORGANIZATION_MFA_POLICY_COPY.factorPasskey
        case 'totp':
            return ORGANIZATION_MFA_POLICY_COPY.factorTotp
        case 'either':
            return ORGANIZATION_MFA_POLICY_COPY.factorEither
    }
}

export const ORGANIZATION_MFA_POLICY_FACTOR_OPTIONS: {
    value: MfaPolicyFactorValue
    label: string
}[] = [
    { value: 'either', label: ORGANIZATION_MFA_POLICY_COPY.factorEither },
    { value: 'totp', label: ORGANIZATION_MFA_POLICY_COPY.factorTotp },
    { value: 'passkey', label: ORGANIZATION_MFA_POLICY_COPY.factorPasskey },
]

const FACTOR_RANK: Readonly<Record<MfaPolicyFactorValue, number>> = {
    either: 0,
    totp: 1,
    passkey: 2,
}

export function strictestMfaPolicyFactor(
    a: MfaPolicyFactorValue,
    b: MfaPolicyFactorValue
): MfaPolicyFactorValue {
    return FACTOR_RANK[a] >= FACTOR_RANK[b] ? a : b
}

export function defaultOrganizationMfaPolicyForm(): OrganizationMfaPolicyForm {
    return { enabled: false, factor: 'either', roles: '', projects: '' }
}

export function organizationMfaPolicyFormFromView(
    view: OrganizationMfaPolicyView | null | undefined
): OrganizationMfaPolicyForm {
    const organization = view?.organization ?? null
    if (organization === null) return defaultOrganizationMfaPolicyForm()
    return {
        enabled: organization.enabled,
        factor: organization.factor,
        roles: organization.roles.join(', '),
        projects: organization.projects.join(', '),
    }
}

export function splitMfaPolicyList(value: string): string[] {
    return value
        .split(/[\s,]+/)
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')
}

export function organizationMfaPolicyUpdateFromForm(
    form: OrganizationMfaPolicyForm
): OrganizationMfaPolicyUpdateBody {
    return {
        enabled: form.enabled,
        factor: form.factor,
        roles: splitMfaPolicyList(form.roles),
        projects: splitMfaPolicyList(form.projects),
    }
}

function weakensNamedScope(
    floor: readonly string[],
    ceiling: readonly string[]
): boolean {
    if (ceiling.length === 0) return false
    if (floor.length === 0) return true
    return floor.some((item) => !ceiling.includes(item))
}

/** Local mirror of the server floor rule, used only for the displayed warning. */
export function mfaPolicyWeakensFloor(
    platform: MfaPolicyView | null | undefined,
    organization: MfaPolicyView | null | undefined
): string | null {
    if (platform === null || platform === undefined || !platform.enabled) {
        return null
    }
    if (organization === null || organization === undefined) return null
    if (!organization.enabled) {
        return ORGANIZATION_MFA_POLICY_COPY.platformFloorDisabled
    }
    if (FACTOR_RANK[organization.factor] < FACTOR_RANK[platform.factor]) {
        return ORGANIZATION_MFA_POLICY_COPY.platformFloorFactor(
            platform.factor,
            organization.factor
        )
    }
    if (weakensNamedScope(platform.roles, organization.roles)) {
        return ORGANIZATION_MFA_POLICY_COPY.platformFloorRoles
    }
    if (weakensNamedScope(platform.projects, organization.projects)) {
        return ORGANIZATION_MFA_POLICY_COPY.platformFloorProjects
    }
    return null
}

/** Warning banner for the platform floor, or null when no platform floor exists. */
export function platformFloorWarning(
    view: OrganizationMfaPolicyView | null | undefined
): string | null {
    const platform = view?.platform ?? null
    if (platform === null || !platform.enabled) return null
    const organization = view?.organization ?? null
    if (organization === null) {
        return ORGANIZATION_MFA_POLICY_COPY.platformFloorInherited
    }
    const reason = mfaPolicyWeakensFloor(platform, organization)
    return reason === null
        ? ORGANIZATION_MFA_POLICY_COPY.platformFloorSummary
        : ORGANIZATION_MFA_POLICY_COPY.platformFloorWarning(reason)
}

/** Honest summary of the merged effective policy (disabled default included). */
export function effectiveMfaPolicySummary(
    view: OrganizationMfaPolicyView | null | undefined
): string {
    const effective = view?.effective
    if (effective === undefined || !effective.enabled) {
        return ORGANIZATION_MFA_POLICY_COPY.effectiveDisabled
    }
    const factor = mfaPolicyFactorLabel(effective.factor)
    const roles =
        effective.roles.length === 0
            ? ORGANIZATION_MFA_POLICY_COPY.allRoles
            : effective.roles.join(', ')
    const projects =
        effective.projects.length === 0
            ? ORGANIZATION_MFA_POLICY_COPY.allProjects
            : effective.projects.join(', ')
    return ORGANIZATION_MFA_POLICY_COPY.effectiveEnabled(
        factor,
        roles,
        projects
    )
}

export function organizationMfaPolicyUpdatedAtLabel(
    view: OrganizationMfaPolicyView | null | undefined
): string {
    const updatedAt = view?.organization?.updatedAt ?? null
    return updatedAt === null
        ? ORGANIZATION_MFA_POLICY_COPY.never
        : new Date(updatedAt).toLocaleString()
}

export function organizationMfaPolicyUpdatedText(
    view: OrganizationMfaPolicyView | null | undefined
): string {
    return ORGANIZATION_MFA_POLICY_COPY.updated(
        organizationMfaPolicyUpdatedAtLabel(view)
    )
}
