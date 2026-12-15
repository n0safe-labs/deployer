import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    buildWorkloadToken,
    DEFAULT_WORKLOAD_TOKEN_SCOPES,
    hashWorkloadToken,
    mintWorkloadToken,
    normalizeWorkloadTokenScopes,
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

const claims = {
    credentialId: 'credential-1',
    generation: 1,
    organizationId: 'org-1',
    projectId: 'project-1',
    environment: 'production',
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
            service: 'service-1',
            sub: 'service-1',
            workload: 'service-1:production',
            deployment: 'deployment-1',
            node: 'node-a',
            scopes: ['identity', 'discovery', 'logs.read'],
            iat: NOW,
            exp: NOW + 604800,
        })
    })

    it('freezes the audience, version, header, scope catalogue and rotation overlap', () => {
        expect(WORKLOAD_TOKEN_AUDIENCE).toBe('deployer-runtime')
        expect(WORKLOAD_TOKEN_VERSION).toBe(1)
        expect(WORKLOAD_TOKEN_ALGORITHM).toBe('HS256')
        expect(WORKLOAD_TOKEN_TYPE).toBe('DEPLOYER-WORKLOAD')
        expect(WORKLOAD_TOKEN_SCOPES).toEqual([
            'identity',
            'discovery',
            'logs.read',
        ])
        expect(WORKLOAD_TOKEN_SCOPE_CATALOGUE).toEqual([
            'identity',
            'discovery',
            'logs.read',
        ])
        expect(DEFAULT_WORKLOAD_TOKEN_SCOPES).toEqual([
            'identity',
            'discovery',
            'logs.read',
        ])
        expect(WORKLOAD_TOKEN_TTL_SECONDS).toBe(604800)
        expect(WORKLOAD_TOKEN_ROTATION_OVERLAP_SECONDS).toBe(72 * 60 * 60)
    })

    it('carries identity, discovery and logs.read scopes in order', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const payload = decodePart(tokenPart(token.split('.'), 1))

        expect(payload.scopes).toEqual(['identity', 'discovery', 'logs.read'])
    })

    it('allows explicitly requested catalogue scopes and rejects unknown ones', () => {
        expect(normalizeWorkloadTokenScopes(['identity'])).toEqual(['identity'])
        expect(() => normalizeWorkloadTokenScopes(['logs.write'])).toThrow(
            WorkloadTokenInvalidScopeError
        )
        const built = buildWorkloadToken(
            SECRET,
            { ...claims, scopes: ['identity'] },
            NOW
        )
        expect(built.claims.scopes).toEqual(['identity'])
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
