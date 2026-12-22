import { describe, expect, it } from 'vitest'

import {
    computeRetentionCutoff,
    excludedByNarrowerPolicy,
    inspectStoredPolicy,
    isNarrowerScope,
    isStrictlyOlderThan,
    matchesRetentionScope,
    policySpecificity,
    resolveEffectiveRetentionPolicy,
    retentionScopeKey,
    scopeExclusionsFor,
    validateRetentionPolicyInput,
    type StoredRetentionPolicy,
} from './retention.rules'

const ORG = 'org-a'
const PROJECT_A = '11111111-1111-4111-8111-111111111111'
const PROJECT_B = '22222222-2222-4222-8222-222222222222'
const SERVICE_A = '33333333-3333-4333-8333-333333333333'
const SERVICE_B = '44444444-4444-4444-8444-444444444444'

function policy(
    patch: Partial<StoredRetentionPolicy> & {
        organizationId?: string
        projectId?: string | null
        serviceId?: string | null
    } = {}
): StoredRetentionPolicy {
    const organizationId = patch.organizationId ?? ORG
    const projectId = patch.projectId ?? null
    const serviceId = patch.serviceId ?? null
    return {
        id: patch.id ?? '55555555-5555-4555-8555-555555555555',
        organizationId,
        projectId,
        serviceId,
        scopeKey:
            patch.scopeKey ??
            retentionScopeKey({ organizationId, projectId, serviceId }),
        name: patch.name ?? '',
        enabled: patch.enabled ?? true,
        retentionDays:
            'retentionDays' in patch ? (patch.retentionDays ?? null) : 30,
        maxBytes: 'maxBytes' in patch ? (patch.maxBytes ?? null) : null,
        maxEntries: 'maxEntries' in patch ? (patch.maxEntries ?? null) : null,
        archiveBeforeDelete: patch.archiveBeforeDelete ?? false,
    }
}

describe('retention policy validation', () => {
    it('accepts bounded days/bytes/entries and requires at least one limit', () => {
        expect(
            validateRetentionPolicyInput({ retentionDays: 1 })
        ).toMatchObject({ ok: true })
        expect(
            validateRetentionPolicyInput({ retentionDays: 3650 })
        ).toMatchObject({ ok: true })
        expect(
            validateRetentionPolicyInput({
                maxBytes: Number.MAX_SAFE_INTEGER,
                maxEntries: 10,
                name: '  keep short  ',
                archiveBeforeDelete: true,
            })
        ).toEqual({
            ok: true,
            value: {
                projectId: null,
                serviceId: null,
                name: 'keep short',
                enabled: true,
                retentionDays: null,
                maxBytes: Number.MAX_SAFE_INTEGER,
                maxEntries: 10,
                archiveBeforeDelete: true,
            },
        })
        expect(validateRetentionPolicyInput({}).ok).toBe(false)
        expect(validateRetentionPolicyInput({ retentionDays: null }).ok).toBe(
            false
        )
    })

    it('rejects out-of-range, fractional and unsafe values', () => {
        for (const bad of [
            { retentionDays: 0 },
            { retentionDays: 3651 },
            { retentionDays: 1.5 },
            { retentionDays: Number.NaN },
            { maxBytes: 0 },
            { maxBytes: -1 },
            { maxBytes: Number.MAX_SAFE_INTEGER + 1 },
            { maxBytes: 1.2 },
            { maxEntries: 0 },
            { maxEntries: Number.MAX_SAFE_INTEGER + 1 },
            { retentionDays: 10, projectId: 'not-a-uuid' },
            { retentionDays: 10, serviceId: 'not-a-uuid' },
            { retentionDays: 10, name: 'x'.repeat(201) },
        ]) {
            expect(validateRetentionPolicyInput(bad).ok).toBe(false)
        }
        const invalid = validateRetentionPolicyInput({ retentionDays: 0 })
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(invalid.error).toContain('retentionDays')
        }
    })

    it('validates stored rows including scope key coherence and disabled state', () => {
        expect(inspectStoredPolicy(policy())).toMatchObject({ kind: 'active' })
        expect(inspectStoredPolicy(policy({ enabled: false }))).toMatchObject({
            kind: 'disabled',
        })
        expect(
            inspectStoredPolicy(policy({ scopeKey: 'bad-key' }))
        ).toMatchObject({ kind: 'invalid' })
        expect(inspectStoredPolicy(policy({ retentionDays: 0 }))).toMatchObject(
            { kind: 'invalid' }
        )
        expect(
            inspectStoredPolicy(
                policy({
                    retentionDays: null,
                    maxBytes: null,
                    maxEntries: null,
                })
            )
        ).toMatchObject({ kind: 'invalid' })
        expect(
            inspectStoredPolicy(policy({ enabled: false, retentionDays: 0 }))
        ).toMatchObject({ kind: 'invalid' })
    })
})

describe('scope resolution and precedence', () => {
    it('builds deterministic org|project|service keys', () => {
        expect(
            retentionScopeKey({
                organizationId: ORG,
                projectId: null,
                serviceId: null,
            })
        ).toBe('org-a||')
        expect(
            retentionScopeKey({
                organizationId: ORG,
                projectId: PROJECT_A,
                serviceId: SERVICE_A,
            })
        ).toBe(`org-a|${PROJECT_A}|${SERVICE_A}`)
        expect(policySpecificity(policy())).toBe(0)
        expect(policySpecificity(policy({ projectId: PROJECT_A }))).toBe(1)
        expect(policySpecificity(policy({ serviceId: SERVICE_A }))).toBe(2)
        expect(
            policySpecificity(
                policy({ projectId: PROJECT_A, serviceId: SERVICE_A })
            )
        ).toBe(3)
    })

    it('resolves service > project > organization and leaves other tenants unmatched', () => {
        const org = policy({ id: 'org-policy', retentionDays: 90 })
        const project = policy({
            id: 'project-policy',
            projectId: PROJECT_A,
            retentionDays: 30,
        })
        const service = policy({
            id: 'service-policy',
            projectId: PROJECT_A,
            serviceId: SERVICE_A,
            retentionDays: 7,
        })
        const serviceOnly = policy({
            id: 'service-only-policy',
            serviceId: SERVICE_B,
            retentionDays: 5,
        })
        const policies = [org, project, service, serviceOnly]

        expect(
            resolveEffectiveRetentionPolicy(policies, {
                organizationId: ORG,
                projectId: PROJECT_A,
                serviceId: SERVICE_A,
            })
        ).toMatchObject({
            kind: 'active',
            policy: { id: 'service-policy' },
            retentionDays: 7,
        })
        expect(
            resolveEffectiveRetentionPolicy(policies, {
                organizationId: ORG,
                projectId: PROJECT_A,
                serviceId: null,
            })
        ).toMatchObject({
            kind: 'active',
            policy: { id: 'project-policy' },
            retentionDays: 30,
        })
        expect(
            resolveEffectiveRetentionPolicy(policies, {
                organizationId: ORG,
                projectId: PROJECT_B,
                serviceId: null,
            })
        ).toMatchObject({
            kind: 'active',
            policy: { id: 'org-policy' },
            retentionDays: 90,
        })
        expect(
            resolveEffectiveRetentionPolicy(policies, {
                organizationId: 'org-b',
                projectId: PROJECT_A,
                serviceId: SERVICE_A,
            })
        ).toEqual({ kind: 'none' })
    })

    it('prefers service+project over service-only deterministically', () => {
        const both = policy({
            id: 'both',
            projectId: PROJECT_A,
            serviceId: SERVICE_A,
            retentionDays: 3,
        })
        const serviceOnly = policy({
            id: 'service-only',
            serviceId: SERVICE_A,
            retentionDays: 5,
        })
        expect(
            resolveEffectiveRetentionPolicy([serviceOnly, both], {
                organizationId: ORG,
                projectId: PROJECT_A,
                serviceId: SERVICE_A,
            })
        ).toMatchObject({ policy: { id: 'both' }, retentionDays: 3 })
    })

    it('parks deletion when the winning policy is disabled or invalid', () => {
        const org = policy({ id: 'org' })
        const disabledProject = policy({
            id: 'disabled-project',
            projectId: PROJECT_A,
            enabled: false,
        })
        const invalidService = policy({
            id: 'invalid-service',
            projectId: PROJECT_A,
            serviceId: SERVICE_A,
            retentionDays: 0,
        })
        expect(
            resolveEffectiveRetentionPolicy([org, disabledProject], {
                organizationId: ORG,
                projectId: PROJECT_A,
                serviceId: null,
            })
        ).toMatchObject({ kind: 'disabled' })
        expect(
            resolveEffectiveRetentionPolicy(
                [org, disabledProject, invalidService],
                {
                    organizationId: ORG,
                    projectId: PROJECT_A,
                    serviceId: SERVICE_A,
                }
            )
        ).toMatchObject({ kind: 'invalid' })
    })

    it('matches organization always and optional project/service, strictly older cutoff', () => {
        const scope = {
            organizationId: ORG,
            projectId: PROJECT_A,
            serviceId: SERVICE_A,
        }
        expect(
            matchesRetentionScope(
                {
                    organizationId: ORG,
                    projectId: PROJECT_A,
                    serviceId: SERVICE_A,
                },
                scope
            )
        ).toBe(true)
        expect(
            matchesRetentionScope(
                {
                    organizationId: ORG,
                    projectId: PROJECT_A,
                    serviceId: SERVICE_B,
                },
                scope
            )
        ).toBe(false)
        expect(
            matchesRetentionScope(
                {
                    organizationId: ORG,
                    projectId: PROJECT_B,
                    serviceId: SERVICE_A,
                },
                scope
            )
        ).toBe(false)
        expect(
            matchesRetentionScope(
                {
                    organizationId: 'org-b',
                    projectId: PROJECT_A,
                    serviceId: SERVICE_A,
                },
                scope
            )
        ).toBe(false)
        expect(
            matchesRetentionScope(
                {
                    organizationId: null,
                    projectId: null,
                    serviceId: null,
                },
                { organizationId: ORG, projectId: null, serviceId: null }
            )
        ).toBe(false)

        const now = new Date('2026-12-16T12:00:00.000Z')
        expect(computeRetentionCutoff(7, now)?.toISOString()).toBe(
            '2026-12-09T12:00:00.000Z'
        )
        expect(computeRetentionCutoff(null, now)).toBeNull()
        const cutoff = new Date('2026-12-09T12:00:00.000Z')
        expect(
            isStrictlyOlderThan(new Date('2026-12-09T11:59:59.999Z'), cutoff)
        ).toBe(true)
        expect(
            isStrictlyOlderThan(new Date('2026-12-09T12:00:00.000Z'), cutoff)
        ).toBe(false)
    })

    it('excludes narrower scopes (including disabled ones) from broader enforcement', () => {
        const org = policy({ id: 'org' })
        const project = policy({ id: 'project', projectId: PROJECT_A })
        const serviceBoth = policy({
            id: 'service-both',
            projectId: PROJECT_A,
            serviceId: SERVICE_A,
        })
        const serviceWildcardProject = policy({
            id: 'service-wildcard',
            serviceId: SERVICE_B,
        })
        const disabled = policy({
            id: 'disabled-project-b',
            projectId: PROJECT_B,
            enabled: false,
        })
        const others = [project, serviceBoth, serviceWildcardProject, disabled]
        const exclusions = scopeExclusionsFor(org, [org, ...others])
        expect(exclusions).toEqual(
            expect.arrayContaining([
                { kind: 'project', projectId: PROJECT_A },
                { kind: 'project', projectId: PROJECT_B },
                {
                    kind: 'service',
                    serviceId: SERVICE_A,
                    projectId: PROJECT_A,
                },
                { kind: 'service', serviceId: SERVICE_B, projectId: null },
            ])
        )
        expect(
            excludedByNarrowerPolicy(
                { projectId: PROJECT_A, serviceId: null },
                exclusions
            )
        ).toBe(true)
        expect(
            excludedByNarrowerPolicy(
                { projectId: PROJECT_B, serviceId: SERVICE_B },
                exclusions
            )
        ).toBe(true)
        expect(
            excludedByNarrowerPolicy(
                { projectId: null, serviceId: null },
                exclusions
            )
        ).toBe(false)

        // Project policy excludes service+project narrower; a service-only
        // policy with another project is not a subset and must not be excluded.
        const projectExclusions = scopeExclusionsFor(project, [
            org,
            project,
            serviceBoth,
            serviceWildcardProject,
        ])
        expect(projectExclusions).toEqual([
            { kind: 'service', serviceId: SERVICE_A, projectId: PROJECT_A },
        ])
        expect(isNarrowerScope(serviceWildcardProject, project)).toBe(false)
        expect(isNarrowerScope(serviceBoth, project)).toBe(true)
    })
})
