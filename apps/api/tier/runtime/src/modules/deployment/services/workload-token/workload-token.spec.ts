import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    buildWorkloadToken,
    DEFAULT_WORKLOAD_TOKEN_SCOPES,
    deriveDeployedWorkloadTokenScopes,
    hashWorkloadToken,
    mintWorkloadToken,
    normalizeWorkloadTokenScopes,
    WorkloadTokenIdentityError,
    WorkloadTokenInvalidScopeError,
    WorkloadTokenMintError,
    WORKLOAD_TOKEN_ALGORITHM,
    WORKLOAD_TOKEN_AUDIENCE,
    WORKLOAD_TOKEN_ROTATION_OVERLAP_SECONDS,
    WORKLOAD_TOKEN_SCOPE_CATALOGUE,
    WORKLOAD_TOKEN_SCOPES,
    WORKLOAD_TOKEN_TTL_SECONDS,
    WORKLOAD_TOKEN_TYPE,
    WORKLOAD_TOKEN_VERSION,
} from './workload-token'

const SECRET = 'test-platform-secret'
const NOW = 1_700_000_000
const ENVIRONMENT_ID = '00000000-0000-4000-8000-000000000003'
const CATALOGUE_SCOPES = [...WORKLOAD_TOKEN_SCOPES]
const EXPECTED_SHIPPED_SCOPES = [
    'identity',
    'discovery',
    'config.read',
    'flags.read',
    'logs.read',
    'logs.write',
    'metrics.read',
    'metrics.write',
    'usage.read',
    'health.read',
    'health.report',
    'storage.read',
    'storage.write',
    'database.read',
    'database.write',
    'secrets.metadata',
    'secrets.read',
    'secrets.rotate',
    'processes.read',
    'processes.write',
    'processes.exec',
    'jobs.read',
    'jobs.write',
    'schedules.read',
    'schedules.manage',
    'events.read',
    'events.publish',
    'auth.peer',
    'auth.verify',
    'access_log.read',
    'gateway.exchange',
    'gateway.read',
    'gateway.revoke',
    'network.read',
    'network.manage',
    'webhooks.read',
    'webhooks.manage',
    'cdn.read',
    'cdn.write',
    'sidecars.read',
    'sidecars.manage',
]

const claims = {
    credentialId: 'credential-1',
    generation: 1,
    organizationId: 'org-1',
    projectId: 'project-1',
    environment: 'production',
    environmentId: ENVIRONMENT_ID,
    serviceId: 'service-1',
    workloadId: 'service-1:production',
    deploymentId: 'deployment-1',
    nodeId: 'node-a',
}

const decodePart = (part: string): Record<string, unknown> =>
    JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<
        string,
        unknown
    >

function tokenPart(parts: readonly string[], index: number): string {
    const part = parts[index]
    if (part === undefined) {
        throw new Error(`expected token part ${String(index)}`)
    }
    return part
}

describe('mintWorkloadToken', () => {
    it('mints a three-part token with the frozen header and claims payload', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const parts = token.split('.')

        expect(parts).toHaveLength(3)
        expect(decodePart(tokenPart(parts, 0))).toEqual({
            alg: 'HS256',
            typ: 'DEPLOYER-WORKLOAD',
        })
        expect(decodePart(tokenPart(parts, 1))).toEqual({
            aud: 'deployer-runtime',
            v: 1,
            jti: 'credential-1',
            gen: 1,
            org: 'org-1',
            project: 'project-1',
            environment: 'production',
            environmentId: ENVIRONMENT_ID,
            service: 'service-1',
            sub: 'service-1',
            workload: 'service-1:production',
            deployment: 'deployment-1',
            node: 'node-a',
            scopes: EXPECTED_SHIPPED_SCOPES,
            iat: NOW,
            exp: NOW + 604800,
        })
    })

    it('freezes the audience, version, header, scope catalogue and rotation overlap', () => {
        expect(WORKLOAD_TOKEN_AUDIENCE).toBe('deployer-runtime')
        expect(WORKLOAD_TOKEN_VERSION).toBe(1)
        expect(WORKLOAD_TOKEN_ALGORITHM).toBe('HS256')
        expect(WORKLOAD_TOKEN_TYPE).toBe('DEPLOYER-WORKLOAD')
        expect(WORKLOAD_TOKEN_SCOPES).toHaveLength(42)
        expect(WORKLOAD_TOKEN_SCOPES).toContain('secrets.write')
        expect(WORKLOAD_TOKEN_SCOPE_CATALOGUE).toEqual(CATALOGUE_SCOPES)
        expect(DEFAULT_WORKLOAD_TOKEN_SCOPES).toEqual(EXPECTED_SHIPPED_SCOPES)
        expect(DEFAULT_WORKLOAD_TOKEN_SCOPES).not.toContain('secrets.write')
        expect(DEFAULT_WORKLOAD_TOKEN_SCOPES).toEqual(
            expect.arrayContaining([
                'logs.write',
                'processes.read',
                'storage.read',
                'database.read',
                'secrets.read',
                'jobs.write',
                'schedules.manage',
                'events.publish',
                'auth.peer',
                'access_log.read',
            ])
        )
        expect(WORKLOAD_TOKEN_TTL_SECONDS).toBe(604800)
        expect(WORKLOAD_TOKEN_ROTATION_OVERLAP_SECONDS).toBe(72 * 60 * 60)
    })

    it('carries shipped procedure scopes in catalogue order by default', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const payload = decodePart(tokenPart(token.split('.'), 1))

        expect(payload.scopes).toEqual(EXPECTED_SHIPPED_SCOPES)
        expect(Object.keys(payload).indexOf('environmentId')).toBe(
            Object.keys(payload).indexOf('environment') + 1
        )
    })

    it('omits environmentId when not provided and rejects an invalid one', () => {
        const { environmentId: _omitted, ...legacy } = claims
        const token = mintWorkloadToken(SECRET, legacy, NOW)
        const payload = decodePart(tokenPart(token.split('.'), 1))
        expect(payload).not.toHaveProperty('environmentId')

        expect(() =>
            mintWorkloadToken(
                SECRET,
                { ...claims, environmentId: 'not-a-uuid' },
                NOW
            )
        ).toThrow(WorkloadTokenIdentityError)
    })

    it('accepts every catalogue scope explicitly and rejects unknown ones', () => {
        expect(normalizeWorkloadTokenScopes(CATALOGUE_SCOPES)).toEqual(
            CATALOGUE_SCOPES
        )
        expect(normalizeWorkloadTokenScopes(['secrets.write'])).toEqual([
            'secrets.write',
        ])
        expect(normalizeWorkloadTokenScopes(['logs.write'])).toEqual([
            'logs.write',
        ])
        expect(() => normalizeWorkloadTokenScopes(['logs.delete'])).toThrow(
            WorkloadTokenInvalidScopeError
        )
        expect(() => normalizeWorkloadTokenScopes(['bogus.scope'])).toThrow(
            WorkloadTokenInvalidScopeError
        )
        const built = buildWorkloadToken(
            SECRET,
            { ...claims, scopes: ['identity', 'secrets.write'] },
            NOW
        )
        expect(built.claims.scopes).toEqual(['identity', 'secrets.write'])
        expect(() =>
            buildWorkloadToken(
                SECRET,
                { ...claims, scopes: ['logs.delete'] },
                NOW
            )
        ).toThrow(WorkloadTokenInvalidScopeError)
    })

    it('derives deployed scopes from the policy feature/scope intersection', () => {
        expect(deriveDeployedWorkloadTokenScopes()).toEqual(
            EXPECTED_SHIPPED_SCOPES
        )
        expect(deriveDeployedWorkloadTokenScopes(null)).toEqual(
            EXPECTED_SHIPPED_SCOPES
        )
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: CATALOGUE_SCOPES,
                allowedFeatures: ['identity', 'logs', 'storage'],
            })
        ).toEqual([
            'identity',
            'logs.read',
            'logs.write',
            'storage.read',
            'storage.write',
        ])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['identity', 'logs.read', 'bogus.scope'],
                allowedFeatures: ['logs'],
            })
        ).toEqual(['logs.read'])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['identity', 'secrets.write'],
                allowedFeatures: ['identity'],
            })
        ).toEqual(['identity'])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: [],
                allowedFeatures: CATALOGUE_SCOPES,
            })
        ).toEqual([])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: CATALOGUE_SCOPES,
                allowedFeatures: [],
            })
        ).toEqual([])
        expect(deriveDeployedWorkloadTokenScopes({})).toEqual([])
    })

    it('grants secrets.write only when both the scope and secrets feature are allowed', () => {
        expect(DEFAULT_WORKLOAD_TOKEN_SCOPES).not.toContain('secrets.write')
        expect(mintWorkloadToken(SECRET, claims, NOW)).not.toContain(
            'secrets.write'
        )

        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: CATALOGUE_SCOPES,
                allowedFeatures: ['secrets'],
            })
        ).toContain('secrets.write')
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['secrets.write'],
                allowedFeatures: ['secrets'],
            })
        ).toEqual(['secrets.write'])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['secrets.write', 'secrets.read'],
                allowedFeatures: ['secrets'],
            })
        ).toEqual(['secrets.read', 'secrets.write'])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: CATALOGUE_SCOPES,
                allowedFeatures: ['logs'],
            })
        ).not.toContain('secrets.write')
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['secrets.write', 'logs.read'],
                allowedFeatures: ['logs'],
            })
        ).toEqual(['logs.read'])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['secrets.write'],
                allowedFeatures: [],
            })
        ).toEqual([])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['secrets.write'],
            })
        ).toEqual([])
        expect(
            deriveDeployedWorkloadTokenScopes({
                allowedScopes: ['secrets.read', 'secrets.write'],
                allowedFeatures: ['secrets'],
            })
        ).toEqual(['secrets.read', 'secrets.write'])
    })

    it('signs header.payload with HMAC-SHA256 over the raw secret bytes', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const parts = token.split('.')
        const header = tokenPart(parts, 0)
        const payload = tokenPart(parts, 1)
        const signature = tokenPart(parts, 2)

        const expected = createHmac('sha256', Buffer.from(SECRET, 'utf8'))
            .update(`${header}.${payload}`)
            .digest('base64url')

        expect(signature).toBe(expected)
    })

    it('expires exactly seven days after issue', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const payload = decodePart(tokenPart(token.split('.'), 1))

        expect((payload.exp as number) - (payload.iat as number)).toBe(604800)
    })

    it('hashes the token bytes as sha256 hex without keeping plaintext', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const hash = hashWorkloadToken(token)
        expect(hash).toMatch(/^[0-9a-f]{64}$/)
        expect(hash).not.toContain(token)
    })

    it('fails closed on a null secret', () => {
        expect(() => mintWorkloadToken(null, claims, NOW)).toThrow(
            WorkloadTokenMintError
        )
    })

    it('fails closed on an empty secret', () => {
        expect(() => mintWorkloadToken('', claims, NOW)).toThrow(
            WorkloadTokenMintError
        )
    })
})
