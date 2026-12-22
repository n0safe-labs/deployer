import { describe, expect, it } from 'vitest'

import {
    BuilderCapabilityInvalid,
    BuilderEnrollmentIsolationViolation,
} from './build-members.errors'
import {
    BUILDER_MEMBER_KIND,
    assertBuilderEnrollmentIsolation,
    isBuilderMemberKind,
    planBuilderPoolPlacement,
    validateBuilderMemberCapabilities,
    type BuilderPoolMember,
} from './build-members.rules'

const validEnrollment = {
    memberKind: BUILDER_MEMBER_KIND,
    nodeId: 'builder-node-1',
    rootless: true,
    capabilities: ['buildkit-rootless', 'attestation-sign'],
    endpoint: 'unix:///run/deployer-builder/worker-1.sock',
    labels: { 'deployer.region': 'eu-1' },
} as const

function member(
    over: Partial<BuilderPoolMember> & { readonly id: string }
): BuilderPoolMember {
    return {
        nodeId: `node-${over.id}`,
        memberKind: 'builder',
        capabilities: ['buildkit-rootless', 'attestation-sign'],
        status: 'online',
        rootless: true,
        activeJobs: 0,
        maxJobs: 2,
        labels: { 'deployer.region': 'eu-1' },
        ...over,
    }
}

describe('builder member kind helpers', () => {
    it('pins the builder member kind and capability catalogue', () => {
        expect(isBuilderMemberKind('builder')).toBe(true)
        expect(isBuilderMemberKind('control')).toBe(false)
        expect(
            validateBuilderMemberCapabilities(['buildkit-rootless'])
        ).toEqual(['buildkit-rootless'])
        expect(() => validateBuilderMemberCapabilities(['nope'])).toThrow(
            BuilderCapabilityInvalid
        )
        expect(() =>
            validateBuilderMemberCapabilities(['sbom', 'sbom'])
        ).toThrow(BuilderCapabilityInvalid)
    })
})

describe('assertBuilderEnrollmentIsolation', () => {
    it('accepts a rootless builder enrollment with no control handoff', () => {
        expect(() =>
            assertBuilderEnrollmentIsolation(validEnrollment)
        ).not.toThrow()
        expect(() =>
            assertBuilderEnrollmentIsolation({
                ...validEnrollment,
                env: [],
            })
        ).not.toThrow()
    })

    it('refuses platform secrets, Swarm grants, join tokens, DB URLs, sockets and credentials', () => {
        for (const forbidden of [
            { platformSecret: 'secret' },
            { platformSecretRing: { generation: 1, value: 'secret' } },
            { swarmGrant: { role: 'manager' } },
            { swarmJoinGrant: { token: 'grant' } },
            { joinToken: 'join-token' },
            { meshJoinToken: 'mesh-token' },
            { databaseUrl: 'postgres://control' },
            { dbUrl: 'postgresql://control' },
            { dockerSocket: '/var/run/docker.sock' },
            { dockerHost: 'unix:///var/run/docker.sock' },
            { controlCredentials: { token: 'x' } },
            { credentials: { token: 'x' } },
            { token: 'worker-token' },
            { env: { DATABASE_URL: 'postgres://control' } },
            { env: ['PLATFORM_SECRET=secret'] },
            { endpoint: 'unix:///var/run/docker.sock' },
            { endpoint: 'unix:///run/deployer-node/admin.sock' },
            { rootless: false },
            { privileged: true },
            { user: 'root' },
            { memberKind: 'control' },
        ]) {
            expect(
                () =>
                    assertBuilderEnrollmentIsolation({
                        ...validEnrollment,
                        ...forbidden,
                    }),
                JSON.stringify(forbidden)
            ).toThrow(BuilderEnrollmentIsolationViolation)
        }
    })
})

describe('planBuilderPoolPlacement', () => {
    it('selects the least loaded online rootless builder matching capabilities, labels and region', () => {
        const plan = planBuilderPoolPlacement(
            [
                member({ id: 'b-busy', activeJobs: 1, maxJobs: 2 }),
                member({
                    id: 'b-free-2',
                    nodeId: 'node-a',
                    activeJobs: 0,
                    maxJobs: 2,
                }),
                member({
                    id: 'b-free-1',
                    nodeId: 'node-b',
                    activeJobs: 0,
                    maxJobs: 4,
                }),
            ],
            {
                requiredCapabilities: ['buildkit-rootless', 'attestation-sign'],
                labels: { 'deployer.region': 'eu-1' },
                region: 'eu-1',
            }
        )
        expect(plan.refusal).toBeNull()
        expect(plan.selected?.id).toBe('b-free-1')
        expect(plan.eligible.map((entry) => entry.id)).toEqual([
            'b-free-1',
            'b-free-2',
            'b-busy',
        ])
        expect(plan.capacity).toEqual({
            totalSlots: 8,
            activeJobs: 1,
            availableSlots: 7,
        })
    })

    it('excludes non-builder members and control-plane roles even when otherwise eligible', () => {
        const plan = planBuilderPoolPlacement(
            [
                member({ id: 'node-worker', memberKind: 'node' }),
                member({
                    id: 'cp-builder',
                    roles: ['control-plane'],
                }),
                member({ id: 'manager-builder', role: 'manager' }),
                member({ id: 'builder-ok' }),
            ],
            {}
        )
        expect(plan.selected?.id).toBe('builder-ok')
        expect(plan.eligible.map((entry) => entry.id)).toEqual(['builder-ok'])

        const onlyControl = planBuilderPoolPlacement(
            [member({ id: 'cp-only', roles: ['manager'] })],
            {}
        )
        expect(onlyControl.selected).toBeNull()
        expect(onlyControl.refusal?.code).toBe('control_plane_role')
    })

    it('refuses with named capability, capacity and label reasons', () => {
        const capability = planBuilderPoolPlacement(
            [member({ id: 'b', capabilities: ['buildkit-rootless'] })],
            { requiredCapabilities: ['sbom'] }
        )
        expect(capability.selected).toBeNull()
        expect(capability.refusal?.code).toBe('capability_missing')
        expect(capability.refusal?.reason).toContain('sbom')

        const capacity = planBuilderPoolPlacement(
            [member({ id: 'b', activeJobs: 2, maxJobs: 2 })],
            {}
        )
        expect(capacity.selected).toBeNull()
        expect(capacity.refusal?.code).toBe('capacity_exhausted')

        const labels = planBuilderPoolPlacement(
            [member({ id: 'b', labels: { 'deployer.region': 'us-1' } })],
            { region: 'eu-1' }
        )
        expect(labels.selected).toBeNull()
        expect(labels.refusal?.code).toBe('label_mismatch')

        const none = planBuilderPoolPlacement(
            [member({ id: 'b', status: 'draining' })],
            {}
        )
        expect(none.selected).toBeNull()
        expect(none.refusal?.code).toBe('no_builder_member')
    })

    it('skips other tenants, excluded members and full/offline nodes', () => {
        const plan = planBuilderPoolPlacement(
            [
                member({ id: 'other-org', organizationId: 'org-b' }),
                member({ id: 'excluded', organizationId: 'org-a' }),
                member({
                    id: 'full',
                    organizationId: 'org-a',
                    activeJobs: 2,
                    maxJobs: 2,
                }),
                member({
                    id: 'revoked',
                    organizationId: 'org-a',
                    status: 'revoked',
                }),
                member({ id: 'ok', organizationId: 'org-a' }),
            ],
            {
                organizationId: 'org-a',
                excludeMemberIds: ['excluded'],
            }
        )
        expect(plan.selected?.id).toBe('ok')
    })
})
