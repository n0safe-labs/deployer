import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    ManagedServices,
    type ManagedServicesShape,
} from './managed-services.service'
import {
    deactivatedSupervisor,
    selectManaged,
    selectManagedSupervisor,
} from './select-managed'

import type { EnvService } from '../../../config/env/env.module'
import type { SupervisorRegistration } from '../supervision'

const envOf = (values: Record<string, string> = {}) =>
    ({ get: (key: string) => values[key] }) as unknown as EnvService

const managedOf = (values: Record<string, string> = {}) =>
    new ManagedServices.live(envOf(values))

describe('ManagedServices', () => {
    it('maps every MANAGED_* flag to a runtime without spelling its name twice', () => {
        const managed = managedOf({
            MANAGED_TRAEFIK_ENABLED: 'true',
            MANAGED_REDIS_ENABLED: 'false',
        })

        expect(managed.runtimeFor('traefik')).toBe('deployment')
        expect(managed.runtimeFor('redis')).toBe('platform')
        expect(managed.envVarFor('traefik')).toBe('MANAGED_TRAEFIK_ENABLED')
        expect(managed.envVarFor('redis')).toBe('MANAGED_REDIS_ENABLED')
    })

    it('exposes the split config of the selected service', () => {
        const managed = managedOf({
            MANAGED_REDIS_ENABLED: 'true',
            MANAGED_REDIS_HOST: 'cache.internal',
            MANAGED_REDIS_PORT: '6380',
            MANAGED_REDIS_PASSWORD: 'secret',
        })

        expect(managed.configFor('redis')).toMatchObject({
            enabled: true,
            host: 'cache.internal',
            port: 6380,
            password: 'secret',
        })
    })

    it('is fully managed only when ingress, redis and local db are all deployment-owned', () => {
        expect(
            managedOf({
                MANAGED_TRAEFIK_ENABLED: 'true',
                MANAGED_REDIS_ENABLED: 'true',
                MANAGED_LOCAL_DB_ENABLED: 'true',
            }).isFullyManaged()
        ).toBe(true)

        expect(
            managedOf({
                MANAGED_TRAEFIK_ENABLED: 'true',
                MANAGED_REDIS_ENABLED: 'false',
                MANAGED_LOCAL_DB_ENABLED: 'true',
            }).isFullyManaged()
        ).toBe(false)
    })
})

describe('selectManaged', () => {
    const managed: ManagedServicesShape = managedOf({
        MANAGED_TRAEFIK_ENABLED: 'true',
    })

    it('selects the implementation by runtime, with no boolean branch at the call site', () => {
        const implementations = {
            deployment: () => 'compose-publisher',
            platform: () => 'swarm-publisher',
        } as const

        expect(selectManaged(managed, 'traefik', implementations)).toBe(
            'compose-publisher'
        )
        expect(selectManaged(managedOf(), 'traefik', implementations)).toBe(
            'swarm-publisher'
        )
    })
})

describe('selectManagedSupervisor', () => {
    const registration = {
        supervisor: {} as never,
        activate: Effect.succeed({}),
    } satisfies SupervisorRegistration

    it('deactivates the registration when the deployment owns the process', () => {
        const selected = selectManagedSupervisor(
            managedOf({ MANAGED_GLOBAL_DB_ENABLED: 'true' }),
            'globalDb',
            {
                deployment: deactivatedSupervisor(registration),
                platform: registration,
            }
        )

        return expect(Effect.runPromise(selected.activate)).resolves.toBeNull()
    })

    it('keeps the platform registration active', async () => {
        const selected = selectManagedSupervisor(managedOf(), 'globalDb', {
            deployment: deactivatedSupervisor(registration),
            platform: registration,
        })

        await expect(Effect.runPromise(selected.activate)).resolves.toEqual({})
    })
})
