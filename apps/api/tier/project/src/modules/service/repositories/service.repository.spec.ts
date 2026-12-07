import { describe, expect, it } from 'vitest'

import { toDto } from './service.repository'

/**
 * FEAT-046: the service read seam returns the saved overlays. The store loads
 * them beside the row; this spec pins the row → DTO half without a database.
 */
function row(): Parameters<typeof toDto>[0] {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        name: 'api',
        providerId: 'github',
        builderId: 'manual',
        environmentVariables: null,
        secretEnvironmentVariables: null,
        createdAt: new Date('2026-12-07T00:00:00.000Z'),
        updatedAt: new Date('2026-12-07T00:00:00.000Z'),
    } as never
}

describe('service repository read model (FEAT-046)', () => {
    it('returns the saved file overlays with the service row', () => {
        const patches = [
            { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
            { path: 'deploy/nginx.conf', content: 'server {}\n' },
        ]

        const dto = toDto(row(), patches)

        expect(dto.patches).toEqual(patches)
    })

    it('returns an empty list for a service that has no patches', () => {
        expect(toDto(row()).patches).toEqual([])
    })
})
