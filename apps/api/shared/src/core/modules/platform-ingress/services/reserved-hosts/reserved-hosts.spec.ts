import { describe, expect, it } from 'vitest'

import {
    isReservedHost,
    isReservedLabel,
    normalizeHost,
    reservedHosts,
} from './reserved-hosts'

describe('reserved platform hosts', () => {
    const reserved = reservedHosts([
        'deployer.localhost',
        'deployer.internal',
        'apps.example.com',
        null,
        undefined,
    ])

    it('reserves the console labels of every lane domain, plus the apices', () => {
        expect([...reserved].sort()).toEqual(
            [
                'api.apps.example.com',
                'apps.example.com',
                'api.deployer.internal',
                'api.deployer.localhost',
                'console.apps.example.com',
                'console.deployer.internal',
                'console.deployer.localhost',
                'deployer.internal',
                'deployer.localhost',
                'setup.apps.example.com',
                'setup.deployer.internal',
                'setup.deployer.localhost',
                'web.apps.example.com',
                'web.deployer.internal',
                'web.deployer.localhost',
            ].sort()
        )
    })

    it('matches case- and trailing-dot-insensitively', () => {
        expect(isReservedHost('API.Apps.Example.COM', reserved)).toBe(true)
        expect(isReservedHost('api.apps.example.com.', reserved)).toBe(true)
        expect(isReservedHost('shop.apps.example.com', reserved)).toBe(false)
        expect(normalizeHost(' Web.Deployer.Localhost. ')).toBe(
            'web.deployer.localhost'
        )
    })

    it('ignores empty domains instead of reserving a bare label', () => {
        expect(reservedHosts(['', '  ', null]).size).toBe(0)
    })

    it('flags reserved generated labels too', () => {
        expect(isReservedLabel('api')).toBe(true)
        expect(isReservedLabel(' Console ')).toBe(true)
        expect(isReservedLabel('api-shop')).toBe(false)
    })
})
