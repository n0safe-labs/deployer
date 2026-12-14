import { MODULE_METADATA } from '@nestjs/common/constants'
import { describe, expect, it } from 'vitest'

import { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import { HealthServiceModule } from './app.module'
import { ServiceHealthProbeModule } from './modules/service-health-probe/service-health-probe.module'
import { ServiceHealthScheduler } from './modules/service-health-probe/services/service-health-scheduler/service-health-scheduler'

const metadata = (key: string, target: object): readonly unknown[] =>
    (Reflect.getMetadata(key, target) as readonly unknown[] | undefined) ?? []

const provides = (providers: readonly unknown[], token: unknown): boolean =>
    providers.some(
        (provider) =>
            typeof provider === 'object' &&
            provider !== null &&
            'provide' in provider &&
            (provider as { readonly provide?: unknown }).provide === token
    )

/**
 * Metadata only: this proves the probe runner is WIRED without booting a database.
 * A root module that silently drops the probe module would otherwise compile and
 * serve — with no sweeps and no transition alerts.
 */
describe('HealthServiceModule wiring', () => {
    it('imports the probe runner', () => {
        expect(
            metadata(MODULE_METADATA.IMPORTS, HealthServiceModule)
        ).toContain(ServiceHealthProbeModule)
    })

    it('ServiceHealthProbeModule provides the scheduler and the route source', () => {
        const providers = metadata(
            MODULE_METADATA.PROVIDERS,
            ServiceHealthProbeModule
        )
        expect(provides(providers, ServiceHealthScheduler)).toBe(true)
        expect(provides(providers, PlatformRoutesSource)).toBe(true)
    })
})
