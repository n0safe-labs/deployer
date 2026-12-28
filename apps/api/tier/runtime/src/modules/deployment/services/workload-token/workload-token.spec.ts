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

describe('mintWorkloadToken', () => {
    it('mints a three-part token with the workload header and claims payload', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const parts = token.split('.')

        expect(parts).toHaveLength(3)
        expect(decodePart(parts[0]!)).toEqual({
            alg: 'HS256',
            typ: 'DEPLOYER-WORKLOAD',
        })
        expect(decodePart(parts[1]!)).toEqual({
            aud: 'deployer-runtime',
            sub: 'service-1',
            deployment: 'deployment-1',
            project: 'project-1',
            environment: 'production',
            scopes: [
                'identity',
                'discovery',
                'logs.read',
                'metrics.read',
                'config.read',
                'flags.read',
                'jobs.read',
                'jobs.run',
            ],
            iat: NOW,
            exp: NOW + 604800,
        })
    })

    it('carries the fixed workload scopes in exact order', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const payload = decodePart(token.split('.')[1]!)

        expect(payload.scopes).toEqual([
            'identity',
            'discovery',
            'logs.read',
            'metrics.read',
            'config.read',
            'flags.read',
            'jobs.read',
            'jobs.run',
        ])
    })

    it('signs header.payload with HMAC-SHA256 over the raw secret bytes', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const [header, payload, signature] = token.split('.')

        const expected = createHmac('sha256', Buffer.from(SECRET, 'utf8'))
            .update(`${header ?? ''}.${payload ?? ''}`)
            .digest('base64url')

        expect(signature).toBe(expected)
    })

    it('expires exactly seven days after issue', () => {
        const token = mintWorkloadToken(SECRET, claims, NOW)
        const payload = decodePart(token.split('.')[1]!)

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
