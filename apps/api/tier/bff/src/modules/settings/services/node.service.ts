import { Context, Effect } from 'effect'

import type {
    SettingNode,
    SettingNodeConfigInput,
    SettingNodeSource,
} from '@deployer/bff-contracts'
import { meshContract, platformContract } from '@deployer/fleet-contracts'
import { stepUpContract } from '@deployer/identity-contracts'

import { assertNodeScope } from '../../../core/node-scope'
import {
    bodyOf,
    iso,
    toAppInstance,
    toManagedWeb,
    toMeshAgent,
    toNodeConfig,
    type AppInstanceLike,
    type ManagedWebLike,
} from '../mappers'
import { SettingsNodeStepUpRequired } from '../node.errors'
import { attempt, newOutcomes } from '../read-outcome'
import { SettingsClientsPort } from '../settings.clients.port'

type ManagedWebAnswer = { state: ManagedWebLike }

/** The local node id is stable; a minute of staleness is cheaper than a mesh call per write. */
const LOCAL_NODE_CACHE_MS = 30_000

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
    private localNode: { nodeId: string; at: number } | null = null

    constructor(private readonly now: () => number = Date.now) {}

    /**
     * The node this BFF is wired to, as fleet's mesh reports it.
     *
     * A failure is `null`, not a thrown dependency error: an action cannot know whether it
     * is scoped correctly, so the caller must refuse rather than guess.
     */
    private localNodeId() {
        return Effect.gen({ self: this }, function* () {
            const cached = this.localNode
            if (
                cached !== null &&
                this.now() - cached.at < LOCAL_NODE_CACHE_MS
            ) {
                return cached.nodeId
            }

            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', meshContract)
                .getLocalNode({})
                .pipe(Effect.catch(() => Effect.succeed(null)))

            if (answer === null) return null

            this.localNode = { nodeId: answer.nodeId, at: this.now() }
            return answer.nodeId
        })
    }

    overview() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const platform = clients.effectFor('fleet', platformContract)
            const mesh = clients.effectFor('fleet', meshContract)
            const outcomes = newOutcomes<SettingNodeSource>()

            const [web, snapshot, instances, config] = yield* Effect.all(
                [
                    // The public state carries no reach points; the admin-only
                    // access read does. Both must succeed to show the block —
                    // a refused access read lands in `denied` via `attempt`.
                    Effect.gen(function* () {
                        const publicState = yield* attempt(
                            outcomes,
                            'managedWeb',
                            platform.getManagedWebState({})
                        )
                        if (publicState === null) return null
                        const access = yield* attempt(
                            outcomes,
                            'managedWeb',
                            platform.getManagedWebAccess({})
                        )
                        if (access === null) return null
                        return { ...publicState, ...access }
                    }),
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

    rotateAppInstance(instanceId: string) {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const answer = yield* clients
                .effectFor('fleet', platformContract)
                .rotateAppInstance({ instanceId })
            const body = bodyOf<{
                instanceId: string
                appToken: string
                expiresAt: Date | string
                tokenGeneration: number
            }>(answer)
            return {
                instanceId: body.instanceId,
                appToken: body.appToken,
                expiresAt: iso(body.expiresAt),
                tokenGeneration: body.tokenGeneration,
            }
        })
    }

    /**
     * The internal facade form (`config.set`) always writes THIS node; it names no target,
     * so there is no scope to check. Public procedures use the two-argument form.
     */
    updateConfig(
        nodeIdOrInput: string | SettingNodeConfigInput,
        maybeInput?: SettingNodeConfigInput
    ) {
        return Effect.gen({ self: this }, function* () {
            const requestedNodeId =
                typeof nodeIdOrInput === 'string' ? nodeIdOrInput : null
            const input =
                typeof nodeIdOrInput === 'string'
                    ? (maybeInput ?? {})
                    : nodeIdOrInput

            // The database URL can point the platform at another Postgres. It is a
            // credential write, so it asks for the same passkey proof a reveal does.
            if (input.databaseUrl !== undefined) {
                yield* this.requireStepUp()
            }

            const targetNodeId = yield* this.localNodeId()
            if (requestedNodeId !== null) {
                const scopeError = assertNodeScope(
                    requestedNodeId,
                    targetNodeId
                )
                if (scopeError !== null) return yield* Effect.fail(scopeError)
            }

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
                })
            return toNodeConfig(answer.config)
        })
    }

    testDatabase(nodeId: string, databaseUrl: string) {
        return Effect.gen({ self: this }, function* () {
            // A probe is an outbound connection with the pasted credential; it gets
            // the same step-up as the write it is preparing, not a weaker gate.
            yield* this.requireStepUp()
            const targetNodeId = yield* this.localNodeId()
            const scopeError = assertNodeScope(nodeId, targetNodeId)
            if (scopeError !== null) return yield* Effect.fail(scopeError)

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

    /** Identity answers the caller's own session; a non-critical proof is refused. */
    private requireStepUp() {
        return Effect.gen(function* () {
            const clients = yield* SettingsClientsPort
            const stepUp = yield* clients
                .effectFor('identity', stepUpContract)
                .status({})
            if (!stepUp.critical) {
                return yield* new SettingsNodeStepUpRequired({})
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
