import { describe, expect, it } from 'vitest'

import {
    PLATFORM_SERVICE_CATALOG,
    PLATFORM_SERVICE_ROLLOUT,
    platformService,
    type PlatformServiceName,
} from './services'

const ROLLOUT = [
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
    'bff',
    'orchestrator',
] as const

const DATABASES: ReadonlySet<string> = new Set([
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
])

const VERSION_ENV: Readonly<Record<PlatformServiceName, string>> = {
    health: 'DEPLOYER_SVC_HEALTH_VERSION',
    identity: 'DEPLOYER_SVC_IDENTITY_VERSION',
    project: 'DEPLOYER_SVC_PROJECT_VERSION',
    fleet: 'DEPLOYER_SVC_FLEET_VERSION',
    runtime: 'DEPLOYER_SVC_RUNTIME_VERSION',
    bff: 'DEPLOYER_BFF_VERSION',
    orchestrator: 'DEPLOYER_SVC_ORCHESTRATOR_VERSION',
}

describe('platform service catalog', () => {
    it('lists the upgradeable services in rollout order', () => {
        expect(PLATFORM_SERVICE_ROLLOUT).toEqual([...ROLLOUT])
        expect(PLATFORM_SERVICE_CATALOG.map((service) => service.name)).toEqual(
            [...ROLLOUT]
        )
    })

    it('maps each service to its image key and exact version variable', () => {
        for (const service of PLATFORM_SERVICE_CATALOG) {
            expect(service.imageKey).toBe(service.name)
            expect(service.versionEnv).toBe(VERSION_ENV[service.name])
        }
    })

    it('marks database owners and schedules all but the orchestrator', () => {
        for (const service of PLATFORM_SERVICE_CATALOG) {
            expect(service.database).toBe(DATABASES.has(service.name))
            expect(service.scheduled).toBe(service.name !== 'orchestrator')
        }
    })

    it('looks up a service by name', () => {
        expect(platformService('bff').imageKey).toBe('bff')
        expect(platformService('orchestrator').scheduled).toBe(false)
        expect(() => platformService('web' as PlatformServiceName)).toThrow(
            /Unknown platform service/
        )
    })
})
