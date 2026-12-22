import { describe, expect, it } from 'vitest'

import { composeStacksContract } from './contracts'
import {
    composeStackCreateBodySchema,
    composeStackEnvRefsSchema,
    composeStackListQuerySchema,
    composeStackLogsQuerySchema,
    composeStackPathSchema,
} from './schemas'

const HASH = 'a'.repeat(64)

describe('compose stack runtime contracts', () => {
    it('mounts list/get/create/adopt/update/up/down/redeploy/status/logs/gitSync', () => {
        expect(Object.keys(composeStacksContract)).toEqual([
            'list',
            'get',
            'create',
            'adopt',
            'update',
            'up',
            'down',
            'redeploy',
            'status',
            'logs',
            'operations',
            'gitSync',
        ])
    })

    it('rejects absolute or traversal compose paths and accepts nested relative paths', () => {
        expect(composeStackPathSchema.safeParse('compose.yaml').success).toBe(
            true
        )
        expect(
            composeStackPathSchema.safeParse('deploy/compose.prod.yml').success
        ).toBe(true)
        for (const invalid of [
            '/etc/compose.yaml',
            '../compose.yaml',
            'a/../b.yml',
            'a\\b.yml',
            '',
            'a/.hidden/../x',
        ]) {
            expect(composeStackPathSchema.safeParse(invalid).success).toBe(
                false
            )
        }
    })

    it('validates create bodies, env refs and expected hash shape', () => {
        const body = composeStackCreateBodySchema.safeParse({
            projectId: '11111111-1111-4111-8111-111111111111',
            environment: 'production',
            name: 'web-stack',
            composeContent: 'services:\n  web:\n    image: nginx:1\n',
            expectedComposeHash: HASH,
            envRefs: ['DATABASE_URL', 'secret:stripe-key'],
        })
        expect(body.success).toBe(true)
        if (body.success) {
            expect(body.data.composePath).toBe('compose.yaml')
            expect(body.data.profiles).toEqual([])
        }
        expect(
            composeStackCreateBodySchema.safeParse({
                projectId: '11111111-1111-4111-8111-111111111111',
                environment: 'production',
                name: 'INVALID NAME',
                composeContent: 'x',
            }).success
        ).toBe(false)
        expect(
            composeStackEnvRefsSchema.safeParse(['PASSWORD=plaintext']).success
        ).toBe(false)
    })

    it('bounds list and log queries', () => {
        expect(composeStackListQuerySchema.parse({})).toMatchObject({
            limit: 50,
            offset: 0,
        })
        expect(
            composeStackListQuerySchema.safeParse({ limit: 101 }).success
        ).toBe(false)
        expect(composeStackLogsQuerySchema.parse({}).tail).toBe(200)
        expect(
            composeStackLogsQuerySchema.safeParse({ tail: 1001 }).success
        ).toBe(false)
        expect(composeStackLogsQuerySchema.safeParse({ tail: 0 }).success).toBe(
            false
        )
    })
})
