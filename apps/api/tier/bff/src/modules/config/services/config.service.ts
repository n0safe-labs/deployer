import { Context, Effect } from 'effect'
import z from 'zod/v4'

import type {
    ConfigApply,
    ConfigDiff,
    ConfigSource,
    ConfigValue,
    EffectiveConfig,
    NetworkOverview,
    SettingNode,
} from '@deployer/bff-contracts'
import { DEFAULT_PRIVATE_DOMAIN } from '@deployer/contracts-entities'
import { clusterContract } from '@deployer/fleet-contracts'
import { standardErrorActions } from '@deployer/orpc-utils'

import { ServiceClients } from '@/clients/service-clients'

import { NetworkReadService } from '../../network/services/network-read.service'
import { NodeService } from '../../settings/services/node.service'

const configNullableString = z.string().max(200).nullable()
const configRoles = z
    .array(z.enum(['edge', 'relay', 'partition-owner', 'observer']))
    .nullable()
const configRouting = z
    .enum(['latency', 'balanced', 'throughput', 'resilience'])
    .nullable()
const configConsistency = z.enum(['ap', 'cp', 'hybrid']).nullable()

/** The swarm participation as the cluster contract reports it. */
type SwarmFacts = {
    mode: 'create' | 'join'
    policy: 'auto' | 'manager' | 'worker'
}

/**
 * The effective document's defaults. `config diff` compares against these, and
 * `config get` uses them only to say whether a key is known — it never uses a
 * default IN PLACE of a value that exists.
 */
const DEFAULTS: Readonly<Record<string, unknown>> = {
    'node.strategy': 'local',
    'node.version': null,
    'node.configuredAt': null,
    'database.provisioning': 'local',
    'database.urlMasked': null,
    'network.publicDomain': null,
    'network.privateDomain': DEFAULT_PRIVATE_DOMAIN,
    'network.consoleVisibility': 'private',
    'network.edge': null,
    'network.publicLane': 'notConfigured',
    'dashboard.managed': false,
    'dashboard.origin': null,
    'swarm.mode': 'create',
    'swarm.policy': 'auto',
}

function flatten(
    config: Omit<EffectiveConfig, 'notChecked' | 'generatedAt'>
): Record<string, unknown> {
    return {
        'node.id': config.node.id,
        'node.strategy': config.node.strategy,
        'node.version': config.node.version,
        'node.configuredAt': config.node.configuredAt,
        'database.provisioning': config.database.provisioning,
        'database.urlMasked': config.database.urlMasked,
        'network.publicDomain': config.network.publicDomain,
        'network.privateDomain': config.network.privateDomain,
        'network.consoleVisibility': config.network.consoleVisibility,
        'network.edge': config.network.edge,
        'network.publicLane': config.network.publicLane,
        'dashboard.managed': config.dashboard.managed,
        'dashboard.origin': config.dashboard.origin,
        'swarm.mode': config.swarm.mode,
        'swarm.policy': config.swarm.policy,
    }
}

function sourceOf(key: string): ConfigSource | null {
    if (key.startsWith('node.')) return 'node'
    if (key.startsWith('database.')) return 'node'
    if (key.startsWith('network.')) return 'network'
    if (key.startsWith('dashboard.')) return 'dashboard'
    if (key.startsWith('swarm.')) return 'swarm'
    return null
}

const isRedactedKey = (key: string): boolean =>
    key === 'database.urlMasked' || key === 'database.url'

const deferred = (
    key: string,
    code: ConfigApply['code'],
    reason: string
): ConfigApply => ({
    key,
    applied: false,
    needsInteraction: code === 'requires_configurator',
    session: null,
    code,
    reason,
    effective: null,
})

class ConfigServiceImpl {
    private effectiveFrom(
        node: SettingNode,
        network: NetworkOverview,
        swarm: SwarmFacts | null
    ): EffectiveConfig {
        const config = node.config
        if (config === null) {
            throw standardErrorActions.FAILED_DEPENDENCY(
                'The node configuration could not be read'
            )
        }

        const publicLane = network.lanes.find((lane) => lane.key === 'public')
        return {
            node: {
                id: config.nodeId,
                strategy: config.strategy,
                version: config.version,
                configuredAt: config.configuredAt,
            },
            database: {
                // The bootstrap strategy is the platform's record of whether this
                // node brought its own database or joined a remote one.
                provisioning:
                    config.strategy === 'local' ? 'local' : 'external',
                urlMasked: config.databaseUrlMasked,
            },
            network: {
                publicDomain:
                    network.settings?.publicDomain ??
                    publicLane?.hostname ??
                    null,
                privateDomain:
                    network.settings?.privateDomain ?? DEFAULT_PRIVATE_DOMAIN,
                consoleVisibility:
                    network.settings?.consoleVisibility ?? 'private',
                edge:
                    publicLane?.edge?.providerId ??
                    network.settings?.publicProvider ??
                    null,
                publicLane: publicLane?.state ?? 'notConfigured',
            },
            dashboard: {
                managed: node.managedWeb?.enabled ?? false,
                origin: node.managedWeb?.customOrigin ?? null,
            },
            swarm: swarm ?? {
                mode: config.strategy === 'local' ? 'create' : 'join',
                policy: 'auto',
            },
            notChecked: [
                ...(network.settings === null ? (['network'] as const) : []),
                ...(node.managedWeb === null ? (['dashboard'] as const) : []),
                ...(swarm === null ? (['swarm'] as const) : []),
            ],
            generatedAt: new Date().toISOString(),
        }
    }

    effective() {
        return Effect.gen(function* () {
            const config = yield* ConfigService
            const settings = yield* NodeService
            const networkReads = yield* NetworkReadService
            const clients = yield* ServiceClients

            const [node, network, swarm] = yield* Effect.all(
                [
                    settings.overview(),
                    networkReads.overview(),
                    clients
                        .effectFor('fleet', clusterContract)
                        .getSwarmConfig({})
                        .pipe(Effect.catch(() => Effect.succeed(null))),
                ] as const,
                { concurrency: 'unbounded' }
            )

            return config.effectiveFrom(
                node,
                network,
                swarm === null
                    ? null
                    : {
                          mode: swarm.participation.mode,
                          policy: swarm.participation.policy,
                      }
            )
        })
    }

    get(key: string) {
        return Effect.gen(function* () {
            const config = yield* ConfigService
            const effective = yield* config.effective()
            const values = flatten(effective)
            // The CLI reads `database.url`; the only form the BFF may answer is
            // the masked one. The alias makes both names mean the same redacted fact.
            const lookupKey =
                key === 'database.url' ? 'database.urlMasked' : key
            const found = Object.hasOwn(values, lookupKey)
            const answer: ConfigValue = {
                key,
                found,
                value: found ? values[lookupKey] : null,
                redacted: isRedactedKey(key),
                source: sourceOf(key),
            }
            return answer
        })
    }

    export() {
        return this.effective()
    }

    diff() {
        return Effect.gen(function* () {
            const service = yield* ConfigService
            const effective = yield* service.effective()
            const values = flatten(effective)
            const entries = Object.entries(values).map(([key, current]) => {
                const expected = DEFAULTS[key] ?? null
                return {
                    key,
                    current,
                    expected,
                    changed:
                        JSON.stringify(current) !== JSON.stringify(expected),
                }
            })
            const answer: ConfigDiff = {
                entries,
                notChecked: effective.notChecked,
                generatedAt: new Date().toISOString(),
            }
            return answer
        })
    }

    private applied(key: string) {
        return Effect.gen(function* () {
            const service = yield* ConfigService
            const effective = yield* service.effective()
            const answer: ConfigApply = {
                key,
                applied: true,
                needsInteraction: false,
                session: null,
                code: 'applied',
                reason: null,
                effective,
            }
            return answer
        })
    }

    set(key: string, value: unknown) {
        return Effect.gen(function* () {
            const service = yield* ConfigService
            const settings = yield* NodeService

            if (key === 'node.region' || key === 'node.zone') {
                const parsed = configNullableString.safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected a string or null.'
                    )
                }
                yield* settings.updateConfig({
                    [key === 'node.region' ? 'region' : 'zone']: parsed.data,
                })
                return yield* service.applied(key)
            }

            if (key === 'node.version') {
                const parsed = configNullableString.safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected a string or null.'
                    )
                }
                yield* settings.updateConfig({ version: parsed.data })
                return yield* service.applied(key)
            }

            if (key === 'node.roles') {
                const parsed = configRoles.safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected a list of mesh roles or null.'
                    )
                }
                yield* settings.updateConfig({ roles: parsed.data })
                return yield* service.applied(key)
            }

            if (key === 'node.routingMode') {
                const parsed = configRouting.safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected latency, balanced, throughput, resilience or null.'
                    )
                }
                yield* settings.updateConfig({ routingMode: parsed.data })
                return yield* service.applied(key)
            }

            if (key === 'node.consistencyMode') {
                const parsed = configConsistency.safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected ap, cp, hybrid or null.'
                    )
                }
                yield* settings.updateConfig({ consistencyMode: parsed.data })
                return yield* service.applied(key)
            }

            if (key === 'database.url') {
                const parsed = z.string().min(1).nullable().safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected a connection URL or null.'
                    )
                }
                yield* settings.updateConfig({ databaseUrl: parsed.data })
                return yield* service.applied(key)
            }

            if (key === 'dashboard.origin') {
                const parsed = z.string().min(1).nullable().safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected an origin URL or null.'
                    )
                }
                yield* settings.setManagedWebOrigin(parsed.data)
                return yield* service.applied(key)
            }

            if (key === 'dashboard.managed') {
                const parsed = z.boolean().safeParse(value)
                if (!parsed.success) {
                    return deferred(
                        key,
                        'invalid_value',
                        'Expected true or false.'
                    )
                }
                const node = yield* settings.overview()
                const current = node.managedWeb?.enabled ?? false
                if (current === parsed.data) {
                    return deferred(key, 'unchanged', 'Already at that value.')
                }
                yield* settings.toggleManagedWeb()
                return yield* service.applied(key)
            }

            if (key === 'node.id' || key === 'database.urlMasked') {
                return deferred(
                    key,
                    'unsupported_key',
                    'This key is read-only.'
                )
            }

            if (
                key === 'node.strategy' ||
                key === 'database.provisioning' ||
                key === 'network.publicLane'
            ) {
                return deferred(
                    key,
                    'unsupported_key',
                    'This key is read-only: it is fixed by setup, or derived from the node configuration.'
                )
            }

            if (key.startsWith('network.')) {
                return deferred(
                    key,
                    'requires_configurator',
                    'Network lane changes go through the network contract (provider, domain and edge are chosen together), not a single key write.'
                )
            }

            if (key === 'swarm.mode' || key === 'swarm.policy') {
                return deferred(
                    key,
                    'requires_configurator',
                    'Swarm participation is applied by the configurator (create/join needs an address or join token).'
                )
            }

            return deferred(
                key,
                'unsupported_key',
                'No config key by that name. Run `config export` for the known keys.'
            )
        })
    }
}

export type ConfigServiceShape = ConfigServiceImpl

export class ConfigService extends Context.Service<
    ConfigService,
    ConfigServiceShape
>()('bff/ConfigService') {
    static readonly live = ConfigServiceImpl
}
