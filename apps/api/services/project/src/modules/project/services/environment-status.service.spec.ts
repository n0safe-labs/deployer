import { describe, expect, it } from 'vitest'

import { deriveEnvironmentStatus } from './environment-status.service'

describe('deriveEnvironmentStatus', () => {
    it('is inactive when the environment is paused', () => {
        expect(
            deriveEnvironmentStatus({
                isActive: false,
                servicesCount: 1,
                latestStatusByService: { s1: 'success' },
            })
        ).toEqual({ status: 'inactive', healthyServicesCount: 0 })
    })

    it('is pending when no service participates', () => {
        expect(
            deriveEnvironmentStatus({
                isActive: true,
                servicesCount: 0,
                latestStatusByService: {},
            })
        ).toEqual({ status: 'pending', healthyServicesCount: 0 })
    })

    it('is updating while a deployment is in flight', () => {
        expect(
            deriveEnvironmentStatus({
                isActive: true,
                servicesCount: 2,
                latestStatusByService: { s1: 'success', s2: 'building' },
            }).status
        ).toBe('updating')
    })

    it('is error when the latest deployment failed', () => {
        expect(
            deriveEnvironmentStatus({
                isActive: true,
                servicesCount: 2,
                latestStatusByService: { s1: 'success', s2: 'failed' },
            })
        ).toEqual({ status: 'error', healthyServicesCount: 1 })
    })

    it('is healthy only when every service succeeded', () => {
        expect(
            deriveEnvironmentStatus({
                isActive: true,
                servicesCount: 2,
                latestStatusByService: { s1: 'success', s2: 'success' },
            })
        ).toEqual({ status: 'healthy', healthyServicesCount: 2 })
    })

    it('stays pending when a service has never deployed', () => {
        expect(
            deriveEnvironmentStatus({
                isActive: true,
                servicesCount: 1,
                latestStatusByService: {},
            })
        ).toEqual({ status: 'pending', healthyServicesCount: 0 })
    })
})
