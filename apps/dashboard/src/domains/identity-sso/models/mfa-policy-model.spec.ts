import { describe, expect, it } from 'vitest'

import {
    defaultOrganizationMfaPolicyForm,
    effectiveMfaPolicySummary,
    mfaPolicyFactorLabel,
    ORGANIZATION_MFA_POLICY_COPY,
    organizationMfaPolicyFormFromView,
    organizationMfaPolicyUpdateFromForm,
    organizationMfaPolicyUpdatedAtLabel,
    platformFloorWarning,
    splitMfaPolicyList,
    strictestMfaPolicyFactor,
} from './mfa-policy-model'

import type { OrganizationMfaPolicyView } from '@deployer/bff-contracts/modules/identity-sso'

const policy = (
    overrides: Partial<NonNullable<OrganizationMfaPolicyView['platform']>> = {}
) => ({
    enabled: true,
    factor: 'either' as const,
    roles: [] as string[],
    projects: [] as string[],
    updatedAt: new Date('2026-12-16T00:00:00.000Z'),
    updatedBy: 'actor-1',
    ...overrides,
})

function view(
    overrides: Partial<OrganizationMfaPolicyView> = {}
): OrganizationMfaPolicyView {
    const platform = overrides.platform ?? null
    const organization = overrides.organization ?? null
    return {
        organizationId: overrides.organizationId ?? 'org-1',
        platform,
        organization,
        effective:
            overrides.effective ??
            organization ??
            platform ??
            policy({ enabled: false }),
    }
}

describe('organization MFA policy form model', () => {
    it('defaults to a disabled either/empty form and reads absent overrides honestly', () => {
        expect(defaultOrganizationMfaPolicyForm()).toEqual({
            enabled: false,
            factor: 'either',
            roles: '',
            projects: '',
        })
        expect(organizationMfaPolicyFormFromView(view())).toEqual(
            defaultOrganizationMfaPolicyForm()
        )
    })

    it('maps the organization override to/from form text', () => {
        const populated = view({
            organization: policy({
                enabled: true,
                factor: 'passkey',
                roles: ['admin', 'operator'],
                projects: ['p1', 'p2'],
            }),
        })
        const form = organizationMfaPolicyFormFromView(populated)
        expect(form).toEqual({
            enabled: true,
            factor: 'passkey',
            roles: 'admin, operator',
            projects: 'p1, p2',
        })
        expect(organizationMfaPolicyUpdateFromForm(form)).toEqual({
            enabled: true,
            factor: 'passkey',
            roles: ['admin', 'operator'],
            projects: ['p1', 'p2'],
        })
    })

    it('splits comma/whitespace lists and drops blanks', () => {
        expect(splitMfaPolicyList(' admin, operator  , \n viewer ')).toEqual([
            'admin',
            'operator',
            'viewer',
        ])
        expect(splitMfaPolicyList(' , ')).toEqual([])
    })

    it('labels factors and picks the strictest factor', () => {
        expect(mfaPolicyFactorLabel('either')).toBe(
            ORGANIZATION_MFA_POLICY_COPY.factorEither
        )
        expect(mfaPolicyFactorLabel('totp')).toBe(
            ORGANIZATION_MFA_POLICY_COPY.factorTotp
        )
        expect(mfaPolicyFactorLabel('passkey')).toBe(
            ORGANIZATION_MFA_POLICY_COPY.factorPasskey
        )
        expect(strictestMfaPolicyFactor('either', 'totp')).toBe('totp')
        expect(strictestMfaPolicyFactor('passkey', 'totp')).toBe('passkey')
        expect(strictestMfaPolicyFactor('either', 'either')).toBe('either')
    })
})

describe('organization MFA effective summary and floor warning', () => {
    it('summarizes the disabled default honestly', () => {
        expect(effectiveMfaPolicySummary(view())).toBe(
            ORGANIZATION_MFA_POLICY_COPY.effectiveDisabled
        )
    })

    it('summarizes the effective factor and universe scopes', () => {
        const summary = effectiveMfaPolicySummary(
            view({
                platform: policy({ factor: 'totp' }),
                effective: policy({ factor: 'passkey' }),
            })
        )
        expect(summary).toContain(ORGANIZATION_MFA_POLICY_COPY.factorPasskey)
        expect(summary).toContain(ORGANIZATION_MFA_POLICY_COPY.allRoles)
        expect(summary).toContain(ORGANIZATION_MFA_POLICY_COPY.allProjects)
    })

    it('summarizes named effective roles and projects', () => {
        const summary = effectiveMfaPolicySummary(
            view({
                effective: policy({
                    factor: 'totp',
                    roles: ['admin', 'operator'],
                    projects: ['p1'],
                }),
            })
        )
        expect(summary).toContain('admin, operator')
        expect(summary).toContain('p1')
    })

    it('shows no floor warning when the platform policy is absent or off', () => {
        expect(platformFloorWarning(view())).toBeNull()
        expect(
            platformFloorWarning(view({ platform: policy({ enabled: false }) }))
        ).toBeNull()
    })

    it('warns that the floor is inherited when the organization override is absent', () => {
        expect(platformFloorWarning(view({ platform: policy() }))).toBe(
            ORGANIZATION_MFA_POLICY_COPY.platformFloorInherited
        )
    })

    it('warns when an override weakens factor, roles, projects or disables', () => {
        expect(
            platformFloorWarning(
                view({
                    platform: policy({ factor: 'passkey' }),
                    organization: policy({ factor: 'totp' }),
                })
            )
        ).toContain(
            ORGANIZATION_MFA_POLICY_COPY.platformFloorFactor('passkey', 'totp')
        )

        expect(
            platformFloorWarning(
                view({
                    platform: policy({ roles: ['admin'] }),
                    organization: policy({ roles: ['viewer'] }),
                })
            )
        ).toContain(ORGANIZATION_MFA_POLICY_COPY.platformFloorRoles)

        expect(
            platformFloorWarning(
                view({
                    platform: policy({ projects: ['p1'] }),
                    organization: policy({ projects: ['p2'] }),
                })
            )
        ).toContain(ORGANIZATION_MFA_POLICY_COPY.platformFloorProjects)

        expect(
            platformFloorWarning(
                view({
                    platform: policy(),
                    organization: policy({ enabled: false }),
                })
            )
        ).toBe(
            ORGANIZATION_MFA_POLICY_COPY.platformFloorWarning(
                ORGANIZATION_MFA_POLICY_COPY.platformFloorDisabled
            )
        )
    })

    it('still notes the floor cannot be weakened when the override is stricter', () => {
        expect(
            platformFloorWarning(
                view({
                    platform: policy({ factor: 'totp', roles: ['admin'] }),
                    organization: policy({
                        factor: 'passkey',
                        roles: [],
                    }),
                })
            )
        ).toBe(ORGANIZATION_MFA_POLICY_COPY.platformFloorSummary)
    })

    it('formats the updated label honestly when the override was never saved', () => {
        expect(organizationMfaPolicyUpdatedAtLabel(view())).toBe(
            ORGANIZATION_MFA_POLICY_COPY.never
        )
    })
})
