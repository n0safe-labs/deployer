import { describe, expect, it } from 'vitest'

import {
    BUILDER_MEMBER_KIND,
    buildMembersContract,
    builderEnrollmentPreviewInputSchema,
    builderEnrollmentPreviewSchema,
    builderMemberCapabilitiesSchema,
    builderMemberSchema,
    previewBuilderEnrollmentContract,
} from './index'

const validInput = {
    nodeId: 'builder-node-1',
    memberKind: BUILDER_MEMBER_KIND,
    capabilities: ['buildkit-rootless', 'attestation-sign'],
    region: 'eu-1',
    labels: { 'deployer.region': 'eu-1' },
    maxJobs: 2,
    rootless: true,
} as const

describe('fleet build-members contract', () => {
    it('mounts only the builder enrollment preview on its router', () => {
        expect(Object.keys(buildMembersContract)).toEqual(['previewEnrollment'])
        expect(Object.keys(buildMembersContract.previewEnrollment)).toEqual(
            expect.arrayContaining([])
        )
        const meta = (
            previewBuilderEnrollmentContract as unknown as {
                '~orpc': {
                    meta: { '~openapi': { method: string; path: string } }
                }
            }
        )['~orpc'].meta['~openapi']
        expect(meta.method).toBe('POST')
        expect(meta.path).toBe('/enrollment/preview')
    })

    it('accepts a bounded builder capability set and rejects unknown or duplicate capabilities', () => {
        expect(
            builderMemberCapabilitiesSchema.safeParse([
                'buildkit-rootless',
                'sbom',
            ]).success
        ).toBe(true)
        expect(
            builderMemberCapabilitiesSchema.safeParse(['unknown']).success
        ).toBe(false)
        expect(
            builderMemberCapabilitiesSchema.safeParse([
                'buildkit-rootless',
                'buildkit-rootless',
            ]).success
        ).toBe(false)
        expect(builderMemberCapabilitiesSchema.safeParse([]).success).toBe(
            false
        )
        expect(
            builderMemberCapabilitiesSchema.safeParse(
                Array.from({ length: 17 }, () => 'buildkit-rootless')
            ).success
        ).toBe(false)
    })

    it('forbids control-plane secrets, grants, sockets and caller tenant ids on builder enrollment', () => {
        expect(
            builderEnrollmentPreviewInputSchema.safeParse(validInput).success
        ).toBe(true)
        for (const forbidden of [
            { organizationId: 'org-1' },
            { platformSecret: 'platform-secret' },
            { platformSecretRing: { generation: 1, value: 'secret' } },
            { swarmGrant: { token: 'grant' } },
            { swarmJoinGrant: { token: 'grant' } },
            { joinToken: 'join-token' },
            { meshJoinToken: 'mesh-token' },
            { databaseUrl: 'postgres://control' },
            { dockerSocket: '/var/run/docker.sock' },
            { dockerHost: 'unix:///var/run/docker.sock' },
            { controlCredentials: { token: 'x' } },
            { credentials: { token: 'x' } },
            { token: 'x' },
            { workerToken: 'x' },
            { memberKind: 'control' },
            { rootless: false },
            { endpoint: 'unix:///run/deployer-node/admin.sock' },
        ]) {
            expect(
                builderEnrollmentPreviewInputSchema.safeParse({
                    ...validInput,
                    ...forbidden,
                }).success,
                JSON.stringify(forbidden)
            ).toBe(false)
        }
        expect(
            builderEnrollmentPreviewInputSchema.safeParse({
                ...validInput,
                nodeId: 'bad node',
            }).success
        ).toBe(false)
        expect(
            builderEnrollmentPreviewInputSchema.safeParse({
                ...validInput,
                maxJobs: 65,
            }).success
        ).toBe(false)
    })

    it('previews a builder-only handoff that carries no secrets or grants', () => {
        const preview = builderEnrollmentPreviewSchema.parse({
            nodeId: 'builder-node-1',
            memberKind: 'builder',
            capabilities: ['buildkit-rootless', 'attestation-sign'],
            region: 'eu-1',
            labels: { 'deployer.region': 'eu-1' },
            maxJobs: 2,
            rootless: true,
            egressAllowlistRequired: true,
            platformSecretIncluded: false,
            swarmGrantIncluded: false,
            databaseUrlIncluded: false,
            joinTokenIncluded: false,
            controlCredentialsIncluded: false,
            manualPath:
                'Operator → Fleet → build members (register a rootless builder)',
        })
        expect(preview.platformSecretIncluded).toBe(false)
        expect(preview.swarmGrantIncluded).toBe(false)
        expect(preview.databaseUrlIncluded).toBe(false)
        expect(preview.joinTokenIncluded).toBe(false)
        expect(
            builderEnrollmentPreviewSchema.safeParse({
                ...preview,
                platformSecretIncluded: true,
            }).success
        ).toBe(false)
        const previewKeys = Object.keys(
            (builderEnrollmentPreviewSchema as unknown as { shape: object })
                .shape
        )
        for (const secret of [
            'platformSecret',
            'swarmGrant',
            'databaseUrl',
            'joinToken',
            'token',
        ]) {
            expect(previewKeys).not.toContain(secret)
        }
        const memberKeys = Object.keys(
            (builderMemberSchema as unknown as { shape: object }).shape
        )
        for (const secret of [
            'credentials',
            'token',
            'platformSecret',
            'dockerSocket',
        ]) {
            expect(memberKeys).not.toContain(secret)
        }
    })
})
