import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { InboundWebhookReceiverController } from './inbound-webhook-receiver.controller'
import { InboundWebhooksController } from './inbound-webhooks.controller'

const source = readFileSync(
    new URL('./inbound-webhooks.controller.ts', import.meta.url),
    'utf8'
)

describe('InboundWebhooksController access declarations', () => {
    it('declares auth + platform admin role + exactly one access middleware per procedure', () => {
        expect(InboundWebhooksController).toBeDefined()
        expect(InboundWebhookReceiverController).toBeDefined()
        expect(source.match(/@Implement\(/g)).toHaveLength(11)
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(11)
        expect(
            source.match(
                /\.use\(requirePlatformRole\(\[\.\.\.INBOUND_WEBHOOK_ADMIN_ROLES\]\)\)/g
            )
        ).toHaveLength(11)
        expect(source.match(/\.use\(accessDelegated\(/g)).toHaveLength(11)
        expect(source.match(/\.use\(accessRequired\(/g)).toBeNull()
        expect(
            source.match(
                /INBOUND_WEBHOOK_ADMIN_ROLES = \['superAdmin', 'admin'\]/g
            )
        ).toHaveLength(1)
    })
})
