import { describe, expect, it } from 'vitest'

import { DEFAULT_SERVICE_TIMEOUT_MS } from '@deployer/service-client'
import { CHANNEL_TEST_BUDGET_MS } from '@deployer/shared/core/modules/notifications/channels/test-budget'

import { ServiceClientRegistry } from '@/clients/service-registry'

import { IntegrationsModule } from './integrations.module'
import { IntegrationsClientsPort } from './integrations.clients.port'

type Provider = {
    readonly provide?: unknown
    readonly useExisting?: unknown
}

const providers =
    (Reflect.getMetadata('providers', IntegrationsModule) as
        readonly Provider[] | undefined) ?? []

describe('the integrations module client deadline', () => {
    it('bounds the channel test inside the RPC deadline and below 30 s', () => {
        // A channel test is bounded in the service (8 s budget, 9 s dispatcher
        // backstop), so it answers before the 10 s dashboard `/api` proxy abort.
        // The registry's 15 s RPC deadline is the outer bound at this layer, and
        // it must never reach 30 s, where the RPC would hold past every edge.
        expect(CHANNEL_TEST_BUDGET_MS).toBeLessThan(DEFAULT_SERVICE_TIMEOUT_MS)
        expect(DEFAULT_SERVICE_TIMEOUT_MS).toBeLessThan(30_000)
    })

    it('binds the port to the global registry instead of building one', () => {
        const entry = providers.find(
            (provider) => provider.provide === IntegrationsClientsPort
        )
        expect(entry?.useExisting).toBe(ServiceClientRegistry)
    })
})
