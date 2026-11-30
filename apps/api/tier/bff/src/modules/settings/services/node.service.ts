import { Context, Effect } from 'effect'

import type {
    SettingNode,
    SettingNodeConfigInput,
    SettingNodeSource,
} from '@deployer/bff-contracts'
import { meshContract, platformContract } from '@deployer/fleet-contracts'

import { attempt, newOutcomes } from '../read-outcome'
import {
    bodyOf,
    toAppInstance,
    toManagedWeb,
    toMeshAgent,
    toNodeConfig,
    type AppInstanceLike,
    type ManagedWebLike,
} from '../mappers'
import { SettingsClientsPort } from '../settings.ports'

type ManagedWebAnswer = { state: ManagedWebLike }

/**
 * This node: the managed web app, the mesh agent, the platform's app instances and the
 * node's configuration file.
 *
 * ── WHY EACH LEG IS OPTIONAL ────────────────────────────────────────────────
 * A dead mesh agent must not hide the web app's state, and a role that cannot read the
 * configuration must still see the rest. A leg that fails is `notChecked`, a leg that is
 * refused is `denied`; both leave their block null or empty, never healthy.
 *
 * ── WHY MUTATIONS ANSWER THE NEW STATE ──────────────────────────────────────
 * Fleet owns every rule (what a toggle converges, what an origin may be). The BFF forwards,
 * reshapes the answer, and returns what the screen needs to redraw itself.
 */
class NodeServiceImpl {
    overview() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const platform = clients.effectFor('fleet', platformContract)
            const mesh = clients.effectFor('fleet', meshContract)
            const outcomes = newOutcomes<SettingNodeSource>()

            const [web, snapshot, instances, config] = yield* Effect.all(
                [
                    attempt(
                        outcomes,
                        'managedWeb',
                        platform.getManagedWebState({})
                    ),
                    attempt(outcomes, 'meshAgent', mesh.membershipSnapshot({})),
                    attempt(
                        outcomes,
                        'instances',
                        platform.listAppInstances({})
                    ),
                    attempt(outcomes, 'config', mesh.getNodeConfig({})),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const list =
                instances === null
                    ? []
                    : bodyOf<{ instances: readonly AppInstanceLike[] }>(
                          instances
                      ).instances

            const node: SettingNode = {
                managedWeb: web === null ? null : toManagedWeb(web),
                meshAgent: snapshot === null ? null : toMeshAgent(snapshot),
                instances: list.map(toAppInstance),
                config: config === null ? null : toNodeConfig(config),
                notChecked: [...outcomes.notChecked].sort(),
                denied: [...outcomes.denied].sort(),
                generatedAt: new Date().toISOString(),
            }
            return node
        })
    }

    toggleManagedWeb() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .toggleManagedWeb({})
            return toManagedWeb(bodyOf<ManagedWebAnswer>(answer).state)
        })
    }

    restartManagedWeb() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .restartManagedWeb({})
            return toManagedWeb(bodyOf<ManagedWebAnswer>(answer).state)
        })
    }

    setManagedWebOrigin(origin: string | null) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .setManagedWebOrigin({ origin })
            return toManagedWeb(bodyOf<ManagedWebAnswer>(answer).state)
        })
    }

    enableManagedWebTunnel(hostname: string) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .enableManagedWebTunnel({ hostname })
            return toManagedWeb(bodyOf<ManagedWebAnswer>(answer).state)
        })
    }

    disableManagedWebTunnel() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .disableManagedWebTunnel({})
            return toManagedWeb(bodyOf<ManagedWebAnswer>(answer).state)
        })
    }

    revokeAppInstance(instanceId: string) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .revokeAppInstance({
                    params: { id: instanceId },
                    body: { instanceId },
                })
            const body = bodyOf<{ revoked: boolean }>(answer)
            return { revoked: body.revoked }
        })
    }

    updateConfig(input: SettingNodeConfigInput) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', meshContract)
                .updateNodeConfig({
                    ...(input.strategy === undefined
                        ? {}
                        : { strategy: input.strategy }),
                    ...(input.meshUrls === undefined
                        ? {}
                        : { meshUrlsSnapshot: input.meshUrls }),
                    ...(input.databaseUrl === undefined
                        ? {}
                        : { databaseUrl: input.databaseUrl }),
                    ...(input.region === undefined
                        ? {}
                        : { region: input.region }),
                    ...(input.zone === undefined ? {} : { zone: input.zone }),
                    ...(input.version === undefined
                        ? {}
                        : { version: input.version }),
                    ...(input.roles === undefined
                        ? {}
                        : { roles: input.roles }),
                    ...(input.routingMode === undefined
                        ? {}
                        : { routingMode: input.routingMode }),
                    ...(input.consistencyMode === undefined
                        ? {}
                        : { consistencyMode: input.consistencyMode }),
                })
            return toNodeConfig(answer.config)
        })
    }

    testDatabase(databaseUrl: string) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', meshContract)
                .testNodeConfigDb({ databaseUrl })
            return {
                connected: answer.connected,
                isNewDatabase: answer.isNewDatabase ?? null,
                error: answer.error ?? null,
            }
        })
    }
}

export type NodeServiceShape = NodeServiceImpl

export class NodeService extends Context.Service<
    NodeService,
    NodeServiceShape
>()('bff/SettingsNodeService') {
    static readonly live = NodeServiceImpl
}
