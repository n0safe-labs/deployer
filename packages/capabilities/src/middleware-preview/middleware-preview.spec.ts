import { describe, expect, it } from 'vitest'

import {
    previewMiddleware,
    type ScopedMiddlewareDefinitionView,
} from './middleware-preview'

import type { MiddlewareValueView } from '../middleware-values/middleware-values'

const definition = (
    overrides: Partial<ScopedMiddlewareDefinitionView> & { id: string }
): ScopedMiddlewareDefinitionView => ({
    name: overrides.id,
    kind: 'rateLimit',
    config: { average: 10 },
    enabled: true,
    scopeKind: 'global',
    ...overrides,
})

const value = (
    overrides: Partial<MiddlewareValueView> & { id: string }
): MiddlewareValueView => ({
    definitionId: 'd',
    scopeKind: 'global',
    config: {},
    enforced: false,
    ...overrides,
})

describe('middleware preview', () => {
    it('resolves a global definition at global scope only', () => {
        const preview = previewMiddleware(
            [definition({ id: 'd' })],
            [
                value({ id: 'global', config: { average: 20 } }),
                value({
                    id: 'group',
                    scopeKind: 'group',
                    groupId: 'g',
                    config: { burst: 5 },
                }),
                value({
                    id: 'service',
                    scopeKind: 'service',
                    serviceId: 's',
                    config: { period: '1m' },
                }),
            ],
            { groupId: 'g', serviceId: 's', envKind: 'production' }
        )

        expect(preview.issues).toEqual([])
        expect(preview.items[0]?.config).toEqual({ average: 20 })
        expect(preview.items[0]?.rendered).toEqual({
            rateLimit: { average: 20 },
        })
    })

    it('resolves a service definition through global, group, service and env rows', () => {
        const preview = previewMiddleware(
            [
                definition({
                    id: 'd',
                    scopeKind: 'service',
                    serviceId: 's',
                }),
            ],
            [
                value({
                    id: 'group',
                    scopeKind: 'group',
                    groupId: 'g',
                    config: { burst: 5 },
                }),
                value({
                    id: 'service',
                    scopeKind: 'service',
                    serviceId: 's',
                    config: { period: '1m' },
                }),
                value({
                    id: 'prod',
                    scopeKind: 'service',
                    serviceId: 's',
                    envKind: 'production',
                    config: { average: 50 },
                }),
            ],
            { groupId: 'g', serviceId: 's', envKind: 'production' }
        )

        expect(preview.items[0]?.config).toEqual({
            average: 50,
            burst: 5,
            period: '1m',
        })
        expect(preview.items[0]?.sources).toMatchObject({
            average: 'prod',
            burst: 'group',
            period: 'service',
        })
    })

    it('reports the write an enforced row blocked', () => {
        const preview = previewMiddleware(
            [definition({ id: 'd', scopeKind: 'service', serviceId: 's' })],
            [
                value({
                    id: 'lock',
                    scopeKind: 'group',
                    groupId: 'g',
                    enforced: true,
                    config: { average: 100 },
                }),
                value({
                    id: 'service',
                    scopeKind: 'service',
                    serviceId: 's',
                    config: { average: 1 },
                }),
            ],
            { groupId: 'g', serviceId: 's', envKind: 'production' }
        )

        expect(preview.items[0]?.config).toEqual({ average: 100 })
        expect(preview.items[0]?.suppressed).toEqual([
            { key: 'average', valueId: 'service', by: 'lock' },
        ])
    })

    it('refuses an invalid config instead of rendering it', () => {
        const preview = previewMiddleware(
            [definition({ id: 'd', config: { average: 0 } })],
            [],
            { envKind: 'production' }
        )

        expect(preview.items[0]?.rendered).toBeNull()
        expect(preview.items[0]?.issues).not.toEqual([])
        expect(preview.issues).toEqual([
            expect.objectContaining({ code: 'invalid', definitionId: 'd' }),
        ])
    })

    it('names a disabled definition and an unknown kind', () => {
        const preview = previewMiddleware(
            [
                definition({ id: 'off', enabled: false }),
                definition({ id: 'weird', kind: 'from-the-future' }),
            ],
            [],
            { envKind: 'production' }
        )

        expect(preview.items).toEqual([])
        expect(preview.issues.map((issue) => issue.code)).toEqual([
            'disabled',
            'unknown-kind',
        ])
    })
})
