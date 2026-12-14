/**
 * DNS Providers Controller (shared)
 *
 * Provider-agnostic DNS provider app CRUD + runtime state. Provider state
 * (token validity, account) is checked at runtime — never trusted from the
 * DB alone. Shared across ALL DNS provider variants (cloudflare, route53, ...).
 *
 * Cloudflare-specific zones/records/tunnels live in
 * `dns/cloudflare/controllers/cloudflare.controller.ts`.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { providersContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { DnsProvider } from '@/core/access/fleet.resources'
import { CloudflareAppService } from '@/modules/providers/dns/cloudflare/services/cloudflare-app/cloudflare-app.service'

/** A provider carries an API token: creating, patching or deleting one is an operational act. */
const DNS_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class DnsProvidersController {
    // ─── Provider app CRUD ──────────────────────────────────────────────────

    @Implement(providersContract.dns.list)
    list() {
        return procedure(providersContract.dns.list)
            .use(requireAuth())
            .use(accessRequired(DnsProvider.can('read')))
            .use(requirePlatformRole(DNS_OPERATOR_ROLES))
            .effect(function* () {
                const apps = yield* CloudflareAppService
                const providers = yield* apps.listApps()
                return { providers, total: providers.length }
            })
    }

    @Implement(providersContract.dns.create)
    create() {
        return procedure(providersContract.dns.create)
            .use(requireAuth())
            .use(accessRequired(DnsProvider.can('write')))
            .use(requirePlatformRole(DNS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* CloudflareAppService
                return yield* apps.createApp({
                    name: input.name,
                    providerType: input.providerType,
                    ...(input.apiToken === undefined
                        ? {}
                        : { apiToken: input.apiToken }),
                    ...(input.accountEmail === undefined
                        ? {}
                        : { accountEmail: input.accountEmail }),
                    ...(input.accessKeyId === undefined
                        ? {}
                        : { accessKeyId: input.accessKeyId }),
                    ...(input.secretAccessKey === undefined
                        ? {}
                        : { secretAccessKey: input.secretAccessKey }),
                    ...(input.sessionToken === undefined
                        ? {}
                        : { sessionToken: input.sessionToken }),
                    ...(input.region === undefined
                        ? {}
                        : { region: input.region }),
                    ...(input.endpoint === undefined
                        ? {}
                        : { endpoint: input.endpoint }),
                    ...(input.hostedZoneId === undefined
                        ? {}
                        : { hostedZoneId: input.hostedZoneId }),
                    features: input.features,
                })
            })
    }

    @Implement(providersContract.dns.update)
    update() {
        return procedure(providersContract.dns.update)
            .use(requireAuth())
            .use(accessRequired(DnsProvider.can('write')))
            .use(requirePlatformRole(DNS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* CloudflareAppService
                return yield* apps.updateApp(input.params.id, input.body ?? {})
            })
    }

    @Implement(providersContract.dns.delete)
    delete() {
        return procedure(providersContract.dns.delete)
            .use(requireAuth())
            .use(accessRequired(DnsProvider.can('write')))
            .use(requirePlatformRole(DNS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* CloudflareAppService
                const success = yield* apps.deleteApp(input.params.id)
                return { success }
            })
    }

    @Implement(providersContract.dns.replaceToken)
    replaceToken() {
        return procedure(providersContract.dns.replaceToken)
            .use(requireAuth())
            .use(accessRequired(DnsProvider.can('write')))
            .use(requirePlatformRole(DNS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* CloudflareAppService
                return yield* apps.replaceToken(
                    input.params.id,
                    input.body.apiToken
                )
            })
    }

    @Implement(providersContract.dns.checkState)
    checkState() {
        return procedure(providersContract.dns.checkState)
            .use(requireAuth())
            .use(accessRequired(DnsProvider.can('read')))
            .use(requirePlatformRole(DNS_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const apps = yield* CloudflareAppService
                return yield* apps.getLiveState(input.params.id, true)
            })
    }
}
