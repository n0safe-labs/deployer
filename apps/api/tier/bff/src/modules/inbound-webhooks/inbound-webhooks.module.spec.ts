import { describe, expect, it } from 'vitest'

import { InboundWebhookReceiverController } from './controllers/inbound-webhook-receiver.controller'
import { InboundWebhooksController } from './controllers/inbound-webhooks.controller'
import { InboundWebhooksModule } from './inbound-webhooks.module'
import { InboundWebhookRepositoryImpl } from './inbound-webhooks.repository'
import { InboundWebhookRunbookClient } from './services/inbound-webhook-runbook.client'
import {
    InboundWebhookWorker,
    readInboundWebhookWorkerIntervalMs,
} from './services/inbound-webhook.worker'
import { InboundWebhooksService } from './services/inbound-webhooks.service'

describe('InboundWebhooksModule wiring', () => {
    it('exports the module, controllers, services and repository implementation', () => {
        expect(InboundWebhooksModule).toBeDefined()
        expect(InboundWebhooksController).toBeDefined()
        expect(InboundWebhookReceiverController).toBeDefined()
        expect(InboundWebhookRepositoryImpl).toBeDefined()
        expect(InboundWebhookRunbookClient).toBeDefined()
        expect(InboundWebhooksService).toBeDefined()
        expect(InboundWebhookWorker).toBeDefined()
    })

    it('reads a bounded worker interval from the environment', () => {
        expect(readInboundWebhookWorkerIntervalMs({})).toBe(30_000)
        expect(
            readInboundWebhookWorkerIntervalMs({
                INBOUND_WEBHOOK_WORKER_INTERVAL_MS: '5000',
            })
        ).toBe(5_000)
        expect(
            readInboundWebhookWorkerIntervalMs({
                INBOUND_WEBHOOK_WORKER_INTERVAL_MS: '10',
            })
        ).toBe(1_000)
        expect(
            readInboundWebhookWorkerIntervalMs({
                INBOUND_WEBHOOK_WORKER_INTERVAL_MS: 'nope',
            })
        ).toBe(30_000)
    })
})
