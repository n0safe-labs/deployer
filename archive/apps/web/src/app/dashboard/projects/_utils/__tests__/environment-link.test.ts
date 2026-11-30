import { describe, expect, it } from 'vitest'

import {
    enabledEnvironmentNamesByService,
    environmentIdsForService,
} from '../environment-link'

const link = (
    serviceId: string,
    environmentName: string,
    environmentId: string
) => ({ serviceId, environmentName, environmentId })

describe('environmentIdsForService', () => {
    it('maps a name to the environment UUID, never back to the name', () => {
        const ids = environmentIdsForService(
            [
                link('svc', 'production', 'env-uuid-production'),
                link('svc', 'staging', 'env-uuid-staging'),
            ],
            'svc'
        )

        expect(ids.get('production')).toBe('env-uuid-production')
        expect(ids.get('staging')).toBe('env-uuid-staging')
        expect(ids.get('production')).not.toBe('production')
    })

    it('ignores other services and unknown environment names', () => {
        const ids = environmentIdsForService(
            [
                link('other', 'production', 'env-uuid-other'),
                link('svc', 'qa', 'env-uuid-qa'),
            ],
            'svc'
        )

        expect(ids.size).toBe(0)
    })

    it('has no UUID for an environment the service is not linked to', () => {
        const ids = environmentIdsForService(
            [link('svc', 'production', 'env-uuid-production')],
            'svc'
        )

        expect(ids.get('preview')).toBeUndefined()
        expect(environmentIdsForService(null, 'svc').size).toBe(0)
    })
})

describe('enabledEnvironmentNamesByService', () => {
    it('groups free-form environment names per service from real links', () => {
        expect(
            enabledEnvironmentNamesByService([
                { ...link('svc', 'qa-eu', 'env-qa'), isEnabled: true },
                { ...link('svc', 'production', 'env-prod'), isEnabled: true },
                { ...link('other', 'production', 'env-prod'), isEnabled: true },
            ])
        ).toEqual({
            svc: ['qa-eu', 'production'],
            other: ['production'],
        })
    })

    it('does not treat a disabled link as membership, and emits no ENV_NAMES defaults', () => {
        expect(
            enabledEnvironmentNamesByService([
                { ...link('svc', 'production', 'env-prod'), isEnabled: false },
                { ...link('svc', 'staging', 'env-staging'), isEnabled: true },
            ])
        ).toEqual({ svc: ['staging'] })
        expect(enabledEnvironmentNamesByService(undefined)).toEqual({})
    })
})
