import { describe, expect, it } from 'vitest'

import {
    bffStacksContract,
    bffStacksCreateBodySchema,
    bffStacksLogsQuerySchema,
} from './stacks'

describe('BFF compose stacks contract', () => {
    it('exposes every bounded stack lifecycle procedure', () => {
        expect(Object.keys(bffStacksContract)).toEqual([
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

    it('reuses the runtime stack shapes without relaxing bounds', () => {
        expect(
            bffStacksCreateBodySchema.safeParse({
                projectId: '11111111-1111-4111-8111-111111111111',
                environment: 'staging',
                name: 'api-stack',
                composeContent: 'services: {}',
            }).success
        ).toBe(true)
        expect(
            bffStacksCreateBodySchema.safeParse({
                projectId: '11111111-1111-4111-8111-111111111111',
                environment: 'staging',
                name: 'api-stack',
                composePath: '/abs.yml',
                composeContent: 'services: {}',
            }).success
        ).toBe(false)
        expect(bffStacksLogsQuerySchema.parse({}).tail).toBe(200)
        expect(bffStacksLogsQuerySchema.safeParse({ tail: 1001 }).success).toBe(
            false
        )
    })
})
