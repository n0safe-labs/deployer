import { Context, Effect } from 'effect'

import type { IntegrationWebhooks } from '@deployer/bff-contracts'
import { githubCodeProviderContract } from '@deployer/fleet-contracts'
import { pushContract } from '@deployer/identity-contracts'

import {
    optional,
    type Section,
} from '../../../shared/screen-read/services/screen-read.service'
import { IntegrationsClientsPort } from '../integrations.clients.port'
import { failedSources, inboundWebhookUrl } from '../mappers/mappers'

/**
 * Webhooks, both directions.
 *
 * ── WHAT IS REAL HERE ───────────────────────────────────────────────────────
 * Inbound there is one address, the GitHub webhook, and its reachability is MEASURED:
 * fleet calls the public address from the API and reports the answer. Outbound there
 * are the channels of kind `webhook`. The platform stores no log of inbound deliveries
 * (it only de-duplicates them), so none is shown; the delivery log covers what the
 * platform sent.
 */
class WebhooksServiceImpl {
    list() {
        return Effect.gen(function* () {
            const clients = yield* IntegrationsClientsPort
            const github = clients.bindEffect(
                'fleet',
                githubCodeProviderContract
            )
            const push = clients.bindEffect('identity', pushContract)
            const sections: Section[] = []

            const [probe, channels, apps] = yield* Effect.all(
                [
                    optional(sections, 'inbound', github.selfCheck({})),
                    optional(sections, 'outbound', push.channels.list({})),
                    optional(sections, 'githubApps', github.list({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const view: IntegrationWebhooks = {
                inbound:
                    probe === null
                        ? null
                        : {
                              url: inboundWebhookUrl(probe.publicUrl),
                              publicUrl: probe.publicUrl,
                              localUrl: probe.localUrl,
                              reachable: probe.reachable,
                              latencyMs: probe.latencyMs ?? null,
                              error: probe.error ?? null,
                              checkedAt: new Date().toISOString(),
                          },
                outbound: (channels?.channels ?? [])
                    .filter((channel) => channel.kind === 'webhook')
                    .map((channel) => ({
                        channelId: channel.id,
                        name: channel.name,
                        maskedTarget: channel.maskedTarget,
                        enabled: channel.enabled,
                    })),
                githubApps: (apps?.apps ?? []).map((app) => ({
                    id: app.id,
                    name: app.name,
                    isActive: app.isActive,
                })),
                notChecked: failedSources(sections, [
                    'inbound',
                    'outbound',
                    'githubApps',
                ] as const),
                generatedAt: new Date().toISOString(),
            }
            return view
        })
    }
}

export type WebhooksServiceShape = WebhooksServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class WebhooksService extends Context.Service<
    WebhooksService,
    WebhooksServiceShape
>()('bff/WebhooksService') {
    static readonly live = WebhooksServiceImpl
}
