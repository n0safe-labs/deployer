import { describe, expect, it } from 'vitest'

import {
    resolveMiddlewareValue,
    type MiddlewareValueView,
} from './middleware-values'

const value = (
    overrides: Partial<MiddlewareValueView> & { id: string }
): MiddlewareValueView => ({
    definitionId: 'headers',
    scopeKind: 'global',
    config: {},
    enforced: false,
    ...overrides,
})

describe('middleware values ladder', () => {
    it('merges global, group and service deltas and reports who set each key', () => {
        const resolved = resolveMiddlewareValue(
            'headers',
            { customResponseHeaders: { 'X-Frame-Options': 'DENY' } },
            [
                value({
                    id: 'global',
                    config: { customRequestHeaders: { 'X-A': '1' } },
                }),
                value({
                    id: 'group',
                    scopeKind: 'group',
                    groupId: 'g1',
                    config: { customResponseHeaders: { 'X-B': '2' } },
                }),
                value({
                    id: 'service',
                    scopeKind: 'service',
                    serviceId: 's1',
                    config: { customResponseHeaders: { 'X-C': '3' } },
                }),
            ],
            { groupId: 'g1', serviceId: 's1', envKind: 'production' }
        )

        expect(resolved.config).toEqual({
            customRequestHeaders: { 'X-A': '1' },
            customResponseHeaders: {
                'X-Frame-Options': 'DENY',
                'X-B': '2',
                'X-C': '3',
            },
        })
        expect(resolved.sources).toMatchObject({
            customRequestHeaders: 'global',
            customResponseHeaders: 'service',
        })
        expect(resolved.suppressed).toEqual([])
    })

    it('lets the environment-specific row win at the same scope only', () => {
        const rows = [
            value({
                id: 'every',
                definitionId: 'rateLimit',
                scopeKind: 'service',
                serviceId: 's1',
                config: { average: 10 },
            }),
            value({
                id: 'prod',
                definitionId: 'rateLimit',
                scopeKind: 'service',
                serviceId: 's1',
                envKind: 'production',
                config: { average: 50 },
            }),
        ]

        expect(
            resolveMiddlewareValue('rateLimit', {}, rows, {
                serviceId: 's1',
                envKind: 'production',
            }).config
        ).toEqual({ average: 50 })

        expect(
            resolveMiddlewareValue('rateLimit', {}, rows, {
                serviceId: 's1',
                envKind: 'staging',
            }).config
        ).toEqual({ average: 10 })
    })

    it('stops a more specific write at an enforced key and names the blocker', () => {
        const resolved = resolveMiddlewareValue(
            'rateLimit',
            {},
            [
                value({
                    id: 'lock',
                    definitionId: 'rateLimit',
                    scopeKind: 'group',
                    groupId: 'g1',
                    enforced: true,
                    config: { average: 100, burst: 5 },
                }),
                value({
                    id: 'service',
                    definitionId: 'rateLimit',
                    scopeKind: 'service',
                    serviceId: 's1',
                    config: { average: 1, period: '1m' },
                }),
            ],
            { groupId: 'g1', serviceId: 's1', envKind: 'production' }
        )

        expect(resolved.config).toEqual({
            average: 100,
            burst: 5,
            period: '1m',
        })
        expect(resolved.enforced).toEqual(['average', 'burst'])
        expect(resolved.suppressed).toEqual([
            { key: 'average', valueId: 'service', by: 'lock' },
        ])
    })

    it('merges objects, replaces arrays and deletes with null', () => {
        const headers = resolveMiddlewareValue(
            'headers',
            {
                customResponseHeaders: { one: '1', two: '2' },
                customRequestHeaders: { 'X-A': '1' },
            },
            [
                value({
                    id: 'service',
                    scopeKind: 'service',
                    serviceId: 's1',
                    config: {
                        customResponseHeaders: { two: '3' },
                        customRequestHeaders: null,
                    },
                }),
            ],
            { serviceId: 's1' }
        )
        expect(headers.config).toEqual({
            customResponseHeaders: { one: '1', two: '3' },
        })
        expect(headers.sources).not.toHaveProperty('customRequestHeaders')

        const prefixes = resolveMiddlewareValue(
            'stripPrefix',
            { prefixes: ['/a'], forceSlash: true },
            [
                value({
                    id: 'service',
                    definitionId: 'stripPrefix',
                    scopeKind: 'service',
                    serviceId: 's1',
                    config: { prefixes: ['/b'] },
                }),
            ],
            { serviceId: 's1' }
        )
        expect(prefixes.config).toEqual({ prefixes: ['/b'], forceSlash: true })
    })

    it('ignores another definition, another group or another environment', () => {
        const resolved = resolveMiddlewareValue(
            'headers',
            {},
            [
                value({
                    id: 'other-def',
                    definitionId: 'retry',
                    config: { attempts: 3 },
                }),
                value({
                    id: 'other-group',
                    scopeKind: 'group',
                    groupId: 'g2',
                    config: { x: '1' },
                }),
                value({
                    id: 'other-env',
                    scopeKind: 'service',
                    serviceId: 's1',
                    envKind: 'custom',
                    config: { y: '1' },
                }),
            ],
            { groupId: 'g1', serviceId: 's1', envKind: 'production' }
        )

        expect(resolved.config).toEqual({})
        expect(resolved.sources).toEqual({})
    })
})
