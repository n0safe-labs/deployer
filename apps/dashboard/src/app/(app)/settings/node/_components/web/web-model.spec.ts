import { describe, expect, it } from 'vitest'

import type { SettingManagedWeb } from '@deployer/bff-contracts'

import { reachPoints, webStatus } from './web-model'

const base: SettingManagedWeb = {
    enabled: true,
    external: false,
    webHostname: 'web.example.test',
    customOrigin: null,
    tunnel: null,
    supervisorState: 'converged',
    healthy: true,
    detail: null,
}

describe('webStatus', () => {
    it('says running only when it runs and is healthy', () => {
        expect(webStatus(base)).toEqual({ tone: 'live', word: 'Running' })
    })

    it('does not call an app that is off unhealthy', () => {
        expect(
            webStatus({ ...base, enabled: false, healthy: false }).word
        ).toBe('Off')
    })

    it('says health is unknown when no supervisor is registered', () => {
        expect(webStatus({ ...base, healthy: null }).tone).toBe('idle')
    })

    it('shows work in flight as motion and a degraded reconciler as a fault', () => {
        expect(webStatus({ ...base, supervisorState: 'converging' }).tone).toBe(
            'motion'
        )
        expect(webStatus({ ...base, supervisorState: 'degraded' }).tone).toBe(
            'fault'
        )
    })

    it('leaves an externally managed app alone', () => {
        expect(webStatus({ ...base, external: true }).word).toBe(
            'Managed outside this platform'
        )
    })
})

describe('reachPoints', () => {
    it('lists the platform address, then the custom origin and the tunnel when set', () => {
        const points = reachPoints({
            ...base,
            customOrigin: 'app.example.com',
            tunnel: {
                tunnelId: 't',
                hostname: 'tun.example.com',
                providerId: 'p',
            },
        })
        expect(points.map((point) => point.kind)).toEqual([
            'Platform address',
            'Custom origin',
            'Tunnel',
        ])
    })
})
