import { describe, expect, it } from 'vitest'

import { NOTIFICATION_HTTP_BUDGET_MS } from '@deployer/shared/core/modules/notifications/channels/http'

import {
    INTEGRATIONS_SERVICE_TIMEOUT_MS,
    createIntegrationsClients,
} from './integrations.module'

describe('the integrations module client deadline', () => {
    it('outlives the channel adapter budget instead of timing out mid-send', () => {
        // HTTP adapters allow 3 × 10 s + backoff; SMTP has its own phases. A 15 s
        // edge deadline would give up while identity was still sending and then
        // writing the ledger row.
        expect(INTEGRATIONS_SERVICE_TIMEOUT_MS).toBeGreaterThanOrEqual(
            NOTIFICATION_HTTP_BUDGET_MS
        )
        expect(INTEGRATIONS_SERVICE_TIMEOUT_MS).toBeGreaterThan(60_000)
    })

    it('builds its own registry with that deadline', () => {
        const registry = createIntegrationsClients()
        const options = Reflect.get(registry, 'options') as {
            timeoutMs?: number
        }
        expect(options.timeoutMs).toBe(INTEGRATIONS_SERVICE_TIMEOUT_MS)
    })
})
