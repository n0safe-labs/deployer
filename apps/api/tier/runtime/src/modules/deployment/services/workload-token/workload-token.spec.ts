import { createHmac } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import {
    mintWorkloadToken,
    WorkloadTokenMintError,
    WORKLOAD_TOKEN_TTL_SECONDS,
} from './workload-token'

const SECRET = 'test-platform-secret'
const NOW = 1_700_000_000

const claims = {
    serviceId: 'service-1',
    deploymentId: 'deployment-1',
    projectId: 'project-1',
    environment: 'production',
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
    it('mints a three-part token with the workload header and claims payload', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const parts = token.split('.')

        expect(parts).toHaveLength(3)
        expect(decodePart(tokenPart(parts, 0))).toEqual({
            alg: 'HS256',
            typ: 'DEPLOYER-WORKLOAD',
        })
        expect(decodePart(tokenPart(parts, 1))).toEqual({
            aud: 'deployer-runtime',
            sub: 'service-1',
            deployment: 'deployment-1',
            project: 'project-1',
            environment: 'production',
            scopes: ['identity', 'discovery', 'logs.read'],
            iat: NOW,
            exp: NOW + 604800,
        })
    })

    it('carries identity, discovery and logs.read scopes in order', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const payload = decodePart(tokenPart(token.split('.'), 1))

        expect(payload.scopes).toEqual(['identity', 'discovery', 'logs.read'])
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
        expect(WORKLOAD_TOKEN_TTL_SECONDS).toBe(604800)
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
